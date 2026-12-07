import type { RowDataPacket } from "mysql2/promise";
import { shouldApplyRemote } from "./lww.js";
import type { HybridDb } from "./outbox.js";
import type {
  HybridApplyDecision,
  HybridChangeEnvelope,
  HybridItemPayload,
  HybridPartyPayload,
} from "./types.js";

type AppliedRow = RowDataPacket & { source_updated_at: string | Date };
type StampRow = RowDataPacket & { updated_at: string | Date };

async function alreadyApplied(
  db: HybridDb,
  tenantId: number,
  change: HybridChangeEnvelope,
): Promise<boolean> {
  const [rows] = await db.query<AppliedRow[]>(
    `SELECT source_updated_at FROM hybrid_sync_applied
     WHERE tenant_id = ? AND entity_type = ? AND entity_id = ? AND source_origin = ?
     LIMIT 1`,
    [tenantId, change.entityType, change.entityId, change.origin],
  );
  const prev = rows?.[0];
  if (!prev) return false;
  const prevMs = Date.parse(String(prev.source_updated_at).replace(" ", "T"));
  const nextMs = Date.parse(change.rowUpdatedAt);
  return Number.isFinite(prevMs) && Number.isFinite(nextMs) && prevMs >= nextMs;
}

async function markApplied(db: HybridDb, tenantId: number, change: HybridChangeEnvelope): Promise<void> {
  await db.query(
    `INSERT INTO hybrid_sync_applied (tenant_id, entity_type, entity_id, source_origin, source_updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE source_updated_at = VALUES(source_updated_at), applied_at = CURRENT_TIMESTAMP`,
    [tenantId, change.entityType, change.entityId, change.origin, new Date(change.rowUpdatedAt)],
  );
}

async function localStamp(
  db: HybridDb,
  table: "jbt_parties" | "ims_items",
  tenantId: number,
  id: string,
): Promise<string | null> {
  const [rows] = await db.query<StampRow[]>(
    `SELECT updated_at FROM ${table} WHERE tenant_id = ? AND id = ? LIMIT 1`,
    [tenantId, id],
  );
  const at = rows?.[0]?.updated_at;
  return at == null ? null : at instanceof Date ? at.toISOString() : String(at);
}

/**
 * Apply one remote Hybrid change with LWW + applied-cursor idempotency.
 * Stock columns on ims_items are never written.
 */
export async function applyHybridChange(
  db: HybridDb,
  tenantId: number,
  change: HybridChangeEnvelope,
): Promise<HybridApplyDecision> {
  try {
    if (await alreadyApplied(db, tenantId, change)) return "skipped_duplicate";

    if (change.entityType === "party") {
      const local = await localStamp(db, "jbt_parties", tenantId, change.entityId);
      if (
        local &&
        !shouldApplyRemote({
          entityType: "party",
          incomingUpdatedAt: change.rowUpdatedAt,
          localUpdatedAt: local,
          incomingOrigin: change.origin,
        })
      ) {
        return "skipped_stale";
      }
      await applyParty(db, tenantId, change);
    } else {
      const local = await localStamp(db, "ims_items", tenantId, change.entityId);
      if (
        local &&
        !shouldApplyRemote({
          entityType: "item",
          incomingUpdatedAt: change.rowUpdatedAt,
          localUpdatedAt: local,
          incomingOrigin: change.origin,
        })
      ) {
        return "skipped_stale";
      }
      await applyItem(db, tenantId, change);
    }

    await markApplied(db, tenantId, change);
    return "applied";
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("[hybrid-sync] apply failed:", change.entityType, change.entityId, msg);
    return "failed";
  }
}

async function applyParty(db: HybridDb, tenantId: number, change: HybridChangeEnvelope): Promise<void> {
  if (change.op === "soft_delete") {
    await db.query(`UPDATE jbt_parties SET active = 0 WHERE tenant_id = ? AND id = ?`, [tenantId, change.entityId]);
    return;
  }
  const p = change.payload as HybridPartyPayload;
  await db.query(
    `INSERT INTO jbt_parties (
       id, tenant_id, kind, name, company, contact_person, mobile, email, gstin, pan,
       address, city, state, state_code, payment_terms_days, credit_limit, opening_balance,
       tags, notes, active
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?
     )
     ON DUPLICATE KEY UPDATE
       kind = VALUES(kind),
       name = VALUES(name),
       company = VALUES(company),
       contact_person = VALUES(contact_person),
       mobile = VALUES(mobile),
       email = VALUES(email),
       gstin = VALUES(gstin),
       pan = VALUES(pan),
       address = VALUES(address),
       city = VALUES(city),
       state = VALUES(state),
       state_code = VALUES(state_code),
       payment_terms_days = VALUES(payment_terms_days),
       credit_limit = VALUES(credit_limit),
       opening_balance = VALUES(opening_balance),
       tags = VALUES(tags),
       notes = VALUES(notes),
       active = VALUES(active)`,
    [
      p.id,
      tenantId,
      p.kind || "customer",
      p.name,
      p.company,
      p.contactPerson,
      p.mobile,
      p.email,
      p.gstin,
      p.pan,
      p.address,
      p.city,
      p.state,
      p.stateCode,
      p.paymentTermsDays,
      p.creditLimit,
      p.openingBalance ?? 0,
      JSON.stringify(p.tags ?? []),
      p.notes,
      p.active === false ? 0 : 1,
    ],
  );
}

async function applyItem(db: HybridDb, tenantId: number, change: HybridChangeEnvelope): Promise<void> {
  if (change.op === "soft_delete") {
    await db.query(`UPDATE ims_items SET active = 0 WHERE tenant_id = ? AND id = ?`, [tenantId, change.entityId]);
    return;
  }
  const i = change.payload as HybridItemPayload;
  // Master fields only — never touch current_stock / damaged_stock / last_movement_at.
  await db.query(
    `INSERT INTO ims_items (
       id, tenant_id, name, sku, barcode, category, brand, unit, hsn, gst_rate,
       purchase_price, selling_price, mrp, min_stock, max_stock, reorder_qty, location, notes, active, track_serials
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     )
     ON DUPLICATE KEY UPDATE
       name = VALUES(name),
       sku = VALUES(sku),
       barcode = VALUES(barcode),
       category = VALUES(category),
       brand = VALUES(brand),
       unit = VALUES(unit),
       hsn = VALUES(hsn),
       gst_rate = VALUES(gst_rate),
       purchase_price = VALUES(purchase_price),
       selling_price = VALUES(selling_price),
       mrp = VALUES(mrp),
       min_stock = VALUES(min_stock),
       max_stock = VALUES(max_stock),
       reorder_qty = VALUES(reorder_qty),
       location = VALUES(location),
       notes = VALUES(notes),
       active = VALUES(active),
       track_serials = VALUES(track_serials)`,
    [
      i.id,
      tenantId,
      i.name,
      i.sku,
      i.barcode,
      i.category,
      i.brand,
      i.unit || "pcs",
      i.hsn,
      i.gstRate ?? 0,
      i.purchasePrice ?? 0,
      i.sellingPrice ?? 0,
      i.mrp,
      i.minStock ?? 0,
      i.maxStock,
      i.reorderQty,
      i.location,
      i.notes,
      i.active === false ? 0 : 1,
      i.trackSerials ? 1 : 0,
    ],
  );
}
