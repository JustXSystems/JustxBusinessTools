import { randomUUID } from "node:crypto";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { HybridChangeEnvelope, HybridEntityType, HybridOp, HybridOrigin, HybridOutboxStatus } from "./types.js";

export type HybridDb = Pool | PoolConnection;

type OutboxRow = RowDataPacket & {
  id: string;
  tenant_id: number;
  entity_type: string;
  entity_id: string;
  op: string;
  payload_json: string | object;
  row_updated_at: string | Date;
  origin: string;
  status: string;
  attempt_count: number;
  last_error: string | null;
  updated_at?: string | Date;
};

export type HybridOutboxRecord = {
  id: string;
  tenantId: number;
  entityType: HybridEntityType;
  entityId: string;
  op: HybridOp;
  payload: unknown;
  rowUpdatedAt: string;
  origin: HybridOrigin;
  status: HybridOutboxStatus;
  attemptCount: number;
  lastError: string | null;
};

function parseJson(v: unknown): unknown {
  if (v == null) return null;
  if (typeof v === "object") return v;
  try {
    return JSON.parse(String(v));
  } catch {
    return null;
  }
}

function isoOf(v: string | Date): string {
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2} /.test(s)) return new Date(s.replace(" ", "T") + "Z").toISOString();
  return new Date(s).toISOString();
}

function mapRow(r: OutboxRow): HybridOutboxRecord {
  return {
    id: r.id,
    tenantId: Number(r.tenant_id),
    entityType: r.entity_type as HybridEntityType,
    entityId: r.entity_id,
    op: r.op as HybridOp,
    payload: parseJson(r.payload_json),
    rowUpdatedAt: isoOf(r.row_updated_at),
    origin: r.origin as HybridOrigin,
    status: r.status as HybridOutboxStatus,
    attemptCount: Number(r.attempt_count) || 0,
    lastError: r.last_error,
  };
}

/**
 * Enqueue a change for Hybrid push. Best-effort: swallows missing-table errors so
 * hosts without 076 applied keep writing parties/items normally.
 */
export async function enqueueHybridChange(
  db: HybridDb,
  opts: {
    tenantId: number;
    entityType: HybridEntityType;
    entityId: string;
    op: HybridOp;
    payload: unknown;
    rowUpdatedAt: string | Date;
    origin: HybridOrigin;
  },
): Promise<string | null> {
  const id = randomUUID();
  try {
    // Collapse pending duplicates for the same entity into one latest payload.
    await db.query(
      `UPDATE hybrid_sync_outbox
       SET status = 'acked', updated_at = CURRENT_TIMESTAMP
       WHERE tenant_id = ? AND entity_type = ? AND entity_id = ? AND status = 'pending'`,
      [opts.tenantId, opts.entityType, opts.entityId],
    );
    await db.query(
      `INSERT INTO hybrid_sync_outbox
         (id, tenant_id, entity_type, entity_id, op, payload_json, row_updated_at, origin, status)
       VALUES (?, ?, ?, ?, ?, CAST(? AS JSON), ?, ?, 'pending')`,
      [
        id,
        opts.tenantId,
        opts.entityType,
        opts.entityId,
        opts.op,
        JSON.stringify(opts.payload ?? {}),
        opts.rowUpdatedAt instanceof Date ? opts.rowUpdatedAt : new Date(opts.rowUpdatedAt),
        opts.origin,
      ],
    );
    return id;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/hybrid_sync_outbox|doesn't exist|ER_NO_SUCH_TABLE/i.test(msg)) return null;
    console.warn("[hybrid-sync] enqueue failed:", msg);
    return null;
  }
}

export async function listPendingHybridOutbox(
  db: HybridDb,
  tenantId: number,
  limit = 100,
): Promise<HybridOutboxRecord[]> {
  const [rows] = await db.query<OutboxRow[]>(
    `SELECT * FROM hybrid_sync_outbox
     WHERE tenant_id = ? AND status = 'pending'
     ORDER BY created_at ASC
     LIMIT ?`,
    [tenantId, Math.min(Math.max(1, limit), 500)],
  );
  return (rows ?? []).map(mapRow);
}

export type HybridOutboxSummary = {
  pending: number;
  sent: number;
  failed: number;
  dead: number;
  recentProblems: Array<{
    id: string;
    entityType: string;
    entityId: string;
    op: string;
    status: string;
    attemptCount: number;
    lastError: string | null;
    updatedAt: string;
  }>;
};

/** Counts + recent failed/dead rows for Operator status UI (#223). */
export async function summarizeHybridOutbox(
  db: HybridDb,
  tenantId: number,
  problemLimit = 8,
): Promise<HybridOutboxSummary | null> {
  try {
    const [countRows] = await db.query<(RowDataPacket & { status: string; n: number | string })[]>(
      `SELECT status, COUNT(*) AS n FROM hybrid_sync_outbox
       WHERE tenant_id = ? AND status IN ('pending','sent','failed','dead')
       GROUP BY status`,
      [tenantId],
    );
    const counts = { pending: 0, sent: 0, failed: 0, dead: 0 };
    for (const row of countRows ?? []) {
      const key = String(row.status) as keyof typeof counts;
      if (key in counts) counts[key] = Number(row.n) || 0;
    }
    const [problemRows] = await db.query<OutboxRow[]>(
      `SELECT * FROM hybrid_sync_outbox
       WHERE tenant_id = ? AND status IN ('failed','dead')
       ORDER BY updated_at DESC
       LIMIT ?`,
      [tenantId, Math.min(Math.max(1, problemLimit), 25)],
    );
    return {
      ...counts,
      recentProblems: (problemRows ?? []).map((r) => ({
        id: r.id,
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        op: String(r.op),
        status: String(r.status),
        attemptCount: Number(r.attempt_count) || 0,
        lastError: r.last_error,
        updatedAt: isoOf(r.updated_at as string | Date),
      })),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/hybrid_sync_outbox|doesn't exist|ER_NO_SUCH_TABLE/i.test(msg)) return null;
    throw err;
  }
}

export async function markHybridOutboxStatus(
  db: HybridDb,
  ids: string[],
  status: HybridOutboxStatus,
  lastError?: string | null,
): Promise<number> {
  if (!ids.length) return 0;
  const [result] = await db.query<ResultSetHeader>(
    `UPDATE hybrid_sync_outbox
     SET status = ?, last_error = ?, attempt_count = attempt_count + 1, updated_at = CURRENT_TIMESTAMP
     WHERE id IN (${ids.map(() => "?").join(",")})`,
    [status, lastError ?? null, ...ids],
  );
  return result.affectedRows ?? 0;
}

export function envelopeFromOutbox(row: HybridOutboxRecord): HybridChangeEnvelope {
  return {
    entityType: row.entityType,
    entityId: row.entityId,
    op: row.op,
    origin: row.origin,
    rowUpdatedAt: row.rowUpdatedAt,
    payload: row.payload as HybridChangeEnvelope["payload"],
  };
}
