import cookieParser from "cookie-parser";
import cors from "cors";
import crypto from "node:crypto";
import express, { Router } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { loginLookupParams, requireEmployeeId } from "@jbt/shared";
import { pool } from "../db.js";
import {
  enabledProductsFor,
  productAllows,
  type OnPremProduct,
  type OnPremProductMode,
} from "../lib/onprem-license-crypto.js";
import { createImsRouter } from "../ims/index.js";
import { createBosRouter } from "../bos/index.js";
import { bosCatalogSource } from "../ims/sources/bos-catalog.js";
import { imsDealerConnector } from "../bos/connectors/ims-dealer.js";
import { createOnPremImsHost } from "../ims/hosts/onprem.js";
import { createOnPremBosHost } from "../bos/hosts/onprem.js";
import { createPublicBomProposalRouter } from "../routes/public-bom-proposal.js";
import { createPublicInvoicePortalRouter } from "../routes/public-invoice-portal.js";
import { createPublicImsEnquiryRouter } from "../routes/public-ims-enquiry.js";
import { createPublicImsQuotationRouter } from "../routes/public-ims-quotation.js";
import {
  checkPartyCodeAvailability,
  isPartyCodeConflict,
  listRegistryParties,
  loadRegistryParty,
  partyCodeConflictFromUnknown,
  partyToCustomerSnapshot,
  suggestRegistryParties,
  upsertRegistryParty,
} from "../parties/index.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { requestIdMiddleware } from "../middleware/request-id.js";
import {
  clearOnPremSessionCookie,
  createOnPremSessionMiddleware,
  hashLocalPassword,
  hashSessionToken,
  issueOnPremSession,
  isUserAllowedProduct,
  normalizeAllowedProducts,
  normalizeOnPremRole,
  ONPREM_SESSION_COOKIE,
  requireOnPremAdmin,
  requireOnPremWrite,
  setOnPremSessionCookie,
  toFrontendSessionUser,
  verifyLocalPassword,
} from "./auth.js";
import { OnPremLicenseClient } from "./license-client.js";
import {
  expandOnPremLicensedToolIds,
  onPremCatalogFromLicensedToolIds,
} from "../lib/onprem-launchpad-tools.js";
import {
  anyToolRunnable,
  buildHostPackageLibrary,
  disableHostPackage,
  evaluateToolRunGate,
  installHostPackage,
  listHostPackages,
  resolveRunnableToolIds,
  syncHostPackagesFromEntitlements,
  uninstallHostPackage,
} from "../lib/tool-packages/index.js";
import { runWithContext } from "../lib/request-context.js";
import {
  ensureOnPremShowGstinOnQuotationColumn,
  normalizeShowGstinOnQuotation,
} from "../lib/show-gstin-on-quotation.js";
import {
  ensureOnPremQuoteNumberingColumn,
  normalizeQuoteNumbering,
  serializeQuoteNumbering,
} from "../lib/quote-numbering.js";
import quotationV1Router from "../routes/quotation-v1.js";
import publicQuotationV1Router from "../routes/public-quotation-v1.js";
import {
  clearPendingSetup,
  isTransientLicenseFailure,
  loadPendingSetup,
  savePendingSetup,
} from "./license-self-heal.js";
import { OnPremUpdateManager } from "./update-manager.js";
import {
  MIGRATION_MIN_PASSPHRASE,
  decryptMigrationBundle,
  encryptMigrationBundle,
  exportTenantBundle,
  importTenantBundle,
  preflightTenantMigration,
  summarizeMigrationBundle,
} from "../lib/tenant-migration.js";
import { createToolMigrationRouter } from "../routes/tool-migration.js";
import { healthCheckFromBundle, runMigrationHealthCheck } from "../lib/tenant-migration-health.js";
import {
  enqueueMigrationJob,
  exportMigrationAuditCsv,
  getMigrationJobSnapshot,
  readMigrationJobArtifact,
  runMigrationJobById,
  startTenantMigrationJobScheduler,
} from "../lib/tenant-migration-jobs.js";
import { decryptOnPremSecret, encryptOnPremSecret } from "./secrets.js";
import {
  getOnPremSmtpConfig,
  mimeTypeForFileKey,
  readOnPremFile,
  saveOnPremFile,
  saveOnPremImageDataUrl,
  saveOnPremSmtpConfig,
  sendOnPremEmail,
  signOnPremFileUrl,
  verifyOnPremFileToken,
  writeOnPremAudit,
} from "./services.js";
import {
  getOnPremWhatsAppConfig,
  saveOnPremWhatsAppConfig,
  sendOnPremWhatsApp,
} from "./whatsapp-client.js";
import { createOnPremSsoRouters, getSsoOnlyFlag } from "./sso/router.js";
import {
  actorMayManageCredentials,
  createAdminPasswordResetHandler,
  createPasswordResetRouter,
  validateNewPassword,
  type PasswordResetDeps,
} from "./password-reset.js";
import { generateTotpSecret, totpOtpauthUrl, verifyTotp } from "../lib/auth/totp.js";
import { normalizePageLayoutSettings, type PageLayoutSettings } from "../lib/page-layout.js";
import { normalizeNavLauncherSettings, type NavLauncherSettings } from "../lib/nav-launcher.js";
import { normalizeClockDisplaySettings, type ClockDisplaySettings } from "../lib/clock-display.js";

function mfaTokenSecret(encryptionKey?: string): string {
  return encryptionKey || process.env.ONPREM_ENCRYPTION_KEY || process.env.JWT_SECRET || "jbt-onprem-mfa-dev";
}

function signOnPremMfaToken(userId: number, encryptionKey?: string): string {
  const exp = Math.floor(Date.now() / 1000) + 300;
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp })).toString("base64url");
  const sig = crypto.createHmac("sha256", mfaTokenSecret(encryptionKey)).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyOnPremMfaToken(token: string, encryptionKey?: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac("sha256", mfaTokenSecret(encryptionKey)).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { uid?: unknown; exp?: unknown };
    const uid = Number(parsed.uid);
    const exp = Number(parsed.exp);
    if (!Number.isInteger(uid) || uid <= 0 || !Number.isFinite(exp)) return null;
    if (Math.floor(Date.now() / 1000) > exp) return null;
    return uid;
  } catch {
    return null;
  }
}

export type OnPremAppOptions = {
  db?: Pool;
  product?: OnPremProductMode;
  licenseClient?: OnPremLicenseClient;
  updateManager?: OnPremUpdateManager;
  corsOrigin?: string | string[] | boolean;
  fetchImpl?: typeof fetch;
  encryptionKey?: string;
  mountExtraRoutes?: (
    app: express.Express,
    ctx: { db: Pool; product: OnPremProductMode; licenseClient: OnPremLicenseClient },
  ) => void;
};

const SetupBodySchema = z.object({
  licenseKey: z.string().trim().min(8).max(128),
  installerToken: z.string().trim().min(16).max(160).optional().nullable(),
  licenseServerUrl: z.string().trim().url().optional(),
  organizationName: z.string().trim().min(2).max(200),
  businessName: z.string().trim().min(2).max(200),
  gstin: z.string().trim().max(20).optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  stateCode: z.string().trim().max(4).optional().nullable(),
  addressLine1: z.string().trim().max(255).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  businessEmail: z.string().trim().email().optional().nullable().or(z.literal("")),
  adminName: z.string().trim().min(2).max(160),
  adminEmail: z.string().trim().email().max(190),
  adminEmployeeId: z.string().trim().max(64).optional().nullable(),
  adminPassword: z.string().min(8).max(128),
});

const LoginBodySchema = z.object({
  email: z.string().trim().min(1).max(190),
  password: z.string().min(1).max(128),
  mfaCode: z.string().trim().max(16).optional(),
  localBreakGlass: z.boolean().optional(),
});

const BranchCreateSchema = z.object({
  businessName: z.string().trim().min(2).max(200),
  gstin: z.string().trim().max(20).optional().nullable(),
  pan: z.string().trim().max(16).optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  stateCode: z.string().trim().max(4).optional().nullable(),
  addressLine1: z.string().trim().max(255).optional().nullable(),
  addressLine2: z.string().trim().max(255).optional().nullable(),
  email: z.string().trim().max(180).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  accent: z.string().trim().max(32).optional().nullable(),
  isDefault: z.boolean().optional(),
});

const UserCreateSchema = z.object({
  email: z.string().trim().email().max(190),
  employeeId: z.string().trim().min(2).max(64),
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(40).optional().nullable(),
  role: z.enum(["owner", "admin", "staff", "viewer"]).default("staff"),
  allowedProducts: z.array(z.enum(["ims", "bos"])).nullable().optional(),
  password: z.string().min(8).max(128).optional(),
  tenantIds: z.array(z.number().int().positive()).optional(),
});

const UserPatchSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  phone: z.string().trim().max(40).optional().nullable(),
  role: z.enum(["owner", "admin", "staff", "viewer"]).optional(),
  allowedProducts: z.array(z.enum(["ims", "bos"])).nullable().optional(),
  active: z.boolean().optional(),
  password: z.string().min(8).max(128).optional(),
  tenantIds: z.array(z.number().int().positive()).optional(),
});

function resolveProduct(opt?: OnPremProductMode): OnPremProductMode {
  if (opt) return opt;
  const env = (process.env.APP_PRODUCT ?? "ims").trim().toLowerCase();
  if (env === "bos" || env === "suite" || env === "auto") return env;
  return "ims";
}

