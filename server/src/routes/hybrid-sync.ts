import { Router } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import {
  applyHybridChange,
  envelopeFromOutbox,
  hybridEntityGroup,
  listPendingHybridOutbox,
  markHybridOutboxStatus,
  type HybridChangeEnvelope,
  type HybridEntityType,
} from "../lib/hybrid-sync/index.js";
import { verifyOnPremLicenseRequest } from "../lib/onprem-licenses.js";
import type { OnPremProductMode } from "../lib/onprem-license-crypto.js";

const LicenseAuthSchema = z.object({
  licenseKey: z.string().trim().min(8).max(128),
  installationId: z.string().trim().min(8).max(64),
  fingerprintHash: z.string().trim().min(16).max(64),
  hostname: z.string().trim().max(255).optional().nullable(),
  product: z.enum(["ims", "bos", "suite", "auto"]).default("auto"),
  nonce: z.string().trim().min(8).max(128),
  activeUserCount: z.number().int().min(0).max(1_000_000).optional(),
  branchCount: z.number().int().min(0).max(10_000).optional(),
  appVersion: z.string().trim().max(48).optional().nullable(),
});

const PushSchema = LicenseAuthSchema.extend({
  changes: z
    .array(
      z.object({
        entityType: z.enum(["party", "item", "quotation", "sales_order", "invoice", "purchase_order", "bom"]),
        entityId: z.string().trim().min(1).max(64),
        op: z.enum(["upsert", "soft_delete"]),
        origin: z.enum(["saas", "onprem"]),
        rowUpdatedAt: z.string().min(8).max(40),
        payload: z.record(z.string(), z.unknown()),
        outboxId: z.string().trim().min(8).max(36).optional(),
      }),
    )
    .max(200),
});

const AckSchema = LicenseAuthSchema.extend({
  outboxIds: z.array(z.string().trim().min(8).max(36)).max(500),
  status: z.enum(["acked", "failed", "dead"]).default("acked"),
  lastError: z.string().trim().max(1024).optional().nullable(),
});

export type HybridSyncRouterDeps = {
  db?: Pool;
};

type LinkRow = RowDataPacket & {
  id: number;
  business_profile_id: number;
  enabled: number;
  entities_json: string | object;
};

async function resolveHybridLink(
  db: Pool,
  installationId: string,
): Promise<{ tenantId: number; entities: Set<string> } | null> {
  const [rows] = await db.query<LinkRow[]>(
    `SELECT id, business_profile_id, enabled, entities_json
     FROM hybrid_sync_link WHERE installation_id = ? LIMIT 1`,
    [installationId],
  );
  const link = rows?.[0];
  if (!link || !link.enabled) return null;
  const raw = typeof link.entities_json === "string" ? JSON.parse(link.entities_json) : link.entities_json;
  const entities = new Set(Array.isArray(raw) ? raw.map(String) : ["parties", "items"]);
  return { tenantId: Number(link.business_profile_id), entities };
}

/**
 * License-bound Hybrid sync endpoints under `/api/license/v1/hybrid/*`.
 * Parties/items + open SO/quote/invoice drafts → SaaS applies with LWW; pull drains SaaS outbox.
 */
