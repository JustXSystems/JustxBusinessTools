import { Router } from "express";
import { randomUUID } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import type { ImsHost } from "../ims/host.js";
import { normalizeDocumentAccentColor, normalizeDocumentTextTone } from "../lib/document-accent.js";
import { normalizeDocumentFooter } from "../lib/document-footer.js";
import { normalizeShowGstinOnQuotation } from "../lib/show-gstin-on-quotation.js";

function parseJsonVal<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

function mapImsQuotationToPublic(row: Record<string, unknown>) {
  const display = parseJsonVal<Record<string, unknown>>(row.display_json, {});
  return {
    id: String(row.id),
    quoteNo: String(row.quote_no ?? ""),
    category: String(row.category ?? "other"),
    engagement: String(row.engagement ?? "sale"),
    categoryCustomLabel: String(row.category_custom_label ?? ""),
    engagementCustomLabel: typeof display.engagementCustomLabel === "string" ? display.engagementCustomLabel : "",
    typeDisplayLabel: typeof display.typeDisplayLabel === "string" ? display.typeDisplayLabel : undefined,
    status: String(row.status ?? "draft"),
    date: row.quote_date ? String(row.quote_date).slice(0, 10) : "",
    validTill: row.valid_until ? String(row.valid_until).slice(0, 10) : "",
    followUpDate: row.follow_up_date ? String(row.follow_up_date).slice(0, 10) : "",
    preparedBy: String(row.prepared_by ?? ""),
    preparedByPhone: String(row.prepared_by_phone ?? ""),
    preparedByEmail: String(row.prepared_by_email ?? ""),
    customer: {
      name: String(row.customer_name ?? ""),
      company: String(row.customer_company ?? ""),
      address: String(row.customer_address ?? ""),
      city: String(row.customer_city ?? ""),
      state: String(row.customer_state ?? ""),
      country: String(row.customer_country ?? "India"),
      gstin: String(row.customer_gstin ?? ""),
      phone: String(row.customer_phone ?? ""),
      email: String(row.customer_email ?? ""),
    },
    items: parseJsonVal<unknown[]>(row.lines_json, []),
    extraCharge: parseJsonVal<Record<string, unknown>>(row.extra_charge_json, { label: "", amount: "", gst: 18 }),
    gstOverride: parseJsonVal<Record<string, unknown>>(row.gst_override_json, {
      mode: "auto",
      cgst: null,
      sgst: null,
      igst: null,
    }),
    showGstColumns: typeof display.showGstColumns === "boolean" ? display.showGstColumns : true,
    showGstNote: typeof display.showGstNote === "boolean" ? display.showGstNote : true,
    showDiscountColumns: typeof display.showDiscountColumns === "boolean" ? display.showDiscountColumns : true,
    gstNote: typeof display.gstNote === "string" ? display.gstNote : undefined,
    buybackLabel: typeof display.buybackLabel === "string" ? display.buybackLabel : undefined,
    notes: String(row.notes ?? ""),
    history: parseJsonVal<unknown[]>(row.history_json, []),
    approvalToken: String(row.approval_token ?? ""),
    financeSent: Boolean(row.finance_sent),
    approvedAt: row.approved_at ? String(row.approved_at) : undefined,
    approvedBy: row.approved_by ? String(row.approved_by) : undefined,
    rejectedAt: row.rejected_at ? String(row.rejected_at) : undefined,
    rejectedBy: row.rejected_by ? String(row.rejected_by) : undefined,
    companySnapshot: parseJsonVal<Record<string, unknown> | null>(row.company_snapshot_json, null) ?? undefined,
  };
}

/**
 * Host-agnostic public customer approval portal for native IMS Quotations (`/q/:token`).
 * Mounted at `/api/public/quotation-v1` on standalone On-Premise servers.
 */
