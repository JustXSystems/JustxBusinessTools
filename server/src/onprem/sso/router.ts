import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import {
  issueOnPremSession,
  normalizeOnPremRole,
  requireOnPremAdmin,
  setOnPremSessionCookie,
} from "../auth.js";
import type { OnPremLicenseClient } from "../license-client.js";
import { decryptJsonSecret, encryptJsonSecret } from "../secrets.js";
import { writeOnPremAudit } from "../services.js";
import { provisionAndSyncSsoUser } from "./authz.js";
import {
  buildOidcAuthorizeUrl,
  completeOidcCallback,
  discoverOidc,
  generatePkcePair,
  testOidcConnection,
} from "./oidc.js";
import {
  buildSamlAuthnRequestUrl,
  buildSamlSpMetadataXml,
  validateSamlConfig,
  validateSamlResponse,
} from "./saml.js";
import type {
  OidcProviderConfig,
  SamlProviderConfig,
  SsoAuthzMode,
  SsoBranchMappingRule,
  SsoProtocol,
  SsoProviderRecord,
  SsoProviderSecrets,
  SsoRoleMappingRule,
} from "./types.js";

const RoleRuleSchema = z.object({
  claimValue: z.string().trim().min(1).max(200),
  role: z.enum(["owner", "admin", "staff", "viewer"]),
  imsRole: z.string().trim().max(40).optional().nullable(),
  allowedProducts: z.array(z.enum(["ims", "bos"])).nullable().optional(),
  priority: z.number().int().min(0).max(1000).optional(),
});

const BranchRuleSchema = z.object({
  claimValue: z.string().trim().min(1).max(200),
  tenantIds: z.array(z.number().int().positive()).min(1),
});

const ProviderCreateSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "Slug must be 2–63 lowercase letters, numbers, or hyphens"),
  name: z.string().trim().min(2).max(160),
  protocol: z.enum(["oidc", "saml"]),
  enabled: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  authzMode: z.enum(["sso_synced", "hybrid"]).default("sso_synced"),
  allowJitProvisioning: z.boolean().default(true),
  defaultRole: z.enum(["owner", "admin", "staff", "viewer"]).default("viewer"),
  defaultTenantId: z.number().int().positive().optional().nullable(),
  config: z.record(z.string(), z.unknown()),
  clientSecret: z.string().max(512).optional(),
  roleMapping: z.array(RoleRuleSchema).default([]),
  branchMapping: z.array(BranchRuleSchema).default([]),
});

const ProviderPatchSchema = ProviderCreateSchema.partial().omit({ slug: true, protocol: true });

