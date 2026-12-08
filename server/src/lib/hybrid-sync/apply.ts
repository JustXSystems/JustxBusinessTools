import { randomBytes } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { shouldApplyRemote } from "./lww.js";
import type { HybridDb } from "./outbox.js";
import type {
  HybridApplyDecision,
  HybridChangeEnvelope,
  HybridEntityType,
  HybridItemPayload,
  HybridOpenDocPayload,
  HybridPartyPayload,
} from "./types.js";

type AppliedRow = RowDataPacket & { source_updated_at: string | Date };
type StampRow = RowDataPacket & { updated_at: string | Date; status?: string };

const OPEN_DOC_TABLE: Record<"quotation" | "sales_order" | "invoice" | "purchase_order", string> = {
  quotation: "ims_quotations",
  sales_order: "ims_sales_orders",
  invoice: "ims_invoices",
  purchase_order: "ims_purchase_orders",
};

/** Quotation may still sync while sent/pending; SO/invoice/PO only while draft. */
const QUOTE_DRAFTISH = new Set(["draft", "sent", "pending_approval"]);

function localAllowsOpenDocApply(
  entityType: "quotation" | "sales_order" | "invoice" | "purchase_order",
  status: string | null,
): boolean {
  if (!status) return true;
  if (entityType === "quotation") return QUOTE_DRAFTISH.has(status);
  return status === "draft";
}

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
  table: string,
  tenantId: number,
  id: string,
  withStatus = false,
): Promise<{ updatedAt: string | null; status: string | null }> {
  const [rows] = await db.query<StampRow[]>(
    withStatus
      ? `SELECT updated_at, status FROM ${table} WHERE tenant_id = ? AND id = ? LIMIT 1`
      : `SELECT updated_at FROM ${table} WHERE tenant_id = ? AND id = ? LIMIT 1`,
    [tenantId, id],
  );
  const row = rows?.[0];
  if (!row) return { updatedAt: null, status: null };
  const at = row.updated_at;
  return {
    updatedAt: at == null ? null : at instanceof Date ? at.toISOString() : String(at),
    status: withStatus && row.status != null ? String(row.status) : null,
  };
}

function isOpenDoc(
  entityType: HybridEntityType,
): entityType is "quotation" | "sales_order" | "invoice" | "purchase_order" {
  return (
    entityType === "quotation" ||
    entityType === "sales_order" ||
    entityType === "invoice" ||
    entityType === "purchase_order"
  );
}

