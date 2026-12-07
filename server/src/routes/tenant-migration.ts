import express, { Router } from "express";
import type { Pool } from "mysql2/promise";
import { z } from "zod";
import { pool } from "../db.js";
import { logAudit } from "../lib/audit.js";
import { isPlatformAdmin } from "../lib/platform-admin.js";
import { requireBilling } from "../middleware/require-billing.js";
import { rateLimit } from "../middleware/rate-limit.js";
import type { OnPremProduct } from "../lib/onprem-license-crypto.js";
import {
  MIGRATION_MIN_PASSPHRASE,
  decryptMigrationBundle,
  encryptMigrationBundle,
  exportTenantBundle,
  importTenantBundle,
  preflightTenantMigration,
  summarizeMigrationBundle,
} from "../lib/tenant-migration.js";
import { getActiveOrgId, getActiveProfileId, getActiveUserId } from "../lib/request-context.js";

const ScopeSchema = z.enum(["ims", "bos", "suite"]);
const ExportBody = z.object({
  scope: ScopeSchema.default("suite"),
  passphrase: z.string().min(MIGRATION_MIN_PASSPHRASE).max(200),
});
const InspectBody = z.object({
  passphrase: z.string().min(MIGRATION_MIN_PASSPHRASE).max(200),
  archiveBase64: z.string().min(16).max(80_000_000),
});
const ImportBody = z.object({
  passphrase: z.string().min(MIGRATION_MIN_PASSPHRASE).max(200),
  archiveBase64: z.string().min(16).max(80_000_000),
  dryRun: z.boolean().optional().default(true),
  replaceExisting: z.boolean().optional().default(false),
  forceSchema: z.boolean().optional().default(false),
  targetTenantId: z.number().int().positive().optional(),
});

function parseScope(raw: unknown): OnPremProduct {
  const s = ScopeSchema.safeParse(raw);
  return s.success ? s.data : "suite";
}

function decodeArchive(base64: string): Buffer {
  const cleaned = base64.replace(/^data:.*?;base64,/, "").replace(/\s+/g, "");
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length < 48) throw Object.assign(new Error("Archive is empty or invalid"), { status: 400 });
  return buf;
}

function parseBoolHeader(raw: string | undefined, fallback: boolean): boolean {
  if (raw == null || raw === "") return fallback;
  const v = raw.trim().toLowerCase();
  if (["1", "true", "yes"].includes(v)) return true;
  if (["0", "false", "no"].includes(v)) return false;
  return fallback;
}

function gateForceSchema(forceSchema: boolean): void {
  if (forceSchema && !isPlatformAdmin()) {
    throw Object.assign(
      new Error("forceSchema is restricted to Justxsystems platform operators"),
      { status: 403, code: "FORCE_SCHEMA_FORBIDDEN" },
    );
  }
}

export type TenantMigrationRouterDeps = {
  db?: Pool;
};

/**
 * Cloud SaaS tenant data migration API (`/api/subscription/tenant-migration/*`).
 * Owner/Admin only. Moves IMS/BOS/Suite business rows — never users/orgs/billing.
 */