function parseJson<T>(v: unknown, fallback: T): T {
  if (!v) return fallback;
  if (typeof v === "object") return v as T;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function mapProviderRow(r: Record<string, unknown>, encryptionKey?: string): SsoProviderRecord {
  return {
    id: Number(r.id),
    slug: String(r.slug),
    name: String(r.name),
    protocol: String(r.protocol) as SsoProtocol,
    enabled: Number(r.enabled ?? 1) === 1,
    isDefault: Number(r.is_default ?? 0) === 1,
    authzMode: (String(r.authz_mode || "sso_synced") as SsoAuthzMode),
    allowJitProvisioning: Number(r.allow_jit_provisioning ?? 1) === 1,
    defaultRole: normalizeOnPremRole(r.default_role),
    defaultTenantId: r.default_tenant_id == null ? null : Number(r.default_tenant_id),
    config: parseJson<OidcProviderConfig | SamlProviderConfig>(r.config_json, {} as OidcProviderConfig),
    secrets: decryptJsonSecret<SsoProviderSecrets>(r.secrets_enc ? String(r.secrets_enc) : null, encryptionKey) ?? {},
    roleMapping: parseJson<SsoRoleMappingRule[]>(r.role_mapping_json, []),
    branchMapping: parseJson<SsoBranchMappingRule[]>(r.branch_mapping_json, []),
  };
}

function publicOriginForReq(req: Request): string {
  const configured = process.env.ONPREM_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const proto = (req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
  const host = (req.get("x-forwarded-host") || req.get("host") || "localhost:4000").split(",")[0].trim();
  return `${proto}://${host}`;
}

function safeRedirectPath(raw: unknown, fallback = "/"): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  return fallback;
}

function redirectWithSsoError(res: Response, targetPath: string, code: string, message: string): void {
  const sep = targetPath.includes("?") ? "&" : "?";
  const qs = `sso_error=${encodeURIComponent(message)}&sso_code=${encodeURIComponent(code)}`;
  res.redirect(302, `${targetPath}${sep}${qs}`);
}

export async function getSsoOnlyFlag(db: Pool): Promise<boolean> {
  try {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT branding_json FROM onprem_instance WHERE id = 1 LIMIT 1`);
    const raw = Array.isArray(rows) ? rows[0]?.branding_json : null;
    const obj = parseJson<Record<string, unknown>>(raw, {});
    return Boolean(obj.ssoOnly);
  } catch {
    return false;
  }
}

export async function setSsoOnlyFlag(db: Pool, ssoOnly: boolean): Promise<void> {
  const [rows] = await db.query<RowDataPacket[]>(`SELECT branding_json FROM onprem_instance WHERE id = 1 LIMIT 1`);
  const raw = Array.isArray(rows) ? rows[0]?.branding_json : null;
  const obj = parseJson<Record<string, unknown>>(raw, {});
  obj.ssoOnly = ssoOnly;
  await db.query(`UPDATE onprem_instance SET branding_json = CAST(:json AS JSON) WHERE id = 1`, {
    json: JSON.stringify(obj),
  });
}

export function createOnPremSsoRouters(opts: {
  db: Pool;
  licenseClient: OnPremLicenseClient;
  fetchImpl?: typeof fetch;
  encryptionKey?: string;
}): { authSsoRouter: Router; adminSsoRouter: Router } {
  const { db, licenseClient, fetchImpl, encryptionKey } = opts;

  async function loadProviderBySlug(slug: string): Promise<SsoProviderRecord | null> {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT * FROM onprem_sso_providers WHERE slug = :slug AND enabled = 1 LIMIT 1`,
      { slug },
    );
    const r = Array.isArray(rows) ? rows[0] : null;
    return r ? mapProviderRow(r as Record<string, unknown>, encryptionKey) : null;
  }

  // ── Public Auth SSO Router (`/api/auth/sso/*`) ─────────────────────────────────────────
  const authSsoRouter = Router();

  authSsoRouter.get("/providers", async (_req, res) => {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, slug, name, protocol, is_default, authz_mode
       FROM onprem_sso_providers WHERE enabled = 1 ORDER BY is_default DESC, id ASC`,
    );
    const ssoOnly = await getSsoOnlyFlag(db);
    res.json({
      ssoOnly,
      providers: (Array.isArray(rows) ? rows : []).map((r) => ({
        id: Number(r.id),
        slug: String(r.slug),
        name: String(r.name),
        protocol: String(r.protocol),
        isDefault: Number(r.is_default ?? 0) === 1,
        authzMode: String(r.authz_mode || "sso_synced"),
      })),
    });
  });

  // OIDC Start (SP-initiated Authorization Code + PKCE)
  authSsoRouter.get("/oidc/:slug/start", async (req, res) => {
    const provider = await loadProviderBySlug(req.params.slug);
    if (!provider || provider.protocol !== "oidc") {
      res.status(404).json({ error: "OIDC SSO provider not found or disabled" });
      return;
    }
    const cfg = provider.config as OidcProviderConfig;
    const redirectTo = safeRedirectPath(req.query.redirect, "/");
    try {
      const discovery = await discoverOidc(cfg, fetchImpl);
      const state = crypto.randomBytes(24).toString("base64url");
      const nonce = crypto.randomBytes(24).toString("base64url");
      const { codeVerifier, codeChallenge } = generatePkcePair();
      const expiresAt = new Date(Date.now() + 10 * 60_000);

      await db.query(
        `INSERT INTO onprem_sso_states (state_key, provider_id, code_verifier, nonce, redirect_to, expires_at)
         VALUES (:state, :pid, :verifier, :nonce, :redirectTo, :expiresAt)`,
        { state, pid: provider.id, verifier: codeVerifier, nonce, redirectTo, expiresAt },
      );

      const callbackUrl = `${publicOriginForReq(req)}/api/auth/sso/oidc/${encodeURIComponent(provider.slug)}/callback`;
      const authorizeUrl = buildOidcAuthorizeUrl({
        discovery,
        clientId: cfg.clientId,
        redirectUri: callbackUrl,
        state,
        nonce,
        codeChallenge,
        scopes: cfg.scopes,
      });

      if (req.query.mode === "json") {
        res.json({ authorizeUrl, state });
        return;
      }
      res.redirect(302, authorizeUrl);
    } catch (err) {
      redirectWithSsoError(
        res,
        "/login",
        "OIDC_START_FAILED",
        err instanceof Error ? err.message : "Failed to initiate OIDC login",
      );
    }
  });

  // OIDC Callback
  authSsoRouter.get("/oidc/:slug/callback", async (req, res) => {
    const provider = await loadProviderBySlug(req.params.slug);
    if (!provider || provider.protocol !== "oidc") {
      redirectWithSsoError(res, "/login", "SSO_PROVIDER_NOT_FOUND", "OIDC provider not found or disabled");
      return;
    }
    if (req.query.error) {
      redirectWithSsoError(
        res,
        "/login",
        String(req.query.error),
        String(req.query.error_description ?? req.query.error),
      );
      return;
    }

    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    if (!code || !state) {
      redirectWithSsoError(res, "/login", "OIDC_INVALID_CALLBACK", "Missing authorization code or state");
      return;
    }

    const [stRows] = await db.query<RowDataPacket[]>(
      `SELECT state_key, provider_id, code_verifier, nonce, redirect_to, expires_at
       FROM onprem_sso_states WHERE state_key = :state LIMIT 1`,
      { state },
    );
    const st = Array.isArray(stRows) ? stRows[0] : null;
    await db.query(`DELETE FROM onprem_sso_states WHERE state_key = :state`, { state }).catch(() => undefined);

    if (!st || Number(st.provider_id) !== provider.id || new Date(String(st.expires_at)).getTime() <= Date.now()) {
      redirectWithSsoError(res, "/login", "OIDC_STATE_INVALID", "Login session expired or state mismatch. Try again.");
      return;
    }

    const redirectTo = safeRedirectPath(st.redirect_to, "/");
    try {
      const callbackUrl = `${publicOriginForReq(req)}/api/auth/sso/oidc/${encodeURIComponent(provider.slug)}/callback`;
      const profile = await completeOidcCallback({
        config: provider.config as OidcProviderConfig,
        clientSecret: provider.secrets.clientSecret,
        code,
        redirectUri: callbackUrl,
        codeVerifier: String(st.code_verifier ?? ""),
        expectedNonce: String(st.nonce ?? ""),
        fetchImpl,
      });

      const prov = await provisionAndSyncSsoUser({
        db,
        licenseClient,
        provider,
        profile,
        ip: req.ip ?? null,
      });
      if (!prov.ok) {
        redirectWithSsoError(res, "/login", prov.code, prov.error);
        return;
      }

      // MANDATORY live JBT Online license check inside issueOnPremSession()
      const issued = await issueOnPremSession({
        db,
        licenseClient,
        userId: prov.userId,
        authMethod: "oidc",
        preferredTenantId: prov.preferredTenantId,
        ip: req.ip ?? null,
        userAgent: req.get("user-agent") ?? null,
      });
      if (!issued.ok) {
        redirectWithSsoError(res, "/login", issued.code, issued.error);
        return;
      }

      setOnPremSessionCookie(res, issued.token, issued.expiresAt);
      res.redirect(302, redirectTo);
    } catch (err) {
      redirectWithSsoError(
        res,
        "/login",
        "OIDC_CALLBACK_FAILED",
        err instanceof Error ? err.message : "OIDC authentication failed",
      );
    }
  });

  // SAML 2.0 SP Metadata XML
  authSsoRouter.get("/saml/:slug/metadata", async (req, res) => {
    const provider = await loadProviderBySlug(req.params.slug);
    if (!provider || provider.protocol !== "saml") {
      res.status(404).type("text/plain").send("SAML provider not found");
      return;
    }
    const cfg = provider.config as SamlProviderConfig;
    const origin = publicOriginForReq(req);
    const spEntityId = cfg.spEntityId?.trim() || `${origin}/api/auth/sso/saml/${provider.slug}`;
    const acsUrl = `${origin}/api/auth/sso/saml/${encodeURIComponent(provider.slug)}/acs`;
    res.type("application/samlmetadata+xml").send(buildSamlSpMetadataXml({ spEntityId, acsUrl }));
  });

  // SAML 2.0 SP-Initiated Start
  authSsoRouter.get("/saml/:slug/start", async (req, res) => {
    const provider = await loadProviderBySlug(req.params.slug);
    if (!provider || provider.protocol !== "saml") {
      res.status(404).json({ error: "SAML SSO provider not found or disabled" });
      return;
    }
    const cfg = provider.config as SamlProviderConfig;
    const origin = publicOriginForReq(req);
    const spEntityId = cfg.spEntityId?.trim() || `${origin}/api/auth/sso/saml/${provider.slug}`;
    const acsUrl = `${origin}/api/auth/sso/saml/${encodeURIComponent(provider.slug)}/acs`;
    const relayState = crypto.randomBytes(20).toString("base64url");
    const redirectTo = safeRedirectPath(req.query.redirect, "/");

    const { requestId, redirectUrl } = buildSamlAuthnRequestUrl({
      idpSsoUrl: cfg.idpSsoUrl,
      spEntityId,
      acsUrl,
      relayState,
      nameIdFormat: cfg.nameIdFormat,
    });

    await db.query(
      `INSERT INTO onprem_sso_states (state_key, provider_id, nonce, redirect_to, expires_at)
       VALUES (:state, :pid, :reqId, :redirectTo, :expiresAt)`,
      {
        state: relayState,
        pid: provider.id,
        reqId: requestId,
        redirectTo,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    );

    if (req.query.mode === "json") {
      res.json({ redirectUrl, relayState, requestId });
      return;
    }
    res.redirect(302, redirectUrl);
  });

  // SAML 2.0 Assertion Consumer Service (HTTP-POST binding)
  authSsoRouter.post("/saml/:slug/acs", async (req, res) => {
    const provider = await loadProviderBySlug(req.params.slug);
    if (!provider || provider.protocol !== "saml") {
      redirectWithSsoError(res, "/login", "SSO_PROVIDER_NOT_FOUND", "SAML provider not found or disabled");
      return;
    }
    const samlResponse = typeof req.body?.SAMLResponse === "string" ? req.body.SAMLResponse : "";
    const relayState = typeof req.body?.RelayState === "string" ? req.body.RelayState : "";
    if (!samlResponse) {
      redirectWithSsoError(res, "/login", "SAML_MISSING_RESPONSE", "Missing SAMLResponse payload");
      return;
    }

    let expectedRequestId: string | null = null;
    let redirectTo = "/";
    if (relayState) {
      const [stRows] = await db.query<RowDataPacket[]>(
        `SELECT state_key, provider_id, nonce, redirect_to, expires_at
         FROM onprem_sso_states WHERE state_key = :state LIMIT 1`,
        { state: relayState },
      );
      const st = Array.isArray(stRows) ? stRows[0] : null;
      await db.query(`DELETE FROM onprem_sso_states WHERE state_key = :state`, { state: relayState }).catch(() => undefined);
      if (st && Number(st.provider_id) === provider.id && new Date(String(st.expires_at)).getTime() > Date.now()) {
        expectedRequestId = st.nonce ? String(st.nonce) : null;
        redirectTo = safeRedirectPath(st.redirect_to, "/");
      }
    }

    try {
      const cfg = provider.config as SamlProviderConfig;
      const origin = publicOriginForReq(req);
      const spEntityId = cfg.spEntityId?.trim() || `${origin}/api/auth/sso/saml/${provider.slug}`;
      const profile = validateSamlResponse({
        samlResponseBase64: samlResponse,
        config: cfg,
        expectedSpEntityId: spEntityId,
        expectedInResponseTo: expectedRequestId,
      });

      const prov = await provisionAndSyncSsoUser({
        db,
        licenseClient,
        provider,
        profile,
        ip: req.ip ?? null,
      });
      if (!prov.ok) {
        redirectWithSsoError(res, "/login", prov.code, prov.error);
        return;
      }

      // MANDATORY live JBT Online license check inside issueOnPremSession()
      const issued = await issueOnPremSession({
        db,
        licenseClient,
        userId: prov.userId,
        authMethod: "saml",
        preferredTenantId: prov.preferredTenantId,
        ip: req.ip ?? null,
        userAgent: req.get("user-agent") ?? null,
      });
      if (!issued.ok) {
        redirectWithSsoError(res, "/login", issued.code, issued.error);
        return;
      }

      setOnPremSessionCookie(res, issued.token, issued.expiresAt);
      res.redirect(302, redirectTo);
    } catch (err) {
      redirectWithSsoError(
        res,
        "/login",
        "SAML_VALIDATION_FAILED",
        err instanceof Error ? err.message : "SAML assertion validation failed",
      );
    }
  });

  // ── Admin SSO CRUD Router (`/api/onprem/admin/sso/*`) ──────────────────────────────────
  const adminSsoRouter = Router();
  adminSsoRouter.use(requireOnPremAdmin);

  adminSsoRouter.get("/settings", async (_req, res) => {
    const ssoOnly = await getSsoOnlyFlag(db);
    res.json({ ssoOnly });
  });

  adminSsoRouter.put("/settings", async (req, res) => {
    const ssoOnly = Boolean(req.body?.ssoOnly);
    await setSsoOnlyFlag(db, ssoOnly);
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.sso.settings_updated",
      entityType: "onprem_instance",
      entityId: "1",
      diff: { ssoOnly },
      ip: req.ip ?? null,
    });
    res.json({ ok: true, ssoOnly });
  });

  adminSsoRouter.get("/providers", async (req, res) => {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM onprem_sso_providers ORDER BY is_default DESC, id ASC`);
    const origin = publicOriginForReq(req);
    const providers = (Array.isArray(rows) ? rows : []).map((r) => {
      const p = mapProviderRow(r as Record<string, unknown>, encryptionKey);
      return {
        id: p.id,
        slug: p.slug,
        name: p.name,
        protocol: p.protocol,
        enabled: p.enabled,
        isDefault: p.isDefault,
        authzMode: p.authzMode,
        allowJitProvisioning: p.allowJitProvisioning,
        defaultRole: p.defaultRole,
        defaultTenantId: p.defaultTenantId,
        config: p.config,
        hasClientSecret: Boolean(p.secrets.clientSecret),
        roleMapping: p.roleMapping,
        branchMapping: p.branchMapping,
        endpoints:
          p.protocol === "oidc"
            ? {
                callbackUrl: `${origin}/api/auth/sso/oidc/${p.slug}/callback`,
                startUrl: `${origin}/api/auth/sso/oidc/${p.slug}/start`,
              }
            : {
                spEntityId: (p.config as SamlProviderConfig).spEntityId || `${origin}/api/auth/sso/saml/${p.slug}`,
                acsUrl: `${origin}/api/auth/sso/saml/${p.slug}/acs`,
                metadataUrl: `${origin}/api/auth/sso/saml/${p.slug}/metadata`,
                startUrl: `${origin}/api/auth/sso/saml/${p.slug}/start`,
              },
      };
    });
    res.json({ providers });
  });

  adminSsoRouter.post("/providers", async (req, res) => {
    const parsed = ProviderCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid SSO provider configuration",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
      return;
    }
    const d = parsed.data;
    const secretsEnc = d.clientSecret ? encryptJsonSecret({ clientSecret: d.clientSecret }, encryptionKey) : null;
    try {
      if (d.isDefault) {
        await db.query(`UPDATE onprem_sso_providers SET is_default = 0`);
      }
      const [ins] = await db.query(
        `INSERT INTO onprem_sso_providers
           (slug, name, protocol, enabled, is_default, authz_mode, allow_jit_provisioning,
            default_role, default_tenant_id, config_json, secrets_enc, role_mapping_json, branch_mapping_json)
         VALUES
           (:slug, :name, :protocol, :enabled, :isDefault, :authzMode, :allowJit,
            :defaultRole, :defaultTenantId, CAST(:cfg AS JSON), :secretsEnc, CAST(:roles AS JSON), CAST(:branches AS JSON))`,
        {
          slug: d.slug,
          name: d.name,
          protocol: d.protocol,
          enabled: d.enabled ? 1 : 0,
          isDefault: d.isDefault ? 1 : 0,
          authzMode: d.authzMode,
          allowJit: d.allowJitProvisioning ? 1 : 0,
          defaultRole: d.defaultRole,
          defaultTenantId: d.defaultTenantId ?? null,
          cfg: JSON.stringify(d.config),
          secretsEnc,
          roles: JSON.stringify(d.roleMapping),
          branches: JSON.stringify(d.branchMapping),
        },
      );
      const id = Number((ins as { insertId: number }).insertId);
      res.status(201).json({ id, slug: d.slug });
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        res.status(409).json({ error: `An SSO provider with slug '${d.slug}' already exists` });
        return;
      }
      throw err;
    }
  });

  adminSsoRouter.patch("/providers/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid provider id" });
      return;
    }
    const parsed = ProviderPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid provider update", details: parsed.error.issues.map((i) => i.message) });
      return;
    }
    const d = parsed.data;
    const sets: string[] = [];
    const params: Record<string, string | number | null> = { id };
    if (d.name !== undefined) {
      sets.push("name = :name");
      params.name = d.name;
    }
    if (d.enabled !== undefined) {
      sets.push("enabled = :enabled");
      params.enabled = d.enabled ? 1 : 0;
    }
    if (d.isDefault !== undefined) {
      if (d.isDefault) await db.query(`UPDATE onprem_sso_providers SET is_default = 0`);
      sets.push("is_default = :isDefault");
      params.isDefault = d.isDefault ? 1 : 0;
    }
    if (d.authzMode !== undefined) {
      sets.push("authz_mode = :authzMode");
      params.authzMode = d.authzMode;
    }
    if (d.allowJitProvisioning !== undefined) {
      sets.push("allow_jit_provisioning = :allowJit");
      params.allowJit = d.allowJitProvisioning ? 1 : 0;
    }
    if (d.defaultRole !== undefined) {
      sets.push("default_role = :defaultRole");
      params.defaultRole = d.defaultRole;
    }
    if (d.defaultTenantId !== undefined) {
      sets.push("default_tenant_id = :defaultTenantId");
      params.defaultTenantId = d.defaultTenantId ?? null;
    }
    if (d.config !== undefined) {
      sets.push("config_json = CAST(:cfg AS JSON)");
      params.cfg = JSON.stringify(d.config);
    }
    if (d.clientSecret) {
      sets.push("secrets_enc = :secretsEnc");
      params.secretsEnc = encryptJsonSecret({ clientSecret: d.clientSecret }, encryptionKey);
    }
    if (d.roleMapping !== undefined) {
      sets.push("role_mapping_json = CAST(:roles AS JSON)");
      params.roles = JSON.stringify(d.roleMapping);
    }
    if (d.branchMapping !== undefined) {
      sets.push("branch_mapping_json = CAST(:branches AS JSON)");
      params.branches = JSON.stringify(d.branchMapping);
    }
    if (sets.length > 0) {
      await db.query(`UPDATE onprem_sso_providers SET ${sets.join(", ")} WHERE id = :id`, params);
    }
    res.json({ ok: true });
  });

  adminSsoRouter.delete("/providers/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid provider id" });
      return;
    }
    await db.query(`DELETE FROM onprem_sso_providers WHERE id = :id`, { id });
    res.json({ ok: true });
  });

  adminSsoRouter.post("/providers/:id/test", async (req, res) => {
    const id = Number(req.params.id);
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM onprem_sso_providers WHERE id = :id LIMIT 1`, { id });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      res.status(404).json({ error: "SSO provider not found" });
      return;
    }
    const p = mapProviderRow(row as Record<string, unknown>, encryptionKey);
    if (p.protocol === "oidc") {
      const result = await testOidcConnection(p.config as OidcProviderConfig, fetchImpl);
      res.status(result.ok ? 200 : 400).json(result);
      return;
    }
    const result = validateSamlConfig(p.config as SamlProviderConfig);
    res.status(result.ok ? 200 : 400).json(result);
  });

  return { authSsoRouter, adminSsoRouter };
}