/**
 * Apply one remote Hybrid change with LWW + applied-cursor idempotency.
 * Stock columns on ims_items are never written. Open docs only apply while draft-class.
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
        local.updatedAt &&
        !shouldApplyRemote({
          entityType: "party",
          incomingUpdatedAt: change.rowUpdatedAt,
          localUpdatedAt: local.updatedAt,
          incomingOrigin: change.origin,
        })
      ) {
        return "skipped_stale";
      }
      await applyParty(db, tenantId, change);
    } else if (change.entityType === "item") {
      const local = await localStamp(db, "ims_items", tenantId, change.entityId);
      if (
        local.updatedAt &&
        !shouldApplyRemote({
          entityType: "item",
          incomingUpdatedAt: change.rowUpdatedAt,
          localUpdatedAt: local.updatedAt,
          incomingOrigin: change.origin,
        })
      ) {
        return "skipped_stale";
      }
      await applyItem(db, tenantId, change);
    } else if (isOpenDoc(change.entityType)) {
      const table = OPEN_DOC_TABLE[change.entityType];
      const local = await localStamp(db, table, tenantId, change.entityId, true);
      if (!localAllowsOpenDocApply(change.entityType, local.status ?? null)) {
        return "skipped_not_draft";
      }
      if (
        local.updatedAt &&
        !shouldApplyRemote({
          entityType: change.entityType,
          incomingUpdatedAt: change.rowUpdatedAt,
          localUpdatedAt: local.updatedAt,
          incomingOrigin: change.origin,
        })
      ) {
        return "skipped_stale";
      }
      const decision = await applyOpenDoc(db, tenantId, change);
      if (decision !== "applied") return decision;
    } else {
      return "failed";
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

async function applyOpenDoc(
  db: HybridDb,
  tenantId: number,
  change: HybridChangeEnvelope,
): Promise<"applied" | "skipped_not_draft"> {
  const entityType = change.entityType as "quotation" | "sales_order" | "invoice" | "purchase_order";
  if (change.op === "soft_delete") {
    if (entityType === "sales_order") {
      await db.query(
        `DELETE FROM ims_sales_orders WHERE tenant_id = ? AND id = ? AND status = 'draft'`,
        [tenantId, change.entityId],
      );
    } else if (entityType === "invoice") {
      await db.query(
        `DELETE FROM ims_invoices WHERE tenant_id = ? AND id = ? AND status = 'draft'`,
        [tenantId, change.entityId],
      );
    } else if (entityType === "purchase_order") {
      await db.query(
        `DELETE FROM ims_purchase_orders WHERE tenant_id = ? AND id = ? AND status = 'draft'`,
        [tenantId, change.entityId],
      );
    } else {
      await db.query(
        `UPDATE ims_quotations SET status = 'cancelled' WHERE tenant_id = ? AND id = ? AND status IN ('draft','sent')`,
        [tenantId, change.entityId],
      );
    }
    return "applied";
  }

  const p = change.payload as HybridOpenDocPayload;
  const status = String(p.status || "draft").toLowerCase();
  if (entityType === "quotation") {
    if (!QUOTE_DRAFTISH.has(status)) return "skipped_not_draft";
  } else if (status !== "draft") {
    return "skipped_not_draft";
  }

  if (entityType === "purchase_order") {
    const supplierSnap = JSON.stringify({
      name: p.customerName || "Supplier",
      gstin: p.customerGstin ?? null,
      email: p.customerEmail ?? null,
      mobile: p.customerMobile ?? null,
      address: p.customerAddress ?? p.billToAddress ?? null,
      city: p.customerCity ?? null,
      state: p.customerState ?? null,
    });
    const businessSnap = JSON.stringify(p.companySnapshot ?? { name: "" });
    await db.query(
      `INSERT INTO ims_purchase_orders (
         id, tenant_id, po_no, status, supplier_id, supplier_name, supplier_snapshot, business_snapshot,
         order_date, expected_date, delivery_address, payment_terms_days, intra_state,
         \`lines\`, subtotal, discount_total, tax_total, cgst, sgst, igst, grand_total, terms, notes
       ) VALUES (
         ?, ?, ?, 'draft', ?, ?, CAST(? AS JSON), CAST(? AS JSON),
         ?, ?, ?, ?, ?,
         CAST(? AS JSON), ?, ?, ?, ?, ?, ?, ?, ?, ?
       )
       ON DUPLICATE KEY UPDATE
         supplier_id = IF(status = 'draft', VALUES(supplier_id), supplier_id),
         supplier_name = IF(status = 'draft', VALUES(supplier_name), supplier_name),
         supplier_snapshot = IF(status = 'draft', VALUES(supplier_snapshot), supplier_snapshot),
         business_snapshot = IF(status = 'draft', VALUES(business_snapshot), business_snapshot),
         order_date = IF(status = 'draft', VALUES(order_date), order_date),
         expected_date = IF(status = 'draft', VALUES(expected_date), expected_date),
         delivery_address = IF(status = 'draft', VALUES(delivery_address), delivery_address),
         payment_terms_days = IF(status = 'draft', VALUES(payment_terms_days), payment_terms_days),
         intra_state = IF(status = 'draft', VALUES(intra_state), intra_state),
         \`lines\` = IF(status = 'draft', VALUES(\`lines\`), \`lines\`),
         subtotal = IF(status = 'draft', VALUES(subtotal), subtotal),
         discount_total = IF(status = 'draft', VALUES(discount_total), discount_total),
         tax_total = IF(status = 'draft', VALUES(tax_total), tax_total),
         cgst = IF(status = 'draft', VALUES(cgst), cgst),
         sgst = IF(status = 'draft', VALUES(sgst), sgst),
         igst = IF(status = 'draft', VALUES(igst), igst),
         grand_total = IF(status = 'draft', VALUES(grand_total), grand_total),
         terms = IF(status = 'draft', VALUES(terms), terms),
         notes = IF(status = 'draft', VALUES(notes), notes)`,
      [
        p.id,
        tenantId,
        p.docNo || `PO-${p.id.slice(0, 8)}`,
        p.customerId,
        p.customerName || "Supplier",
        supplierSnap,
        businessSnap,
        p.docDate,
        p.dueOrDeliveryDate ?? null,
        p.billToAddress ?? null,
        p.paymentTermsDays ?? null,
        p.intraState === false ? 0 : 1,
        JSON.stringify(p.lines ?? []),
        p.subtotal ?? 0,
        p.discountTotal ?? 0,
        p.taxTotal ?? 0,
        p.cgst ?? 0,
        p.sgst ?? 0,
        p.igst ?? 0,
        p.grandTotal ?? 0,
        p.terms ?? null,
        p.notes ?? null,
      ],
    );
    return "applied";
  }

  if (entityType === "sales_order") {
    await db.query(
      `INSERT INTO ims_sales_orders (
         id, tenant_id, so_no, status, customer_id, customer_name, customer_gstin, customer_email, customer_mobile,
         bill_to_address, ship_to_address, customer_po_ref, order_date, delivery_date, currency_code, fx_rate,
         \`lines\`, subtotal, tax_total, grand_total, notes, terms
       ) VALUES (
         ?, ?, ?, 'draft', ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?, ?, ?,
         CAST(? AS JSON), ?, ?, ?, ?, ?
       )
       ON DUPLICATE KEY UPDATE
         customer_id = IF(status = 'draft', VALUES(customer_id), customer_id),
         customer_name = IF(status = 'draft', VALUES(customer_name), customer_name),
         customer_gstin = IF(status = 'draft', VALUES(customer_gstin), customer_gstin),
         customer_email = IF(status = 'draft', VALUES(customer_email), customer_email),
         customer_mobile = IF(status = 'draft', VALUES(customer_mobile), customer_mobile),
         bill_to_address = IF(status = 'draft', VALUES(bill_to_address), bill_to_address),
         ship_to_address = IF(status = 'draft', VALUES(ship_to_address), ship_to_address),
         customer_po_ref = IF(status = 'draft', VALUES(customer_po_ref), customer_po_ref),
         order_date = IF(status = 'draft', VALUES(order_date), order_date),
         delivery_date = IF(status = 'draft', VALUES(delivery_date), delivery_date),
         currency_code = IF(status = 'draft', VALUES(currency_code), currency_code),
         fx_rate = IF(status = 'draft', VALUES(fx_rate), fx_rate),
         \`lines\` = IF(status = 'draft', VALUES(\`lines\`), \`lines\`),
         subtotal = IF(status = 'draft', VALUES(subtotal), subtotal),
         tax_total = IF(status = 'draft', VALUES(tax_total), tax_total),
         grand_total = IF(status = 'draft', VALUES(grand_total), grand_total),
         notes = IF(status = 'draft', VALUES(notes), notes),
         terms = IF(status = 'draft', VALUES(terms), terms)`,
      [
        p.id,
        tenantId,
        p.docNo || `SO-${p.id.slice(0, 8)}`,
        p.customerId,
        p.customerName,
        p.customerGstin ?? null,
        p.customerEmail ?? null,
        p.customerMobile ?? null,
        p.billToAddress ?? null,
        p.shipToAddress ?? null,
        p.customerPoRef ?? null,
        p.docDate,
        p.dueOrDeliveryDate ?? null,
        p.currencyCode || "INR",
        p.fxRate ?? 1,
        JSON.stringify(p.lines ?? []),
        p.subtotal ?? 0,
        p.taxTotal ?? 0,
        p.grandTotal ?? 0,
        p.notes ?? null,
        p.terms ?? null,
      ],
    );
    return "applied";
  }

  if (entityType === "invoice") {
    const invoiceNo = p.docNo?.startsWith("DRAFT-") || !p.docNo ? `DRAFT-${p.id.slice(0, 8).toUpperCase()}` : p.docNo;
    await db.query(
      `INSERT INTO ims_invoices (
         id, tenant_id, invoice_no, doc_kind, status, customer_id, customer_name, customer_gstin, customer_address, customer_mobile,
         place_of_supply, intra_state, invoice_date, due_date, \`lines\`, subtotal, discount_total, tax_total, cgst, sgst, igst,
         round_off, grand_total, currency_code, fx_rate, fx_base_total, notes, terms, stock_posted
       ) VALUES (
         ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?,
         ?, 1, ?, ?, CAST(? AS JSON), ?, ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?, ?, ?, 0
       )
       ON DUPLICATE KEY UPDATE
         customer_id = IF(status = 'draft', VALUES(customer_id), customer_id),
         customer_name = IF(status = 'draft', VALUES(customer_name), customer_name),
         customer_gstin = IF(status = 'draft', VALUES(customer_gstin), customer_gstin),
         customer_address = IF(status = 'draft', VALUES(customer_address), customer_address),
         customer_mobile = IF(status = 'draft', VALUES(customer_mobile), customer_mobile),
         place_of_supply = IF(status = 'draft', VALUES(place_of_supply), place_of_supply),
         invoice_date = IF(status = 'draft', VALUES(invoice_date), invoice_date),
         due_date = IF(status = 'draft', VALUES(due_date), due_date),
         \`lines\` = IF(status = 'draft', VALUES(\`lines\`), \`lines\`),
         subtotal = IF(status = 'draft', VALUES(subtotal), subtotal),
         discount_total = IF(status = 'draft', VALUES(discount_total), discount_total),
         tax_total = IF(status = 'draft', VALUES(tax_total), tax_total),
         cgst = IF(status = 'draft', VALUES(cgst), cgst),
         sgst = IF(status = 'draft', VALUES(sgst), sgst),
         igst = IF(status = 'draft', VALUES(igst), igst),
         round_off = IF(status = 'draft', VALUES(round_off), round_off),
         grand_total = IF(status = 'draft', VALUES(grand_total), grand_total),
         currency_code = IF(status = 'draft', VALUES(currency_code), currency_code),
         fx_rate = IF(status = 'draft', VALUES(fx_rate), fx_rate),
         fx_base_total = IF(status = 'draft', VALUES(fx_base_total), fx_base_total),
         notes = IF(status = 'draft', VALUES(notes), notes),
         terms = IF(status = 'draft', VALUES(terms), terms)`,
      [
        p.id,
        tenantId,
        invoiceNo,
        p.docKind || "tax_invoice",
        p.customerId,
        p.customerName,
        p.customerGstin ?? null,
        p.customerAddress ?? null,
        p.customerMobile ?? null,
        p.placeOfSupply ?? null,
        p.docDate,
        p.dueOrDeliveryDate ?? null,
        JSON.stringify(p.lines ?? []),
        p.subtotal ?? 0,
        p.discountTotal ?? 0,
        p.taxTotal ?? 0,
        p.cgst ?? 0,
        p.sgst ?? 0,
        p.igst ?? 0,
        p.roundOff ?? 0,
        p.grandTotal ?? 0,
        p.currencyCode || "INR",
        p.fxRate ?? 1,
        p.grandTotal ?? 0,
        p.notes ?? null,
        p.terms ?? null,
      ],
    );
    return "applied";
  }

  // quotation
  const token = p.approvalToken?.trim() || randomBytes(24).toString("hex");
  await db.query(
    `INSERT INTO ims_quotations (
       id, tenant_id, quote_no, revision, category, engagement, status, quote_date, valid_until, follow_up_date,
       party_id, customer_name, customer_company, customer_city, customer_state, customer_gstin, customer_phone, customer_email, customer_address,
       subtotal, discount_total, taxable, cgst, sgst, igst, total_gst, buyback_less, round_off, grand_total,
       lines_json, extra_charge_json, gst_override_json, display_json, notes, company_snapshot_json, history_json,
       prepared_by, prepared_by_phone, prepared_by_email, approval_token
     ) VALUES (
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       CAST(? AS JSON), CAST(? AS JSON), CAST(? AS JSON), CAST(? AS JSON), ?, CAST(? AS JSON), CAST(? AS JSON),
       ?, ?, ?, ?
     )
     ON DUPLICATE KEY UPDATE
       revision = IF(status IN ('draft','sent'), VALUES(revision), revision),
       category = IF(status IN ('draft','sent'), VALUES(category), category),
       engagement = IF(status IN ('draft','sent'), VALUES(engagement), engagement),
       quote_date = IF(status IN ('draft','sent'), VALUES(quote_date), quote_date),
       valid_until = IF(status IN ('draft','sent'), VALUES(valid_until), valid_until),
       follow_up_date = IF(status IN ('draft','sent'), VALUES(follow_up_date), follow_up_date),
       party_id = IF(status IN ('draft','sent'), VALUES(party_id), party_id),
       customer_name = IF(status IN ('draft','sent'), VALUES(customer_name), customer_name),
       customer_company = IF(status IN ('draft','sent'), VALUES(customer_company), customer_company),
       customer_city = IF(status IN ('draft','sent'), VALUES(customer_city), customer_city),
       customer_state = IF(status IN ('draft','sent'), VALUES(customer_state), customer_state),
       customer_gstin = IF(status IN ('draft','sent'), VALUES(customer_gstin), customer_gstin),
       customer_phone = IF(status IN ('draft','sent'), VALUES(customer_phone), customer_phone),
       customer_email = IF(status IN ('draft','sent'), VALUES(customer_email), customer_email),
       customer_address = IF(status IN ('draft','sent'), VALUES(customer_address), customer_address),
       subtotal = IF(status IN ('draft','sent'), VALUES(subtotal), subtotal),
       discount_total = IF(status IN ('draft','sent'), VALUES(discount_total), discount_total),
       taxable = IF(status IN ('draft','sent'), VALUES(taxable), taxable),
       cgst = IF(status IN ('draft','sent'), VALUES(cgst), cgst),
       sgst = IF(status IN ('draft','sent'), VALUES(sgst), sgst),
       igst = IF(status IN ('draft','sent'), VALUES(igst), igst),
       total_gst = IF(status IN ('draft','sent'), VALUES(total_gst), total_gst),
       buyback_less = IF(status IN ('draft','sent'), VALUES(buyback_less), buyback_less),
       round_off = IF(status IN ('draft','sent'), VALUES(round_off), round_off),
       grand_total = IF(status IN ('draft','sent'), VALUES(grand_total), grand_total),
       lines_json = IF(status IN ('draft','sent'), VALUES(lines_json), lines_json),
       extra_charge_json = IF(status IN ('draft','sent'), VALUES(extra_charge_json), extra_charge_json),
       gst_override_json = IF(status IN ('draft','sent'), VALUES(gst_override_json), gst_override_json),
       display_json = IF(status IN ('draft','sent'), VALUES(display_json), display_json),
       notes = IF(status IN ('draft','sent'), VALUES(notes), notes),
       company_snapshot_json = IF(status IN ('draft','sent'), VALUES(company_snapshot_json), company_snapshot_json),
       history_json = IF(status IN ('draft','sent'), VALUES(history_json), history_json),
       prepared_by = IF(status IN ('draft','sent'), VALUES(prepared_by), prepared_by),
       prepared_by_phone = IF(status IN ('draft','sent'), VALUES(prepared_by_phone), prepared_by_phone),
       prepared_by_email = IF(status IN ('draft','sent'), VALUES(prepared_by_email), prepared_by_email)`,
    [
      p.id,
      tenantId,
      p.docNo || `Q-${p.id.slice(0, 8)}`,
      p.revision ?? 1,
      p.category || "other",
      p.engagement || "sale",
      status === "sent" ? "sent" : "draft",
      p.docDate,
      p.validUntil ?? null,
      p.followUpDate ?? null,
      p.partyId ?? p.customerId ?? null,
      p.customerName,
      p.customerCompany ?? null,
      p.customerCity ?? null,
      p.customerState ?? null,
      p.customerGstin ?? null,
      p.customerMobile ?? null,
      p.customerEmail ?? null,
      p.customerAddress ?? null,
      p.subtotal ?? 0,
      p.discountTotal ?? 0,
      p.taxable ?? 0,
      p.cgst ?? 0,
      p.sgst ?? 0,
      p.igst ?? 0,
      p.totalGst ?? 0,
      p.buybackLess ?? 0,
      p.roundOff ?? 0,
      p.grandTotal ?? 0,
      JSON.stringify(p.lines ?? []),
      JSON.stringify(p.extraCharge ?? null),
      JSON.stringify(p.gstOverride ?? null),
      JSON.stringify(p.display ?? null),
      p.notes ?? null,
      JSON.stringify(p.companySnapshot ?? null),
      JSON.stringify(p.history ?? []),
      p.preparedBy || "",
      p.preparedByPhone ?? null,
      p.preparedByEmail ?? null,
      token,
    ],
  );
  return "applied";
}
