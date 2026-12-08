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
import { healthCheckFromBundle, runMigrationHealthCheck } from "../lib/tenant-migration-health.js";
import {
  enqueueMigrationJob,
  exportMigrationAuditCsv,
  getMigrationJobSnapshot,
  readMigrationJobArtifact,
  runMigrationJobById,
} from "../lib/tenant-migration-jobs.js";
import { getActiveOrgId, getActiveProfileId, getActiveUserId } from "../lib/request-context.js";
import type { RowDataPacket } from "mysql2/promise";

async function kickJob(db: Pool, publicId: string): Promise<void> {
  try {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id FROM tenant_migration_jobs WHERE public_id = :publicId AND status = 'queued' LIMIT 1`,
      { publicId },
    );
    const id = Array.isArray(rows) ? rows[0]?.id : null;
    if (id) await runMigrationJobById(db, Number(id), `api-${process.pid}`);
  } catch {
    /* worker scheduler will pick it up */
  }
}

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

  router.get("/audit/export", async (_req, res) => {
    try {
      const orgId = getActiveOrgId();
      const profileId = getActiveProfileId();
      if (!orgId || !profileId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const csv = await exportMigrationAuditCsv(db, { organizationId: orgId, limit: 500 });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="migration-audit-${profileId}.csv"`);
      res.send(csv);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Audit export failed" });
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
      const bundle = await exportTenantBundle(db, {
        tenantId: profileId,
        scope: body.scope,
        deployment: "saas",
      });
      const encrypted = encryptMigrationBundle(bundle, body.passphrase);
      await logAudit(
        "tenant_migration.export",
        "business_profile",
        String(profileId),
        {
          scope: body.scope,
          tables: bundle.tables.length,
          files: bundle.files?.length ?? 0,
          formatVersion: bundle.formatVersion,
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
        deployment: "saas",
      });
      let health = null;
      if (!body.dryRun) {
        health = await healthCheckFromBundle(db, bundle, targetTenantId, result);
        await logAudit(
          "tenant_migration.import",
          "business_profile",
          String(targetTenantId),
          {
            scope: result.scope,
            sourceTenantId: result.sourceTenantId,
            tablesImported: result.tablesImported,
            filesImported: result.filesImported ?? 0,
            totalRows: result.totalRows,
            replaceExisting: body.replaceExisting,
            schemaMismatch: result.schemaMismatch ?? false,
            healthOk: health.ok,
          },
          req.ip,
        );
      }
      res.json({
        result,
        health,
        note: body.dryRun
          ? "Dry-run only — no rows written. Re-submit with dryRun:false to apply."
          : "Import applied. Review health report, then verify IMS/BOS in this Cloud workspace.",
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Import failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  router.post("/health", async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      if (!profileId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const scope = parseScope(req.body?.scope ?? req.query.scope);
      const expectedCounts =
        req.body?.expectedCounts && typeof req.body.expectedCounts === "object"
          ? (req.body.expectedCounts as Record<string, number>)
          : undefined;
      const health = await runMigrationHealthCheck(db, {
        tenantId: profileId,
        scope,
        expectedCounts,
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

  const JobExportBody = z.object({
    scope: ScopeSchema.default("suite"),
    passphrase: z.string().min(MIGRATION_MIN_PASSPHRASE).max(200),
  });
  const JobImportBody = z.object({
    scope: ScopeSchema.default("suite"),
    passphrase: z.string().min(MIGRATION_MIN_PASSPHRASE).max(200),
    archiveBase64: z.string().min(16).max(80_000_000),
    dryRun: z.boolean().optional().default(false),
    replaceExisting: z.boolean().optional().default(false),
    forceSchema: z.boolean().optional().default(false),
  });

  router.post("/jobs/export", mutationLimit, async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      const orgId = getActiveOrgId();
      const userId = getActiveUserId();
      if (!profileId || !orgId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const body = JobExportBody.parse(req.body ?? {});
      const { publicId } = await enqueueMigrationJob(db, {
        organizationId: orgId,
        tenantId: profileId,
        actorUserId: userId,
        direction: "export",
        scope: body.scope,
        passphrase: body.passphrase,
        deployment: "saas",
      });
      // Kick immediately when API process runs jobs (role=all).
      void kickJob(db, publicId);
      res.status(202).json({
        jobId: publicId,
        status: "queued",
        pollUrl: `/api/subscription/tenant-migration/jobs/${publicId}`,
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Failed to enqueue export job",
        code: (err as { code?: string }).code,
        jobId: (err as { jobId?: string }).jobId,
      });
    }
  });

  router.post("/jobs/import", mutationLimit, async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      const orgId = getActiveOrgId();
      const userId = getActiveUserId();
      if (!profileId || !orgId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const body = JobImportBody.parse(req.body ?? {});
      gateForceSchema(body.forceSchema);
      const { publicId } = await enqueueMigrationJob(db, {
        organizationId: orgId,
        tenantId: profileId,
        actorUserId: userId,
        direction: "import",
        scope: body.scope,
        passphrase: body.passphrase,
        dryRun: body.dryRun,
        replaceExisting: body.replaceExisting,
        forceSchema: body.forceSchema,
        archiveBase64: body.archiveBase64,
        deployment: "saas",
      });
      void kickJob(db, publicId);
      res.status(202).json({
        jobId: publicId,
        status: "queued",
        pollUrl: `/api/subscription/tenant-migration/jobs/${publicId}`,
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Failed to enqueue import job",
        code: (err as { code?: string }).code,
        jobId: (err as { jobId?: string }).jobId,
      });
    }
  });

  router.get("/jobs/:jobId", async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      if (!profileId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const snap = await getMigrationJobSnapshot(db, String(req.params.jobId), {
        downloadPathPrefix: "/api/subscription/tenant-migration/jobs",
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

  router.get("/jobs/:jobId/download", async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      if (!profileId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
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
          deployment: "saas",
        });
        let health = null;
        if (!dryRun) {
          health = await healthCheckFromBundle(db, bundle, profileId, result);
          await logAudit(
            "tenant_migration.import",
            "business_profile",
            String(profileId),
            {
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
            req.ip,
          );
        }
        res.json({
          result,
          health,
          note: dryRun
            ? "Dry-run only — no rows written. Re-submit with X-JBT-Migration-Dry-Run: false to apply."
            : "Import applied. Review health report, then verify IMS/BOS in this Cloud workspace.",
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