export function createOnPremApp(opts: OnPremAppOptions = {}): {
  app: express.Express;
  licenseClient: OnPremLicenseClient;
  updateManager: OnPremUpdateManager;
  product: OnPremProductMode;
  startSelfHeal: () => void;
  healPendingSetup: () => Promise<boolean>;
} {
  const db = opts.db ?? pool;
  const product = resolveProduct(opts.product);
  const licenseClient = opts.licenseClient ?? new OnPremLicenseClient({ db, product });
  const updateManager =
    opts.updateManager ??
    new OnPremUpdateManager({
      db,
      licenseClient,
      fetchImpl: opts.fetchImpl,
    });
  licenseClient.setOnReleaseDetected(async ({ release, registry }) => {
    await updateManager.ingestOnlineRelease(release, registry);
  });
  const app = express();

  const resolveActiveProduct = (leaseProduct?: OnPremProduct | null): OnPremProductMode => {
    if (product !== "auto") return product;
    return leaseProduct ?? "auto";
  };

  const resolveEnabledProducts = (leaseProduct?: OnPremProduct | null): Array<"ims" | "bos"> => {
    const eff = resolveActiveProduct(leaseProduct);
    return eff === "auto" ? [] : enabledProductsFor(eff);
  };

  const corsOrigin = opts.corsOrigin ?? process.env.CORS_ORIGIN ?? "http://localhost:3000";
  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "30mb" }));
  app.use(express.urlencoded({ extended: false, limit: "4mb" }));
  app.use(requestIdMiddleware);
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api/files")) {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
      res.setHeader("Pragma", "no-cache");
    }
    next();
  });
  app.use(createOnPremSessionMiddleware(db, licenseClient));

  const authRateLimit = rateLimit({
    name: "onprem-auth",
    windowMs: 15 * 60_000,
    max: Number(process.env.RATE_LIMIT_AUTH_MAX ?? 60),
  });

  // ── Password recovery (self-service email link + admin-issued link) ───────────────────
  const passwordResetDeps: PasswordResetDeps = {
    db,
    encryptionKey: opts.encryptionKey,
    isEmailConfigured: async () => {
      const cfg = await getOnPremSmtpConfig(db);
      return Boolean(cfg.host || cfg.webhookUrl);
    },
    isSsoOnly: () => getSsoOnlyFlag(db),
    organizationName: async () => (await licenseClient.ensureInstance()).organizationName,
    sendMail: async (mail) => {
      const result = await sendOnPremEmail(db, 0, {
        entityType: "auth",
        entityId: null,
        to: mail.to,
        subject: mail.subject,
        body: mail.text,
        html: mail.html,
        kind: "password_reset",
      });
      // The outbox must never keep a usable one-time link.
      if (result.outboxId) {
        await db
          .query(`UPDATE onprem_email_outbox SET body_text = :t, body_html = NULL WHERE id = :id`, {
            t: "[redacted - security message]",
            id: result.outboxId,
          })
          .catch(() => undefined);
      }
      return { delivered: result.delivered };
    },
  };
  const passwordReset = createPasswordResetRouter(passwordResetDeps);
  app.use("/api/auth/password-reset", passwordReset.router);

  // ── 1. Health & Public Bootstrap Status ────────────────────────────────────────────────
  app.get("/api/health", async (_req, res) => {
    let dbStatus: "ok" | "error" = "ok";
    try {
      await db.query("SELECT 1");
    } catch {
      dbStatus = "error";
    }
    const inst = await licenseClient.ensureInstance().catch(() => null);
    const lic = await licenseClient.getStatus().catch(() => null);
    const activeProduct = resolveActiveProduct(lic?.effectiveProduct ?? lic?.lease?.product ?? null);
    const ok = dbStatus === "ok";
    res.status(ok ? 200 : 503).json({
      ok,
      service: "justx-onprem-api",
      mode: "onprem",
      appVersion: updateManager.buildInfo.version,
      buildSha: updateManager.buildInfo.buildSha,
      builtAt: updateManager.buildInfo.builtAt,
      product: activeProduct,
      configuredProduct: product,
      enabledProducts: resolveEnabledProducts(lic?.effectiveProduct ?? lic?.lease?.product ?? null),
      db: dbStatus,
      setupCompleted: Boolean(inst?.setupCompletedAt),
      license: lic
        ? {
            activated: lic.activated,
            status: lic.status,
            mode: lic.mode,
            validUntil: lic.validUntil,
            graceRemainingHours: lic.graceRemainingHours,
            licensedProduct: lic.lease?.product ?? null,
          }
        : null,
    });
  });

  app.get("/api/public/status", async (_req, res) => {
    let dbStatus: "ok" | "error" = "ok";
    try {
      await db.query("SELECT 1");
    } catch {
      dbStatus = "error";
    }
    const ok = dbStatus === "ok";
    res.status(ok ? 200 : 503).json({
      ok,
      service: "justx-onprem-api",
      deploymentMode: "onprem",
      db: dbStatus,
      checkedAt: new Date().toISOString(),
      components: {
        api: "ok",
        database: dbStatus,
      },
    });
  });

  app.get("/api/onprem/status", async (_req, res) => {
    const inst = await licenseClient.ensureInstance();
    const lic = await licenseClient.getStatus();
    let ssoProviders: Array<{ id: number; slug: string; name: string; protocol: string; isDefault: boolean }> = [];
    try {
      const [rows] = await db.query<RowDataPacket[]>(
        `SELECT id, slug, name, protocol, is_default
         FROM onprem_sso_providers
         WHERE enabled = 1
         ORDER BY is_default DESC, id ASC`,
      );
      ssoProviders = (Array.isArray(rows) ? rows : []).map((r) => ({
        id: Number(r.id),
        slug: String(r.slug),
        name: String(r.name),
        protocol: String(r.protocol),
        isDefault: Number(r.is_default ?? 0) === 1,
      }));
    } catch {
      ssoProviders = [];
    }
    const ssoOnly = await getSsoOnlyFlag(db);
    const activeProduct = resolveActiveProduct(lic.effectiveProduct ?? lic.lease?.product ?? null);
    res.json({
      mode: "onprem",
      product: activeProduct,
      configuredProduct: product,
      enabledProducts: resolveEnabledProducts(lic.effectiveProduct ?? lic.lease?.product ?? null),
      setupCompleted: Boolean(inst.setupCompletedAt),
      organizationName: inst.organizationName || lic.lease?.organizationName || lic.lease?.businessName || "",
      installationId: inst.installationId,
      licenseServerUrl: inst.licenseServerUrl,
      ssoOnly,
      license: {
        activated: lic.activated,
        status: lic.status,
        mode: lic.mode,
        validUntil: lic.validUntil,
        graceRemainingHours: lic.graceRemainingHours,
        lastOnlineVerifiedAt: lic.lastOnlineVerifiedAt,
        lastErrorCode: lic.lastErrorCode,
        lastErrorMessage: lic.lastErrorMessage,
        maxUsers: lic.lease?.maxUsers ?? null,
        maxBranches: lic.lease?.maxBranches ?? null,
        licensedProduct: lic.lease?.product ?? null,
      },
      ssoProviders,
    });
  });

  // ── 2a. Uninstall from the first-run wizard (only while setup is NOT completed: nothing to protect yet) ──
  app.post("/api/onprem/setup/uninstall", authRateLimit, async (req, res) => {
    const inst = await licenseClient.ensureInstance();
    if (inst.setupCompletedAt) {
      res.status(403).json({
        code: "SETUP_ALREADY_COMPLETED",
        error: "Setup is already completed. Sign in as an administrator to uninstall from the admin console.",
      });
      return;
    }
    if (req.body?.confirm !== "UNINSTALL") {
      res.status(400).json({ error: 'Type "UNINSTALL" to confirm.' });
      return;
    }
    try {
      const result = await updateManager.requestUninstall({ mode: "purge" });
      res.status(202).json({ ...result });
    } catch (err) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message || "Failed to start uninstall" });
    }
  });

  type SetupData = z.infer<typeof SetupBodySchema>;
  type SetupFinish =
    | { ok: true; userId: number; tenantId: number }
    | { ok: false; status: number; body: Record<string, unknown>; transient: boolean };

  let setupChain: Promise<unknown> = Promise.resolve();
  const withSetupLock = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = setupChain.then(fn, fn);
    setupChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const finishFirstRunSetup = async (
    data: SetupData,
    meta: { ip?: string | null; installationId: string },
  ): Promise<SetupFinish> => {
    const activation = await licenseClient.activate({
      licenseKey: data.licenseKey,
      installerToken: data.installerToken ?? undefined,
      licenseServerUrl: data.licenseServerUrl,
      organizationName: data.organizationName,
    });
    if (!activation.allowed) {
      const transient = isTransientLicenseFailure(activation.code, activation.error);
      return {
        ok: false,
        transient,
        status: transient ? 503 : 403,
        body: {
          code: activation.code,
          error: activation.error,
          licenseBlocked: true,
          retryable: transient,
        },
      };
    }

    const [existingTenants] = await db.query<RowDataPacket[]>(`SELECT id FROM onprem_tenants LIMIT 1`);
    let tenantId: number;
    if (Array.isArray(existingTenants) && existingTenants.length > 0) {
      tenantId = Number(existingTenants[0].id);
    } else {
      const [tRes] = await db.query(
        `INSERT INTO onprem_tenants
           (business_name, gstin, state, state_code, address_line1, phone, email, is_default, active)
         VALUES
           (:businessName, :gstin, :state, :stateCode, :addr1, :phone, :email, 1, 1)`,
        {
          businessName: data.businessName,
          gstin: data.gstin?.trim() || activation.lease.gstin || null,
          state: data.state?.trim() || null,
          stateCode: data.stateCode?.trim() || null,
          addr1: data.addressLine1?.trim() || null,
          phone: data.phone?.trim() || null,
          email: data.businessEmail?.trim() || data.adminEmail.toLowerCase(),
        },
      );
      tenantId = Number((tRes as { insertId: number }).insertId);
    }

    await licenseClient.syncPushedCompanyProfileToTenant(tenantId, { force: false }).catch(() => undefined);

    const passwordHash = await hashLocalPassword(data.adminPassword);
    const adminEmail = data.adminEmail.trim().toLowerCase();
    const adminEmployee = data.adminEmployeeId ? requireEmployeeId(data.adminEmployeeId) : null;
    if (adminEmployee && !adminEmployee.ok) {
      res.status(400).json({ error: adminEmployee.error });
      return;
    }
    const adminEmployeeId = adminEmployee?.ok ? adminEmployee.employeeId : null;
    const [existingUsers] = await db.query<RowDataPacket[]>(
      `SELECT id FROM onprem_users WHERE email = :email LIMIT 1`,
      { email: adminEmail },
    );
    let userId: number;
    if (Array.isArray(existingUsers) && existingUsers[0]?.id) {
      userId = Number(existingUsers[0].id);
    } else {
      const [uRes] = await db.query(
        `INSERT INTO onprem_users
           (email, employee_id, name, role, password_hash, is_local_admin, auth_source, active)
         VALUES
           (:email, :employeeId, :name, 'owner', :passwordHash, 1, 'local', 1)`,
        {
          email: adminEmail,
          employeeId: adminEmployeeId,
          name: data.adminName.trim(),
          passwordHash,
        },
      );
      userId = Number((uRes as { insertId: number }).insertId);
    }

    await db.query(
      `INSERT IGNORE INTO onprem_user_tenants (user_id, tenant_id) VALUES (:userId, :tenantId)`,
      { userId, tenantId },
    );

    await db.query(
      `UPDATE onprem_instance SET organization_name = :orgName, setup_completed_at = CURRENT_TIMESTAMP WHERE id = 1`,
      { orgName: data.organizationName.trim() },
    );

    await writeOnPremAudit(db, {
      tenantId,
      userId,
      actorEmail: adminEmail,
      action: "onprem.setup.completed",
      entityType: "onprem_instance",
      entityId: meta.installationId,
      diff: { product, organizationName: data.organizationName, businessName: data.businessName },
      ip: meta.ip ?? null,
    });

    await clearPendingSetup();
    return { ok: true, userId, tenantId };
  };

  const healPendingSetup = async (): Promise<boolean> =>
    withSetupLock(async () => {
      const inst = await licenseClient.ensureInstance();
      if (inst.setupCompletedAt) {
        await clearPendingSetup();
        return true;
      }
      const pending = await loadPendingSetup<SetupData>(opts.encryptionKey);
      if (!pending) return false;
      const parsed = SetupBodySchema.safeParse(pending);
      if (!parsed.success) {
        await clearPendingSetup();
        return false;
      }
      const result = await finishFirstRunSetup(parsed.data, {
        installationId: inst.installationId,
        ip: null,
      });
      if (result.ok) {
        console.log("[onprem-license] pending setup self-heal completed activation");
        return true;
      }
      if (!result.transient) {
        console.warn("[onprem-license] pending setup self-heal stopped:", result.body.code ?? result.body.error);
        await clearPendingSetup();
      }
      return false;
    });

  let selfHealStarted = false;
  const startSelfHeal = () => {
    if (selfHealStarted) return;
    selfHealStarted = true;
    licenseClient.startLicenseSelfHeal();
    const delays = [5_000, 15_000, 30_000];
    let step = 0;
    const run = () => {
      void healPendingSetup()
        .catch((err) => {
          console.warn("[onprem-license] pending setup self-heal failed:", err instanceof Error ? err.message : err);
        })
        .finally(() => {
          const wait = step < delays.length ? delays[step++] : 60_000;
          const timer = setTimeout(run, wait);
          timer.unref?.();
        });
    };
    const kick = setTimeout(run, 2_000);
    kick.unref?.();
  };

  // ── 2. First-Run Setup & License Activation Wizard ─────────────────────────────────────
  app.post("/api/onprem/setup", authRateLimit, async (req, res) => {
    const inst = await licenseClient.ensureInstance();
    if (inst.setupCompletedAt) {
      res.status(409).json({
        code: "SETUP_ALREADY_COMPLETED",
        error: "This on-premise server has already completed initial setup.",
      });
      return;
    }

    const parsed = SetupBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid setup payload",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
      return;
    }

    const data = parsed.data;
    const finished = await withSetupLock(() =>
      finishFirstRunSetup(data, { ip: req.ip ?? null, installationId: inst.installationId }),
    );
    if (!finished.ok) {
      if (finished.transient) {
        await savePendingSetup(data, opts.encryptionKey).catch((err) => {
          console.warn("[onprem-license] could not persist pending setup for self-heal:", err instanceof Error ? err.message : err);
        });
      }
      res.status(finished.status).json(finished.body);
      return;
    }

    const issued = await issueOnPremSession({
      db,
      licenseClient,
      userId: finished.userId,
      authMethod: "local",
      preferredTenantId: finished.tenantId,
      ip: req.ip ?? null,
      userAgent: req.get("user-agent") ?? null,
    });
    if (!issued.ok) {
      res.status(issued.status).json({ code: issued.code, error: issued.error, licenseBlocked: issued.licenseBlocked });
      return;
    }

    setOnPremSessionCookie(res, issued.token, issued.expiresAt);
    const activeProduct = resolveActiveProduct(issued.license.lease.product);
    res.status(201).json({
      setupCompleted: true,
      user: toFrontendSessionUser(issued.session, {
        product: activeProduct,
        license: {
          status: "active",
          mode: issued.license.mode,
          validUntil: issued.license.lease.validUntil,
          graceRemainingHours: issued.license.graceRemainingHours,
          maxUsers: issued.license.lease.maxUsers,
          maxBranches: issued.license.lease.maxBranches,
          product: issued.license.lease.product,
        },
      }),
    });
  });

  // ── 3. Auth Router (`/api/auth/*`) — Local Login + Mandatory Live JBT License Check ───
  const authRouter = Router();
  const homeVerifyCooldownMs = Math.max(0, Number(process.env.ONPREM_HOME_VERIFY_COOLDOWN_SEC ?? 60)) * 1000;
  let lastLiveMeCheckAt = 0;

  authRouter.get("/me", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }

    const forceVerify = req.query.verify === "1";
    const needsLiveCheck = forceVerify || Date.now() - lastLiveMeCheckAt >= homeVerifyCooldownMs;

    if (needsLiveCheck) {
      const check = await licenseClient.verifyForLogin("login");
      lastLiveMeCheckAt = Date.now();
      if (!check.allowed) {
        const rawToken =
          typeof req.cookies?.[ONPREM_SESSION_COOKIE] === "string" ? req.cookies[ONPREM_SESSION_COOKIE] : null;
        if (rawToken) {
          await db
            .query(`UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = :h`, {
              h: hashSessionToken(rawToken),
            })
            .catch(() => undefined);
        }
        clearOnPremSessionCookie(res);
        res.status(403).json({
          code: check.code,
          error: check.error,
          licenseBlocked: true,
        });
        return;
      }
    }

    const lic = await licenseClient.getStatus();
    const activeProduct = resolveActiveProduct(lic.effectiveProduct ?? lic.lease?.product ?? null);
    res.json({
      user: toFrontendSessionUser(sess, {
        product: activeProduct,
        license: {
          status: lic.status,
          mode: lic.mode,
          validUntil: lic.validUntil,
          graceRemainingHours: lic.graceRemainingHours,
          maxUsers: lic.lease?.maxUsers ?? null,
          maxBranches: lic.lease?.maxBranches ?? null,
          product: lic.lease?.product ?? null,
        },
      }),
    });
  });

  authRouter.post("/login", authRateLimit, async (req, res) => {
    const parsed = LoginBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Employee ID or work email and password are required" });
      return;
    }

    const identifier = loginLookupParams(parsed.data.email);
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, password_hash, active, auth_source, is_local_admin, mfa_enabled, mfa_secret_enc
       FROM onprem_users
       WHERE (:email <> '' AND email = :email)
          OR (:employeeId <> '' AND employee_id = :employeeId)
       LIMIT 1`,
      identifier,
    );
    const userRow = Array.isArray(rows) ? rows[0] : null;
    if (!userRow || Number(userRow.active) !== 1) {
      res.status(401).json({ error: "Invalid Employee ID, work email, or password" });
      return;
    }

    const isLocalAdmin = Number(userRow.is_local_admin ?? 0) === 1;
    const ssoOnly = await getSsoOnlyFlag(db);
    if (ssoOnly && !isLocalAdmin) {
      res.status(403).json({
        code: "SSO_REQUIRED",
        error: "Local password login is disabled. Sign in with your organization SSO (or use an emergency break-glass local admin account).",
      });
      return;
    }

    if (!userRow.password_hash) {
      res.status(403).json({
        code: "SSO_REQUIRED",
        error: "This account signs in via your organization's Single Sign-On (SSO).",
      });
      return;
    }

    const ok = await verifyLocalPassword(parsed.data.password, String(userRow.password_hash));
    if (!ok) {
      res.status(401).json({ error: "Invalid Employee ID, work email, or password" });
      return;
    }

    // Optional TOTP MFA check for break-glass local admin / enrolled local users
    if (Number(userRow.mfa_enabled ?? 0) === 1 && userRow.mfa_secret_enc) {
      const mfaCode = parsed.data.mfaCode?.trim() || "";
      if (!mfaCode) {
        const mfaToken = signOnPremMfaToken(Number(userRow.id), opts.encryptionKey);
        res.status(401).json({
          code: "MFA_REQUIRED",
          mfaRequired: true,
          mfaToken,
          error: "Enter the 6-digit authenticator code to complete sign-in.",
        });
        return;
      }
      const secret = decryptOnPremSecret(String(userRow.mfa_secret_enc), opts.encryptionKey);
      if (!verifyTotp(secret, mfaCode)) {
        res.status(401).json({
          code: "MFA_INVALID",
          mfaRequired: true,
          error: "Invalid authenticator code.",
        });
        return;
      }
    }

    const issued = await issueOnPremSession({
      db,
      licenseClient,
      userId: Number(userRow.id),
      authMethod: "local",
      ip: req.ip ?? null,
      userAgent: req.get("user-agent") ?? null,
    });
    if (!issued.ok) {
      res.status(issued.status).json({
        code: issued.code,
        error: issued.error,
        licenseBlocked: issued.licenseBlocked ?? false,
      });
      return;
    }

    setOnPremSessionCookie(res, issued.token, issued.expiresAt);
    const activeProduct = resolveActiveProduct(issued.license.lease.product);
    res.json({
      user: toFrontendSessionUser(issued.session, {
        product: activeProduct,
        license: {
          status: issued.license.mode === "grace" ? "grace" : "active",
          mode: issued.license.mode,
          validUntil: issued.license.lease.validUntil,
          graceRemainingHours: issued.license.graceRemainingHours,
          maxUsers: issued.license.lease.maxUsers,
          maxBranches: issued.license.lease.maxBranches,
          product: issued.license.lease.product,
        },
      }),
    });
  });

  authRouter.get("/methods", async (_req, res) => {
    const ssoOnly = await getSsoOnlyFlag(db).catch(() => false);
    res.json({
      password: !ssoOnly,
      phoneOtp: false,
      google: false,
      mfa: true,
      sso: true,
      ssoOnly,
    });
  });

  authRouter.post("/mfa/verify", authRateLimit, async (req, res) => {
    const mfaToken = typeof req.body?.mfaToken === "string" ? req.body.mfaToken.trim() : "";
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    if (!mfaToken || !code) {
      res.status(400).json({ error: "mfaToken and 6-digit code are required" });
      return;
    }
    const userId = verifyOnPremMfaToken(mfaToken, opts.encryptionKey);
    if (!userId) {
      res.status(401).json({ error: "Verification session expired. Please sign in again." });
      return;
    }
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, active, mfa_enabled, mfa_secret_enc FROM onprem_users WHERE id = :id LIMIT 1`,
      { id: userId },
    );
    const userRow = Array.isArray(rows) ? rows[0] : null;
    if (!userRow || Number(userRow.active ?? 0) !== 1 || Number(userRow.mfa_enabled ?? 0) !== 1 || !userRow.mfa_secret_enc) {
      res.status(401).json({ error: "Invalid verification request." });
      return;
    }
    const secret = decryptOnPremSecret(String(userRow.mfa_secret_enc), opts.encryptionKey);
    if (!verifyTotp(secret, code)) {
      res.status(401).json({ code: "MFA_INVALID", error: "Invalid authenticator code." });
      return;
    }
    const issued = await issueOnPremSession({
      db,
      licenseClient,
      userId,
      authMethod: "local",
      ip: req.ip ?? null,
      userAgent: req.get("user-agent") ?? null,
    });
    if (!issued.ok) {
      res.status(issued.status).json({
        code: issued.code,
        error: issued.error,
        licenseBlocked: issued.licenseBlocked ?? false,
      });
      return;
    }
    setOnPremSessionCookie(res, issued.token, issued.expiresAt);
    const activeProduct = resolveActiveProduct(issued.license.lease.product);
    res.json({
      user: toFrontendSessionUser(issued.session, {
        product: activeProduct,
        license: {
          status: issued.license.mode === "grace" ? "grace" : "active",
          mode: issued.license.mode,
          validUntil: issued.license.lease.validUntil,
          graceRemainingHours: issued.license.graceRemainingHours,
          maxUsers: issued.license.lease.maxUsers,
          maxBranches: issued.license.lease.maxBranches,
          product: issued.license.lease.product,
        },
      }),
    });
  });

  authRouter.get("/mfa/status", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT mfa_enabled FROM onprem_users WHERE id = :id LIMIT 1`,
      { id: sess.userId },
    );
    const enabled = Array.isArray(rows) ? Number(rows[0]?.mfa_enabled ?? 0) === 1 : false;
    res.json({ mfaEnabled: enabled });
  });

  // TOTP MFA enrollment for local / break-glass admin accounts
  authRouter.post("/mfa/setup", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const secret = generateTotpSecret();
    const enc = encryptOnPremSecret(secret, opts.encryptionKey);
    await db.query(`UPDATE onprem_users SET mfa_secret_enc = :enc WHERE id = :id`, { enc, id: sess.userId });
    res.json({
      secret,
      otpauthUrl: totpOtpauthUrl({
        secret,
        accountName: sess.email,
        issuer: sess.organizationName || "Justxsystems On-Premise",
      }),
    });
  });

  authRouter.post("/mfa/enable", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT mfa_secret_enc FROM onprem_users WHERE id = :id LIMIT 1`,
      { id: sess.userId },
    );
    const enc = Array.isArray(rows) ? rows[0]?.mfa_secret_enc : null;
    if (!enc) {
      res.status(400).json({ error: "Run MFA setup first" });
      return;
    }
    const secret = decryptOnPremSecret(String(enc), opts.encryptionKey);
    if (!verifyTotp(secret, code)) {
      res.status(400).json({ error: "Invalid 6-digit code" });
      return;
    }
    await db.query(`UPDATE onprem_users SET mfa_enabled = 1 WHERE id = :id`, { id: sess.userId });
    res.json({ ok: true, mfaEnabled: true });
  });

  authRouter.post("/mfa/disable", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    await db.query(`UPDATE onprem_users SET mfa_enabled = 0, mfa_secret_enc = NULL WHERE id = :id`, { id: sess.userId });
    await writeOnPremAudit(db, {
      tenantId: sess.activeTenantId,
      userId: sess.userId,
      actorEmail: sess.email,
      action: "onprem.mfa.disabled",
      entityType: "onprem_users",
      entityId: String(sess.userId),
      ip: req.ip ?? null,
    });
    res.json({ ok: true, mfaEnabled: false });
  });

  const { authSsoRouter, adminSsoRouter } = createOnPremSsoRouters({
    db,
    licenseClient,
    fetchImpl: opts.fetchImpl,
    encryptionKey: opts.encryptionKey,
  });
  authRouter.use("/sso", authSsoRouter);

  authRouter.post("/logout", async (req, res) => {
    const rawToken = typeof req.cookies?.[ONPREM_SESSION_COOKIE] === "string" ? req.cookies[ONPREM_SESSION_COOKIE] : null;
    if (rawToken) {
      await db
        .query(`UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = :h`, {
          h: hashSessionToken(rawToken),
        })
        .catch(() => undefined);
    }
    clearOnPremSessionCookie(res);
    res.json({ ok: true });
  });

  authRouter.post("/switch-branch", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }
    const targetId = Number(req.body?.businessProfileId ?? req.body?.tenantId ?? 0);
    if (!targetId || !sess.branches.some((b) => b.id === targetId)) {
      res.status(403).json({ error: "You do not have access to this branch" });
      return;
    }
    await db.query(`UPDATE onprem_sessions SET active_tenant_id = :tenantId WHERE id = :id`, {
      tenantId: targetId,
      id: sess.sessionId,
    });
    const lic = await licenseClient.getStatus();
    const activeProduct = resolveActiveProduct(lic.effectiveProduct ?? lic.lease?.product ?? null);
    const updatedSess = { ...sess, activeTenantId: targetId };
    res.json({
      ok: true,
      businessProfileId: targetId,
      user: toFrontendSessionUser(updatedSess, {
        product: activeProduct,
        license: {
          status: lic.status,
          mode: lic.mode,
          validUntil: lic.validUntil,
          graceRemainingHours: lic.graceRemainingHours,
          maxUsers: lic.lease?.maxUsers ?? null,
          maxBranches: lic.lease?.maxBranches ?? null,
          product: lic.lease?.product ?? null,
        },
      }),
    });
  });

  app.use("/api/auth", authRouter);

  // ── 4. On-Premise IT Admin Router (`/api/onprem/admin/*`) ──────────────────────────────
  const onPremAdminRouter = Router();
  onPremAdminRouter.use(requireOnPremAdmin);

  onPremAdminRouter.get("/license", async (_req, res) => {
    const inst = await licenseClient.ensureInstance();
    const lic = await licenseClient.getStatus();
    const [[uRow], [bRow]] = await Promise.all([
      db.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM onprem_users WHERE active = 1`),
      db.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM onprem_tenants WHERE active = 1`),
    ]);
    const activeProduct = resolveActiveProduct(lic.effectiveProduct ?? lic.lease?.product ?? null);
    res.json({
      installationId: inst.installationId,
      fingerprintPrefix: inst.fingerprintHash.slice(0, 16),
      licenseServerUrl: inst.licenseServerUrl,
      product: activeProduct,
      configuredProduct: product,
      enabledProducts: resolveEnabledProducts(lic.effectiveProduct ?? lic.lease?.product ?? null),
      organizationName: inst.organizationName,
      activeUsers: Number(Array.isArray(uRow) ? uRow[0]?.cnt ?? 0 : 0),
      activeBranches: Number(Array.isArray(bRow) ? bRow[0]?.cnt ?? 0 : 0),
      license: lic,
    });
  });

  onPremAdminRouter.post("/license/refresh", async (req, res) => {
    const forceLogoSync = Boolean(req.body?.forceLogoSync);
    const result = await licenseClient.verifyForLogin("heartbeat", { forceLogoSync });
    if (!result.allowed) {
      res.status(403).json({ code: result.code, error: result.error, licenseBlocked: true });
      return;
    }
    res.json({ ok: true, mode: result.mode, lease: result.lease, graceRemainingHours: result.graceRemainingHours });
  });

  onPremAdminRouter.post("/license/activate", async (req, res) => {
    const licenseKey = typeof req.body?.licenseKey === "string" ? req.body.licenseKey.trim() : "";
    const licenseServerUrl = typeof req.body?.licenseServerUrl === "string" ? req.body.licenseServerUrl.trim() : undefined;
    if (!licenseKey) {
      res.status(400).json({ error: "licenseKey is required" });
      return;
    }
    const result = await licenseClient.activate({ licenseKey, licenseServerUrl });
    if (!result.allowed) {
      const transient = isTransientLicenseFailure(result.code, result.error);
      res.status(transient ? 503 : 403).json({
        code: result.code,
        error: result.error,
        licenseBlocked: true,
        retryable: transient,
      });
      return;
    }
    res.json({ ok: true, lease: result.lease });
  });

  onPremAdminRouter.get("/branches", async (_req, res) => {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, business_name, gstin, pan, state, state_code, address_line1, address_line2, email, phone, logo_url, accent, is_default, active, created_at
       FROM onprem_tenants ORDER BY is_default DESC, id ASC`,
    );
    res.json({
      branches: (Array.isArray(rows) ? rows : []).map((r) => ({
        id: Number(r.id),
        businessName: String(r.business_name),
        gstin: r.gstin ?? null,
        pan: r.pan ?? null,
        state: r.state ?? null,
        stateCode: r.state_code ?? null,
        addressLine1: r.address_line1 ?? null,
        addressLine2: r.address_line2 ?? null,
        email: r.email ?? null,
        phone: r.phone ?? null,
        logoUrl: r.logo_url ? signOnPremFileUrl(String(r.logo_url)) : null,
        accent: r.accent ?? null,
        isDefault: Number(r.is_default ?? 0) === 1,
        active: Number(r.active ?? 1) === 1,
      })),
    });
  });

  onPremAdminRouter.post("/branches", async (req, res) => {
    const parsed = BranchCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid branch data", details: parsed.error.issues.map((i) => i.message) });
      return;
    }
    const lic = await licenseClient.getStatus();
    const maxBranches = lic.lease?.maxBranches ?? 1;
    const [cntRows] = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM onprem_tenants WHERE active = 1`);
    const current = Number(Array.isArray(cntRows) ? cntRows[0]?.cnt ?? 0 : 0);
    if (current >= maxBranches) {
      res.status(403).json({
        code: "BRANCH_LIMIT_EXCEEDED",
        error: `Branch limit reached (${current}/${maxBranches}). Upgrade your JBT license to add more branches.`,
      });
      return;
    }
    const d = parsed.data;
    const [ins] = await db.query(
      `INSERT INTO onprem_tenants
         (business_name, gstin, pan, state, state_code, address_line1, address_line2, email, phone, accent, is_default, active)
       VALUES
         (:name, :gstin, :pan, :state, :stateCode, :a1, :a2, :email, :phone, :accent, :isDefault, 1)`,
      {
        name: d.businessName,
        gstin: d.gstin ?? null,
        pan: d.pan ?? null,
        state: d.state ?? null,
        stateCode: d.stateCode ?? null,
        a1: d.addressLine1 ?? null,
        a2: d.addressLine2 ?? null,
        email: d.email ?? null,
        phone: d.phone ?? null,
        accent: d.accent ?? null,
        isDefault: d.isDefault ? 1 : 0,
      },
    );
    const id = Number((ins as { insertId: number }).insertId);
    const rawLogo = typeof req.body?.logoDataUrl === "string" ? req.body.logoDataUrl.trim() : "";
    let logoUrl: string | null = null;
    if (rawLogo) {
      const saved = await saveOnPremImageDataUrl(id, rawLogo, "company-logo");
      if (saved) {
        await db.query(`UPDATE onprem_tenants SET logo_url = :logoUrl WHERE id = :id`, { id, logoUrl: saved.url });
        logoUrl = signOnPremFileUrl(saved.url);
      }
    }
    res.status(201).json({ id, logoUrl });
  });

  onPremAdminRouter.put("/branches/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid branch id" });
      return;
    }
    const [existingRows] = await db.query<RowDataPacket[]>(
      `SELECT id, is_default, logo_url FROM onprem_tenants WHERE id = :id LIMIT 1`,
      { id },
    );
    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    if (!existing) {
      res.status(404).json({ error: "Branch not found" });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updates: string[] = [];
    const params: Record<string, unknown> = { id };
    const setStr = (col: string, key: string, val: unknown, maxLen = 255) => {
      if (val === undefined) return;
      const clean = val == null ? null : String(val).trim().slice(0, maxLen) || null;
      updates.push(`${col} = :${key}`);
      params[key] = clean;
    };
    if (typeof body.businessName === "string" && body.businessName.trim()) {
      updates.push("business_name = :businessName");
      params.businessName = body.businessName.trim().slice(0, 180);
    }
    setStr("gstin", "gstin", body.gstin, 32);
    setStr("pan", "pan", body.pan, 24);
    setStr("state", "state", body.state, 80);
    setStr("state_code", "stateCode", body.stateCode, 10);
    setStr("address_line1", "a1", body.addressLine1, 255);
    setStr("address_line2", "a2", body.addressLine2, 255);
    setStr("email", "email", body.email, 160);
    setStr("phone", "phone", body.phone, 40);
    setStr("accent", "accent", body.accent, 24);

    let finalLogoUrl: string | null = existing.logo_url ? String(existing.logo_url) : null;
    const isDefault = Number(existing.is_default ?? 0) === 1;
    if (body.clearLogo === true || body.logoDataUrl === null || body.logoDataUrl === "") {
      updates.push("logo_url = NULL");
      finalLogoUrl = null;
      if (isDefault) await licenseClient.markLocalLogoOverride(false);
    } else if (typeof body.logoDataUrl === "string" && body.logoDataUrl.trim().startsWith("data:")) {
      const saved = await saveOnPremImageDataUrl(id, body.logoDataUrl.trim(), "company-logo");
      if (!saved) {
        res.status(400).json({ error: "Logo must be a valid PNG, JPEG, WebP, GIF, SVG, or ICO image under 2 MB" });
        return;
      }
      updates.push("logo_url = :logoUrl");
      params.logoUrl = saved.url;
      finalLogoUrl = saved.url;
      if (isDefault) await licenseClient.markLocalLogoOverride(true);
    }

    if (updates.length > 0) {
      await db.query(`UPDATE onprem_tenants SET ${updates.join(", ")} WHERE id = :id`, params);
      await writeOnPremAudit(db, {
        tenantId: id,
        userId: req.onpremSession!.userId,
        actorEmail: req.onpremSession!.email,
        action: "onprem.branch.updated",
        entityType: "onprem_tenants",
        entityId: String(id),
        diff: { logoUpdated: body.logoDataUrl !== undefined || body.clearLogo === true },
        ip: req.ip ?? null,
      });
    }
    res.json({ ok: true, id, logoUrl: finalLogoUrl ? signOnPremFileUrl(finalLogoUrl) : null });
  });

  onPremAdminRouter.get("/users", async (_req, res) => {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, email, employee_id, name, phone, role, allowed_products, is_local_admin, auth_source, active, last_login_at, created_at
       FROM onprem_users ORDER BY id ASC`,
    );
    const [utRows] = await db.query<RowDataPacket[]>(`SELECT user_id, tenant_id FROM onprem_user_tenants`);
    const map = new Map<number, number[]>();
    for (const ut of Array.isArray(utRows) ? utRows : []) {
      const uid = Number(ut.user_id);
      const list = map.get(uid) ?? [];
      list.push(Number(ut.tenant_id));
      map.set(uid, list);
    }
    res.json({
      users: (Array.isArray(rows) ? rows : []).map((r) => ({
        id: Number(r.id),
        email: String(r.email),
        employeeId: r.employee_id == null ? null : String(r.employee_id),
        name: r.name == null ? null : String(r.name),
        phone: r.phone == null ? null : String(r.phone),
        role: normalizeOnPremRole(r.role),
        allowedProducts: normalizeAllowedProducts(r.allowed_products),
        isLocalAdmin: Number(r.is_local_admin ?? 0) === 1,
        authSource: String(r.auth_source || "local"),
        active: Number(r.active ?? 1) === 1,
        lastLoginAt: r.last_login_at ? String(r.last_login_at) : null,
        tenantIds: map.get(Number(r.id)) ?? [],
      })),
    });
  });

  onPremAdminRouter.post("/users", async (req, res) => {
    const parsed = UserCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid user payload", details: parsed.error.issues.map((i) => i.message) });
      return;
    }
    const lic = await licenseClient.getStatus();
    const maxUsers = lic.lease?.maxUsers ?? 15;
    const [cntRows] = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM onprem_users WHERE active = 1`);
    const current = Number(Array.isArray(cntRows) ? cntRows[0]?.cnt ?? 0 : 0);
    if (current >= maxUsers) {
      res.status(403).json({
        code: "SEAT_LIMIT_EXCEEDED",
        error: `Seat limit reached (${current}/${maxUsers}). Deactivate an existing user or upgrade your JBT license.`,
      });
      return;
    }
    const d = parsed.data;
    const creator = req.onpremSession!;
    if (d.role === "owner" && creator.role !== "owner" && !creator.isLocalAdmin) {
      res.status(403).json({ code: "OWNER_REQUIRED", error: "Only an Owner can create another Owner." });
      return;
    }
    if (d.password) {
      const problem = validateNewPassword(d.password, { email: d.email });
      if (problem) {
        res.status(400).json({ code: "WEAK_PASSWORD", error: problem });
        return;
      }
    }
    const employee = requireEmployeeId(d.employeeId);
    if (!employee.ok) {
      res.status(400).json({ error: employee.error });
      return;
    }
    const passwordHash = d.password ? await hashLocalPassword(d.password) : null;
    const normAllowed = normalizeAllowedProducts(d.allowedProducts);
    try {
      const [ins] = await db.query(
        `INSERT INTO onprem_users (email, employee_id, name, phone, role, allowed_products, password_hash, auth_source, active)
         VALUES (:email, :employeeId, :name, :phone, :role, :allowedProducts, :passwordHash, 'local', 1)`,
        {
          email: d.email.toLowerCase(),
          employeeId: employee.employeeId,
          name: d.name,
          phone: d.phone ?? null,
          role: d.role,
          allowedProducts: normAllowed ? JSON.stringify(normAllowed) : null,
          passwordHash,
        },
      );
      const userId = Number((ins as { insertId: number }).insertId);
      const tids = d.tenantIds && d.tenantIds.length > 0 ? d.tenantIds : [req.onpremSession!.activeTenantId];
      for (const tid of tids) {
        await db.query(`INSERT IGNORE INTO onprem_user_tenants (user_id, tenant_id) VALUES (:userId, :tid)`, {
          userId,
          tid,
        });
      }
      res.status(201).json({ id: userId });
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        res.status(409).json({ error: "A user with this work email or Employee ID already exists" });
        return;
      }
      throw err;
    }
  });

  onPremAdminRouter.patch("/users/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid user id" });
      return;
    }
    const parsed = UserPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid user update", details: parsed.error.issues.map((i) => i.message) });
      return;
    }
    const d = parsed.data;
    const actor = req.onpremSession!;
    const [targetRows] = await db.query<RowDataPacket[]>(
      `SELECT id, email, role, is_local_admin FROM onprem_users WHERE id = :id LIMIT 1`,
      { id },
    );
    const target = Array.isArray(targetRows) ? targetRows[0] : null;
    if (!target) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    // Admins must not be able to take over (or promote into) more powerful accounts.
    const targetIsOwnerLike = String(target.role) === "owner" || Number(target.is_local_admin ?? 0) === 1;
    const actorIsOwner = actor.role === "owner" || actor.isLocalAdmin;
    const mayManage = actorMayManageCredentials(actor, { id, role: target.role, isLocalAdmin: target.is_local_admin });
    const touchesSensitive = d.password !== undefined || d.role !== undefined || d.active !== undefined;
    if (
      !actorIsOwner &&
      ((targetIsOwnerLike && id !== actor.userId) || (!mayManage && touchesSensitive) || d.role === "owner")
    ) {
      res.status(403).json({ code: "OWNER_REQUIRED", error: "Only an Owner can change Owner, Admin or break-glass accounts." });
      return;
    }
    if (d.password) {
      const problem = validateNewPassword(d.password, { email: String(target.email) });
      if (problem) {
        res.status(400).json({ code: "WEAK_PASSWORD", error: problem });
        return;
      }
    }
    const sets: string[] = [];
    const params: Record<string, string | number | null> = { id };
    if (d.name !== undefined) {
      sets.push("name = :name");
      params.name = d.name;
    }
    if (d.phone !== undefined) {
      sets.push("phone = :phone");
      params.phone = d.phone ?? null;
    }
    if (d.role !== undefined) {
      sets.push("role = :role");
      params.role = d.role;
    }
    if (d.allowedProducts !== undefined) {
      const norm = normalizeAllowedProducts(d.allowedProducts);
      sets.push("allowed_products = :allowedProducts");
      params.allowedProducts = norm ? JSON.stringify(norm) : null;
    }
    if (d.active !== undefined) {
      sets.push("active = :active");
      params.active = d.active ? 1 : 0;
    }
    if (d.password) {
      sets.push("password_hash = :passwordHash");
      params.passwordHash = await hashLocalPassword(d.password);
    }
    if (sets.length > 0) {
      await db.query(`UPDATE onprem_users SET ${sets.join(", ")} WHERE id = :id`, params);
    }
    // A changed password must end every session opened with the old one (but not the admin's own current session).
    if (d.password) {
      await db
        .query(
          `UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP
           WHERE user_id = :id AND revoked_at IS NULL AND id <> :keep`,
          { id, keep: id === actor.userId ? actor.sessionId : 0 },
        )
        .catch(() => undefined);
    }
    // Security: disabling a user immediately revokes all their active sessions
    if (d.active === false) {
      await db
        .query(`UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = :id AND revoked_at IS NULL`, {
          id,
        })
        .catch(() => undefined);
      await writeOnPremAudit(db, {
        tenantId: req.onpremSession!.activeTenantId,
        userId: req.onpremSession!.userId,
        actorEmail: req.onpremSession!.email,
        action: "onprem.user.disabled_sessions_revoked",
        entityType: "onprem_users",
        entityId: String(id),
        ip: req.ip ?? null,
      });
    }
    if (d.tenantIds) {
      await db.query(`DELETE FROM onprem_user_tenants WHERE user_id = :id`, { id });
      for (const tid of d.tenantIds) {
        await db.query(`INSERT IGNORE INTO onprem_user_tenants (user_id, tenant_id) VALUES (:id, :tid)`, { id, tid });
      }
    }
    res.json({ ok: true });
  });

  onPremAdminRouter.post("/users/:id/password-reset", createAdminPasswordResetHandler(passwordResetDeps));

  // ── Active Sessions Manager ────────────────────────────────────────────────────────────
  onPremAdminRouter.get("/sessions", async (req, res) => {
    const currentId = req.onpremSession?.sessionId ?? 0;
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT s.id, s.user_id, s.active_tenant_id, s.auth_method, s.license_verified_at,
              s.expires_at, s.ip, s.user_agent, s.created_at,
              u.email, u.name, u.role
       FROM onprem_sessions s
       INNER JOIN onprem_users u ON u.id = s.user_id
       WHERE s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP
       ORDER BY s.id DESC
       LIMIT 200`,
    );
    res.json({
      sessions: (Array.isArray(rows) ? rows : []).map((r) => ({
        id: Number(r.id ?? r.session_id),
        userId: Number(r.user_id),
        email: String(r.email ?? ""),
        name: r.name == null ? null : String(r.name),
        role: normalizeOnPremRole(r.role),
        activeTenantId: Number(r.active_tenant_id),
        authMethod: String(r.auth_method ?? "local"),
        ip: r.ip == null ? null : String(r.ip),
        userAgent: r.user_agent == null ? null : String(r.user_agent),
        createdAt: r.created_at ? String(r.created_at) : null,
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        isCurrent: Number(r.id ?? r.session_id) === currentId,
      })),
    });
  });

  onPremAdminRouter.delete("/sessions/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid session id" });
      return;
    }
    await db.query(`UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE id = :id AND revoked_at IS NULL`, {
      id,
    });
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.session.revoked",
      entityType: "onprem_sessions",
      entityId: String(id),
      ip: req.ip ?? null,
    });
    res.json({ ok: true });
  });

  onPremAdminRouter.post("/sessions/revoke-all", async (req, res) => {
    const keepCurrent = req.body?.keepCurrent !== false;
    const currentId = req.onpremSession!.sessionId;
    if (keepCurrent) {
      await db.query(
        `UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE revoked_at IS NULL AND id <> :currentId`,
        { currentId },
      );
    } else {
      await db.query(`UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE revoked_at IS NULL`);
    }
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.sessions.revoked_all",
      entityType: "onprem_sessions",
      entityId: keepCurrent ? `except:${currentId}` : "all",
      ip: req.ip ?? null,
    });
    res.json({ ok: true, keepCurrent });
  });

  // ── Redacted Support Diagnostics Bundle (zero business data or secrets) ────────────────
  onPremAdminRouter.get("/diagnostics", async (_req, res) => {
    const t0 = Date.now();
    let dbOk = true;
    try {
      await db.query("SELECT 1");
    } catch {
      dbOk = false;
    }
    const dbLatencyMs = Date.now() - t0;

    const [inst, lic, smtpCfg, waCfg] = await Promise.all([
      licenseClient.ensureInstance(),
      licenseClient.getStatus(),
      getOnPremSmtpConfig(db),
      getOnPremWhatsAppConfig(db, opts.encryptionKey),
    ]);

    const safeCount = async (sql: string): Promise<number> => {
      try {
        const [r] = await db.query<RowDataPacket[]>(sql);
        return Number(Array.isArray(r) ? r[0]?.cnt ?? 0 : 0);
      } catch {
        return 0;
      }
    };

    const [migrationsApplied, activeUsers, activeBranches, activeSessions, enabledSsoProviders] = await Promise.all([
      safeCount(`SELECT COUNT(*) AS cnt FROM schema_migrations`),
      safeCount(`SELECT COUNT(*) AS cnt FROM onprem_users WHERE active = 1`),
      safeCount(`SELECT COUNT(*) AS cnt FROM onprem_tenants WHERE active = 1`),
      safeCount(`SELECT COUNT(*) AS cnt FROM onprem_sessions WHERE revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP`),
      safeCount(`SELECT COUNT(*) AS cnt FROM onprem_sso_providers WHERE enabled = 1`),
    ]);

    const activeProduct = resolveActiveProduct(lic.effectiveProduct ?? lic.lease?.product ?? null);
    res.json({
      generatedAt: new Date().toISOString(),
      service: "justx-onprem-api",
      appVersion: lic.currentAppVersion,
      latestAppVersion: lic.latestAppVersion,
      updateAvailable: lic.updateAvailable,
      releaseNotesUrl: lic.releaseNotesUrl,
      runtime: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        uptimeSec: Math.floor(process.uptime()),
      },
      product: activeProduct,
      configuredProduct: product,
      enabledProducts: resolveEnabledProducts(lic.effectiveProduct ?? lic.lease?.product ?? null),
      database: {
        status: dbOk ? "ok" : "error",
        latencyMs: dbLatencyMs,
        migrationsApplied,
      },
      license: {
        installationId: inst.installationId,
        fingerprintPrefix: inst.fingerprintHash.slice(0, 12),
        activated: lic.activated,
        status: lic.status,
        mode: lic.mode,
        licensedProduct: lic.lease?.product ?? null,
        validUntil: lic.validUntil,
        graceRemainingHours: lic.graceRemainingHours,
        lastOnlineVerifiedAt: lic.lastOnlineVerifiedAt,
        lastErrorCode: lic.lastErrorCode,
        maxUsers: lic.lease?.maxUsers ?? null,
        maxBranches: lic.lease?.maxBranches ?? null,
      },
      counts: {
        activeUsers,
        activeBranches,
        activeSessions,
        enabledSsoProviders,
      },
      comms: {
        smtpDirectConfigured: Boolean(smtpCfg.host),
        smtpWebhookConfigured: Boolean(smtpCfg.webhookUrl),
        whatsappCloudConfigured: Boolean(waCfg.phoneNumberId && waCfg.accessToken),
        whatsappWebhookConfigured: Boolean(waCfg.webhookUrl),
      },
    });
  });

  onPremAdminRouter.get("/smtp", async (_req, res) => {
    const cfg = await getOnPremSmtpConfig(db);
    res.json({
      smtp: {
        host: cfg.host ?? "",
        port: cfg.port ?? 587,
        secure: Boolean(cfg.secure),
        username: cfg.username ?? "",
        hasPassword: Boolean(cfg.password),
        fromEmail: cfg.fromEmail ?? "",
        fromName: cfg.fromName ?? "",
        webhookUrl: cfg.webhookUrl ?? "",
        hasWebhookSecret: Boolean(cfg.webhookSecret),
      },
    });
  });

  onPremAdminRouter.put("/smtp", async (req, res) => {
    const existing = await getOnPremSmtpConfig(db);
    const body = (req.body ?? {}) as Record<string, unknown>;
    await saveOnPremSmtpConfig(db, {
      host: typeof body.host === "string" ? body.host.trim() : existing.host,
      port: typeof body.port === "number" ? body.port : existing.port,
      secure: typeof body.secure === "boolean" ? body.secure : existing.secure,
      username: typeof body.username === "string" ? body.username.trim() : existing.username,
      password: typeof body.password === "string" && body.password ? body.password : existing.password,
      fromEmail: typeof body.fromEmail === "string" ? body.fromEmail.trim() : existing.fromEmail,
      fromName: typeof body.fromName === "string" ? body.fromName.trim() : existing.fromName,
      webhookUrl: typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : existing.webhookUrl,
      webhookSecret:
        typeof body.webhookSecret === "string" && body.webhookSecret ? body.webhookSecret : existing.webhookSecret,
    });
    res.json({ ok: true });
  });

  onPremAdminRouter.post("/smtp/test", async (req, res) => {
    const sess = req.onpremSession!;
    const to = typeof req.body?.to === "string" && req.body.to.trim() ? req.body.to.trim() : sess.email;
    const result = await sendOnPremEmail(db, sess.activeTenantId, {
      entityType: "onprem_smtp_test",
      entityId: "1",
      to,
      subject: `[${sess.organizationName || "Justxsystems On-Premise"}] SMTP Test Email`,
      body: `This is a test email sent from your Justxsystems On-Premise ERP server at ${new Date().toISOString()}.`,
      kind: "smtp_test",
    });
    if (!result.delivered) {
      res.status(400).json({ ok: false, via: result.via, error: result.error || result.hint || "Email was not delivered" });
      return;
    }
    res.json({ ok: true, via: result.via, to });
  });

  onPremAdminRouter.get("/whatsapp", async (_req, res) => {
    const cfg = await getOnPremWhatsAppConfig(db, opts.encryptionKey);
    res.json({
      whatsapp: {
        phoneNumberId: cfg.phoneNumberId ?? "",
        hasAccessToken: Boolean(cfg.accessToken),
        apiVersion: cfg.apiVersion ?? "v21.0",
        defaultCountryCode: cfg.defaultCountryCode ?? "91",
        webhookUrl: cfg.webhookUrl ?? "",
        hasWebhookSecret: Boolean(cfg.webhookSecret),
      },
    });
  });

  onPremAdminRouter.put("/whatsapp", async (req, res) => {
    const existing = await getOnPremWhatsAppConfig(db, opts.encryptionKey);
    const body = (req.body ?? {}) as Record<string, unknown>;
    await saveOnPremWhatsAppConfig(
      db,
      {
        phoneNumberId: typeof body.phoneNumberId === "string" ? body.phoneNumberId.trim() : existing.phoneNumberId,
        accessToken: typeof body.accessToken === "string" && body.accessToken ? body.accessToken.trim() : existing.accessToken,
        apiVersion: typeof body.apiVersion === "string" && body.apiVersion.trim() ? body.apiVersion.trim() : existing.apiVersion,
        defaultCountryCode:
          typeof body.defaultCountryCode === "string" && body.defaultCountryCode.trim()
            ? body.defaultCountryCode.trim()
            : existing.defaultCountryCode,
        webhookUrl: typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : existing.webhookUrl,
        webhookSecret:
          typeof body.webhookSecret === "string" && body.webhookSecret ? body.webhookSecret : existing.webhookSecret,
      },
      opts.encryptionKey,
    );
    res.json({ ok: true });
  });

  onPremAdminRouter.post("/whatsapp/test", async (req, res) => {
    const sess = req.onpremSession!;
    const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
    if (!phone) {
      res.status(400).json({ error: "phone is required" });
      return;
    }
    const result = await sendOnPremWhatsApp(
      db,
      {
        phones: [phone],
        message: `Test message from ${sess.organizationName || "Justxsystems On-Premise ERP"} (${new Date().toISOString()}).`,
        kind: "whatsapp_test",
      },
      { fetchImpl: opts.fetchImpl, encryptionKey: opts.encryptionKey },
    );
    if (!result.delivered) {
      res.status(400).json({
        ok: false,
        via: result.via,
        error: result.errors[0]?.error || result.hint || "WhatsApp test failed",
      });
      return;
    }
    res.json({ ok: true, via: result.via, sent: result.sent });
  });

  onPremAdminRouter.get("/audit", async (req, res) => {
    const limit = Math.max(1, Math.min(200, Number(req.query.limit ?? 50)));
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, tenant_id, user_id, actor_email, action, entity_type, entity_id, ip, created_at
       FROM onprem_audit_log ORDER BY id DESC LIMIT ${limit}`,
    );
    res.json({ entries: Array.isArray(rows) ? rows : [] });
  });

  // ── Host package manager (install / disable / uninstall any entitled tool) ─────────────
  async function loadEntitledToolIdsForAdmin(): Promise<string[]> {
    const lic = await licenseClient.getStatus();
    const enabledProducts = resolveEnabledProducts(lic.effectiveProduct ?? lic.lease?.product ?? null);
    const leaseFeatures =
      lic.lease && typeof lic.lease === "object" && "features" in lic.lease
        ? ((lic.lease as { features?: Record<string, boolean> }).features ?? null)
        : null;
    const leaseToolIds =
      lic.lease && Array.isArray((lic.lease as { licensedToolIds?: string[] }).licensedToolIds)
        ? (lic.lease as { licensedToolIds: string[] }).licensedToolIds
        : null;
    return leaseToolIds && leaseToolIds.length > 0
      ? [...new Set(leaseToolIds.map(String))].filter((id) => id !== "erp-quotation")
      : expandOnPremLicensedToolIds(enabledProducts, { features: leaseFeatures });
  }

  onPremAdminRouter.get("/packages", async (_req, res) => {
    const entitled = await loadEntitledToolIdsForAdmin();
    await syncHostPackagesFromEntitlements(db, entitled);
    const hostPackages = await listHostPackages(db);
    res.json({
      packages: buildHostPackageLibrary({ licensedToolIds: entitled, hostPackages }),
      entitledToolIds: entitled,
      runnableToolIds: resolveRunnableToolIds(entitled, hostPackages),
    });
  });

  onPremAdminRouter.post("/packages/:toolId/install", async (req, res) => {
    const toolId = String(req.params.toolId || "").trim();
    const entitled = new Set(await loadEntitledToolIdsForAdmin());
    if (!entitled.has(toolId)) {
      res.status(403).json({ error: "Tool is not entitled on this Host lease" });
      return;
    }
    const row = await installHostPackage(db, toolId);
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "package.install",
      entityType: "tool_package",
      entityId: toolId,
      ip: req.ip ?? null,
    }).catch(() => undefined);
    res.json({ ok: true, package: row });
  });

  onPremAdminRouter.post("/packages/:toolId/disable", async (req, res) => {
    const toolId = String(req.params.toolId || "").trim();
    const row = await disableHostPackage(db, toolId);
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "package.disable",
      entityType: "tool_package",
      entityId: toolId,
      ip: req.ip ?? null,
    }).catch(() => undefined);
    res.json({ ok: true, package: row });
  });

  onPremAdminRouter.post("/packages/:toolId/uninstall", async (req, res) => {
    const toolId = String(req.params.toolId || "").trim();
    const row = await uninstallHostPackage(db, toolId);
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "package.uninstall",
      entityType: "tool_package",
      entityId: toolId,
      ip: req.ip ?? null,
    }).catch(() => undefined);
    res.json({ ok: true, package: row });
  });

  // ── 4b. Automated Docker Updates & Daily Force-Restart Orchestration ───────────────────
  app.get("/api/onprem/updates/status", async (req, res) => {
    if (!req.onpremSession) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const status = await updateManager.getStatus();
    const s = req.onpremSession;
    res.json({
      ...status,
      canManage: s.role === "owner" || s.role === "admin" || s.isLocalAdmin,
    });
  });

  onPremAdminRouter.get("/updates", async (_req, res) => {
    const [status, history] = await Promise.all([updateManager.getStatus(), updateManager.listHistory(25)]);
    res.json({ status, history });
  });

  onPremAdminRouter.post("/updates/check", async (req, res) => {
    const status = await updateManager.checkForUpdates();
    const history = await updateManager.listHistory(25);
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.updates.checked",
      entityType: "onprem_update_state",
      entityId: "1",
      diff: { updateAvailable: status.updateAvailable, latest: status.latest?.version ?? null },
      ip: req.ip ?? null,
    });
    res.json({ ok: true, status, history });
  });

  const UpdatePolicyPatchSchema = z.object({
    autoCheckEnabled: z.boolean().optional(),
    checkIntervalMinutes: z.coerce.number().int().min(5).max(1440).optional(),
    autoForceDailyEnabled: z.boolean().optional(),
    dailyForceTime: z
      .string()
      .trim()
      .regex(/^([01]?\d|2[0-3]):([0-5]\d)$/, "Use 24-hour HH:MM format (e.g. 23:00)")
      .optional(),
    timezone: z.string().trim().min(2).max(64).optional(),
    countdownMinutes: z.coerce.number().int().min(1).max(30).optional(),
    allowAdminPostponeMinutes: z.coerce.number().int().min(15).max(240).optional(),
    autoBackupBeforeUpdate: z.boolean().optional(),
  });

  onPremAdminRouter.put("/updates/policy", async (req, res) => {
    const parsed = UpdatePolicyPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      return;
    }
    const policy = await updateManager.updatePolicy(parsed.data);
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.updates.policy_updated",
      entityType: "onprem_update_state",
      entityId: "1",
      diff: policy as unknown as Record<string, unknown>,
      ip: req.ip ?? null,
    });
    res.json({ ok: true, policy, status: await updateManager.getStatus() });
  });

  const TriggerUpdateSchema = z.object({
    mode: z.enum(["countdown", "immediate"]).default("countdown"),
    countdownMinutes: z.coerce.number().int().min(1).max(30).optional(),
  });

  onPremAdminRouter.post("/updates/apply", async (req, res) => {
    const parsed = TriggerUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid update trigger payload" });
      return;
    }
    try {
      const status = await updateManager.triggerUpdate({
        mode: parsed.data.mode,
        countdownMinutes: parsed.data.countdownMinutes,
        actorEmail: req.onpremSession!.email,
        triggerType: parsed.data.mode === "countdown" ? "admin_scheduled" : "manual",
      });
      await writeOnPremAudit(db, {
        tenantId: req.onpremSession!.activeTenantId,
        userId: req.onpremSession!.userId,
        actorEmail: req.onpremSession!.email,
        action: parsed.data.mode === "immediate" ? "onprem.updates.apply_immediate" : "onprem.updates.countdown_started",
        entityType: "onprem_update_state",
        entityId: "1",
        diff: { mode: parsed.data.mode, target: status.latest?.version ?? null },
        ip: req.ip ?? null,
      });
      res.json({ ok: true, status });
    } catch (err) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message || "Failed to start update" });
    }
  });

  onPremAdminRouter.post("/updates/postpone", async (req, res) => {
    const minutes = req.body?.minutes == null ? undefined : Number(req.body.minutes);
    const status = await updateManager.postponeCountdown({
      minutes: Number.isFinite(minutes) ? minutes : undefined,
      actorEmail: req.onpremSession!.email,
    });
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.updates.postponed",
      entityType: "onprem_update_state",
      entityId: "1",
      diff: { postponedUntil: status.postponedUntil },
      ip: req.ip ?? null,
    });
    res.json({ ok: true, status });
  });

  onPremAdminRouter.post("/updates/cancel", async (req, res) => {
    const status = await updateManager.cancelCountdown();
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.updates.countdown_cancelled",
      entityType: "onprem_update_state",
      entityId: "1",
      ip: req.ip ?? null,
    });
    res.json({ ok: true, status });
  });

  onPremAdminRouter.post("/updates/agent/restart", async (req, res) => {
    const requestRestart = req.body?.restart !== false;
    const result = await updateManager.reconnectOrRestartUpdater({ requestRestart });
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.updates.agent_restart",
      entityType: "onprem_update_state",
      entityId: "1",
      diff: { restarted: result.restarted, reachable: result.reachable, hostActionRequired: result.hostActionRequired },
      ip: req.ip ?? null,
    });
    res.json({ ok: result.reachable, ...result });
  });

  /** Full uninstall from the admin console (DB backup is kept in the install folder's `backups/`). */
  onPremAdminRouter.post("/uninstall", async (req, res) => {
    if (req.body?.confirm !== "UNINSTALL") {
      res.status(400).json({ error: 'Type "UNINSTALL" to confirm.' });
      return;
    }
    const mode = req.body?.mode === "keep-data" ? "keep-data" : "purge";
    await writeOnPremAudit(db, {
      tenantId: req.onpremSession!.activeTenantId,
      userId: req.onpremSession!.userId,
      actorEmail: req.onpremSession!.email,
      action: "onprem.uninstall.requested",
      entityType: "onprem_instance",
      entityId: "1",
      diff: { mode },
      ip: req.ip ?? null,
    }).catch(() => undefined);
    try {
      const result = await updateManager.requestUninstall({ mode });
      res.status(202).json({ mode, ...result });
    } catch (err) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message || "Failed to start uninstall" });
    }
  });

  // ── Tenant data migration (SaaS ↔ On-Prem portable archive) ─────────────────
  const assertBranchAccess = (sess: { branches: Array<{ id: number }>; activeTenantId: number }, tenantId: number) => {
    if (!Number.isInteger(tenantId) || tenantId <= 0) {
      throw Object.assign(new Error("tenantId must be a positive integer"), { status: 400 });
    }
    if (!sess.branches.some((b) => b.id === tenantId)) {
      throw Object.assign(new Error("Branch tenant is outside your session access"), {
        status: 403,
        code: "BRANCH_FORBIDDEN",
      });
    }
  };

  const gateOnPremForceSchema = (forceSchema: boolean) => {
    if (forceSchema && process.env.ONPREM_ALLOW_FORCE_SCHEMA !== "1") {
      throw Object.assign(
        new Error("forceSchema requires ONPREM_ALLOW_FORCE_SCHEMA=1 on this appliance"),
        { status: 403, code: "FORCE_SCHEMA_FORBIDDEN" },
      );
    }
  };

  const migrationMutationLimit = rateLimit({
    name: "onprem-tenant-migration",
    windowMs: 60 * 60_000,
    max: 30,
  });

  onPremAdminRouter.get("/migration/preflight", async (req, res) => {
    try {
      const sess = req.onpremSession!;
      const tenantId = Number(req.query.tenantId ?? sess.activeTenantId);
      assertBranchAccess(sess, tenantId);
      const scopeRaw = String(req.query.scope ?? "suite").toLowerCase();
      const scope: OnPremProduct =
        scopeRaw === "ims" || scopeRaw === "bos" || scopeRaw === "suite" ? scopeRaw : "suite";
      const preflight = await preflightTenantMigration(db, { tenantId, scope });
      res.json({
        direction: "onprem",
        note: "One-shot portable cutover/clone — not live Hybrid sync. formatVersion 2 packs referenced /api/files blobs.",
        preflight,
        limits: { maxSyncRows: 250_000, minPassphrase: MIGRATION_MIN_PASSPHRASE, asyncRecommendedRows: 10_000 },
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Preflight failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  onPremAdminRouter.get("/migration/audit/export", async (req, res) => {
    try {
      const sess = req.onpremSession!;
      const tenantId = Number(req.query.tenantId ?? sess.activeTenantId);
      assertBranchAccess(sess, tenantId);
      const csv = await exportMigrationAuditCsv(db, { tenantId, limit: 500 });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="migration-audit-${tenantId}.csv"`);
      res.send(csv);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Audit export failed" });
    }
  });

  onPremAdminRouter.post("/migration/export", migrationMutationLimit, async (req, res) => {
    try {
      const sess = req.onpremSession!;
      const tenantId = Number(req.body?.tenantId ?? sess.activeTenantId);
      assertBranchAccess(sess, tenantId);
      const scopeRaw = String(req.body?.scope ?? "suite").toLowerCase();
      const scope: OnPremProduct =
        scopeRaw === "ims" || scopeRaw === "bos" || scopeRaw === "suite" ? scopeRaw : "suite";
      const passphrase = String(req.body?.passphrase ?? "");
      if (passphrase.length < MIGRATION_MIN_PASSPHRASE) {
        res.status(400).json({
          error: `Passphrase must be at least ${MIGRATION_MIN_PASSPHRASE} characters`,
        });
        return;
      }
      const bundle = await exportTenantBundle(db, { tenantId, scope, deployment: "onprem" });
      const encrypted = encryptMigrationBundle(bundle, passphrase);
      await writeOnPremAudit(db, {
        tenantId,
        userId: sess.userId,
        actorEmail: sess.email,
        action: "tenant_migration.export",
        entityType: "onprem_tenant",
        entityId: String(tenantId),
        diff: {
          scope,
          tables: bundle.tables.length,
          files: bundle.files?.length ?? 0,
          formatVersion: bundle.formatVersion,
          bytes: encrypted.length,
          schemaFingerprint: bundle.schemaFingerprint ?? null,
        },
        ip: req.ip ?? null,
      }).catch(() => undefined);
      const filename = `jbt-tenant-${tenantId}-${scope}-${new Date().toISOString().slice(0, 10)}.jbt-tenant.enc`;
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("X-JBT-Migration-Sha256", bundle.sha256);
      res.setHeader("X-JBT-Migration-Schema", bundle.schemaFingerprint ?? "");
      res.send(encrypted);
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Export failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  onPremAdminRouter.post("/migration/inspect", async (req, res) => {
    try {
      const passphrase = String(req.body?.passphrase ?? "");
      const archiveBase64 = String(req.body?.archiveBase64 ?? "");
      if (passphrase.length < MIGRATION_MIN_PASSPHRASE || archiveBase64.length < 16) {
        res.status(400).json({
          error: `passphrase (≥${MIGRATION_MIN_PASSPHRASE}) and archiveBase64 are required`,
        });
        return;
      }
      const cleaned = archiveBase64.replace(/^data:.*?;base64,/, "").replace(/\s+/g, "");
      const bundle = decryptMigrationBundle(Buffer.from(cleaned, "base64"), passphrase);
      res.json({ summary: summarizeMigrationBundle(bundle) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Inspect failed" });
    }
  });

  onPremAdminRouter.post("/migration/import", migrationMutationLimit, async (req, res) => {
    try {
      const sess = req.onpremSession!;
      const passphrase = String(req.body?.passphrase ?? "");
      const archiveBase64 = String(req.body?.archiveBase64 ?? "");
      const dryRun = req.body?.dryRun !== false;
      const replaceExisting = Boolean(req.body?.replaceExisting);
      const forceSchema = Boolean(req.body?.forceSchema);
      gateOnPremForceSchema(forceSchema);
      const targetTenantId = Number(req.body?.targetTenantId ?? sess.activeTenantId);
      assertBranchAccess(sess, targetTenantId);
      if (passphrase.length < MIGRATION_MIN_PASSPHRASE || archiveBase64.length < 16) {
        res.status(400).json({
          error: `passphrase (≥${MIGRATION_MIN_PASSPHRASE}) and archiveBase64 are required`,
        });
        return;
      }
      const cleaned = archiveBase64.replace(/^data:.*?;base64,/, "").replace(/\s+/g, "");
      const bundle = decryptMigrationBundle(Buffer.from(cleaned, "base64"), passphrase);
      const result = await importTenantBundle(db, bundle, {
        targetTenantId,
        dryRun,
        replaceExisting,
        forceSchema,
        deployment: "onprem",
      });
      let health = null;
      if (!dryRun) {
        health = await healthCheckFromBundle(db, bundle, targetTenantId, result);
        await writeOnPremAudit(db, {
          tenantId: targetTenantId,
          userId: sess.userId,
          actorEmail: sess.email,
          action: "tenant_migration.import",
          entityType: "onprem_tenant",
          entityId: String(targetTenantId),
          diff: {
            scope: result.scope,
            sourceTenantId: result.sourceTenantId,
            tablesImported: result.tablesImported,
            filesImported: result.filesImported ?? 0,
            totalRows: result.totalRows,
            replaceExisting,
            schemaMismatch: result.schemaMismatch ?? false,
            healthOk: health.ok,
          },
          ip: req.ip ?? null,
        }).catch(() => undefined);
      }
      res.json({
        result,
        health,
        note: dryRun
          ? "Dry-run only — no rows written. Re-submit with dryRun:false to apply."
          : "Import applied. Review health report for this On-Premise branch tenant.",
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Import failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  onPremAdminRouter.post("/migration/health", async (req, res) => {
    try {
      const sess = req.onpremSession!;
      const tenantId = Number(req.body?.tenantId ?? sess.activeTenantId);
      assertBranchAccess(sess, tenantId);
      const scopeRaw = String(req.body?.scope ?? "suite").toLowerCase();
      const scope: OnPremProduct =
        scopeRaw === "ims" || scopeRaw === "bos" || scopeRaw === "suite" ? scopeRaw : "suite";
      const health = await runMigrationHealthCheck(db, {
        tenantId,
        scope,
        expectedCounts:
          req.body?.expectedCounts && typeof req.body.expectedCounts === "object"
            ? req.body.expectedCounts
            : undefined,
        expectedSchemaFingerprint:
          typeof req.body?.schemaFingerprint === "string" ? req.body.schemaFingerprint : null,
      });
      res.json({ health });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Health check failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  onPremAdminRouter.post("/migration/jobs/export", migrationMutationLimit, async (req, res) => {
    try {
      const sess = req.onpremSession!;
      const tenantId = Number(req.body?.tenantId ?? sess.activeTenantId);
      assertBranchAccess(sess, tenantId);
      const scopeRaw = String(req.body?.scope ?? "suite").toLowerCase();
      const scope: OnPremProduct =
        scopeRaw === "ims" || scopeRaw === "bos" || scopeRaw === "suite" ? scopeRaw : "suite";
      const passphrase = String(req.body?.passphrase ?? "");
      if (passphrase.length < MIGRATION_MIN_PASSPHRASE) {
        res.status(400).json({ error: `Passphrase must be at least ${MIGRATION_MIN_PASSPHRASE} characters` });
        return;
      }
      const { publicId } = await enqueueMigrationJob(db, {
        organizationId: 0,
        tenantId,
        actorUserId: sess.userId,
        direction: "export",
        scope,
        passphrase,
        deployment: "onprem",
      });
      void (async () => {
        const [rows] = await db.query<RowDataPacket[]>(
          `SELECT id FROM tenant_migration_jobs WHERE public_id = :id AND status = 'queued' LIMIT 1`,
          { id: publicId },
        );
        const id = Array.isArray(rows) ? rows[0]?.id : null;
        if (id) await runMigrationJobById(db, Number(id), `onprem-${process.pid}`);
      })();
      res.status(202).json({
        jobId: publicId,
        status: "queued",
        pollUrl: `/api/onprem/admin/migration/jobs/${publicId}`,
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Failed to enqueue export",
        code: (err as { code?: string }).code,
        jobId: (err as { jobId?: string }).jobId,
      });
    }
  });

  onPremAdminRouter.get("/migration/jobs/:jobId", async (req, res) => {
    try {
      const snap = await getMigrationJobSnapshot(db, String(req.params.jobId), {
        downloadPathPrefix: "/api/onprem/admin/migration/jobs",
      });
      if (!snap) {
        res.status(404).json({ error: "Job not found" });
        return;
      }
      res.json({ ok: true, job: snap });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Job lookup failed" });
    }
  });

  onPremAdminRouter.get("/migration/jobs/:jobId/download", async (req, res) => {
    try {
      const buf = await readMigrationJobArtifact(db, String(req.params.jobId));
      if (!buf) {
        res.status(404).json({ error: "Artifact not ready" });
        return;
      }
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="jbt-tenant-job-${req.params.jobId}.jbt-tenant.enc"`,
      );
      res.send(buf);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Download failed" });
    }
  });

  onPremAdminRouter.post(
    "/migration/import-binary",
    migrationMutationLimit,
    express.raw({ type: ["application/octet-stream", "application/x-jbt-tenant"], limit: "80mb" }),
    async (req, res) => {
      try {
        const sess = req.onpremSession!;
        const passphrase = String(req.headers["x-jbt-migration-passphrase"] ?? "");
        const dryRun = String(req.headers["x-jbt-migration-dry-run"] ?? "true").toLowerCase() !== "false";
        const replaceExisting = ["1", "true", "yes"].includes(
          String(req.headers["x-jbt-migration-replace"] ?? "").toLowerCase(),
        );
        const forceSchema = ["1", "true", "yes"].includes(
          String(req.headers["x-jbt-migration-force-schema"] ?? "").toLowerCase(),
        );
        gateOnPremForceSchema(forceSchema);
        const targetTenantId = Number(
          req.headers["x-jbt-migration-target-tenant"] ?? sess.activeTenantId,
        );
        assertBranchAccess(sess, targetTenantId);
        if (passphrase.length < MIGRATION_MIN_PASSPHRASE) {
          res.status(400).json({
            error: `Passphrase header must be at least ${MIGRATION_MIN_PASSPHRASE} characters`,
          });
          return;
        }
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
        if (body.length < 48) {
          res.status(400).json({ error: "Archive body is empty or invalid" });
          return;
        }
        const bundle = decryptMigrationBundle(body, passphrase);
        const result = await importTenantBundle(db, bundle, {
          targetTenantId,
          dryRun,
          replaceExisting,
          forceSchema,
          deployment: "onprem",
        });
        let health = null;
        if (!dryRun) {
          health = await healthCheckFromBundle(db, bundle, targetTenantId, result);
          await writeOnPremAudit(db, {
            tenantId: targetTenantId,
            userId: sess.userId,
            actorEmail: sess.email,
            action: "tenant_migration.import",
            entityType: "onprem_tenant",
            entityId: String(targetTenantId),
            diff: {
              scope: result.scope,
              sourceTenantId: result.sourceTenantId,
              tablesImported: result.tablesImported,
              filesImported: result.filesImported ?? 0,
              totalRows: result.totalRows,
              replaceExisting,
              schemaMismatch: result.schemaMismatch ?? false,
              transport: "binary",
              healthOk: health.ok,
            },
            ip: req.ip ?? null,
          }).catch(() => undefined);
        }
        res.json({
          result,
          health,
          note: dryRun
            ? "Dry-run only — no rows written. Re-submit with X-JBT-Migration-Dry-Run: false to apply."
            : "Import applied. Review health report for this On-Premise branch tenant.",
        });
      } catch (err) {
        const status = Number((err as { status?: number }).status) || 400;
        res.status(status).json({
          error: err instanceof Error ? err.message : "Import failed",
          code: (err as { code?: string }).code,
        });
      }
    },
  );

  // Per-tool packs (Quotation V1 first) — same handlers as SaaS, scoped via On-Prem session context.
  onPremAdminRouter.use(
    "/migration/tools",
    (req, res, next) => {
      const sess = req.onpremSession;
      if (!sess) {
        res.status(401).json({ error: "Not signed in" });
        return;
      }
      const role =
        sess.role === "owner" || sess.role === "admin" || sess.role === "staff" || sess.role === "viewer"
          ? sess.role
          : "staff";
      runWithContext(
        {
          userId: sess.userId,
          organizationId: sess.branches[0]?.organizationId ?? 1,
          businessProfileId: sess.activeTenantId,
          role,
          sessionId: sess.sessionId,
          isPlatformAdmin: Boolean(sess.isLocalAdmin),
        },
        () => next(),
      );
    },
    createToolMigrationRouter({ db, surface: "onprem" }),
  );

  onPremAdminRouter.use("/sso", adminSsoRouter);
  app.use("/api/onprem/admin", onPremAdminRouter);

  // ── 5. Frontend Compatibility Shims (`/api/config`, `/api/profile`, `/api/notifications`, `/api/files`, `/api/parties`) ──
  const loadOnPremCompanyBrand = async (tenantId?: number | null) => {
    try {
      const [rows] = tenantId
        ? await db.query<RowDataPacket[]>(
            `SELECT id, business_name, logo_url FROM onprem_tenants WHERE id = :id LIMIT 1`,
            { id: tenantId },
          )
        : await db.query<RowDataPacket[]>(
            `SELECT id, business_name, logo_url FROM onprem_tenants WHERE active = 1 ORDER BY is_default DESC, id ASC LIMIT 1`,
          );
      const r = Array.isArray(rows) ? rows[0] : null;
      return {
        tenantId: r?.id == null ? null : Number(r.id),
        businessName: r?.business_name ? String(r.business_name) : null,
        companyLogo: r?.logo_url ? signOnPremFileUrl(String(r.logo_url)) : null,
      };
    } catch {
      return { tenantId: null, businessName: null, companyLogo: null };
    }
  };

  const readOnPremUiPrefs = async (
    tenantId?: number | null,
  ): Promise<{
    pageLayout: PageLayoutSettings;
    navLauncher: NavLauncherSettings;
    clockDisplay: ClockDisplaySettings;
  }> => {
    try {
      const [rows] = await db.query<RowDataPacket[]>(`SELECT branding_json FROM onprem_instance WHERE id = 1 LIMIT 1`);
      const raw = Array.isArray(rows) ? rows[0]?.branding_json : null;
      const root =
        raw && typeof raw === "string"
          ? (JSON.parse(raw) as Record<string, unknown>)
          : raw && typeof raw === "object"
            ? (raw as Record<string, unknown>)
            : {};
      const byTenant = (root.uiPrefsByTenant && typeof root.uiPrefsByTenant === "object"
        ? root.uiPrefsByTenant
        : {}) as Record<string, Record<string, unknown> | undefined>;
      const fallback = (root.uiPrefs && typeof root.uiPrefs === "object" ? root.uiPrefs : {}) as Record<string, unknown>;
      const entry = (tenantId != null ? byTenant[String(tenantId)] : undefined) ?? fallback;
      return {
        pageLayout: normalizePageLayoutSettings(entry?.pageLayout as Partial<PageLayoutSettings> | undefined),
        navLauncher: normalizeNavLauncherSettings(entry?.navLauncher as Partial<{ style: unknown }> | undefined),
        clockDisplay: normalizeClockDisplaySettings(
          entry?.clockDisplay as { visible?: unknown; format?: unknown } | undefined,
        ),
      };
    } catch {
      return {
        pageLayout: normalizePageLayoutSettings(undefined),
        navLauncher: normalizeNavLauncherSettings(undefined),
        clockDisplay: normalizeClockDisplaySettings(undefined),
      };
    }
  };

  const writeOnPremUiPrefs = async (
    tenantId: number,
    patch: {
      pageLayout?: PageLayoutSettings;
      navLauncher?: NavLauncherSettings;
      clockDisplay?: ClockDisplaySettings;
    },
  ): Promise<{
    pageLayout: PageLayoutSettings;
    navLauncher: NavLauncherSettings;
    clockDisplay: ClockDisplaySettings;
  }> => {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT branding_json FROM onprem_instance WHERE id = 1 LIMIT 1`);
    const raw = Array.isArray(rows) ? rows[0]?.branding_json : null;
    const root =
      raw && typeof raw === "string"
        ? (JSON.parse(raw) as Record<string, unknown>)
        : raw && typeof raw === "object"
          ? { ...(raw as Record<string, unknown>) }
          : {};
    const byTenant = {
      ...(root.uiPrefsByTenant && typeof root.uiPrefsByTenant === "object"
        ? (root.uiPrefsByTenant as Record<string, Record<string, unknown>>)
        : {}),
    };
    const prev = byTenant[String(tenantId)] ?? (root.uiPrefs as Record<string, unknown> | undefined) ?? {};
    const merged = {
      pageLayout: patch.pageLayout ?? normalizePageLayoutSettings(prev.pageLayout as Partial<PageLayoutSettings> | undefined),
      navLauncher: patch.navLauncher ?? normalizeNavLauncherSettings(prev.navLauncher as Partial<{ style: unknown }> | undefined),
      clockDisplay:
        patch.clockDisplay ??
        normalizeClockDisplaySettings(prev.clockDisplay as { visible?: unknown; format?: unknown } | undefined),
    };
    byTenant[String(tenantId)] = merged;
    root.uiPrefsByTenant = byTenant;
    root.uiPrefs = merged;
    await db.query(`UPDATE onprem_instance SET branding_json = CAST(:json AS JSON) WHERE id = 1`, {
      json: JSON.stringify(root),
    });
    return merged;
  };

  app.get("/api/config/branding", async (req, res) => {
    const [inst, lic, brand] = await Promise.all([
      licenseClient.ensureInstance(),
      licenseClient.getStatus(),
      loadOnPremCompanyBrand(req.onpremSession?.activeTenantId ?? null),
    ]);
    const activeProduct = resolveActiveProduct(lic.effectiveProduct ?? lic.lease?.product ?? null);
    const orgName = inst.organizationName || brand.businessName || "Justxsystems ERP";
    const logoUrl = brand.companyLogo || "/icons/justx-logo.png";
    res.setHeader("Cache-Control", "no-store");
    res.json({
      branding: {
        logoUrl,
        installIconUrl: logoUrl,
        appName: orgName,
        legalName: orgName,
        tagline: "On-Premise Enterprise ERP",
        productName:
          activeProduct === "bos"
            ? "Business Operating System"
            : activeProduct === "suite"
              ? "Inventory Management System + Business Operating System Suite"
              : activeProduct === "ims"
                ? "Inventory Management System"
                : "Justxsystems ERP",
      },
      poweredBy: {
        text: "Powered by Justxsystems",
        locked: true,
      },
    });
  });

  app.get("/api/config/effective", async (req, res) => {
    const [inst, lic, brand] = await Promise.all([
      licenseClient.ensureInstance(),
      licenseClient.getStatus(),
      loadOnPremCompanyBrand(req.onpremSession?.activeTenantId ?? null),
    ]);
    const uiPrefs = await readOnPremUiPrefs(req.onpremSession?.activeTenantId ?? brand.tenantId);
    const activeProduct = resolveActiveProduct(lic.effectiveProduct ?? lic.lease?.product ?? null);
    const enabledProducts = resolveEnabledProducts(lic.effectiveProduct ?? lic.lease?.product ?? null);
    const leaseFeatures =
      lic.lease && typeof lic.lease === "object" && "features" in lic.lease
        ? ((lic.lease as { features?: Record<string, boolean> }).features ?? null)
        : null;
    const leaseToolIds =
      lic.lease && Array.isArray((lic.lease as { licensedToolIds?: string[] }).licensedToolIds)
        ? (lic.lease as { licensedToolIds: string[] }).licensedToolIds
        : null;
    const licensedToolIds =
      leaseToolIds && leaseToolIds.length > 0
        ? [...new Set(leaseToolIds.map(String))].filter((id) => id !== "erp-quotation")
        : expandOnPremLicensedToolIds(enabledProducts, { features: leaseFeatures });
    // Host package store: entitle from lease, then respect local install/disable/uninstall.
    try {
      await syncHostPackagesFromEntitlements(db, licensedToolIds);
    } catch (err) {
      console.warn("[onprem] host package sync:", err);
    }
    let runnableToolIds = licensedToolIds;
    try {
      const hostPackages = await listHostPackages(db);
      runnableToolIds = resolveRunnableToolIds(licensedToolIds, hostPackages);
    } catch (err) {
      console.warn("[onprem] host package list:", err);
    }
    const catalog = onPremCatalogFromLicensedToolIds(runnableToolIds);
    const orgName = inst.organizationName || brand.businessName || "Justxsystems ERP";
    const logoUrl = brand.companyLogo || "/icons/justx-logo.png";
    res.json({
      deploymentMode: "onprem",
      product: activeProduct,
      configuredProduct: product,
      enabledProducts,
      licensedToolIds: runnableToolIds,
      entitledToolIds: licensedToolIds,
      catalog,
      companyLogo: brand.companyLogo,
      pageLayout: uiPrefs.pageLayout,
      navLauncher: uiPrefs.navLauncher,
      clockDisplay: uiPrefs.clockDisplay,
      branding: {
        logoUrl,
        installIconUrl: logoUrl,
        appName: orgName,
        legalName: orgName,
        productName:
          activeProduct === "bos"
            ? "Business Operating System"
            : activeProduct === "suite"
              ? "Inventory Management System + Business Operating System Suite"
              : activeProduct === "ims"
                ? "Inventory Management System"
                : "Justxsystems ERP",
        poweredBy: "Powered by Justxsystems",
      },
      poweredBy: {
        text: "Powered by Justxsystems",
        locked: true,
      },
      features: {},
      publicHome: { enabled: false },
    });
  });

  app.get("/api/profile", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }
    await ensureOnPremShowGstinOnQuotationColumn(db).catch(() => undefined);
    await ensureOnPremQuoteNumberingColumn(db).catch(() => undefined);
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT * FROM onprem_tenants WHERE id = :id LIMIT 1`,
      { id: sess.activeTenantId },
    );
    const r = Array.isArray(rows) ? rows[0] : null;
    if (!r) {
      res.status(404).json({ error: "Branch profile not found" });
      return;
    }
    const [signedLogo, uiPrefs] = [
      r.logo_url ? signOnPremFileUrl(String(r.logo_url)) : null,
      await readOnPremUiPrefs(sess.activeTenantId),
    ];
    res.json({
      profile: {
        id: Number(r.id),
        businessName: String(r.business_name),
        gstin: r.gstin ?? null,
        pan: r.pan ?? null,
        state: r.state ?? null,
        stateCode: r.state_code ?? null,
        addressLine1: r.address_line1 ?? null,
        addressLine2: r.address_line2 ?? null,
        email: r.email ?? null,
        phone: r.phone ?? null,
        logo: signedLogo,
        logoDataUrl: signedLogo,
        pageLayout: uiPrefs.pageLayout,
        navLauncher: uiPrefs.navLauncher,
        clockDisplay: uiPrefs.clockDisplay,
        documentAccentColor: r.accent ?? null,
        bankName: r.bank_name ?? null,
        bankBranch: r.bank_branch ?? null,
        bankAccount: r.bank_account ?? null,
        bankIfsc: r.bank_ifsc ?? null,
        bankUpi: r.bank_upi ?? null,
        showGstinOnQuotation: normalizeShowGstinOnQuotation(r.show_gstin_on_quotation),
        quoteNumbering: normalizeQuoteNumbering(r.quote_numbering_json, r.business_name),
      },
    });
  });

  app.put("/api/profile", requireOnPremWrite, async (req, res) => {
    const sess = req.onpremSession!;
    if (!(sess.role === "owner" || sess.role === "admin" || sess.isLocalAdmin)) {
      res.status(403).json({ error: "Only administrators can update the company profile" });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawLogo = body.logo !== undefined ? body.logo : body.logoDataUrl;
    const updates: string[] = [];
    const params: Record<string, unknown> = { id: sess.activeTenantId };
    const setStr = (col: string, key: string, val: unknown, maxLen = 255) => {
      if (val === undefined) return;
      const clean = val == null ? null : String(val).trim().slice(0, maxLen) || null;
      updates.push(`${col} = :${key}`);
      params[key] = clean;
    };
    if (typeof body.businessName === "string" && body.businessName.trim()) {
      updates.push("business_name = :businessName");
      params.businessName = body.businessName.trim().slice(0, 180);
    }
    setStr("gstin", "gstin", body.gstin, 32);
    setStr("pan", "pan", body.pan, 24);
    setStr("state", "state", body.state, 64);
    setStr("state_code", "stateCode", body.stateCode, 8);
    setStr("address_line1", "addressLine1", body.addressLine1, 255);
    setStr("address_line2", "addressLine2", body.addressLine2, 255);
    setStr("email", "email", body.email, 180);
    setStr("phone", "phone", body.phone, 40);
    setStr("accent", "accent", body.documentAccentColor ?? body.accent, 32);
    setStr("bank_name", "bankName", body.bankName, 120);
    setStr("bank_branch", "bankBranch", body.bankBranch, 120);
    setStr("bank_account", "bankAccount", body.bankAccount, 64);
    setStr("bank_ifsc", "bankIfsc", body.bankIfsc, 32);
    setStr("bank_upi", "bankUpi", body.bankUpi, 120);
    if (body.showGstinOnQuotation !== undefined) {
      await ensureOnPremShowGstinOnQuotationColumn(db);
      updates.push("show_gstin_on_quotation = :showGstinOnQuotation");
      params.showGstinOnQuotation = normalizeShowGstinOnQuotation(body.showGstinOnQuotation) ? 1 : 0;
    }
    if (body.quoteNumbering !== undefined) {
      await ensureOnPremQuoteNumberingColumn(db);
      updates.push("quote_numbering_json = :quoteNumbering");
      params.quoteNumbering = serializeQuoteNumbering(body.quoteNumbering, body.businessName);
    }
    if (rawLogo === null || rawLogo === "") {
      updates.push("logo_url = NULL");
      await licenseClient.markLocalLogoOverride(false);
    } else if (typeof rawLogo === "string" && rawLogo.trim().startsWith("data:")) {
      const saved = await saveOnPremImageDataUrl(sess.activeTenantId, rawLogo.trim(), "company-logo");
      if (!saved) {
        res.status(400).json({ error: "Logo must be a valid PNG, JPEG, WebP, GIF, SVG, or ICO image under 2 MB" });
        return;
      }
      updates.push("logo_url = :logoUrl");
      params.logoUrl = saved.url;
      await licenseClient.markLocalLogoOverride(true);
    }
    if (updates.length > 0) {
      await db.query(`UPDATE onprem_tenants SET ${updates.join(", ")} WHERE id = :id`, params);
    }
    if (body.pageLayout !== undefined || body.navLauncher !== undefined || body.clockDisplay !== undefined) {
      await writeOnPremUiPrefs(sess.activeTenantId, {
        ...(body.pageLayout !== undefined ? { pageLayout: normalizePageLayoutSettings(body.pageLayout) } : {}),
        ...(body.navLauncher !== undefined ? { navLauncher: normalizeNavLauncherSettings(body.navLauncher) } : {}),
        ...(body.clockDisplay !== undefined
          ? { clockDisplay: normalizeClockDisplaySettings(body.clockDisplay as { visible?: unknown; format?: unknown }) }
          : {}),
      });
    }
    const [rows] = await db.query<RowDataPacket[]>(`SELECT logo_url FROM onprem_tenants WHERE id = :id LIMIT 1`, {
      id: sess.activeTenantId,
    });
    const r = Array.isArray(rows) ? rows[0] : null;
    const signedLogo = r?.logo_url ? signOnPremFileUrl(String(r.logo_url)) : null;
    res.json({ ok: true, logo: signedLogo, logoDataUrl: signedLogo });
  });

  app.patch("/api/profile/page-layout", requireOnPremWrite, async (req, res) => {
    const sess = req.onpremSession!;
    const next = normalizePageLayoutSettings(req.body ?? {});
    const saved = await writeOnPremUiPrefs(sess.activeTenantId, { pageLayout: next });
    await writeOnPremAudit(db, {
      tenantId: sess.activeTenantId,
      userId: sess.userId,
      actorEmail: sess.email,
      action: "profile.page_layout_update",
      entityType: "onprem_tenants",
      entityId: String(sess.activeTenantId),
      diff: { widthPct: saved.pageLayout.widthPct },
      ip: req.ip ?? null,
    });
    res.json({ pageLayout: saved.pageLayout });
  });

  app.patch("/api/profile/nav-launcher", requireOnPremWrite, async (req, res) => {
    const sess = req.onpremSession!;
    const next = normalizeNavLauncherSettings(req.body ?? {});
    const saved = await writeOnPremUiPrefs(sess.activeTenantId, { navLauncher: next });
    await writeOnPremAudit(db, {
      tenantId: sess.activeTenantId,
      userId: sess.userId,
      actorEmail: sess.email,
      action: "profile.nav_launcher_update",
      entityType: "onprem_tenants",
      entityId: String(sess.activeTenantId),
      diff: { style: saved.navLauncher.style },
      ip: req.ip ?? null,
    });
    res.json({ navLauncher: saved.navLauncher });
  });

  app.patch("/api/profile/clock-display", requireOnPremWrite, async (req, res) => {
    const sess = req.onpremSession!;
    const next = normalizeClockDisplaySettings((req.body ?? {}) as { visible?: unknown; format?: unknown });
    const saved = await writeOnPremUiPrefs(sess.activeTenantId, { clockDisplay: next });
    await writeOnPremAudit(db, {
      tenantId: sess.activeTenantId,
      userId: sess.userId,
      actorEmail: sess.email,
      action: "profile.clock_display_update",
      entityType: "onprem_tenants",
      entityId: String(sess.activeTenantId),
      diff: { visible: saved.clockDisplay.visible, format: saved.clockDisplay.format },
      ip: req.ip ?? null,
    });
    res.json({ clockDisplay: saved.clockDisplay });
  });

  app.get("/api/notifications", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, event_type, severity, title, body, href, entity_type, entity_id, read_at, created_at
       FROM onprem_notifications
       WHERE tenant_id = :tenantId AND (target_user_id IS NULL OR target_user_id = :userId)
       ORDER BY id DESC LIMIT 50`,
      { tenantId: sess.activeTenantId, userId: sess.userId },
    );
    const list = Array.isArray(rows) ? rows : [];
    const categoryMeta: Record<string, { label: string; icon: string }> = {
      approval: { label: "Approvals", icon: "check" },
      reminder: { label: "Reminders", icon: "clock" },
      billing: { label: "Billing", icon: "receipt" },
      activity: { label: "Activity", icon: "send" },
      system: { label: "System", icon: "shield" },
      workflow: { label: "Workflow", icon: "bell" },
    };
    const classify = (ev: string): string => {
      const e = ev.toLowerCase();
      if (e.includes("approv") || e.includes("reject")) return "approval";
      if (e.includes("remind") || e.includes("followup")) return "reminder";
      if (e.includes("invoice") || e.includes("payment") || e.includes("bill")) return "billing";
      if (e.includes("outbound") || e.includes("email") || e.includes("whatsapp")) return "activity";
      if (e.includes("onprem") || e.includes("license") || e.includes("update")) return "system";
      return "workflow";
    };
    const items = list.map((n) => {
      const eventType = String(n.event_type ?? "activity");
      const category = classify(eventType);
      const rawSev = String(n.severity ?? "info").toLowerCase();
      const severity =
        rawSev === "critical" || rawSev === "urgent" || rawSev === "attention" ? rawSev : "info";
      const createdAt = n.created_at ? new Date(String(n.created_at)).toISOString() : new Date().toISOString();
      return {
        id: String(n.id),
        source: "event" as const,
        eventType,
        category,
        severity,
        toolId: eventType.startsWith("ims.") ? "imsdealer" : eventType.startsWith("bos.") ? "bos" : null,
        icon: categoryMeta[category]?.icon ?? "bell",
        title: String(n.title ?? ""),
        text: String(n.body ?? ""),
        date: createdAt.slice(0, 10),
        href: n.href ? String(n.href) : null,
        entityType: n.entity_type ? String(n.entity_type) : null,
        entityId: n.entity_id ? String(n.entity_id) : null,
        urgent: severity === "urgent" || severity === "critical",
        read: Boolean(n.read_at),
        createdAt,
        businessProfileId: sess.activeTenantId,
      };
    });
    const unreadCount = items.filter((n) => !n.read).length;
    const urgentCount = items.filter((n) => n.urgent && !n.read).length;
    const catCounts = new Map<string, number>();
    for (const item of items) {
      catCounts.set(item.category, (catCounts.get(item.category) ?? 0) + 1);
    }
    const categories = Array.from(catCounts.entries()).map(([id, count]) => ({
      id,
      label: categoryMeta[id]?.label ?? id,
      count,
    }));
    res.json({
      items,
      notifications: list,
      unreadCount,
      urgentCount,
      categories,
      role: sess.role,
    });
  });

  app.post("/api/notifications/read-all", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }
    await db.query(
      `UPDATE onprem_notifications
       SET read_at = CURRENT_TIMESTAMP
       WHERE tenant_id = :tenantId
         AND read_at IS NULL
         AND (target_user_id IS NULL OR target_user_id = :userId)`,
      { tenantId: sess.activeTenantId, userId: sess.userId },
    );
    res.json({ ok: true });
  });

  app.post("/api/notifications/:id/read", async (req, res) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }
    await db.query(
      `UPDATE onprem_notifications SET read_at = CURRENT_TIMESTAMP WHERE id = :id AND tenant_id = :tenantId`,
      { id: Number(req.params.id), tenantId: sess.activeTenantId },
    );
    res.json({ ok: true });
  });

  app.post("/api/files/upload", requireOnPremWrite, async (req, res) => {
    const sess = req.onpremSession!;
    const filename = typeof req.body?.filename === "string" ? req.body.filename : "upload.bin";
    const base64 = typeof req.body?.dataBase64 === "string" ? req.body.dataBase64 : "";
    if (!base64) {
      res.status(400).json({ error: "dataBase64 is required" });
      return;
    }
    const clean = base64.replace(/^data:[^;]+;base64,/, "");
    const buf = Buffer.from(clean, "base64");
    const saved = await saveOnPremFile(sess.activeTenantId, filename, buf);
    res.status(201).json({ key: saved.key, url: signOnPremFileUrl(saved.url) });
  });

  app.get("/api/files/*filepath", async (req, res) => {
    const sess = req.onpremSession;
    const signedOk = verifyOnPremFileToken(req.path, req.query.exp, req.query.sig);
    if (!sess && !signedOk) {
      res.status(401).json({ error: "Unauthorized file access" });
      return;
    }
    const key = req.path.replace(/^\/api\/files\//, "");
    const buf = await readOnPremFile(key);
    if (!buf) {
      res.status(404).json({ error: "File not found" });
      return;
    }
    res.setHeader("Content-Type", mimeTypeForFileKey(key));
    res.setHeader(
      "Cache-Control",
      signedOk ? "private, max-age=3600, must-revalidate" : "private, no-store",
    );
    res.send(buf);
  });

  // Shared Party Book (`/api/parties`)
  const partiesRouter = Router();
  partiesRouter.use((req, res, next) => {
    if (!req.onpremSession) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      requireOnPremWrite(req, res, next);
      return;
    }
    next();
  });

  partiesRouter.get("/", async (req, res) => {
    const tenantId = req.onpremSession!.activeTenantId;
    const kind = typeof req.query.kind === "string" ? req.query.kind : undefined;
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const parties = await listRegistryParties(db, tenantId, {
      kind: kind === "customer" || kind === "supplier" || kind === "both" ? kind : null,
      q,
      includeInactive: req.query.includeInactive === "1",
      limit: 5000,
    });
    res.json({ parties });
  });

  partiesRouter.get("/suggest", async (req, res) => {
    const tenantId = req.onpremSession!.activeTenantId;
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const kind = req.query.kind === "supplier" ? "supplier" : "customer";
    const limit = Math.max(1, Math.min(50, Number(req.query.limit ?? 12)));
    const parties = await suggestRegistryParties(db, tenantId, q, { kind, limit });
    res.json({
      suggestions: parties.map((p) => ({
        id: p.id,
        key: p.id,
        ...partyToCustomerSnapshot(p),
        kind: p.kind,
        contactPerson: p.contactPerson,
      })),
    });
  });

  partiesRouter.get("/code-check", async (req, res) => {
    const tenantId = req.onpremSession!.activeTenantId;
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const exceptId = typeof req.query.exceptId === "string" ? req.query.exceptId : null;
    const name = typeof req.query.name === "string" ? req.query.name : null;
    const result = await checkPartyCodeAvailability(db, tenantId, code, { exceptId, name });
    res.json(result);
  });

  partiesRouter.get("/:id", async (req, res) => {
    const party = await loadRegistryParty(db, req.onpremSession!.activeTenantId, req.params.id);
    if (!party) {
      res.status(404).json({ error: "Party not found" });
      return;
    }
    res.json({ party });
  });

  partiesRouter.post(["/", "/upsert"], async (req, res) => {
    const sess = req.onpremSession!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const result = await upsertRegistryParty(db, sess.activeTenantId, {
        name: String(body.name ?? "").trim() || "Unnamed Party",
        kind: (body.kind as "customer" | "supplier" | "both" | "vendor" | undefined) ?? "customer",
        code: body.code == null ? null : String(body.code),
        company: body.company == null ? null : String(body.company),
        contactPerson: body.contactPerson == null ? null : String(body.contactPerson),
        mobile: body.mobile == null ? (body.phone == null ? null : String(body.phone)) : String(body.mobile),
        email: body.email == null ? null : String(body.email),
        gstin: body.gstin == null ? null : String(body.gstin),
        address: body.address == null ? null : String(body.address),
        city: body.city == null ? null : String(body.city),
        state: body.state == null ? null : String(body.state),
        notes: body.notes == null ? null : String(body.notes),
        createdBy: sess.userId,
        sourceTool: typeof body.sourceTool === "string" ? body.sourceTool : "parties",
        sourceRef: typeof body.sourceRef === "string" ? body.sourceRef : null,
      });
      res.status(result.created ? 201 : 200).json({
        party: result.party,
        created: result.created,
        customer: partyToCustomerSnapshot(result.party),
      });
    } catch (err) {
      const conflict = isPartyCodeConflict(err) ? err : partyCodeConflictFromUnknown(err);
      if (conflict) {
        res.status(409).json({ error: conflict.message, code: "PARTY_CODE_TAKEN" });
        return;
      }
      throw err;
    }
  });

  app.use("/api/parties", partiesRouter);

  // ── 6. Extra Extension Hook (used by Issue #69 SSO routes) ─────────────────────────────
  opts.mountExtraRoutes?.(app, { db, product, licenseClient });

  // ── 7. Product-Gated Domain Routers (IMS / BOS / Suite / Auto Universal Image) ─────────
  const imsHost = createOnPremImsHost({ db, licenseClient });
  const bosHost = createOnPremBosHost({ db, licenseClient });

  const requireDynamicProduct =
    (required: "ims" | "bos"): express.RequestHandler =>
    async (_req, res, next) => {
      const eff = await licenseClient.getEffectiveProduct();
      if (!eff || !productAllows(eff, required)) {
        res.status(404).json({
          code: "PRODUCT_NOT_LICENSED",
          error: `${required.toUpperCase()} is not enabled by the active license on this on-premise server.`,
        });
        return;
      }
      next();
    };

  const requireUserProductAccess =
    (required: "ims" | "bos"): express.RequestHandler =>
    (req, res, next) => {
      if (req.onpremSession && !isUserAllowedProduct(req.onpremSession, required)) {
        res.status(403).json({
          code: "PRODUCT_ACCESS_DENIED",
          error: `Your account does not have access to ${required.toUpperCase()}. Contact your IT administrator.`,
        });
        return;
      }
      next();
    };

  /** Lease entitlement + Host package state for a single tool_id (native packages). */
  const requireRunnableToolPackage =
    (toolId: string, toolName?: string): express.RequestHandler =>
    async (_req, res, next) => {
      try {
        const entitled = await loadEntitledToolIdsForAdmin();
        let hostPackages: Awaited<ReturnType<typeof listHostPackages>> = [];
        try {
          await syncHostPackagesFromEntitlements(db, entitled);
          hostPackages = await listHostPackages(db);
        } catch (err) {
          console.warn("[onprem] package gate store:", err);
        }
        const gate = evaluateToolRunGate({
          toolId,
          entitledToolIds: entitled,
          hostPackages,
          toolName,
        });
        if (!gate.ok) {
          res.status(gate.status).json({ code: gate.code, error: gate.error });
          return;
        }
        next();
      } catch (err) {
        next(err);
      }
    };

  /**
   * Suite shells (IMS / BOS): allow when any related package is runnable.
   * Soft-remove of imsdealer/bos (or all modular peers) blocks the API surface.
   */
  const requireRunnableSuiteShell =
    (shell: "ims" | "bos"): express.RequestHandler =>
    async (_req, res, next) => {
      try {
        const entitled = await loadEntitledToolIdsForAdmin();
        let hostPackages: Awaited<ReturnType<typeof listHostPackages>> = [];
        try {
          await syncHostPackagesFromEntitlements(db, entitled);
          hostPackages = await listHostPackages(db);
        } catch (err) {
          console.warn("[onprem] suite package gate store:", err);
        }
        const candidates =
          shell === "ims"
            ? ["imsdealer", "erp-crm", "erp-bom", "erp-inventory", "erp-purchasing", "erp-sales", "erp-field"]
            : ["bos", "erp-hrms"];
        if (
          !anyToolRunnable({
            toolIds: candidates,
            entitledToolIds: entitled,
            hostPackages,
          })
        ) {
          res.status(403).json({
            code: "TOOL_PACKAGE_DISABLED",
            error: `${shell.toUpperCase()} packages are disabled or uninstalled on this Host. Re-enable them under On-Prem Admin → Packages.`,
          });
          return;
        }
        next();
      } catch (err) {
        next(err);
      }
    };

  if (product === "ims" || product === "suite" || product === "auto") {
    const imsRouter = createImsRouter({
      db,
      host: imsHost,
      catalogs: product === "suite" || product === "auto" ? [bosCatalogSource(db)] : [],
    });
    if (product === "auto") {
      app.use(
        "/api/ims",
        requireDynamicProduct("ims"),
        requireUserProductAccess("ims"),
        requireRunnableSuiteShell("ims"),
        imsRouter,
      );
      app.use("/api/public/bom-proposal", requireDynamicProduct("ims"), createPublicBomProposalRouter({ db, host: imsHost }));
      app.use("/api/public/invoice-portal", requireDynamicProduct("ims"), createPublicInvoicePortalRouter({ db, host: imsHost }));
      app.use("/api/public/ims-enquiry", requireDynamicProduct("ims"), createPublicImsEnquiryRouter({ db, host: imsHost }));
      app.use("/api/public/quotation-v1", requireDynamicProduct("ims"), createPublicImsQuotationRouter({ db, host: imsHost }));
    } else {
      app.use("/api/ims", requireUserProductAccess("ims"), requireRunnableSuiteShell("ims"), imsRouter);
      app.use("/api/public/bom-proposal", createPublicBomProposalRouter({ db, host: imsHost }));
      app.use("/api/public/invoice-portal", createPublicInvoicePortalRouter({ db, host: imsHost }));
      app.use("/api/public/ims-enquiry", createPublicImsEnquiryRouter({ db, host: imsHost }));
      app.use("/api/public/quotation-v1", createPublicImsQuotationRouter({ db, host: imsHost }));
    }
  } else {
    app.use("/api/ims", (_req, res) => {
      res.status(404).json({ code: "PRODUCT_NOT_INSTALLED", error: "IMS is not installed on this BOS-only on-premise server." });
    });
  }

  if (product === "bos" || product === "suite" || product === "auto") {
    const bosRouter = createBosRouter({
      db,
      host: bosHost,
      connectors: product === "suite" || product === "auto" ? [imsDealerConnector(db)] : [],
    });
    if (product === "auto") {
      app.use(
        "/api/bos",
        requireDynamicProduct("bos"),
        requireUserProductAccess("bos"),
        requireRunnableSuiteShell("bos"),
        bosRouter,
      );
    } else {
      app.use("/api/bos", requireUserProductAccess("bos"), requireRunnableSuiteShell("bos"), bosRouter);
    }
  } else {
    app.use("/api/bos", (_req, res) => {
      res.status(404).json({ code: "PRODUCT_NOT_INSTALLED", error: "BOS is not installed on this IMS-only on-premise server." });
    });
  }

  /** Quotation V1 — lease entitlement + Host package install state. */
  const requireQuotationV1License = requireRunnableToolPackage("quotationv1", "Quotation");

  const withOnPremRequestContext: express.RequestHandler = (req, res, next) => {
    const sess = req.onpremSession;
    if (!sess) {
      res.status(401).json({ error: "Not signed in" });
      return;
    }
    const role =
      sess.role === "owner" || sess.role === "admin" || sess.role === "staff" || sess.role === "viewer"
        ? sess.role
        : "staff";
    runWithContext(
      {
        userId: sess.userId,
        organizationId: sess.branches[0]?.organizationId ?? 1,
        businessProfileId: sess.activeTenantId,
        role,
        sessionId: sess.sessionId,
        isPlatformAdmin: Boolean(sess.isLocalAdmin),
      },
      () => next(),
    );
  };

  app.use("/api/quotation-v1", requireQuotationV1License, withOnPremRequestContext, quotationV1Router);
  // Public customer quote links — prefer V1 public router; keep IMS public path as alias for older links.
  app.use("/api/public/quotation-v1-app", publicQuotationV1Router);

  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const isProd = process.env.NODE_ENV === "production";
      console.error("[onprem-api] unhandled error:", err);
      res.status(500).json({ error: isProd ? "Server error" : err.message || "Server error" });
    },
  );

  startTenantMigrationJobScheduler(db);

  return { app, licenseClient, updateManager, product, startSelfHeal, healPendingSetup };
}