export function createHybridSyncRouter(deps?: HybridSyncRouterDeps): Router {
  const router = Router();

  async function authLicense(body: z.infer<typeof LicenseAuthSchema>, ip: string | null) {
    return verifyOnPremLicenseRequest(
      {
        ...body,
        product: body.product as OnPremProductMode,
        ip,
        mode: "heartbeat",
        currentLogoSha256: null,
      },
      { db: deps?.db },
    );
  }

  router.post("/push", async (req, res) => {
    const parsed = PushSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: "Invalid hybrid push payload", details: parsed.error.issues });
      return;
    }
    const db = deps?.db;
    if (!db) {
      res.status(503).json({ ok: false, error: "Database unavailable" });
      return;
    }
    const license = await authLicense(parsed.data, req.ip ?? null);
    if (!license.valid) {
      res.status(403).json({ ok: false, code: license.code, error: license.error ?? "License denied" });
      return;
    }
    const link = await resolveHybridLink(db, parsed.data.installationId).catch(() => null);
    if (!link) {
      res.status(409).json({ ok: false, code: "HYBRID_NOT_ENABLED", error: "Hybrid sync is not enabled for this installation" });
      return;
    }

    const results: Array<{ entityId: string; decision: string }> = [];
    for (const change of parsed.data.changes) {
      const entityKey = hybridEntityGroup(change.entityType as HybridEntityType);
      if (!link.entities.has(entityKey) && !link.entities.has(change.entityType)) {
        results.push({ entityId: change.entityId, decision: "skipped_disabled" });
        continue;
      }
      const decision = await applyHybridChange(db, link.tenantId, change as HybridChangeEnvelope);
      results.push({ entityId: change.entityId, decision });
    }
    await db
      .query(`UPDATE hybrid_sync_link SET last_push_at = CURRENT_TIMESTAMP WHERE installation_id = ?`, [
        parsed.data.installationId,
      ])
      .catch(() => undefined);
    res.json({ ok: true, tenantId: link.tenantId, results });
  });

  router.get("/pull", async (req, res) => {
    const parsed = LicenseAuthSchema.safeParse({
      licenseKey: req.query.licenseKey,
      installationId: req.query.installationId,
      fingerprintHash: req.query.fingerprintHash,
      hostname: req.query.hostname,
      product: req.query.product ?? "auto",
      nonce: req.query.nonce,
      activeUserCount: req.query.activeUserCount ? Number(req.query.activeUserCount) : undefined,
      branchCount: req.query.branchCount ? Number(req.query.branchCount) : undefined,
      appVersion: req.query.appVersion,
    });
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: "Invalid hybrid pull query", details: parsed.error.issues });
      return;
    }
    const db = deps?.db;
    if (!db) {
      res.status(503).json({ ok: false, error: "Database unavailable" });
      return;
    }
    const license = await authLicense(parsed.data, req.ip ?? null);
    if (!license.valid) {
      res.status(403).json({ ok: false, code: license.code, error: license.error ?? "License denied" });
      return;
    }
    const link = await resolveHybridLink(db, parsed.data.installationId).catch(() => null);
    if (!link) {
      res.status(409).json({ ok: false, code: "HYBRID_NOT_ENABLED", error: "Hybrid sync is not enabled for this installation" });
      return;
    }
    const limit = Math.min(Number(req.query.limit) || 100, 200);
    const pending = await listPendingHybridOutbox(db, link.tenantId, limit);
    const changes = pending
      .filter((row) => {
        const key = hybridEntityGroup(row.entityType);
        return link.entities.has(key) || link.entities.has(row.entityType);
      })
      .map((row) => ({ ...envelopeFromOutbox(row), outboxId: row.id }));
    if (pending.length) {
      await markHybridOutboxStatus(
        db,
        pending.map((p) => p.id),
        "sent",
      );
    }
    await db
      .query(`UPDATE hybrid_sync_link SET last_pull_at = CURRENT_TIMESTAMP WHERE installation_id = ?`, [
        parsed.data.installationId,
      ])
      .catch(() => undefined);
    res.json({ ok: true, tenantId: link.tenantId, changes });
  });

  router.post("/ack", async (req, res) => {
    const parsed = AckSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: "Invalid hybrid ack payload", details: parsed.error.issues });
      return;
    }
    const db = deps?.db;
    if (!db) {
      res.status(503).json({ ok: false, error: "Database unavailable" });
      return;
    }
    const license = await authLicense(parsed.data, req.ip ?? null);
    if (!license.valid) {
      res.status(403).json({ ok: false, code: license.code, error: license.error ?? "License denied" });
      return;
    }
    const updated = await markHybridOutboxStatus(db, parsed.data.outboxIds, parsed.data.status, parsed.data.lastError);
    res.json({ ok: true, updated });
  });

  return router;
}

export default createHybridSyncRouter();