export function createTenantMigrationRouter(deps?: TenantMigrationRouterDeps): Router {
  const router = Router();
  const db = deps?.db ?? pool;
  router.use(requireBilling);

  const mutationLimit = rateLimit({
    name: "tenant-migration",
    windowMs: 60 * 60_000,
    max: 20,
    key: () => `org:${getActiveOrgId() || 0}`,
  });

  router.get("/preflight", async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      if (!profileId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const scope = parseScope(req.query.scope);
      const preflight = await preflightTenantMigration(db, { tenantId: profileId, scope });
      res.json({
        direction: "saas",
        note: "One-shot portable cutover/clone — not live Hybrid sync. Disk/S3 file blobs are not packed yet.",
        preflight,
        limits: { maxSyncRows: 250_000, minPassphrase: MIGRATION_MIN_PASSPHRASE },
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Preflight failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  router.post("/export", mutationLimit, async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      const orgId = getActiveOrgId();
      const userId = getActiveUserId();
      if (!profileId || !orgId || !userId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const body = ExportBody.parse(req.body ?? {});
      const bundle = await exportTenantBundle(db, { tenantId: profileId, scope: body.scope });
      const encrypted = encryptMigrationBundle(bundle, body.passphrase);
      await logAudit(
        "tenant_migration.export",
        "business_profile",
        String(profileId),
        {
          scope: body.scope,
          tables: bundle.tables.length,
          totalRows: Object.values(bundle.tableCounts).reduce((a, b) => a + b, 0),
          schemaFingerprint: bundle.schemaFingerprint ?? null,
          bytes: encrypted.length,
        },
        req.ip,
      );
      const filename = `jbt-tenant-${profileId}-${body.scope}-${new Date().toISOString().slice(0, 10)}.jbt-tenant.enc`;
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

  router.post("/inspect", async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      const body = InspectBody.parse(req.body ?? {});
      const bundle = decryptMigrationBundle(decodeArchive(body.archiveBase64), body.passphrase);
      const summary = summarizeMigrationBundle(bundle);
      if (profileId) {
        await logAudit(
          "tenant_migration.inspect",
          "business_profile",
          String(profileId),
          {
            sourceTenantId: summary.sourceTenantId,
            scope: summary.scope,
            totalRows: summary.totalRows,
            sha256: summary.sha256,
          },
          req.ip,
        ).catch(() => undefined);
      }
      res.json({
        summary,
        note: "Checksum verified. Import remaps tenant_id to the active Cloud workspace profile.",
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Inspect failed" });
    }
  });

  router.post("/import", mutationLimit, async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      if (!profileId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const body = ImportBody.parse(req.body ?? {});
      gateForceSchema(body.forceSchema);
      const targetTenantId = body.targetTenantId ?? profileId;
      if (targetTenantId !== profileId) {
        res.status(403).json({ error: "Cloud import target must be the active business profile" });
        return;
      }
      const bundle = decryptMigrationBundle(decodeArchive(body.archiveBase64), body.passphrase);
      const result = await importTenantBundle(db, bundle, {
        targetTenantId,
        dryRun: body.dryRun,
        replaceExisting: body.replaceExisting,
        forceSchema: body.forceSchema,
      });
      if (!body.dryRun) {
        await logAudit(
          "tenant_migration.import",
          "business_profile",
          String(targetTenantId),
          {
            scope: result.scope,
            sourceTenantId: result.sourceTenantId,
            tablesImported: result.tablesImported,
            totalRows: result.totalRows,
            replaceExisting: body.replaceExisting,
            schemaMismatch: result.schemaMismatch ?? false,
          },
          req.ip,
        );
      }
      res.json({
        result,
        note: body.dryRun
          ? "Dry-run only — no rows written. Re-submit with dryRun:false to apply."
          : "Import applied. Verify IMS/BOS in this Cloud workspace.",
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Import failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  /** Binary twin of /import — accepts the same .jbt-tenant.enc bytes export returns. */
  router.post(
    "/import-binary",
    mutationLimit,
    express.raw({ type: ["application/octet-stream", "application/x-jbt-tenant"], limit: "80mb" }),
    async (req, res) => {
      try {
        const profileId = getActiveProfileId();
        if (!profileId) {
          res.status(401).json({ error: "Sign in required" });
          return;
        }
        const passphrase = String(req.headers["x-jbt-migration-passphrase"] ?? "");
        if (passphrase.length < MIGRATION_MIN_PASSPHRASE) {
          res.status(400).json({
            error: `Passphrase header X-JBT-Migration-Passphrase must be at least ${MIGRATION_MIN_PASSPHRASE} characters`,
          });
          return;
        }
        const dryRun = parseBoolHeader(String(req.headers["x-jbt-migration-dry-run"] ?? ""), true);
        const replaceExisting = parseBoolHeader(
          String(req.headers["x-jbt-migration-replace"] ?? ""),
          false,
        );
        const forceSchema = parseBoolHeader(
          String(req.headers["x-jbt-migration-force-schema"] ?? ""),
          false,
        );
        gateForceSchema(forceSchema);
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
        if (body.length < 48) {
          res.status(400).json({ error: "Archive body is empty or invalid" });
          return;
        }
        const bundle = decryptMigrationBundle(body, passphrase);
        const result = await importTenantBundle(db, bundle, {
          targetTenantId: profileId,
          dryRun,
          replaceExisting,
          forceSchema,
        });
        if (!dryRun) {
          await logAudit(
            "tenant_migration.import",
            "business_profile",
            String(profileId),
            {
              scope: result.scope,
              sourceTenantId: result.sourceTenantId,
              tablesImported: result.tablesImported,
              totalRows: result.totalRows,
              replaceExisting,
              schemaMismatch: result.schemaMismatch ?? false,
              transport: "binary",
            },
            req.ip,
          );
        }
        res.json({
          result,
          note: dryRun
            ? "Dry-run only — no rows written. Re-submit with X-JBT-Migration-Dry-Run: false to apply."
            : "Import applied. Verify IMS/BOS in this Cloud workspace.",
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

  return router;
}

export default createTenantMigrationRouter();
