import crypto from "node:crypto";
import express from "express";
import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import { generateEd25519KeyPair, generateLicenseKey } from "../../lib/onprem-license-crypto.js";
import { totpAt } from "../../lib/auth/totp.js";
import { createPublicLicenseRouter } from "../../routes/public-license.js";
import { createOnPremApp } from "../app.js";
import { OnPremLicenseClient } from "../license-client.js";
import { resolveSsoAuthorization } from "./authz.js";
import { clearOidcCachesForTests } from "./oidc.js";
import { signSamlResponseXml } from "./saml.js";

// ── Minimal ASN.1 DER Self-Signed X.509 v3 Cert Builder (pure Node crypto, works on Windows/Linux/CI) ──
function derLen(n: number): Buffer {
  if (n < 128) return Buffer.from([n]);
  const bytes: number[] = [];
  let v = n;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}
function derSeq(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}
function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}
function derInt(val: Buffer | number): Buffer {
  const b = typeof val === "number" ? Buffer.from([val]) : val;
  return derTag(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
}
function derOid(oid: string): Buffer {
  const parts = oid.split(".").map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    const stack = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}
function derBitString(buf: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}
function derUtcTime(d: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, "0");
  const s =
    pad(d.getUTCFullYear() % 100) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    "Z";
  return derTag(0x17, Buffer.from(s, "ascii"));
}
function generateSelfSignedRsaCert(): { privateKeyPem: string; certPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const sha256WithRsa = derSeq(derOid("1.2.840.113549.1.1.11"), Buffer.from([0x05, 0x00]));
  const cn = derSeq(derSet(derSeq(derOid("2.5.4.3"), derTag(0x0c, Buffer.from("Test SAML IdP", "utf8")))));
  const now = new Date(Date.now() - 60_000);
  const future = new Date(Date.now() + 365 * 86400_000);
  const tbs = derSeq(
    derTag(0xa0, derInt(2)), // v3
    derInt(crypto.randomBytes(8)),
    sha256WithRsa,
    cn,
    derSeq(derUtcTime(now), derUtcTime(future)),
    cn,
    spki,
  );
  const sig = crypto.sign("sha256", tbs, privateKey);
  const certDer = derSeq(tbs, sha256WithRsa, derBitString(sig));
  const b64 = certDer.toString("base64").match(/.{1,64}/g)!.join("\n");
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`,
  };
}

function signRs256Jwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid: string,
): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.sign("sha256", Buffer.from(`${header}.${body}`), privateKey).toString("base64url");
  return `${header}.${body}.${sig}`;
}

function createFullInMemoryOnPremDb() {
  let instance: Record<string, unknown> | null = null;
  let cache: Record<string, unknown> | null = null;
  const tenants: Array<Record<string, unknown>> = [];
  const users: Array<Record<string, unknown>> = [];
  const userTenants: Array<{ user_id: number; tenant_id: number }> = [];
  const sessions: Array<Record<string, unknown>> = [];
  const providers: Array<Record<string, unknown>> = [];
  const ssoStates = new Map<string, Record<string, unknown>>();
  const imsMembers: Array<{ tenant_id: number; user_id: number; ims_role: string }> = [];
  let nextTenantId = 1;
  let nextUserId = 1;
  let nextSessionId = 1;
  let nextProviderId = 1;

  const query = vi.fn(async (sql: string, params?: Record<string, unknown>) => {
    if (sql.trim() === "SELECT 1") return [[{ 1: 1 }], []];
    if (sql.includes("FROM onprem_instance")) return [instance ? [{ ...instance }] : [], []];
    if (sql.includes("INSERT INTO onprem_instance")) {
      if (!instance) {
        instance = {
          id: 1,
          installation_id: params?.instId,
          fingerprint_hash: params?.fp,
          product: params?.product,
          organization_name: "",
          license_server_url: params?.serverUrl,
          license_key_enc: null,
          public_key_pem: params?.pubKey ?? null,
          public_key_kid: null,
          branding_json: null,
          setup_completed_at: null,
        };
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_instance SET branding_json")) {
      if (instance) instance.branding_json = params?.json;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_instance") && sql.includes("setup_completed_at")) {
      if (instance) {
        instance.organization_name = params?.orgName;
        instance.setup_completed_at = new Date().toISOString();
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_instance") && sql.includes("license_key_enc")) {
      if (instance) {
        instance.license_server_url = params?.serverUrl;
        instance.license_key_enc = params?.keyEnc;
        instance.public_key_pem = params?.pubKey;
        instance.public_key_kid = params?.kid;
        instance.product = params?.product;
        if (params?.orgName) instance.organization_name = params.orgName;
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("FROM onprem_license_cache")) return [cache ? [{ ...cache }] : [], []];
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("lease_token")) {
      cache = {
        id: 1,
        license_id: params?.licenseId,
        lease_token: params?.token,
        lease_json: params?.leaseJson,
        status: "active",
        valid_until: params?.validUntil,
        grace_until: params?.graceUntil,
        last_online_verified_at: params?.serverTime,
        max_seen_server_time: params?.serverTime,
        last_error_code: null,
        last_error_message: null,
      };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("'unactivated'")) {
      if (!cache) cache = { id: 1, status: "unactivated" };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("'denied'")) {
      cache = { ...(cache ?? { id: 1 }), status: "denied", last_error_code: params?.code, last_error_message: params?.msg };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_tenants")) {
      const id = nextTenantId++;
      tenants.push({
        id,
        business_name: params?.businessName ?? params?.name,
        gstin: params?.gstin ?? null,
        is_default: tenants.length === 0 ? 1 : 0,
        active: 1,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("SELECT COUNT(*) AS cnt FROM onprem_tenants")) {
      return [[{ cnt: tenants.filter((t) => t.active === 1).length }], []];
    }
    if (sql.includes("FROM onprem_tenants t") && sql.includes("INNER JOIN onprem_user_tenants")) {
      const tids = new Set(userTenants.filter((ut) => ut.user_id === params?.userId).map((ut) => ut.tenant_id));
      return [tenants.filter((t) => t.active === 1 && tids.has(Number(t.id))), []];
    }
    if (sql.includes("FROM onprem_tenants")) {
      return [tenants.filter((t) => t.active === 1), []];
    }
    if (sql.includes("INSERT INTO onprem_users")) {
      const id = nextUserId++;
      users.push({
        id,
        email: params?.email,
        employee_id: params?.employeeId ?? null,
        name: params?.name,
        phone: params?.phone ?? null,
        role: params?.role ?? "owner",
        allowed_products: params?.allowedProducts ?? null,
        password_hash: params?.passwordHash ?? null,
        is_local_admin: sql.includes("is_local_admin") && !sql.includes(", 0,") ? 1 : 0,
        auth_source: params?.authSource ?? "local",
        sso_provider_id: params?.pid ?? null,
        external_subject: params?.sub ?? null,
        mfa_enabled: 0,
        mfa_secret_enc: null,
        active: 1,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("UPDATE onprem_users SET mfa_secret_enc")) {
      const u = users.find((x) => x.id === params?.id);
      if (u) u.mfa_secret_enc = params?.enc;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_users SET mfa_enabled = 1")) {
      const u = users.find((x) => x.id === params?.id);
      if (u) u.mfa_enabled = 1;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_users") && sql.includes("role = :role")) {
      const u = users.find((x) => x.id === params?.userId);
      if (u) {
        u.role = params?.role;
        if (params?.name) u.name = params.name;
        if (params && "allowedProducts" in params) u.allowed_products = params.allowedProducts ?? null;
        u.sso_provider_id = params?.pid;
        u.external_subject = params?.sub;
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("SELECT COUNT(*) AS cnt FROM onprem_users")) {
      return [[{ cnt: users.filter((u) => u.active === 1).length }], []];
    }
    if (sql.includes("WHERE (sso_provider_id = :pid AND external_subject = :sub) OR email = :email")) {
      const u = users.find(
        (x) => (x.sso_provider_id === params?.pid && x.external_subject === params?.sub) || x.email === params?.email,
      );
      return [u ? [u] : [], []];
    }
    if (sql.includes("FROM onprem_users WHERE id = :userId") || sql.includes("FROM onprem_users WHERE id = :id")) {
      const u = users.find((x) => x.id === (params?.userId ?? params?.id));
      return [u ? [u] : [], []];
    }
    if (sql.includes("FROM onprem_users") && (sql.includes("email = :email") || sql.includes("employee_id = :employeeId"))) {
      const u = users.find(
        (x) =>
          (params?.email && x.email === params.email) ||
          (params?.employeeId && x.employee_id === params.employeeId),
      );
      return [u ? [u] : [], []];
    }
    if (sql.includes("DELETE FROM onprem_user_tenants")) {
      for (let i = userTenants.length - 1; i >= 0; i--) {
        if (userTenants[i].user_id === Number(params?.userId ?? params?.id)) userTenants.splice(i, 1);
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT IGNORE INTO onprem_user_tenants")) {
      userTenants.push({ user_id: Number(params?.userId ?? params?.id), tenant_id: Number(params?.tenantId ?? params?.tid) });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO ims_members")) {
      imsMembers.push({
        tenant_id: Number(params?.tenantId),
        user_id: Number(params?.userId),
        ims_role: String(params?.imsRole),
      });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_sessions")) {
      const id = nextSessionId++;
      sessions.push({
        session_id: id,
        token_hash: params?.tokenHash,
        user_id: params?.userId,
        active_tenant_id: params?.tenantId,
        expires_at: params?.expiresAt,
        revoked_at: null,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("FROM onprem_sessions s")) {
      const s = sessions.find((x) => x.token_hash === params?.tokenHash);
      if (!s) return [[], []];
      const u = users.find((x) => x.id === s.user_id);
      return [u ? [{ ...s, ...u, session_id: s.session_id }] : [], []];
    }
    if (sql.includes("INSERT INTO onprem_sso_providers")) {
      const id = nextProviderId++;
      providers.push({
        id,
        slug: params?.slug,
        name: params?.name,
        protocol: params?.protocol,
        enabled: params?.enabled,
        is_default: params?.isDefault,
        authz_mode: params?.authzMode,
        allow_jit_provisioning: params?.allowJit,
        default_role: params?.defaultRole,
        default_tenant_id: params?.defaultTenantId ?? null,
        config_json: params?.cfg,
        secrets_enc: params?.secretsEnc,
        role_mapping_json: params?.roles,
        branch_mapping_json: params?.branches,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("FROM onprem_sso_providers WHERE slug = :slug")) {
      const p = providers.find((x) => x.slug === params?.slug && Number(x.enabled) === 1);
      return [p ? [p] : [], []];
    }
    if (sql.includes("FROM onprem_sso_providers WHERE id = :id")) {
      const p = providers.find((x) => x.id === params?.id);
      return [p ? [p] : [], []];
    }
    if (sql.includes("FROM onprem_sso_providers")) {
      return [providers, []];
    }
    if (sql.includes("INSERT INTO onprem_sso_states")) {
      ssoStates.set(String(params?.state), {
        state_key: params?.state,
        provider_id: params?.pid,
        code_verifier: params?.verifier ?? null,
        nonce: params?.nonce ?? params?.reqId ?? null,
        redirect_to: params?.redirectTo ?? "/",
        expires_at: params?.expiresAt,
      });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("FROM onprem_sso_states WHERE state_key = :state")) {
      const st = ssoStates.get(String(params?.state));
      return [st ? [st] : [], []];
    }
    if (sql.includes("DELETE FROM onprem_sso_states")) {
      ssoStates.delete(String(params?.state));
      return [{ affectedRows: 1 }, []];
    }
    return [[], []];
  });

  return { db: { query } as unknown as Pool, users, tenants, userTenants, imsMembers };
}

describe("On-Premise Enterprise SSO (OIDC + SAML 2.0 + AuthZ + Break-Glass MFA)", () => {
  it("resolves highest-privilege role and multi-branch assignments from IdP groups", () => {
    const res = resolveSsoAuthorization(
      {
        defaultRole: "viewer",
        defaultTenantId: 1,
        roleMapping: [
          { claimValue: "ERP-Viewers", role: "viewer" },
          { claimValue: "ERP-Sales", role: "staff", imsRole: "sales_exec" },
          { claimValue: "ERP-Admins", role: "admin", imsRole: "admin" },
        ],
        branchMapping: [
          { claimValue: "Branch-BLR", tenantIds: [1] },
          { claimValue: "Branch-MUM", tenantIds: [2] },
        ],
      },
      ["ERP-Sales", "ERP-Admins", "Branch-BLR", "Branch-MUM"],
      [1, 2, 3],
    );
    expect(res.matchedAnyRoleRule).toBe(true);
    expect(res.role).toBe("admin");
    expect(res.imsRole).toBe("admin");
    expect(res.tenantIds).toEqual([1, 2]);
  });

  it("resolves per-product Suite authorization (IMS-only, BOS-only, union, and unrestricted)", () => {
    const provider = {
      defaultRole: "viewer" as const,
      defaultTenantId: 1,
      roleMapping: [
        { claimValue: "IMS-Sales", role: "staff" as const, imsRole: "sales_exec", allowedProducts: ["ims" as const] },
        { claimValue: "BOS-HR", role: "staff" as const, allowedProducts: ["bos" as const] },
        { claimValue: "ERP-Admins", role: "admin" as const },
      ],
      branchMapping: [],
    };
    const imsOnly = resolveSsoAuthorization(provider, ["IMS-Sales"], [1]);
    expect(imsOnly.allowedProducts).toEqual(["ims"]);

    const bosOnly = resolveSsoAuthorization(provider, ["BOS-HR"], [1]);
    expect(bosOnly.allowedProducts).toEqual(["bos"]);

    const both = resolveSsoAuthorization(provider, ["IMS-Sales", "BOS-HR"], [1]);
    expect(both.allowedProducts).toEqual(["ims", "bos"]);

    const admin = resolveSsoAuthorization(provider, ["IMS-Sales", "ERP-Admins"], [1]);
    expect(admin.allowedProducts).toBeNull();
  });

  it("executes full OIDC PKCE + JWKS + JIT + Role/Branch sync + mandatory JBT Online license check, SAML 2.0 XMLDSig, and Break-Glass MFA", async () => {
    clearOidcCachesForTests();

    // 1. Mock JBT Online License Authority
    const licKp = generateEd25519KeyPair("jbt-sso-test");
    const gen = generateLicenseKey("suite");
    const licRow: Record<string, unknown> = {
      id: 888,
      organization_id: 1,
      organization_name: "Global Solar Corp",
      business_profile_id: 10,
      business_name: "Global Solar HQ",
      gstin: "29GLOB1234F1Z5",
      product: "suite",
      license_key_prefix: gen.prefix,
      license_key_hash: gen.hash,
      status: "active",
      valid_until: new Date(Date.now() + 90 * 86400_000).toISOString(),
      max_users: 25,
      max_branches: 5,
      grace_hours: 24,
      lease_ttl_hours: 4,
      bound_installation_id: null,
      bound_fingerprint_hash: null,
      bound_hostname: null,
      approval_status: "approved",
      archived_at: null,
    };
    const licDb = {
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.includes("FROM onprem_licenses l")) return [params?.hash === licRow.license_key_hash ? [{ ...licRow }] : [], []];
        if (sql.includes("SET bound_installation_id = :inst")) {
          licRow.bound_installation_id = params?.inst;
          licRow.bound_fingerprint_hash = params?.fp;
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      }),
    } as unknown as Pool;
    const licApp = express();
    licApp.use(express.json());
    licApp.use("/api/license/v1", createPublicLicenseRouter({ db: licDb, keyPair: licKp, loadImsModules: async () => null, loadFeatures: async () => ({}) }));
    const licServer = licApp.listen(0);
    const licPort = (licServer.address() as { port: number }).port;

    // 2. Mock Corporate OIDC IdP (real RSA-2048 JWKS + Discovery + Token endpoint)
    const oidcRsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const oidcJwk = { ...(oidcRsa.publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "corp-key-1", use: "sig", alg: "RS256" };
    let pendingNonce = "";
    let oidcEmail = "priya@globalsolar.com";
    let oidcGroups = ["IMS-Sales", "Branch-HQ"];
    const oidcApp = express();
    oidcApp.use(express.urlencoded({ extended: false }));
    let oidcOrigin = "";
    oidcApp.get("/.well-known/openid-configuration", (_req, res) => {
      res.json({
        issuer: oidcOrigin,
        authorization_endpoint: `${oidcOrigin}/authorize`,
        token_endpoint: `${oidcOrigin}/token`,
        jwks_uri: `${oidcOrigin}/jwks`,
      });
    });
    oidcApp.get("/jwks", (_req, res) => res.json({ keys: [oidcJwk] }));
    oidcApp.post("/token", (_req, res) => {
      const now = Math.floor(Date.now() / 1000);
      const idToken = signRs256Jwt(
        {
          iss: oidcOrigin,
          sub: `sub-${oidcEmail}`,
          aud: "erp-client-id",
          exp: now + 600,
          iat: now,
          nonce: pendingNonce,
          email: oidcEmail,
          name: "Priya Sharma",
          groups: oidcGroups,
        },
        oidcRsa.privateKey,
        "corp-key-1",
      );
      res.json({ access_token: "mock-at", id_token: idToken, token_type: "Bearer" });
    });
    const oidcServer = oidcApp.listen(0);
    oidcOrigin = `http://127.0.0.1:${(oidcServer.address() as { port: number }).port}`;

    // 3. Standalone On-Premise Server
    const mem = createFullInMemoryOnPremDb();
    const closeFetch: typeof fetch = (input, init) =>
      fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Connection: "close" } });
    const licenseClient = new OnPremLicenseClient({
      db: mem.db,
      product: "suite",
      licenseServerUrl: `http://127.0.0.1:${licPort}`,
      pinnedPublicKeyPem: licKp.publicKeyPem,
      fetchImpl: closeFetch,
    });
    const { app } = createOnPremApp({ db: mem.db, product: "suite", licenseClient, fetchImpl: closeFetch });
    const erpServer = app.listen(0);
    const erpUrl = `http://127.0.0.1:${(erpServer.address() as { port: number }).port}`;

    try {
      // First-run setup
      const setupRes = await closeFetch(`${erpUrl}/api/onprem/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          licenseKey: gen.plaintext,
          organizationName: "Global Solar Corp",
          businessName: "Global Solar HQ",
          adminName: "Root Admin",
          adminEmail: "root@globalsolar.com",
          adminPassword: "RootPassword!123",
        }),
      });
      expect(setupRes.status).toBe(201);
      const adminCookie = (setupRes.headers.get("set-cookie") ?? "").split(";")[0];

      // Configure OIDC Provider via Admin API
      const createOidc = await closeFetch(`${erpUrl}/api/onprem/admin/sso/providers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({
          slug: "entra",
          name: "Microsoft Entra ID",
          protocol: "oidc",
          enabled: true,
          isDefault: true,
          authzMode: "sso_synced",
          allowJitProvisioning: true,
          defaultRole: "viewer",
          config: { issuerUrl: oidcOrigin, clientId: "erp-client-id", groupsClaim: "groups" },
          clientSecret: "super-secret-value",
          roleMapping: [{ claimValue: "IMS-Sales", role: "staff", imsRole: "sales_exec", allowedProducts: ["ims"] }],
          branchMapping: [{ claimValue: "Branch-HQ", tenantIds: [1] }],
        }),
      });
      expect(createOidc.status).toBe(201);
      const oidcProviderId = ((await createOidc.json()) as { id: number }).id;

      // Admin Test Connection verifies discovery + JWKS
      const testConn = await closeFetch(`${erpUrl}/api/onprem/admin/sso/providers/${oidcProviderId}/test`, {
        method: "POST",
        headers: { Cookie: adminCookie },
      });
      expect(testConn.status).toBe(200);

      // Start OIDC login (mode=json to inspect authorizeUrl + state + nonce)
      const startRes = await closeFetch(`${erpUrl}/api/auth/sso/oidc/entra/start?mode=json&redirect=/ims`);
      expect(startRes.status).toBe(200);
      const startJson = (await startRes.json()) as { authorizeUrl: string; state: string };
      const authUrl = new URL(startJson.authorizeUrl);
      pendingNonce = authUrl.searchParams.get("nonce")!;
      expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");

      // Complete OIDC callback → JIT creates user + syncs ims_members + verifies JBT license + sets cookie!
      const cbRes = await closeFetch(
        `${erpUrl}/api/auth/sso/oidc/entra/callback?code=auth-code-123&state=${encodeURIComponent(startJson.state)}`,
        { redirect: "manual" },
      );
      expect(cbRes.status).toBe(302);
      expect(cbRes.headers.get("location")).toBe("/ims");
      const ssoCookie = (cbRes.headers.get("set-cookie") ?? "").split(";")[0];
      expect(ssoCookie).toContain("jbt_session=");
      expect(mem.imsMembers.some((m) => m.ims_role === "sales_exec")).toBe(true);

      // Verify /api/auth/me reflects JIT-provisioned SSO user + IMS-only allowedProducts enforcement on Suite server
      const meRes = await closeFetch(`${erpUrl}/api/auth/me`, { headers: { Cookie: ssoCookie } });
      const meJson = (await meRes.json()) as { user: Record<string, unknown> };
      expect(meJson.user.email).toBe("priya@globalsolar.com");
      expect(meJson.user.role).toBe("staff");
      expect(meJson.user.authSource).toBe("oidc");
      expect(meJson.user.allowedProducts).toEqual(["ims"]);

      // IMS-only SSO user is blocked from /api/bos/* with 403 PRODUCT_ACCESS_DENIED even on a Suite server!
      const bosForbidden = await closeFetch(`${erpUrl}/api/bos/overview`, { headers: { Cookie: ssoCookie } });
      expect(bosForbidden.status).toBe(403);
      expect(((await bosForbidden.json()) as { code: string }).code).toBe("PRODUCT_ACCESS_DENIED");

      // 4. Configure SAML 2.0 Provider with real self-signed X.509 cert
      const samlCert = generateSelfSignedRsaCert();
      const spEntityId = `${erpUrl}/api/auth/sso/saml/okta`;
      const createSaml = await closeFetch(`${erpUrl}/api/onprem/admin/sso/providers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({
          slug: "okta",
          name: "Okta SAML 2.0",
          protocol: "saml",
          enabled: true,
          authzMode: "sso_synced",
          allowJitProvisioning: true,
          defaultRole: "viewer",
          config: {
            idpSsoUrl: "https://idp.example.com/saml/sso",
            idpEntityId: "https://idp.example.com",
            idpCertPem: samlCert.certPem,
            spEntityId,
          },
          roleMapping: [{ claimValue: "BOS-Admins", role: "admin" }],
        }),
      });
      expect(createSaml.status).toBe(201);

      // SP Metadata XML endpoint
      const metaRes = await closeFetch(`${erpUrl}/api/auth/sso/saml/okta/metadata`);
      expect(metaRes.status).toBe(200);
      expect(await metaRes.text()).toContain("AssertionConsumerService");

      // Start SAML flow
      const samlStart = await closeFetch(`${erpUrl}/api/auth/sso/saml/okta/start?mode=json&redirect=/bos`);
      const samlStartJson = (await samlStart.json()) as { redirectUrl: string; relayState: string; requestId: string };
      expect(samlStartJson.redirectUrl).toContain("SAMLRequest=");

      // Build validly XMLDSig-signed SAML Assertion
      const assertionId = "assert-999111";
      const nowIso = new Date(Date.now() - 10_000).toISOString();
      const laterIso = new Date(Date.now() + 300_000).toISOString();
      const assertionXml = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" Version="2.0" IssueInstant="${nowIso}"><saml:Issuer>https://idp.example.com</saml:Issuer><saml:Subject><saml:NameID>arjun@globalsolar.com</saml:NameID></saml:Subject><saml:Conditions NotBefore="${nowIso}" NotOnOrAfter="${laterIso}"><saml:AudienceRestriction><saml:Audience>${spEntityId}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AttributeStatement><saml:Attribute Name="displayName"><saml:AttributeValue>Arjun Nair</saml:AttributeValue></saml:Attribute><saml:Attribute Name="groups"><saml:AttributeValue>BOS-Admins</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion>`;
      const signedRespXml = signSamlResponseXml({
        assertionXml,
        assertionId,
        issuer: "https://idp.example.com",
        privateKeyPem: samlCert.privateKeyPem,
        inResponseTo: samlStartJson.requestId,
      });

      const acsRes = await closeFetch(`${erpUrl}/api/auth/sso/saml/okta/acs`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          SAMLResponse: Buffer.from(signedRespXml, "utf8").toString("base64"),
          RelayState: samlStartJson.relayState,
        }).toString(),
        redirect: "manual",
      });
      expect(acsRes.status).toBe(302);
      expect(acsRes.headers.get("location")).toBe("/bos");
      expect(acsRes.headers.get("set-cookie") ?? "").toContain("jbt_session=");

      // Tampered SAML response (modified email after signing) is REJECTED!
      const tamperedXml = signedRespXml.replace("arjun@globalsolar.com", "hacker@evil.com");
      const tamperRes = await closeFetch(`${erpUrl}/api/auth/sso/saml/okta/acs`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ SAMLResponse: Buffer.from(tamperedXml, "utf8").toString("base64") }).toString(),
        redirect: "manual",
      });
      expect(tamperRes.status).toBe(302);
      expect(tamperRes.headers.get("location")).toContain("sso_code=SAML_VALIDATION_FAILED");
      expect(tamperRes.headers.get("set-cookie")).toBeNull();

      // 5. Revoke JBT License → OIDC SSO callback is IMMEDIATELY BLOCKED (no session cookie!)
      licRow.status = "revoked";
      const start2 = await (await closeFetch(`${erpUrl}/api/auth/sso/oidc/entra/start?mode=json`)).json() as {
        authorizeUrl: string;
        state: string;
      };
      pendingNonce = new URL(start2.authorizeUrl).searchParams.get("nonce")!;
      const blockedSso = await closeFetch(
        `${erpUrl}/api/auth/sso/oidc/entra/callback?code=c2&state=${encodeURIComponent(start2.state)}`,
        { redirect: "manual" },
      );
      expect(blockedSso.status).toBe(302);
      expect(blockedSso.headers.get("location")).toContain("sso_code=LICENSE_REVOKED");
      expect(blockedSso.headers.get("set-cookie")).toBeNull();

      // 6. Restore license + enable ssoOnly + enroll TOTP MFA on Break-Glass Local Admin
      licRow.status = "active";
      await closeFetch(`${erpUrl}/api/onprem/admin/sso/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ ssoOnly: true }),
      });

      const mfaSetup = (await (
        await closeFetch(`${erpUrl}/api/auth/mfa/setup`, { method: "POST", headers: { Cookie: adminCookie } })
      ).json()) as { secret: string };
      const validCode = totpAt(mfaSetup.secret, Math.floor(Date.now() / 1000 / 30));
      const mfaEnable = await closeFetch(`${erpUrl}/api/auth/mfa/enable`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ code: validCode }),
      });
      expect(mfaEnable.status).toBe(200);

      // Break-glass admin without MFA code → 401 MFA_REQUIRED
      const noMfaLogin = await closeFetch(`${erpUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "root@globalsolar.com", password: "RootPassword!123", localBreakGlass: true }),
      });
      expect(noMfaLogin.status).toBe(401);
      expect(((await noMfaLogin.json()) as { code: string }).code).toBe("MFA_REQUIRED");

      // Break-glass admin WITH valid TOTP code → 200 OK even with ssoOnly = true!
      const mfaLogin = await closeFetch(`${erpUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "root@globalsolar.com",
          password: "RootPassword!123",
          mfaCode: validCode,
          localBreakGlass: true,
        }),
      });
      expect(mfaLogin.status).toBe(200);
    } finally {
      erpServer.closeAllConnections?.();
      oidcServer.closeAllConnections?.();
      licServer.closeAllConnections?.();
      await Promise.all([
        new Promise<void>((r) => erpServer.close(() => r())),
        new Promise<void>((r) => oidcServer.close(() => r())),
        new Promise<void>((r) => licServer.close(() => r())),
      ]);
    }
  });
});