export function createPublicImsQuotationRouter(opts: { db?: Pool; host: ImsHost }): Router {
  const db = opts.db ?? pool;
  const host = opts.host;
  const router = Router();

  const companyForQuotation = async (
    snapshot: Record<string, unknown> | undefined,
    tenantId: number | null,
  ): Promise<Record<string, unknown>> => {
    if (snapshot && typeof snapshot === "object") {
      const s = { ...snapshot };
      if (typeof s.logo === "string" && host.fileUrl) {
        s.logo = host.fileUrl(s.logo);
      }
      s.showGstinOnQuotation = normalizeShowGstinOnQuotation(s.showGstinOnQuotation);
      if (tenantId && host.quotationProfile) {
        const profile = await host.quotationProfile(tenantId).catch(() => null);
        if (profile?.showGstinOnQuotation !== undefined) {
          s.showGstinOnQuotation = normalizeShowGstinOnQuotation(profile.showGstinOnQuotation);
        }
        if (profile?.documentFooter != null) {
          s.documentFooter = normalizeDocumentFooter(profile.documentFooter);
        }
        const livePhone = String(profile?.phone ?? "").trim();
        const liveEmail = String(profile?.email ?? "").trim();
        if (livePhone) s.phone = livePhone;
        if (liveEmail) s.email = liveEmail;
      }
      return s;
    }
    if (!tenantId) {
      return {
        name: "Your Company",
        logo: null,
        tagline: "",
        address: "",
        state: "",
        gstin: "",
        phone: "",
        email: "",
        documentAccentColor: normalizeDocumentAccentColor(null),
      };
    }
    const [profile, brand] = await Promise.all([
      host.quotationProfile ? host.quotationProfile(tenantId).catch(() => null) : Promise.resolve(null),
      host.brand(tenantId).catch(() => null),
    ]);
    const rawLogo = profile?.logoUrl ?? brand?.logoUrl ?? null;
    return {
      name: profile?.businessName || brand?.name || "Your Company",
      logo: rawLogo && host.fileUrl ? host.fileUrl(rawLogo) : rawLogo,
      tagline: "",
      address: profile?.address || brand?.address || "",
      state: profile?.state || brand?.state || "",
      gstin: profile?.gstin || brand?.gstin || "",
      phone: profile?.phone || brand?.phone || "",
      email: profile?.email || brand?.email || "",
      landline: "",
      salesEmail: "",
      managerEmail: "",
      website: "",
      quotePrefix: "QT",
      place: "",
      documentAccentColor: normalizeDocumentAccentColor(profile?.documentAccentColor ?? brand?.accent ?? null),
      documentTextTone: normalizeDocumentTextTone(profile?.documentTextTone ?? null),
      documentFooter: normalizeDocumentFooter(profile?.documentFooter ?? null),
      showGstinOnQuotation: normalizeShowGstinOnQuotation(profile?.showGstinOnQuotation),
    };
  };

  router.get("/:token", async (req, res) => {
    const token = String(req.params.token ?? "").trim();
    if (!token) {
      res.status(400).json({ error: "token required" });
      return;
    }
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT * FROM ims_quotations WHERE approval_token = :token LIMIT 1`,
      { token },
    );
    const imsRow = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
    if (!imsRow) {
      res.status(404).json({ error: "Quotation not found" });
      return;
    }
    const quotation = mapImsQuotationToPublic(imsRow);
    const company = await companyForQuotation(
      quotation.companySnapshot,
      imsRow.tenant_id != null ? Number(imsRow.tenant_id) : null,
    );
    res.json({ quotation, company });
  });

  router.post("/:token/decide", async (req, res) => {
    const token = String(req.params.token ?? "").trim();
    const decision = String(req.body?.decision ?? "").toLowerCase();
    const approverName = String(req.body?.approverName ?? "").trim();
    if (decision !== "approved" && decision !== "rejected") {
      res.status(400).json({ error: "decision must be approved or rejected" });
      return;
    }
    if (!approverName || approverName.length < 2) {
      res.status(400).json({ error: "Approver name is required" });
      return;
    }
    if (approverName.length > 120) {
      res.status(400).json({ error: "Approver name is too long" });
      return;
    }

    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT * FROM ims_quotations WHERE approval_token = :token LIMIT 1`,
      { token },
    );
    const imsRow = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
    if (!imsRow) {
      res.status(404).json({ error: "Quotation not found" });
      return;
    }
    const curStatus = String(imsRow.status ?? "");
    if (curStatus !== "sent" && curStatus !== "submitted") {
      res.status(400).json({ error: `Quotation is already ${curStatus}` });
      return;
    }

    const now = new Date().toISOString();
    const history = parseJsonVal<Array<{ ts: string; event: string }>>(imsRow.history_json, []);
    history.push({
      ts: now,
      event: decision === "approved" ? `Approved by ${approverName}` : `Rejected by ${approverName}`,
    });
    const imsId = String(imsRow.id ?? "");
    await db.query(
      `UPDATE ims_quotations SET
         status = :status,
         history_json = :history,
         approved_at = IF(:status = 'approved', CURRENT_TIMESTAMP, approved_at),
         approved_by = IF(:status = 'approved', :approverName, approved_by),
         rejected_at = IF(:status = 'rejected', CURRENT_TIMESTAMP, rejected_at),
         rejected_by = IF(:status = 'rejected', :approverName, rejected_by)
       WHERE id = :id`,
      { id: imsId, status: decision, history: JSON.stringify(history), approverName },
    );

    const tenantId = Number(imsRow.tenant_id);
    const quoteNo = String(imsRow.quote_no ?? "");
    const party = String(imsRow.customer_company || imsRow.customer_name || imsId);

    await db
      .query(
        `INSERT INTO ims_quotation_alerts (id, tenant_id, quotation_id, message, is_read)
         VALUES (:id, :tenantId, :qid, :msg, 0)`,
        {
          id: randomUUID(),
          tenantId,
          qid: imsId,
          msg: `${quoteNo} ${decision} by ${approverName} (${party})`,
        },
      )
      .catch(() => undefined);

    await db
      .query(
        `INSERT INTO ims_events (tenant_id, actor_user_id, actor_name, event_type, entity_type, entity_id, summary, payload)
         VALUES (:tenantId, NULL, :actorName, :type, 'quotation', :qid, :summary, CAST(:payload AS JSON))`,
        {
          tenantId,
          actorName: approverName,
          type: decision === "approved" ? "quotation.approved" : "quotation.rejected",
          qid: imsId,
          summary: `${quoteNo} ${decision} by ${approverName}`.slice(0, 255),
          payload: JSON.stringify({ quoteNo, customerName: party, status: decision, action: `status:${decision}` }),
        },
      )
      .catch(() => undefined);

    if (host.notifyPublic) {
      await Promise.resolve(
        host.notifyPublic(tenantId, {
          eventType: decision === "approved" ? "document.quotation_approved" : "document.quotation_rejected",
          title: decision === "approved" ? "Quotation approved by customer" : "Quotation rejected by customer",
          body: `${quoteNo ? `${quoteNo} · ` : ""}${approverName} ${decision} the quotation${party ? ` (${party})` : ""}.`,
          href: `${host.appHref}?m=quotations&open=${imsId}`,
          entityType: "quotation",
          entityId: imsId,
          dedupeKey: `ims-quote-decide:${imsId}:${decision}`,
          severity: decision === "rejected" ? "urgent" : "attention",
          meta: { decision, quoteNo, approverName, decidedAt: now },
          expiresInHours: 336,
        }),
      ).catch(() => undefined);
    }

    const mapped = mapImsQuotationToPublic({
      ...imsRow,
      status: decision,
      history_json: history,
      approved_at: decision === "approved" ? now : imsRow.approved_at,
      approved_by: decision === "approved" ? approverName : imsRow.approved_by,
      rejected_at: decision === "rejected" ? now : imsRow.rejected_at,
      rejected_by: decision === "rejected" ? approverName : imsRow.rejected_by,
    });
    const company = await companyForQuotation(mapped.companySnapshot, tenantId);
    res.json({ quotation: mapped, company });
  });

  return router;
}
