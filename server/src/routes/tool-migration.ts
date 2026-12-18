import { Router } from "express";
import type { Pool } from "mysql2/promise";
import { z } from "zod";
import { pool } from "../db.js";
import { logAudit } from "../lib/audit.js";
import { requireBilling } from "../middleware/require-billing.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { getActiveOrgId, getActiveProfileId, getActiveUserId } from "../lib/request-context.js";
import { isToolLicensed } from "../lib/tool-licenses.js";
import {
  MIGRATION_MIN_PASSPHRASE,
  applyToolMigrationPack,
  decryptToolPack,
  encryptToolPack,
  listToolMigrationAdapters,
  requireToolMigrationAdapter,
} from "../lib/tool-migration/index.js";

const ToolIdSchema = z.string().trim().min(1).max(64);
const ExportBody = z.object({
  toolId: ToolIdSchema,
  passphrase: z.string().min(MIGRATION_MIN_PASSPHRASE).max(200),
});
const ImportBody = z.object({
  toolId: ToolIdSchema.optional(),
  passphrase: z.string().min(MIGRATION_MIN_PASSPHRASE).max(200),
  archiveBase64: z.string().min(16).max(80_000_000),
  dryRun: z.boolean().optional().default(true),
  replaceExisting: z.boolean().optional().default(true),
});

function decodeArchive(base64: string): Buffer {
  const cleaned = base64.replace(/^data:.*?;base64,/, "").replace(/\s+/g, "");
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length < 48) throw Object.assign(new Error("Archive is empty or invalid"), { status: 400 });
  return buf;
}

export type ToolMigrationRouterDeps = { db?: Pool; surface?: "saas" | "onprem" };

/**
 * Per-tool SaaS ↔ On-Prem data migration.
 * SaaS: `/api/subscription/tool-migration/*`
 * On-Prem: mount under `/api/onprem/admin/migration/tools/*` with surface=onprem
 */
export function createToolMigrationRouter(deps?: ToolMigrationRouterDeps): Router {
  const router = Router();
  const db = deps?.db ?? pool;
  const surface = deps?.surface ?? "saas";

  if (surface === "saas") {
    router.use(requireBilling);
  }

  const mutationLimit = rateLimit({
    name: `tool-migration-${surface}`,
    windowMs: 60 * 60_000,
    max: 30,
    key: () => `org:${getActiveOrgId() || 0}`,
  });

  router.get("/supported", (_req, res) => {
    res.json({
      tools: listToolMigrationAdapters().map((a) => ({ toolId: a.toolId, name: a.toolName })),
      minPassphrase: MIGRATION_MIN_PASSPHRASE,
      note: "Per-tool packs move Quotation (and later other tools) without a full IMS/BOS suite cutover.",
    });
  });

  router.get("/preflight", async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      const orgId = getActiveOrgId();
      if (!profileId || !orgId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const toolId = ToolIdSchema.parse(String(req.query.toolId ?? ""));
      if (surface === "saas") {
        const licensed = await isToolLicensed(profileId, toolId);
        if (!licensed) {
          res.status(403).json({ error: `${toolId} is not licensed on this profile`, code: "NOT_LICENSED" });
          return;
        }
      }
      const adapter = requireToolMigrationAdapter(toolId);
      const preflight = await adapter.preflight({ db, orgId, profileId });
      res.json({ surface, preflight });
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
      if (surface === "saas") {
        const licensed = await isToolLicensed(profileId, body.toolId);
        if (!licensed) {
          res.status(403).json({ error: `${body.toolId} is not licensed on this profile`, code: "NOT_LICENSED" });
          return;
        }
      }
      const adapter = requireToolMigrationAdapter(body.toolId);
      const pack = await adapter.exportPack({ db, orgId, profileId });
      const encrypted = encryptToolPack(pack, body.passphrase);
      await logAudit(
        "tool_migration.export",
        "tool",
        body.toolId,
        {
          surface,
          totalRows: Object.values(pack.sliceCounts).reduce((a, b) => a + b, 0),
          slices: pack.slices.map((s) => s.name),
          bytes: encrypted.length,
        },
        undefined,
      );
      res.json({
        toolId: pack.toolId,
        filename: `justx-${pack.toolId}-migration-${pack.sourceProfileId}.jbtmig`,
        sha256: pack.sha256,
        sliceCounts: pack.sliceCounts,
        exportedAt: pack.exportedAt,
        archiveBase64: encrypted.toString("base64"),
        bytes: encrypted.length,
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Export failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  /** On-Prem (or SaaS clone target): import an encrypted tool pack. */
  router.post("/import", mutationLimit, async (req, res) => {
    try {
      const profileId = getActiveProfileId();
      const orgId = getActiveOrgId();
      const userId = getActiveUserId();
      if (!profileId || !orgId || !userId) {
        res.status(401).json({ error: "Sign in required" });
        return;
      }
      const body = ImportBody.parse(req.body ?? {});
      const buf = decodeArchive(body.archiveBase64);
      const pack = decryptToolPack(buf, body.passphrase);
      if (body.toolId && body.toolId !== pack.toolId) {
        res.status(400).json({ error: `Archive is for ${pack.toolId}, not ${body.toolId}`, code: "TOOL_MISMATCH" });
        return;
      }
      const result = await applyToolMigrationPack({
        db,
        orgId,
        profileId,
        pack,
        dryRun: body.dryRun,
        replaceExisting: body.replaceExisting,
      });
      await logAudit(
        body.dryRun ? "tool_migration.import_dry_run" : "tool_migration.import",
        "tool",
        pack.toolId,
        {
          surface,
          dryRun: body.dryRun,
          rolledBack: result.rolledBack,
          healed: result.healed,
          ok: result.health.ok,
          totalRows: result.totalRows,
        },
        undefined,
      );
      res.status(result.health.ok || body.dryRun ? 200 : 422).json({ result });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Import failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  /**
   * On-Prem convenience: operator requests a pack be prepared on Online.
   * Wave 1 returns instructions + supported tool metadata (export still runs on SaaS session).
   */
  router.post("/request", async (req, res) => {
    try {
      const toolId = ToolIdSchema.parse(String(req.body?.toolId ?? req.query.toolId ?? ""));
      const adapter = requireToolMigrationAdapter(toolId);
      res.json({
        toolId: adapter.toolId,
        name: adapter.toolName,
        status: "ready_to_export",
        message:
          surface === "onprem"
            ? `Sign in to Justxsystems Online → Tool Market / Billing → Tool data migration, export ${adapter.toolName}, then import the .jbtmig file here.`
            : `Run export for ${adapter.toolName}, then import the archive on your On-Premise Host.`,
        saasExportPath: "/subscription?tab=billing&section=migrate&tool=" + encodeURIComponent(adapter.toolId),
        onpremImportPath: "/admin?tab=migration",
      });
    } catch (err) {
      const status = Number((err as { status?: number }).status) || 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : "Request failed",
        code: (err as { code?: string }).code,
      });
    }
  });

  return router;
}

const defaultRouter = createToolMigrationRouter({ surface: "saas" });
export default defaultRouter;
