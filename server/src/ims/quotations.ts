import type { Router } from "express";
import type { PoolConnection } from "mysql2/promise";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { signatureOf, signatureUpdateDecision } from "../lib/quotation-signature.js";
import { draftInvoiceNo, insertImsInvoice, upsertParty } from "./connect.js";
import { actorName, actorOf, isOwner, parse, qstr, recordEvent, requireAnyPerm, requirePerm, type ImsDeps } from "./context.js";
import { syncOpportunityAfterBomConvert, syncOpportunityAfterQuoteApproved } from "./crm.js";
import { exec, isoOf, json, money, one, rows, tsOf, tx, type Queryable } from "./db.js";
import { ImsError, badRequest, conflict, forbidden, normalizeImsWhatsAppPhone, notFound } from "./host.js";
import { isPartyCodeConflict } from "../parties/index.js";
import { addDaysISO, computeTotals, isIntraState, nameKey, round2, round3, todayISO, type ImsLineInput, docSeriesCode } from "./logic.js";
import { customFieldsFromJson, mergeCustomFieldValues, normalizeCustomFieldDefs, type CustomFieldDef } from "./custom-fields.js";
import { enqueueOpenDocChange, quotationOpenDocPayload } from "../lib/hybrid-sync/index.js";
import { milestonesFromJson, normalizeBillingMilestones } from "./quote-logic.js";
import {
  formatStructuredQuoteNo,
  maxStructuredQuoteSeq,
  normalizeQuoteNumbering,
  partyCodeOrNull,
  quoteMonthLikePatterns,
  quoteNoMatchesFormat,
  quoteNoRevisionSuffix,
  resolveQuoteCompanyCode,
  structuredCategoryCode,
  structuredClientCode,
  type QuoteNumberFormatKind,
} from "@jbt/shared";
import { loadQuoteNumbering } from "../lib/quote-numbering.js";
import { quotationNumberTaken, rewriteQuotationNumber } from "../lib/quote-number-rewrite.js";
import {
  computeQuoteTotals,
  clientQuoteNoSegment,
  formatV1QuoteNo,
  normalizeImsQuoteSettings,
  normalizeQuoteCategory,
  normalizeQuoteEngagement,
  normalizeQuoteStatus,
  normalizeQuoteTaxonomy,
  parseQuoteTrailingSeq,
  QUOTE_CATEGORIES,
  QUOTE_ENGAGEMENTS,
  QUOTE_STATUSES,
  taxonomyTypeLabel,
  type ImsQuoteSettings,
  type QuoteCategory,
  type QuoteEngagement,
  type QuoteExtraCharge,
  type QuoteGstOverride,
  type QuoteLineInput,
} from "./quote-logic.js";
import { getSettings, type ImsSettings } from "./settings.js";
import { assertDocRequiredFields } from "./doc-required-fields.js";
import { nextDocNo } from "./stock.js";
import { loadReservedQtyByItem } from "./stock-state.js";

type QuoteRow = {
  id: string;
  tenant_id: number;
  quote_no: string;
  revision: number;
  parent_quote_id: string | null;
  category: string;
  engagement: string;
  category_custom_label: string | null;
  status: string;
  quote_date: unknown;
  valid_until: unknown;
  follow_up_date: unknown;
  party_id: string | null;
  enquiry_id?: string | null;
  enquiry_no?: string | null;
  party_code?: string | null;
  customer_name: string;
  customer_company: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_country: string | null;
  customer_gstin: string | null;
  seller_gstin?: string | null;
  series_code?: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  customer_address: string | null;
  subtotal: string;
  discount_total: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  total_gst: string;
  buyback_less: string;
  round_off: string;
  grand_total: string;
  lines_json: unknown;
  extra_charge_json: unknown;
  gst_override_json: unknown;
  display_json: unknown;
  notes: string | null;
  billing_milestones_json?: unknown;
  custom_fields_json?: unknown;
  company_snapshot_json: unknown;
  history_json: unknown;
  prepared_by: string;
  prepared_by_phone: string | null;
  prepared_by_email: string | null;
  created_by_user_id: number | null;
  approval_token: string;
  finance_sent: number;
  approved_at: unknown;
  approved_by: string | null;
  rejected_at: unknown;
  rejected_by: string | null;
  converted_so_id: string | null;
  converted_invoice_id: string | null;
  converted_bom_id: string | null;
  so_no?: string | null;
  invoice_no?: string | null;
  bom_doc_no?: string | null;
  created_at: unknown;
  updated_at: unknown;
};

type DisplayJson = {
  showGstColumns?: boolean;
  showGstNote?: boolean;
  showDiscountColumns?: boolean;
  gstNote?: string;
  buybackLabel?: string;
  engagementCustomLabel?: string;
  /** Frozen "Category — For" display line (user-defined taxonomy labels). */
  typeDisplayLabel?: string;
  documentDiscount?: { mode: "percent" | "fixed"; value: number | string };
  roundOffMode?: "off" | "nearest" | "manual";
  roundOffManual?: number | string;
  /** Optional client/party code for quotation numbering (not a DB column). */
  customerCode?: string;
};

const clip = (v: unknown, max: number): string | null => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
};

const newApprovalToken = () => randomBytes(24).toString("hex");

function mapQuoteRow(r: QuoteRow) {
  const items = json<QuoteLineInput[]>(r.lines_json, []);
  const extraCharge = json<QuoteExtraCharge>(r.extra_charge_json, { label: "", amount: "", gst: 18 });
  const gstOverride = json<QuoteGstOverride>(r.gst_override_json, { mode: "auto", cgst: null, sgst: null, igst: null });
  const display = json<DisplayJson>(r.display_json, {});
  const history = json<Array<{ ts: string; event: string }>>(r.history_json, []);
  const companySnapshot = json<Record<string, unknown> | null>(r.company_snapshot_json, null);

  return {
    id: r.id,
    quoteNo: r.quote_no,
    revision: Number(r.revision ?? 1),
    parentQuoteId: r.parent_quote_id ?? null,
    category: normalizeQuoteCategory(r.category),
    engagement: normalizeQuoteEngagement(r.engagement),
    categoryCustomLabel: r.category_custom_label ?? "",
    engagementCustomLabel: display.engagementCustomLabel ?? "",
    typeDisplayLabel: display.typeDisplayLabel?.trim() || undefined,
    status: normalizeQuoteStatus(r.status),
    date: isoOf(r.quote_date),
    validTill: r.valid_until ? isoOf(r.valid_until) : "",
    followUpDate: r.follow_up_date ? isoOf(r.follow_up_date) : "",
    preparedBy: r.prepared_by ?? "",
    preparedByPhone: r.prepared_by_phone ?? "",
    preparedByEmail: r.prepared_by_email ?? "",
    createdByUserId: r.created_by_user_id == null ? undefined : Number(r.created_by_user_id),
    partyId: r.party_id ?? undefined,
    enquiryId: r.enquiry_id ?? null,
    enquiryNo: r.enquiry_no ?? null,
    customer: {
      name: r.customer_name ?? "",
      company: r.customer_company ?? "",
      code: display.customerCode || r.party_code || "",
      address: r.customer_address ?? "",
      city: r.customer_city ?? "",
      state: r.customer_state ?? "",
      country: r.customer_country ?? "India",
      gstin: r.customer_gstin ?? "",
      phone: r.customer_phone ?? "",
      email: r.customer_email ?? "",
    },
    items,
    extraCharge,
    gstOverride,
    showGstColumns: display.showGstColumns,
    showGstNote: display.showGstNote !== false,
    showDiscountColumns: display.showDiscountColumns !== false,
    gstNote: display.gstNote,
    buybackLabel: display.buybackLabel,
    documentDiscount: display.documentDiscount,
    roundOffMode: display.roundOffMode,
    roundOffManual: display.roundOffManual,
    notes: r.notes ?? "",
    billingMilestones: milestonesFromJson(r.billing_milestones_json),
    customFields: customFieldsFromJson(r.custom_fields_json),
    sellerGstin: r.seller_gstin ?? null,
    seriesCode: r.series_code ?? null,
    companySnapshot: companySnapshot ?? undefined,
    history,
    approvalToken: r.approval_token,
    financeSent: Boolean(r.finance_sent),
    approvedAt: tsOf(r.approved_at) ?? undefined,
    approvedBy: r.approved_by ?? undefined,
    rejectedAt: tsOf(r.rejected_at) ?? undefined,
    rejectedBy: r.rejected_by ?? undefined,
    _grandTotal: round2(money(r.grand_total)),
    totals: {
      subtotal: round2(money(r.subtotal)),
      discountTotal: round2(money(r.discount_total)),
      taxable: round2(money(r.taxable)),
      cgst: round2(money(r.cgst)),
      sgst: round2(money(r.sgst)),
      igst: round2(money(r.igst)),
      totalGst: round2(money(r.total_gst)),
      oldBuybackLess: round2(money(r.buyback_less)),
      roundOff: round2(money(r.round_off)),
      grand: round2(money(r.grand_total)),
    },
    conversions: {
      salesOrderId: r.converted_so_id ?? null,
      salesOrderNo: r.so_no ?? null,
      invoiceId: r.converted_invoice_id ?? null,
      invoiceNo: r.invoice_no ?? null,
      bomId: r.converted_bom_id ?? null,
      bomDocNo: r.bom_doc_no ?? null,
    },
    createdAt: tsOf(r.created_at) ?? "",
    updatedAt: tsOf(r.updated_at) ?? "",
  };
}

/** Load merged letterhead + quote settings, auto-falling back to host profile / brand when unset. */
export async function loadQuotationConfig(deps: ImsDeps, tenantId: number, settings: ImsSettings) {
  const hostProfile = deps.host.quotationProfile
    ? await deps.host.quotationProfile(tenantId).catch(() => null)
    : null;
  const brand = hostProfile ? null : await deps.host.brand(tenantId).catch(() => null);
  const legacyCompany = hostProfile?.legacyCompany ?? {};

  const profileQuoteTerms = hostProfile?.quoteTerms ?? {};
  const qs: ImsQuoteSettings = {
    ...settings.quoteSettings,
    termsByEngagement:
      Object.keys(settings.quoteSettings.termsByEngagement).length > 0
        ? settings.quoteSettings.termsByEngagement
        : (profileQuoteTerms as ImsQuoteSettings["termsByEngagement"]),
    // Profile taxonomy is the shared source of truth (also edited from /jbt/profile).
    taxonomy:
      hostProfile?.quoteTaxonomy != null
        ? normalizeQuoteTaxonomy(hostProfile.quoteTaxonomy)
        : settings.quoteSettings.taxonomy,
  };

  const name = String(hostProfile?.businessName || brand?.name || settings.businessName || legacyCompany.name || "Your Company").trim();
  const orgCode = name.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();
  const customPrefix =
    qs.quotePrefix ||
    (typeof legacyCompany.quotePrefix === "string" &&
    legacyCompany.quotePrefix.trim() &&
    legacyCompany.quotePrefix.trim().toUpperCase() !== "QT"
      ? legacyCompany.quotePrefix.trim().toUpperCase()
      : "");
  const quotePrefix = customPrefix || (orgCode ? `${orgCode}-QT` : "QT");

  const addressFromProfile = hostProfile?.address || brand?.address || "";

  const company = {
    name,
    logo: hostProfile?.logoUrl ?? brand?.logoUrl ?? null,
    logoLarge: hostProfile?.logoLargeUrl ?? brand?.logoLargeUrl ?? null,
    letterheadLogoMode:
      hostProfile?.letterheadLogoMode ?? brand?.letterheadLogoMode ?? "large",
    tagline: qs.tagline || String(legacyCompany.tagline ?? "Quotations · Service · Sales"),
    address: settings.address || addressFromProfile || String(legacyCompany.address ?? ""),
    state: settings.state || hostProfile?.state || brand?.state || String(legacyCompany.state ?? "Karnataka"),
    gstin: settings.gstin || hostProfile?.gstin || brand?.gstin || String(legacyCompany.gstin ?? ""),
    landline: qs.landline || String(legacyCompany.landline ?? ""),
    phone: hostProfile?.phone || brand?.phone || settings.phone || String(legacyCompany.phone ?? ""),
    email: hostProfile?.email || brand?.email || settings.email || String(legacyCompany.email ?? ""),
    salesEmail: qs.salesEmail || String(legacyCompany.salesEmail ?? ""),
    managerEmail: qs.managerEmail || String(legacyCompany.managerEmail ?? ""),
    website: qs.website || String(legacyCompany.website ?? ""),
    quotePrefix,
    place: qs.place || String(legacyCompany.place ?? "Bengaluru"),
    includeClientInQuoteNo: qs.includeClientInQuoteNo === true,
    clientQuoteNoSource: qs.clientQuoteNoSource === "name" ? "name" : "code",
    quoteNumbering: await loadQuoteNumbering(tenantId),
    documentAccentColor: hostProfile?.documentAccentColor ?? brand?.accent ?? "#2563eb",
    documentTextTone: hostProfile?.documentTextTone ?? "dark",
    documentFontFamily: qs.documentFontFamily || hostProfile?.documentFontFamily || "",
    documentFontSize: qs.documentFontSize || hostProfile?.documentFontSize || 12,
    documentFontWeight: qs.documentFontWeight || hostProfile?.documentFontWeight || 400,
    bankName: hostProfile?.bankName ?? settings.bankName ?? "",
    bankBranch: hostProfile?.bankBranch ?? "",
    bankAccount: hostProfile?.bankAccount ?? settings.bankAccountNo ?? "",
    bankIfsc: hostProfile?.bankIfsc ?? settings.bankIfsc ?? "",
    bankUpi: hostProfile?.bankUpi ?? settings.bankUpi ?? "",
    authorizedSignatureUrl: hostProfile?.authorizedSignatureUrl ?? null,
    documentFooter: hostProfile?.documentFooter ?? null,
    showGstinOnQuotation: hostProfile?.showGstinOnQuotation !== false,
  };

  const sendSettings = hostProfile?.sendSettings ?? null;
  return { company, quoteSettings: qs, sendSettings };
}

/**
 * Allocate the next quotation number per tenant_id atomically inside the transaction.
 * Supports V1 format (`PREFIX-CAT/ENG-YYYY/MM-0001`) and IMS FY format (`QTN/26-27/0001`).
 * Automatically seeds sequence past any existing quotes (including legacy Quotation V1) so numbers never collide.
 */
export async function allocateQuoteNo(
  conn: PoolConnection,
  tenantId: number,
  settings: ImsSettings,
  prefix: string,
  category: QuoteCategory,
  engagement: QuoteEngagement,
  quoteDate: string,
  client?: { code?: string | null; name?: string | null; company?: string | null },
  categoryCode?: string | null,
): Promise<string> {
  const numbering = await loadQuoteNumbering(tenantId, conn);
  if (numbering.format === "structured") {
    const ym = /^\d{4}-\d{2}/.test(quoteDate) ? quoteDate.slice(0, 7) : todayISO().slice(0, 7);
    const seqKey = "qtn:structured";
    const existingSeq = await one<{ seq_value: number }>(
      conn,
      `SELECT seq_value FROM ims_sequences WHERE tenant_id = :tenantId AND seq_key = :seqKey AND period = :ym FOR UPDATE`,
      { tenantId, seqKey, ym },
    );
    let nextNo: number;
    if (existingSeq) {
      nextNo = Number(existingSeq.seq_value) + 1;
      await exec(
        conn,
        `UPDATE ims_sequences SET seq_value = :nextNo WHERE tenant_id = :tenantId AND seq_key = :seqKey AND period = :ym`,
        { tenantId, seqKey, ym, nextNo },
      );
    } else {
      const yyyy = ym.slice(0, 4);
      const mm = ym.slice(5, 7);
      const [imsExisting, legacyExisting] = await Promise.all([
        rows<{ quote_no: string }>(
          conn,
          `SELECT quote_no FROM ims_quotations WHERE tenant_id = :tenantId AND (quote_no LIKE :slash OR quote_no LIKE :dash OR quote_no LIKE :compact)`,
          { tenantId, ...quoteMonthLikePatterns(yyyy, mm) },
        ),
        rows<{ doc_no: string }>(
          conn,
          `SELECT doc_no FROM document_records WHERE business_profile_id = :tenantId AND tool_id = 'quotationv1' AND (doc_no LIKE :slash OR doc_no LIKE :dash OR doc_no LIKE :compact)`,
          { tenantId, ...quoteMonthLikePatterns(yyyy, mm) },
        ).catch(() => []),
      ]);
      nextNo =
        maxStructuredQuoteSeq([
          ...imsExisting.map((r) => r.quote_no),
          ...legacyExisting.map((r) => r.doc_no),
        ]) + 1;
      await exec(
        conn,
        `INSERT INTO ims_sequences (tenant_id, seq_key, period, seq_value) VALUES (:tenantId, :seqKey, :ym, :nextNo)
         ON DUPLICATE KEY UPDATE seq_value = GREATEST(seq_value + 1, :nextNo)`,
        { tenantId, seqKey, ym, nextNo },
      );
    }
    const catFromSettings =
      settings.quoteSettings.taxonomy?.categories?.find((c) => c.key === category)?.code ??
      category.slice(0, 3).toUpperCase();
    return formatStructuredQuoteNo({
      companyCode: resolveQuoteCompanyCode(numbering, settings.businessName),
      productCode: numbering.productCode,
      clientCode: structuredClientCode(client ?? {}),
      categoryCode: structuredCategoryCode(categoryCode || catFromSettings, "OTH"),
      dateIso: quoteDate,
      seq: nextNo,
      dateSeparator: numbering.dateSeparator,
    });
  }
  if (settings.quoteSettings.numberingMode === "ims_fy") {
    const base = await nextDocNo(
      conn,
      tenantId,
      "quotation",
      settings.quoteSettings.quotePrefix || "QTN",
      quoteDate,
      docSeriesCode(settings),
    );
    if (!settings.quoteSettings.includeClientInQuoteNo) return base;
    const source = settings.quoteSettings.clientQuoteNoSource === "name" ? "name" : "code";
    const raw =
      source === "code"
        ? String(client?.code ?? "").trim() || String(client?.name ?? client?.company ?? "").trim()
        : String(client?.name ?? client?.company ?? client?.code ?? "").trim();
    const seg = clientQuoteNoSegment(raw);
    // Insert client segment after the company/prefix head: CODE-PREFIX-CLIENT-YYYY/MM-####
    const m = base.match(/^(.*?-)(\d{4}\/\d{2}-\d+)$/);
    return m ? `${m[1]}${seg}-${m[2]}` : `${base}-${seg}`;
  }
  const ym = /^\d{4}-\d{2}/.test(quoteDate) ? quoteDate.slice(0, 7) : todayISO().slice(0, 7);
  const seqKey = `qtn:${category}:${engagement}`;
  const existingSeq = await one<{ seq_value: number }>(
    conn,
    `SELECT seq_value FROM ims_sequences WHERE tenant_id = :tenantId AND seq_key = :seqKey AND period = :ym FOR UPDATE`,
    { tenantId, seqKey, ym },
  );

  let nextNo: number;
  if (existingSeq) {
    nextNo = Number(existingSeq.seq_value) + 1;
    await exec(
      conn,
      `UPDATE ims_sequences SET seq_value = :nextNo WHERE tenant_id = :tenantId AND seq_key = :seqKey AND period = :ym`,
      { tenantId, seqKey, ym, nextNo },
    );
  } else {
    // Seed past any existing IMS or legacy V1 quotes for the same category/engagement/month.
    const yyyy = ym.slice(0, 4);
    const mm = ym.slice(5, 7);
    const [imsExisting, legacyExisting] = await Promise.all([
      rows<{ quote_no: string }>(
        conn,
        `SELECT quote_no FROM ims_quotations WHERE tenant_id = :tenantId AND category = :category AND engagement = :engagement AND (quote_no LIKE :slash OR quote_no LIKE :dash OR quote_no LIKE :compact)`,
        { tenantId, category, engagement, ...quoteMonthLikePatterns(yyyy, mm) },
      ),
      rows<{ doc_no: string }>(
        conn,
        `SELECT doc_no FROM document_records WHERE business_profile_id = :tenantId AND tool_id = 'quotationv1' AND (doc_no LIKE :slash OR doc_no LIKE :dash OR doc_no LIKE :compact)`,
        { tenantId, ...quoteMonthLikePatterns(yyyy, mm) },
      ).catch(() => []),
    ]);
    let maxSeq = 0;
    for (const r of imsExisting) maxSeq = Math.max(maxSeq, parseQuoteTrailingSeq(r.quote_no));
    for (const r of legacyExisting) maxSeq = Math.max(maxSeq, parseQuoteTrailingSeq(r.doc_no));
    nextNo = maxSeq + 1;
    await exec(
      conn,
      `INSERT INTO ims_sequences (tenant_id, seq_key, period, seq_value) VALUES (:tenantId, :seqKey, :ym, :nextNo)
       ON DUPLICATE KEY UPDATE seq_value = GREATEST(seq_value + 1, :nextNo)`,
      { tenantId, seqKey, ym, nextNo },
    );
  }

  let clientSegment: string | null = null;
  if (settings.quoteSettings.includeClientInQuoteNo) {
    const source = settings.quoteSettings.clientQuoteNoSource === "name" ? "name" : "code";
    const raw =
      source === "code"
        ? String(client?.code ?? "").trim() || String(client?.name ?? client?.company ?? "").trim()
        : String(client?.name ?? client?.company ?? client?.code ?? "").trim();
    clientSegment = raw || "CLIENT";
  }
  return formatV1QuoteNo({
    prefix,
    category,
    engagement,
    dateIso: quoteDate,
    seq: nextNo,
    clientSegment,
    dateSeparator: numbering.dateSeparator,
  });
}

async function addAlert(db: Queryable, tenantId: number, quotationId: string | null, message: string) {
  const id = randomUUID();
  await exec(
    db,
    `INSERT INTO ims_quotation_alerts (id, tenant_id, quotation_id, message, is_read) VALUES (:id, :tenantId, :quotationId, :message, 0)`,
    { id, tenantId, quotationId, message: message.slice(0, 500) },
  ).catch(() => undefined);
  return { id, quotationId: quotationId ?? "", message, read: false, createdAt: new Date().toISOString() };
}

const ConvertSchema = z.object({
  target: z.enum(["sales_order", "invoice", "proforma", "bom"]),
});

export function registerQuotations(router: Router, deps: ImsDeps): void {
  /* ---------- Config & Send Status ---------- */
  router.get("/quotations/config", async (_req, res) => {
    const actor = actorOf(res);
    const settings = await getSettings(deps, actor.tenantId);
    const [{ company, quoteSettings, sendSettings }, emailStatus, whatsappConfig, legacyRow] = await Promise.all([
      loadQuotationConfig(deps, actor.tenantId, settings),
      deps.host.emailStatus
        ? deps.host.emailStatus(actor.tenantId).catch(() => ({ webhookConfigured: false }))
        : Promise.resolve({ webhookConfigured: false }),
      deps.host.whatsappStatus
        ? deps.host.whatsappStatus(actor.tenantId).catch(() => ({ canAutoAttach: false, cloudConfigured: false, webhookConfigured: false }))
        : Promise.resolve({ canAutoAttach: false, cloudConfigured: false, webhookConfigured: false }),
      one<{ n: number }>(
        deps.db,
        `SELECT COUNT(*) AS n FROM document_records d
         WHERE d.business_profile_id = :tenantId AND d.tool_id = 'quotationv1'
           AND NOT EXISTS (SELECT 1 FROM ims_quotations q WHERE q.tenant_id = :tenantId AND q.id = d.id)`,
        { tenantId: actor.tenantId },
      ).catch(() => ({ n: 0 })),
    ]);

    res.json({
      company,
      quoteSettings,
      sendSettings,
      emailWebhookConfigured: emailStatus.webhookConfigured,
      whatsappConfig,
      legacyCount: Number(legacyRow?.n ?? 0),
    });
  });

  /* ---------- List ---------- */
  router.get("/quotations", async (req, res) => {
    const actor = actorOf(res);
    const status = qstr(req.query.status, 24);
    const where = ["q.tenant_id = :tenantId"];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };
    if (status && (QUOTE_STATUSES as readonly string[]).includes(status)) {
      where.push("q.status = :status");
      params.status = status;
    }
    const list = await rows<QuoteRow>(
      deps.db,
      `SELECT q.*, so.so_no, inv.invoice_no, b.doc_no AS bom_doc_no, p.code AS party_code
       FROM ims_quotations q
       LEFT JOIN ims_sales_orders so ON so.tenant_id = q.tenant_id AND so.id = q.converted_so_id
       LEFT JOIN ims_invoices inv ON inv.tenant_id = q.tenant_id AND inv.id = q.converted_invoice_id
       LEFT JOIN ims_bom_docs b ON b.tenant_id = q.tenant_id AND b.id = q.converted_bom_id
       LEFT JOIN ims_parties p ON p.tenant_id = q.tenant_id AND p.id = q.party_id
       WHERE ${where.join(" AND ")}
       ORDER BY q.updated_at DESC
       LIMIT 2000`,
      params,
    );
    res.json({ quotations: list.map(mapQuoteRow) });
  });

  /* ---------- Alerts (V1 Notifications tab parity) ---------- */
  router.get("/quotations/alerts", async (_req, res) => {
    const actor = actorOf(res);
    const list = await rows<{ id: string; quotation_id: string | null; message: string; is_read: number; created_at: unknown }>(
      deps.db,
      `SELECT id, quotation_id, message, is_read, created_at FROM ims_quotation_alerts
       WHERE tenant_id = :tenantId ORDER BY created_at DESC LIMIT 200`,
      { tenantId: actor.tenantId },
    ).catch(() => []);
    res.json({
      notifications: list.map((a) => ({
        id: a.id,
        quotationId: a.quotation_id ?? "",
        message: a.message,
        read: Boolean(a.is_read),
        createdAt: tsOf(a.created_at) ?? "",
      })),
    });
  });

  router.post("/quotations/alerts", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales"]);
    const message = String(req.body?.message ?? "").trim();
    const quotationId = clip(req.body?.quotationId, 64);
    const notification = await addAlert(deps.db, actor.tenantId, quotationId, message || "Quotation update");
    res.status(201).json({ notification });
  });

  router.post("/quotations/alerts/read-all", async (_req, res) => {
    const actor = actorOf(res);
    const result = await exec(
      deps.db,
      `UPDATE ims_quotation_alerts SET is_read = 1 WHERE tenant_id = :tenantId AND is_read = 0`,
      { tenantId: actor.tenantId },
    );
    res.json({ ok: true, count: Number(result.affectedRows ?? 0) });
  });

  router.post("/quotations/alerts/:id/read", async (req, res) => {
    const actor = actorOf(res);
    await exec(
      deps.db,
      `UPDATE ims_quotation_alerts SET is_read = 1 WHERE tenant_id = :tenantId AND id = :id`,
      { tenantId: actor.tenantId, id: req.params.id },
    );
    res.json({ ok: true });
  });

  /* ---------- Activity / History ---------- */
  router.get("/quotations/activity", async (_req, res) => {
    const actor = actorOf(res);
    const list = await rows<{ id: number; actor_name: string | null; event_type: string; entity_id: string | null; summary: string; payload: unknown; created_at: unknown }>(
      deps.db,
      `SELECT id, actor_name, event_type, entity_id, summary, payload, created_at
       FROM ims_events
       WHERE tenant_id = :tenantId AND entity_type = 'quotation'
       ORDER BY id DESC LIMIT 500`,
      { tenantId: actor.tenantId },
    );
    const history = list.map((e) => {
      const p = json<Record<string, unknown>>(e.payload, {});
      return {
        id: String(e.id),
        quotationId: e.entity_id ?? "",
        quoteNo: typeof p.quoteNo === "string" ? p.quoteNo : null,
        customerName: typeof p.customerName === "string" ? p.customerName : "",
        typeLabel: typeof p.typeLabel === "string" ? p.typeLabel : "",
        status: typeof p.status === "string" ? p.status : "",
        grand: Number(p.grand ?? 0),
        savedAt: tsOf(e.created_at) ?? "",
        action: typeof p.action === "string" ? p.action : e.event_type,
        preparedBy: typeof p.preparedBy === "string" ? p.preparedBy : e.actor_name ?? "",
        summary: e.summary,
      };
    });
    res.json({ history });
  });

  /* ---------- Send Status & Outbound Email / WhatsApp (V1 Parity) ---------- */
  router.get("/quotations/send/email/status", async (_req, res) => {
    const actor = actorOf(res);
    const status = deps.host.emailStatus
      ? await deps.host.emailStatus(actor.tenantId).catch(() => ({ webhookConfigured: false }))
      : { webhookConfigured: false };
    res.json(status);
  });

  router.get("/quotations/send/whatsapp/status", async (_req, res) => {
    const actor = actorOf(res);
    const cfg = deps.host.whatsappStatus
      ? await deps.host.whatsappStatus(actor.tenantId).catch(() => ({ canAutoAttach: false, cloudConfigured: false, webhookConfigured: false }))
      : { canAutoAttach: false, cloudConfigured: false, webhookConfigured: false };
    res.json(cfg);
  });

  router.post("/quotations/send/email", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales"]);
    const to = String(req.body?.to ?? "").trim();
    const cc = String(req.body?.cc ?? "").trim();
    const subject = String(req.body?.subject ?? "").trim();
    const body = String(req.body?.message ?? req.body?.body ?? "").trim();
    const html = typeof req.body?.html === "string" && req.body.html.trim() ? req.body.html.trim() : undefined;
    const templateId = String(req.body?.templateId ?? "").trim() || undefined;
    const replyTo = String(req.body?.replyTo ?? "").trim() || undefined;
    const fromName = String(req.body?.fromName ?? "").trim() || undefined;
    const fromEmail = String(req.body?.fromEmail ?? "").trim() || undefined;
    const queueOnly = Boolean(req.body?.queueOnly);
    const quotationId = clip(req.body?.quotationId, 64);
    const quoteNo = clip(req.body?.quoteNo, 64);

    if (!to) throw badRequest("Email To is required");
    if (!subject || !body) throw badRequest("Subject and message are required");

    if (!deps.host.sendEmail) {
      res.json({
        ok: true,
        delivered: false,
        via: "mailto",
        outboxId: null,
        webhookConfigured: false,
        hint: "Email delivery is not configured on this host — open mailto or download PDF to attach.",
      });
      return;
    }

    try {
      const result = await deps.host.sendEmail(actor, actor.tenantId, {
        toolId: "imsdealer",
        entityType: "quotation",
        entityId: quotationId,
        refNo: quoteNo,
        to,
        cc: cc || undefined,
        subject,
        body,
        html,
        templateId,
        replyTo,
        fromName,
        fromEmail,
        filename: req.body?.filename ? String(req.body.filename) : null,
        pdfBase64: req.body?.pdfBase64 ? String(req.body.pdfBase64) : null,
        kind: "ims.quotation.send",
        queueOnly,
        meta: { quotationId, quoteNo },
      });

      if (result.error) {
        res.status(502).json({
          error: result.error,
          outboxId: result.outboxId ?? null,
          outbox: result.outbox,
          hint: result.hint,
        });
        return;
      }

      if (result.delivered) {
        await deps.host
          .audit(actor, "quotation.send.email", "quotation", quotationId ?? "", { quoteNo, to, cc, via: result.via, outboxId: result.outboxId }, req.ip)
          .catch(() => undefined);
        await addAlert(deps.db, actor.tenantId, quotationId, `${quoteNo ?? "Quotation"} emailed to ${to}`);
        deps.host.notifyOutbound?.(actor.tenantId, {
          channel: "email",
          title: "Quotation emailed",
          body: `${quoteNo ?? "Quotation"} sent to ${to}${cc ? ` (cc ${cc})` : ""}.`,
          entityType: "quotation",
          entityId: quotationId ?? "",
          href: quotationId ? `/ims?m=quotations&open=${quotationId}` : "/ims?m=quotations",
        });
        res.json({
          ok: true,
          delivered: true,
          via: result.via,
          outboxId: result.outboxId ?? null,
          outbox: result.outbox,
        });
        return;
      }

      await addAlert(deps.db, actor.tenantId, quotationId, `${quoteNo ?? "Quotation"} email ${queueOnly ? "queued" : "prepared"} for ${to}`);
      res.json({
        ok: true,
        delivered: false,
        via: result.via,
        outboxId: result.outboxId ?? null,
        outbox: result.outbox,
        webhookConfigured: Boolean(result.webhookConfigured),
        hint: result.hint,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Email send failed", outboxId: null });
    }
  });

  router.post("/quotations/send/whatsapp", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales"]);
    const message = String(req.body?.message ?? "").trim();
    const filename = String(req.body?.filename ?? "quotation.pdf").trim() || "quotation.pdf";
    const pdfBase64 = String(req.body?.pdfBase64 ?? "").trim();
    const quotationId = clip(req.body?.quotationId, 64);
    const quoteNo = clip(req.body?.quoteNo, 64);
    const phonesRaw = Array.isArray(req.body?.phones) ? (req.body.phones as unknown[]) : [];
    const phones = [...new Set(phonesRaw.map((p) => normalizeImsWhatsAppPhone(String(p ?? ""))).filter((p): p is string => p.length >= 10))];

    if (!phones.length) throw badRequest("At least one WhatsApp number is required");
    if (!message) throw badRequest("WhatsApp message is required");
    if (!pdfBase64) throw badRequest("PDF attachment is required");

    if (!deps.host.sendWhatsApp) {
      res.json({
        ok: true,
        delivered: false,
        via: "manual",
        hint: "Configure WhatsApp integration for automatic PDF delivery.",
      });
      return;
    }

    const result = await deps.host.sendWhatsApp(actor, actor.tenantId, {
      phones,
      message,
      filename,
      pdfBase64,
      kind: "ims.quotation.send",
      entityId: quotationId,
      refNo: quoteNo,
    });
    if (result.error) {
      res.status(502).json({ error: result.error, errors: result.errors });
      return;
    }
    if (!result.delivered) {
      res.json({ ok: true, delivered: false, via: result.via, hint: result.hint });
      return;
    }
    await addAlert(
      deps.db,
      actor.tenantId,
      quotationId,
      `${quoteNo ?? "Quotation"} ${result.via === "cloud" ? "sent" : "queued"} on WhatsApp for ${result.sent.join(", ")}`,
    );
    if (result.via === "cloud") {
      deps.host.notifyOutbound?.(actor.tenantId, {
        channel: "whatsapp",
        title: "Quotation sent on WhatsApp",
        body: `${quoteNo ?? "Quotation"} delivered to ${result.sent.join(", ")}.`,
        entityType: "quotation",
        entityId: quotationId ?? "",
        href: quotationId ? `/ims?m=quotations&open=${quotationId}` : "/ims?m=quotations",
      });
    }
    res.json({ ok: true, delivered: true, via: result.via, sent: result.sent, errors: result.errors });
  });

  router.post("/quotations/follow-up-reminders/run-now", async (req, res) => {
    const actor = actorOf(res);
    if (!isOwner(res)) throw forbidden("Only the business owner can run follow-up reminders manually.");
    const result = deps.host.runFollowUpReminders
      ? await deps.host.runFollowUpReminders(actor.tenantId)
      : { date: todayISO(), sent: 0, queued: 0 };
    await recordEvent(deps, actor, {
      type: "quotation.followup_reminders.run",
      entityType: "quotation",
      entityId: String(actor.tenantId),
      summary: `Ran quotation follow-up reminders (${result.sent} sent, ${result.queued} queued)`,
      payload: result,
      ip: req.ip,
    });
    res.json({ ok: true, ...result });
  });

  /* ---------- Idempotent Legacy V1 Import ---------- */
  router.post("/quotations/import-legacy", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales", "settings"]);
    const legacyRows = await rows<{
      id: string;
      doc_no: string;
      doc_date: unknown;
      extra_date: unknown;
      party_name: string | null;
      grand_total: string | number;
      status: string;
      data: unknown;
      created_at: unknown;
      updated_at: unknown;
    }>(
      deps.db,
      `SELECT id, doc_no, doc_date, extra_date, party_name, grand_total, status, data, created_at, updated_at
       FROM document_records
       WHERE business_profile_id = :tenantId AND tool_id = 'quotationv1'
       ORDER BY created_at ASC`,
      { tenantId: actor.tenantId },
    ).catch(() => []);

    const settings = await getSettings(deps, actor.tenantId);
    const { company } = await loadQuotationConfig(deps, actor.tenantId, settings);
    let imported = 0;
    let skipped = 0;

    for (const r of legacyRows) {
      const exists = await one<{ id: string }>(
        deps.db,
        `SELECT id FROM ims_quotations WHERE tenant_id = :tenantId AND (id = :id OR quote_no = :quoteNo) LIMIT 1`,
        { tenantId: actor.tenantId, id: r.id, quoteNo: r.doc_no },
      );
      if (exists) {
        skipped += 1;
        continue;
      }
      const d = json<Record<string, unknown>>(r.data, {});
      const c = (d.customer && typeof d.customer === "object" ? (d.customer as Record<string, unknown>) : {}) as Record<string, unknown>;
      const items = Array.isArray(d.items) ? (d.items as QuoteLineInput[]) : [];
      const extraCharge = (d.extraCharge as QuoteExtraCharge | undefined) ?? { label: "", amount: "", gst: 18 };
      const gstOverride = (d.gstOverride as QuoteGstOverride | undefined) ?? { mode: "auto", cgst: null, sgst: null, igst: null };
      const totals = computeQuoteTotals({
        items,
        extraCharge,
        gstOverride,
        customerState: String(c.state ?? ""),
        companyState: company.state,
      });
      const quoteDate = isoOf(r.doc_date) || String(d.date ?? todayISO());
      const validTill = r.extra_date ? isoOf(r.extra_date) : clip(d.validTill, 10);
      const followUpDate = clip(d.followUpDate, 10);
      const token = clip(d.approvalToken, 64) ?? newApprovalToken();

      await exec(
        deps.db,
        `INSERT INTO ims_quotations (
           id, tenant_id, quote_no, revision, category, engagement, category_custom_label, status,
           quote_date, valid_until, follow_up_date, party_id,
           customer_name, customer_company, customer_city, customer_state, customer_country, customer_gstin, customer_phone, customer_email, customer_address,
           subtotal, discount_total, taxable, cgst, sgst, igst, total_gst, buyback_less, round_off, grand_total,
           lines_json, extra_charge_json, gst_override_json, display_json, notes, company_snapshot_json, history_json,
           prepared_by, prepared_by_phone, prepared_by_email, created_by_user_id,
           approval_token, finance_sent, approved_by, rejected_by
         ) VALUES (
           :id, :tenantId, :quoteNo, 1, :category, :engagement, :catCustom, :status,
           :quoteDate, :validUntil, :followUpDate, :partyId,
           :cName, :cCompany, :cCity, :cState, :cCountry, :cGstin, :cPhone, :cEmail, :cAddress,
           :subtotal, :discountTotal, :taxable, :cgst, :sgst, :igst, :totalGst, :buybackLess, :roundOff, :grandTotal,
           :linesJson, :extraJson, :gstJson, :displayJson, :notes, :snapshotJson, :historyJson,
           :preparedBy, :preparedByPhone, :preparedByEmail, :createdByUserId,
           :approvalToken, :financeSent, :approvedBy, :rejectedBy
         )`,
        {
          id: r.id,
          tenantId: actor.tenantId,
          quoteNo: String(r.doc_no || d.quoteNo || r.id).slice(0, 64),
          category: normalizeQuoteCategory(d.category),
          engagement: normalizeQuoteEngagement(d.engagement),
          catCustom: clip(d.categoryCustomLabel, 120),
          status: normalizeQuoteStatus(r.status || d.status),
          quoteDate,
          validUntil: validTill,
          followUpDate,
          partyId: clip(d.partyId, 64),
          cName: clip(c.name || r.party_name, 200) ?? "Customer",
          cCompany: clip(c.company, 200),
          cCity: clip(c.city, 80),
          cState: clip(c.state, 80),
          cCountry: clip(c.country, 80) ?? "India",
          cGstin: clip(c.gstin, 20)?.toUpperCase() ?? null,
          cPhone: clip(c.phone, 40),
          cEmail: clip(c.email, 180),
          cAddress: clip(c.address, 500),
          subtotal: round2(totals.subtotal),
          discountTotal: round2(totals.discountTotal),
          taxable: round2(totals.taxable),
          cgst: round2(totals.cgst),
          sgst: round2(totals.sgst),
          igst: round2(totals.igst),
          totalGst: round2(totals.totalGst),
          buybackLess: round2(totals.oldBuybackLess),
          roundOff: round2(totals.roundOff),
          grandTotal: round2(Number(r.grand_total) || totals.grand),
          linesJson: JSON.stringify(items),
          extraJson: JSON.stringify(extraCharge),
          gstJson: JSON.stringify(gstOverride),
          displayJson: JSON.stringify({
            showGstColumns: typeof d.showGstColumns === "boolean" ? d.showGstColumns : true,
            showGstNote: typeof d.showGstNote === "boolean" ? d.showGstNote : true,
            showDiscountColumns: typeof d.showDiscountColumns === "boolean" ? d.showDiscountColumns : true,
            gstNote: typeof d.gstNote === "string" ? d.gstNote : undefined,
            buybackLabel: typeof d.buybackLabel === "string" ? d.buybackLabel : undefined,
            engagementCustomLabel: clip(d.engagementCustomLabel, 120) ?? undefined,
            typeDisplayLabel: clip(d.typeDisplayLabel, 160) ?? undefined,
            customerCode: clip((d.customer as { code?: string } | undefined)?.code, 40) ?? undefined,
          }),
          notes: clip(d.notes, 8000),
          snapshotJson: d.companySnapshot ? JSON.stringify(d.companySnapshot) : null,
          historyJson: JSON.stringify(Array.isArray(d.history) ? d.history : []),
          preparedBy: clip(d.preparedBy, 120) ?? "",
          preparedByPhone: clip(d.preparedByPhone, 40),
          preparedByEmail: clip(d.preparedByEmail, 180),
          createdByUserId: typeof d.createdByUserId === "number" ? d.createdByUserId : null,
          approvalToken: token,
          financeSent: d.financeSent ? 1 : 0,
          approvedBy: clip(d.approvedBy, 120),
          rejectedBy: clip(d.rejectedBy, 120),
        },
      );
      imported += 1;
    }

    if (imported > 0) {
      await recordEvent(deps, actor, {
        type: "quotation.import_legacy",
        entityType: "quotation",
        entityId: "bulk",
        summary: `Imported ${imported} existing Quotation V1 record${imported === 1 ? "" : "s"} into IMS`,
        payload: { imported, skipped },
        ip: req.ip,
      });
    }
    res.json({ imported, skipped });
  });

  /* ---------- Get Single + Live ATP Stock ---------- */
  router.get("/quotations/:id", async (req, res) => {
    const actor = actorOf(res);
    const row = await one<QuoteRow>(
      deps.db,
      `SELECT q.*, so.so_no, inv.invoice_no, b.doc_no AS bom_doc_no, p.code AS party_code
       FROM ims_quotations q
       LEFT JOIN ims_sales_orders so ON so.tenant_id = q.tenant_id AND so.id = q.converted_so_id
       LEFT JOIN ims_invoices inv ON inv.tenant_id = q.tenant_id AND inv.id = q.converted_invoice_id
       LEFT JOIN ims_bom_docs b ON b.tenant_id = q.tenant_id AND b.id = q.converted_bom_id
       LEFT JOIN ims_parties p ON p.tenant_id = q.tenant_id AND p.id = q.party_id
       WHERE q.tenant_id = :tenantId AND q.id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id: req.params.id },
    );
    if (!row) throw notFound("Quotation");

    const mapped = mapQuoteRow(row);
    const itemIds = [...new Set(mapped.items.map((i) => i.itemId).filter((x): x is string => Boolean(x)))];
    let stockByItem: Record<string, { currentStock: number; reserved: number; free: number; unit: string }> = {};
    if (itemIds.length) {
      const [itemRows, reservedMap] = await Promise.all([
        rows<{ id: string; current_stock: string; unit: string }>(
          deps.db,
          `SELECT id, current_stock, unit FROM ims_items WHERE tenant_id = :tenantId AND id IN (:ids)`,
          { tenantId: actor.tenantId, ids: itemIds },
        ),
        loadReservedQtyByItem(deps.db, actor.tenantId),
      ]);
      stockByItem = Object.fromEntries(
        itemRows.map((i) => {
          const cur = round3(money(i.current_stock));
          const reserved = reservedMap.get(i.id) ?? 0;
          return [i.id, { currentStock: cur, reserved, free: round3(Math.max(0, cur - reserved)), unit: i.unit }];
        }),
      );
    }

    res.json({ quotation: mapped, stockByItem });
  });

  /* ---------- Create / Update (Full V1 Parity) ---------- */
  router.post("/quotations", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales"]);

    const body = (req.body?.quotation ?? req.body ?? {}) as Record<string, unknown>;
    const customer = (body.customer && typeof body.customer === "object" ? (body.customer as Record<string, unknown>) : {}) as Record<string, unknown>;
    if (!String(body.preparedBy ?? "").trim() || !String(customer.name ?? "").trim() || !String(customer.phone ?? "").trim()) {
      throw badRequest("Prepared By, Customer Name, and Customer Phone are required");
    }

    const settings = await getSettings(deps, actor.tenantId);
    const { company, quoteSettings } = await loadQuotationConfig(deps, actor.tenantId, settings);
    const category = normalizeQuoteCategory(body.category, quoteSettings.taxonomy);
    const engagement = normalizeQuoteEngagement(body.engagement, quoteSettings.taxonomy);
    const status = normalizeQuoteStatus(body.status);
    const quoteDate = clip(body.date, 10) ?? todayISO();
    const validTill = clip(body.validTill, 10) ?? (settings.quoteSettings.defaultValidityDays > 0 ? addDaysISO(quoteDate, settings.quoteSettings.defaultValidityDays) : null);
    const followUpDate = clip(body.followUpDate, 10);
    const rawItems = Array.isArray(body.items) ? (body.items as QuoteLineInput[]) : [];
    const extraCharge = (body.extraCharge as QuoteExtraCharge | undefined) ?? { label: "", amount: "", gst: 18 };
    const gstOverride = (body.gstOverride as QuoteGstOverride | undefined) ?? { mode: "auto", cgst: null, sgst: null, igst: null };
    const documentDiscount =
      body.documentDiscount && typeof body.documentDiscount === "object"
        ? (body.documentDiscount as { mode: "percent" | "fixed"; value: number | string })
        : undefined;
    const commonDiscountOn = (() => {
      const raw = documentDiscount?.value;
      if (raw == null || raw === "") return false;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0;
    })();
    const items = commonDiscountOn ? rawItems.map((it) => ({ ...it, discount: 0 })) : rawItems;
    const roundOffMode =
      body.roundOffMode === "off" || body.roundOffMode === "manual" || body.roundOffMode === "nearest"
        ? body.roundOffMode
        : undefined;
    const totals = computeQuoteTotals({
      items,
      extraCharge,
      gstOverride,
      documentDiscount,
      roundOffMode,
      roundOffManual: body.roundOffManual as number | string | undefined,
      customerState: String(customer.state ?? ""),
      companyState: company.state,
    });
    const historyAction = String(req.body?.historyAction ?? "");

    if (status === "submitted" || status === "sent" || status === "approved") {
      assertDocRequiredFields(
        "quotation",
        settings.docRequiredFields,
        {
          validUntil: validTill,
          customerPhone: customer.phone,
          customerEmail: customer.email,
          customerGstin: customer.gstin,
          preparedBy: body.preparedBy,
          followUpDate,
        },
        `${status === "submitted" ? "submitting" : status === "sent" ? "sending" : "approving"} this quotation`,
      );
    }

    const saved = await tx(deps.db, async (conn) => {
      const incomingId = clip(body.id, 64);
      const existing = incomingId
        ? await one<QuoteRow>(
            conn,
            `SELECT * FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
            { tenantId: actor.tenantId, id: incomingId },
          )
        : null;

      const isNew = !existing;
      const id = existing ? existing.id : incomingId || randomUUID();

      // Creator signature lock (100% V1 parity).
      let forcedSignature: { before: Record<string, string>; after: Record<string, string> } | null = null;
      if (existing) {
        const before = signatureOf({
          preparedBy: existing.prepared_by,
          preparedByPhone: existing.prepared_by_phone,
          preparedByEmail: existing.prepared_by_email,
        });
        const after = signatureOf(body);
        const decision = signatureUpdateDecision({
          before,
          after,
          userId: actor.userId,
          creatorUserId: existing.created_by_user_id,
          role: isOwner(res) ? "owner" : actor.role,
          force: req.body?.forceSignature === true,
        });
        if (decision === "locked") {
          throw forbidden(
            `The signature on ${existing.quote_no} is locked to ${before.preparedBy || "the user who saved it"}. Only the Business Owner can force an update.`,
          );
        }
        if (decision === "forced") forcedSignature = { before, after };
      }

      // Upsert customer into shared Party Registry (jbt_parties / ims_parties).
      let partyId = clip(body.partyId, 64) ?? existing?.party_id ?? null;
      try {
        const enteredCode = partyCodeOrNull(customer.code);
        const up = await upsertParty(conn, actor, {
          kind: "customer",
          name: String(customer.company || customer.name),
          code: enteredCode,
          contactPerson: customer.company ? String(customer.name) : null,
          mobile: clip(customer.phone, 40),
          email: clip(customer.email, 180),
          gstin: clip(customer.gstin, 20),
          address: clip(customer.address, 500),
          city: clip(customer.city, 80),
          state: clip(customer.state, 80),
        });
        partyId = up.id;
        if (!enteredCode && up.code) customer.code = up.code;
        else if (enteredCode) customer.code = enteredCode;
      } catch (err) {
        if (err instanceof ImsError || isPartyCodeConflict(err)) throw err;
        /* non-fatal for unrelated registry issues */
      }

      const quoteNo =
        existing?.quote_no ||
        clip(body.quoteNo, 64) ||
        (await allocateQuoteNo(conn, actor.tenantId, settings, company.quotePrefix, category, engagement, quoteDate, {
          // Prefer explicit client/party code; fallback firm/name (never GSTIN).
          code: clip(customer.code, 40) || clip(customer.company, 40) || clip(customer.name, 40),
          name: clip(customer.name, 120),
          company: clip(customer.company, 120),
        }, quoteSettings.taxonomy.categories.find((c) => c.key === category)?.code));

      const approvalToken = existing?.approval_token || clip(body.approvalToken, 64) || newApprovalToken();
      const nowIso = new Date().toISOString();
      const history = Array.isArray(body.history) ? [...(body.history as Array<{ ts: string; event: string }>)] : [];
      if (forcedSignature) {
        history.push({
          ts: nowIso,
          event: `Signature force-updated by Business Owner: ${forcedSignature.before.preparedBy || "—"} → ${forcedSignature.after.preparedBy || "—"}`,
        });
      }

      const engagementCustomLabel = clip(body.engagementCustomLabel, 120) ?? undefined;
      const categoryCustomLabel = clip(body.categoryCustomLabel, 120) ?? undefined;
      const typeDisplayLabel =
        clip(body.typeDisplayLabel, 160) ||
        taxonomyTypeLabel(
          quoteSettings.taxonomy,
          category,
          engagement,
          categoryCustomLabel ?? undefined,
          engagementCustomLabel,
        );
      const display: DisplayJson = {
        showGstColumns: typeof body.showGstColumns === "boolean" ? body.showGstColumns : settings.quoteSettings.defaultShowGstColumns,
        showDiscountColumns: commonDiscountOn
          ? false
          : typeof body.showDiscountColumns === "boolean"
            ? body.showDiscountColumns
            : settings.quoteSettings.defaultShowDiscountColumns,
        showGstNote: typeof body.showGstNote === "boolean" ? body.showGstNote : settings.quoteSettings.defaultShowGstNote !== false,
        gstNote: typeof body.gstNote === "string" ? body.gstNote : undefined,
        buybackLabel: typeof body.buybackLabel === "string" ? body.buybackLabel : undefined,
        engagementCustomLabel,
        typeDisplayLabel,
        documentDiscount,
        roundOffMode,
        roundOffManual:
          body.roundOffManual !== undefined && body.roundOffManual !== null
            ? (body.roundOffManual as number | string)
            : undefined,
        customerCode: clip(customer.code, 40) ?? undefined,
      };
      const snapshot = body.companySnapshot && typeof body.companySnapshot === "object" ? body.companySnapshot : company;

      const params = {
        id,
        tenantId: actor.tenantId,
        quoteNo,
        category,
        engagement,
        catCustom: categoryCustomLabel,
        status,
        quoteDate,
        validUntil: validTill,
        followUpDate,
        partyId,
        cName: clip(customer.name, 200) ?? "Customer",
        cCompany: clip(customer.company, 200),
        cCity: clip(customer.city, 80),
        cState: clip(customer.state, 80),
        cCountry: clip(customer.country, 80) ?? "India",
        cGstin: clip(customer.gstin, 20)?.toUpperCase() ?? null,
        cPhone: clip(customer.phone, 40),
        cEmail: clip(customer.email, 180),
        cAddress: clip(customer.address, 500),
        subtotal: round2(totals.subtotal),
        discountTotal: round2(totals.discountTotal),
        taxable: round2(totals.taxable),
        cgst: round2(totals.cgst),
        sgst: round2(totals.sgst),
        igst: round2(totals.igst),
        totalGst: round2(totals.totalGst),
        buybackLess: round2(totals.oldBuybackLess),
        roundOff: round2(totals.roundOff),
        grandTotal: round2(totals.grand),
        linesJson: JSON.stringify(items),
        extraJson: JSON.stringify(extraCharge),
        gstJson: JSON.stringify(gstOverride),
        displayJson: JSON.stringify(display),
        notes: clip(body.notes, 8000),
        milestonesJson: (() => {
          if (!Object.prototype.hasOwnProperty.call(body, "billingMilestones") && existing) {
            return existing.billing_milestones_json
              ? typeof existing.billing_milestones_json === "string"
                ? existing.billing_milestones_json
                : JSON.stringify(existing.billing_milestones_json)
              : null;
          }
          try {
            const ms = normalizeBillingMilestones(body.billingMilestones);
            return ms.length ? JSON.stringify(ms) : null;
          } catch (err) {
            throw badRequest(err instanceof Error ? err.message : "Invalid billing milestones");
          }
        })(),
        customFieldsJson: await (async () => {
          if (!Object.prototype.hasOwnProperty.call(body, "customFields") && existing) {
            return existing.custom_fields_json
              ? typeof existing.custom_fields_json === "string"
                ? existing.custom_fields_json
                : JSON.stringify(existing.custom_fields_json)
              : null;
          }
          const defRows = await rows<{ field_key: string; label: string; field_type: string; required: number; show_on_doc: number; sort_no: number; active: number }>(
            deps.db,
            `SELECT field_key, label, field_type, required, show_on_doc, sort_no, active
             FROM ims_custom_field_defs WHERE tenant_id = :tenantId AND entity = 'quotation'`,
            { tenantId: actor.tenantId },
          );
          const defs: CustomFieldDef[] = normalizeCustomFieldDefs(
            defRows.map((d) => ({
              key: d.field_key,
              label: d.label,
              type: d.field_type,
              required: Boolean(d.required),
              showOnDoc: Boolean(d.show_on_doc),
              sortNo: d.sort_no,
              active: Boolean(d.active),
            })),
          );
          try {
            return JSON.stringify(mergeCustomFieldValues(defs, body.customFields, { enforceRequired: true }));
          } catch (err) {
            throw badRequest(err instanceof Error ? err.message : "Invalid custom fields");
          }
        })(),
        snapshotJson: JSON.stringify(snapshot),
        historyJson: JSON.stringify(history),
        preparedBy: clip(body.preparedBy, 120) ?? actorName(actor),
        preparedByPhone: clip(body.preparedByPhone, 40),
        preparedByEmail: clip(body.preparedByEmail, 180),
        createdByUserId: existing ? existing.created_by_user_id : actor.userId,
        approvalToken,
        financeSent: body.financeSent ? 1 : 0,
        approvedBy: clip(body.approvedBy, 120) ?? existing?.approved_by ?? null,
        rejectedBy: clip(body.rejectedBy, 120) ?? existing?.rejected_by ?? null,
      };

      const sellerParams = {
        ...params,
        sellerGstin: settings.gstin ?? null,
        seriesCode: docSeriesCode(settings) || null,
      };

      if (isNew) {
        await exec(
          conn,
          `INSERT INTO ims_quotations (
             id, tenant_id, quote_no, revision, category, engagement, category_custom_label, status,
             quote_date, valid_until, follow_up_date, party_id,
             customer_name, customer_company, customer_city, customer_state, customer_country, customer_gstin, customer_phone, customer_email, customer_address,
             seller_gstin, series_code,
             subtotal, discount_total, taxable, cgst, sgst, igst, total_gst, buyback_less, round_off, grand_total,
             lines_json, extra_charge_json, gst_override_json, display_json, notes, billing_milestones_json, custom_fields_json, company_snapshot_json, history_json,
             prepared_by, prepared_by_phone, prepared_by_email, created_by_user_id,
             approval_token, finance_sent, approved_by, rejected_by
           ) VALUES (
             :id, :tenantId, :quoteNo, 1, :category, :engagement, :catCustom, :status,
             :quoteDate, :validUntil, :followUpDate, :partyId,
             :cName, :cCompany, :cCity, :cState, :cCountry, :cGstin, :cPhone, :cEmail, :cAddress,
             :sellerGstin, :seriesCode,
             :subtotal, :discountTotal, :taxable, :cgst, :sgst, :igst, :totalGst, :buybackLess, :roundOff, :grandTotal,
             :linesJson, :extraJson, :gstJson, :displayJson, :notes, :milestonesJson, :customFieldsJson, :snapshotJson, :historyJson,
             :preparedBy, :preparedByPhone, :preparedByEmail, :createdByUserId,
             :approvalToken, :financeSent, :approvedBy, :rejectedBy
           )`,
          sellerParams,
        );
      } else {
        await exec(
          conn,
          `UPDATE ims_quotations SET
             category = :category, engagement = :engagement, category_custom_label = :catCustom, status = :status,
             quote_date = :quoteDate, valid_until = :validUntil, follow_up_date = :followUpDate, party_id = :partyId,
             customer_name = :cName, customer_company = :cCompany, customer_city = :cCity, customer_state = :cState,
             customer_country = :cCountry,
             customer_gstin = :cGstin, customer_phone = :cPhone, customer_email = :cEmail, customer_address = :cAddress,
             seller_gstin = COALESCE(seller_gstin, :sellerGstin),
             series_code = COALESCE(series_code, :seriesCode),
             subtotal = :subtotal, discount_total = :discountTotal, taxable = :taxable,
             cgst = :cgst, sgst = :sgst, igst = :igst, total_gst = :totalGst,
             buyback_less = :buybackLess, round_off = :roundOff, grand_total = :grandTotal,
             lines_json = :linesJson, extra_charge_json = :extraJson, gst_override_json = :gstJson, display_json = :displayJson,
             notes = :notes, billing_milestones_json = :milestonesJson, custom_fields_json = :customFieldsJson,
             company_snapshot_json = :snapshotJson, history_json = :historyJson,
             prepared_by = :preparedBy, prepared_by_phone = :preparedByPhone, prepared_by_email = :preparedByEmail,
             finance_sent = :financeSent, approved_by = :approvedBy, rejected_by = :rejectedBy
           WHERE tenant_id = :tenantId AND id = :id`,
          sellerParams,
        );
      }

      const fresh = await one<QuoteRow>(
        conn,
        `SELECT q.*, so.so_no, inv.invoice_no, b.doc_no AS bom_doc_no, p.code AS party_code
         FROM ims_quotations q
         LEFT JOIN ims_sales_orders so ON so.tenant_id = q.tenant_id AND so.id = q.converted_so_id
         LEFT JOIN ims_invoices inv ON inv.tenant_id = q.tenant_id AND inv.id = q.converted_invoice_id
         LEFT JOIN ims_bom_docs b ON b.tenant_id = q.tenant_id AND b.id = q.converted_bom_id
         LEFT JOIN ims_parties p ON p.tenant_id = q.tenant_id AND p.id = q.party_id
         WHERE q.tenant_id = :tenantId AND q.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id },
      );
      return { isNew, row: fresh!, forcedSignature, prevStatus: existing?.status ?? null };
    });

    const mapped = mapQuoteRow(saved.row);
    if (mapped.status === "draft" || mapped.status === "sent") {
      await enqueueOpenDocChange(deps.db, {
        tenantId: actor.tenantId,
        entityType: "quotation",
        entityId: mapped.id,
        op: "upsert",
        payload: quotationOpenDocPayload(mapped),
      }).catch(() => null);
    }
    const actionLabel = historyAction || (saved.isNew ? "create" : "update");
    await recordEvent(deps, actor, {
      type: saved.isNew ? "quotation.create" : "quotation.update",
      entityType: "quotation",
      entityId: mapped.id,
      summary: `${saved.isNew ? "Created" : "Updated"} ${mapped.quoteNo} (${mapped.customer.company || mapped.customer.name}) · ${mapped.status}`,
      payload: {
        quoteNo: mapped.quoteNo,
        customerName: mapped.customer.company || mapped.customer.name,
        typeLabel:
          (typeof mapped.typeDisplayLabel === "string" && mapped.typeDisplayLabel.trim()) ||
          taxonomyTypeLabel(
            quoteSettings.taxonomy,
            mapped.category,
            mapped.engagement,
            mapped.categoryCustomLabel,
            mapped.engagementCustomLabel,
          ),
        status: mapped.status,
        grand: mapped._grandTotal,
        action: actionLabel,
        preparedBy: mapped.preparedBy,
      },
      ...(status === "submitted" || status === "sent"
        ? {
            notice: {
              kind: "activity" as const,
              title: status === "submitted" ? "Quotation submitted" : "Quotation marked as sent",
              body: `${mapped.quoteNo} · ${mapped.customer.company || mapped.customer.name}`,
              path: `?m=quotations&open=${mapped.id}`,
            },
          }
        : {}),
      ip: req.ip,
    });

    if (status === "submitted" || status === "sent" || status === "approved" || status === "rejected") {
      await addAlert(
        deps.db,
        actor.tenantId,
        mapped.id,
        `${mapped.quoteNo} (${mapped.customer.company || mapped.customer.name}) marked ${status}`,
      );
    }

    if (status === "approved" && saved.prevStatus !== "approved") {
      await syncOpportunityAfterQuoteApproved(deps, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorName: actorName(actor),
        quotationId: mapped.id,
        quoteNo: mapped.quoteNo,
        partyId: mapped.partyId ?? null,
      }).catch(() => undefined);
    }

    res.status(saved.isNew ? 201 : 200).json({ quotation: mapped });
  });

  /* ---------- Delete ---------- */
  router.delete("/quotations/:id", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales"]);
    const row = await one<QuoteRow>(
      deps.db,
      `SELECT * FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id: req.params.id },
    );
    if (!row) throw notFound("Quotation");
    if ((row.converted_so_id || row.converted_invoice_id || row.converted_bom_id) && !isOwner(res)) {
      throw conflict("This quotation has already been converted to an order, invoice or BOM. Only an owner can delete it.");
    }
    await exec(deps.db, `DELETE FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id: req.params.id,
    });
    await recordEvent(deps, actor, {
      type: "quotation.delete",
      entityType: "quotation",
      entityId: row.id,
      summary: `Deleted quotation ${row.quote_no}`,
      payload: { quoteNo: row.quote_no, customerName: row.customer_company || row.customer_name, status: row.status, action: "delete" },
      ip: req.ip,
    });
    res.status(204).send();
  });

  /* ---------- Convert saved number to the active format ---------- */
  router.post("/quotations/:id/convert-numbering", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales"]);
    const settings = await getSettings(deps, actor.tenantId);
    const { company, quoteSettings } = await loadQuotationConfig(deps, actor.tenantId, settings);
    const numbering = normalizeQuoteNumbering(company.quoteNumbering, company.name);
    const kind: QuoteNumberFormatKind =
      numbering.format === "structured"
        ? "structured"
        : quoteSettings.numberingMode === "ims_fy"
          ? "ims_fy"
          : "legacy";

    const converted = await tx(deps.db, async (conn) => {
      const row = await one<QuoteRow>(
        conn,
        `SELECT * FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!row) throw notFound("Quotation not found");
      const previousQuoteNo = String(row.quote_no ?? "").trim();
      if (!previousQuoteNo) throw badRequest("Save this quotation before converting its number format.");
      if (quoteNoMatchesFormat(previousQuoteNo, kind, kind === "ims_fy" ? undefined : numbering.dateSeparator)) {
        return { row, previousQuoteNo, converted: false };
      }

      const suffix = quoteNoRevisionSuffix(previousQuoteNo);
      const quoteDate = isoOf(row.quote_date) || todayISO();
      const category = normalizeQuoteCategory(row.category, quoteSettings.taxonomy);
      const engagement = normalizeQuoteEngagement(row.engagement, quoteSettings.taxonomy);
      const categoryCode =
        quoteSettings.taxonomy?.categories?.find((c) => c.key === category)?.code ??
        category.slice(0, 3).toUpperCase();
      const display = json<{ customerCode?: string }>(row.display_json, {});
      const party = row.party_id
        ? await one<{ code: string | null }>(
            conn,
            `SELECT code FROM ims_parties WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
            { tenantId: actor.tenantId, id: row.party_id },
          ).catch(() => null)
        : null;
      let nextQuoteNo = "";
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const minted = `${await allocateQuoteNo(
          conn,
          actor.tenantId,
          settings,
          company.quotePrefix,
          category,
          engagement,
          quoteDate,
          {
            code: display.customerCode || party?.code || row.customer_company || row.customer_name,
            name: row.customer_name,
            company: row.customer_company,
          },
          categoryCode,
        )}${suffix}`;
        if (!(await quotationNumberTaken(actor.tenantId, minted, row.id, conn))) {
          nextQuoteNo = minted;
          break;
        }
      }
      if (!nextQuoteNo) throw conflict("Could not allocate a unique quotation number in the active format");

      await rewriteQuotationNumber({
        profileId: actor.tenantId,
        quotationId: row.id,
        nextQuoteNo,
        historyEvent: `Converted number format: ${previousQuoteNo} → ${nextQuoteNo}`,
        db: conn,
      });

      const fresh = await one<QuoteRow>(
        conn,
        `SELECT q.*, so.so_no, inv.invoice_no, b.doc_no AS bom_doc_no, p.code AS party_code
         FROM ims_quotations q
         LEFT JOIN ims_sales_orders so ON so.tenant_id = q.tenant_id AND so.id = q.converted_so_id
         LEFT JOIN ims_invoices inv ON inv.tenant_id = q.tenant_id AND inv.id = q.converted_invoice_id
         LEFT JOIN ims_bom_docs b ON b.tenant_id = q.tenant_id AND b.id = q.converted_bom_id
         LEFT JOIN ims_parties p ON p.tenant_id = q.tenant_id AND p.id = q.party_id
         WHERE q.tenant_id = :tenantId AND q.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: row.id },
      );
      return { row: fresh!, previousQuoteNo, converted: true };
    });

    const mapped = mapQuoteRow(converted.row);
    if (converted.converted) {
      await enqueueOpenDocChange(deps.db, {
        tenantId: actor.tenantId,
        entityType: "quotation",
        entityId: mapped.id,
        op: "upsert",
        payload: quotationOpenDocPayload(mapped),
      }).catch(() => null);
      await recordEvent(deps, actor, {
        type: "quotation.convert_numbering",
        entityType: "quotation",
        entityId: mapped.id,
        summary: `Converted ${converted.previousQuoteNo} to ${mapped.quoteNo}`,
        payload: { previousQuoteNo: converted.previousQuoteNo, quoteNo: mapped.quoteNo },
        ip: req.ip,
      });
    }
    res.json({ quotation: mapped, previousQuoteNo: converted.previousQuoteNo, converted: converted.converted });
  });

  /* ---------- Revise (Create R2 / R3) ---------- */
  router.post("/quotations/:id/revise", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["quotations", "sales"]);
    const revised = await tx(deps.db, async (conn) => {
      const src = await one<QuoteRow>(
        conn,
        `SELECT * FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!src) throw notFound("Quotation");

      const baseNo = src.quote_no.replace(/-R\d+$/, "");
      const rootId = src.parent_quote_id || src.id;
      const maxRevRow = await one<{ max_rev: number }>(
        conn,
        `SELECT COALESCE(MAX(revision), 1) AS max_rev FROM ims_quotations WHERE tenant_id = :tenantId AND (id = :rootId OR parent_quote_id = :rootId)`,
        { tenantId: actor.tenantId, rootId },
      );
      const nextRev = Number(maxRevRow?.max_rev ?? src.revision) + 1;
      const newId = randomUUID();
      const newNo = `${baseNo}-R${nextRev}`;
      const history = [
        ...json<Array<{ ts: string; event: string }>>(src.history_json, []),
        { ts: new Date().toISOString(), event: `Created revision R${nextRev} from ${src.quote_no}` },
      ];

      await exec(
        conn,
        `INSERT INTO ims_quotations (
           id, tenant_id, quote_no, revision, parent_quote_id, category, engagement, category_custom_label, status,
           quote_date, valid_until, follow_up_date, party_id, enquiry_id, enquiry_no,
           customer_name, customer_company, customer_city, customer_state, customer_country, customer_gstin, customer_phone, customer_email, customer_address,
           subtotal, discount_total, taxable, cgst, sgst, igst, total_gst, buyback_less, round_off, grand_total,
           lines_json, extra_charge_json, gst_override_json, display_json, notes, company_snapshot_json, history_json,
           prepared_by, prepared_by_phone, prepared_by_email, created_by_user_id, approval_token, finance_sent
         ) VALUES (
           :newId, :tenantId, :newNo, :nextRev, :rootId, :category, :engagement, :catCustom, 'draft',
           :quoteDate, :validUntil, :followUpDate, :partyId, :enquiryId, :enquiryNo,
           :cName, :cCompany, :cCity, :cState, :cCountry, :cGstin, :cPhone, :cEmail, :cAddress,
           :subtotal, :discountTotal, :taxable, :cgst, :sgst, :igst, :totalGst, :buybackLess, :roundOff, :grandTotal,
           :linesJson, :extraJson, :gstJson, :displayJson, :notes, :snapshotJson, :historyJson,
           :preparedBy, :preparedByPhone, :preparedByEmail, :createdByUserId, :approvalToken, 0
         )`,
        {
          newId,
          tenantId: actor.tenantId,
          newNo,
          nextRev,
          rootId,
          category: src.category,
          engagement: src.engagement,
          catCustom: src.category_custom_label,
          quoteDate: todayISO(),
          validUntil: src.valid_until ? isoOf(src.valid_until) : null,
          followUpDate: src.follow_up_date ? isoOf(src.follow_up_date) : null,
          partyId: src.party_id,
          enquiryId: src.enquiry_id ?? null,
          enquiryNo: src.enquiry_no ?? null,
          cName: src.customer_name,
          cCompany: src.customer_company,
          cCity: src.customer_city,
          cState: src.customer_state,
          cCountry: src.customer_country ?? "India",
          cGstin: src.customer_gstin,
          cPhone: src.customer_phone,
          cEmail: src.customer_email,
          cAddress: src.customer_address,
          subtotal: src.subtotal,
          discountTotal: src.discount_total,
          taxable: src.taxable,
          cgst: src.cgst,
          sgst: src.sgst,
          igst: src.igst,
          totalGst: src.total_gst,
          buybackLess: src.buyback_less,
          roundOff: src.round_off,
          grandTotal: src.grand_total,
          linesJson: typeof src.lines_json === "string" ? src.lines_json : JSON.stringify(src.lines_json),
          extraJson: src.extra_charge_json ? (typeof src.extra_charge_json === "string" ? src.extra_charge_json : JSON.stringify(src.extra_charge_json)) : null,
          gstJson: src.gst_override_json ? (typeof src.gst_override_json === "string" ? src.gst_override_json : JSON.stringify(src.gst_override_json)) : null,
          displayJson: src.display_json ? (typeof src.display_json === "string" ? src.display_json : JSON.stringify(src.display_json)) : null,
          notes: src.notes,
          snapshotJson: src.company_snapshot_json ? (typeof src.company_snapshot_json === "string" ? src.company_snapshot_json : JSON.stringify(src.company_snapshot_json)) : null,
          historyJson: JSON.stringify(history),
          preparedBy: src.prepared_by,
          preparedByPhone: src.prepared_by_phone,
          preparedByEmail: src.prepared_by_email,
          createdByUserId: actor.userId,
          approvalToken: newApprovalToken(),
        },
      );

      if (src.enquiry_id) {
        await exec(
          conn,
          `INSERT IGNORE INTO ims_enquiry_quotations (id, tenant_id, enquiry_id, quotation_id, quote_no, is_primary, linked_by)
           VALUES (:linkId, :tenantId, :enquiryId, :newId, :newNo, 0, :linkedBy)`,
          { linkId: randomUUID(), tenantId: actor.tenantId, enquiryId: src.enquiry_id, newId, newNo, linkedBy: actorName(actor) },
        ).catch(() => undefined);
      }

      return (await one<QuoteRow>(conn, `SELECT * FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id LIMIT 1`, {
        tenantId: actor.tenantId,
        id: newId,
      }))!;
    });

    const mapped = mapQuoteRow(revised);
    await recordEvent(deps, actor, {
      type: "quotation.revise",
      entityType: "quotation",
      entityId: mapped.id,
      summary: `Created revision ${mapped.quoteNo}`,
      payload: { quoteNo: mapped.quoteNo, customerName: mapped.customer.company || mapped.customer.name, status: "draft", action: "revise" },
      ip: req.ip,
    });
    res.status(201).json({ quotation: mapped });
  });

  /* ---------- 1-Click Convert → Sales Order / Invoice / Proforma / BOM ---------- */
  router.post("/quotations/:id/convert", async (req, res) => {
    const actor = actorOf(res);
    const { target } = parse(ConvertSchema, req.body);
    if (target === "bom") requirePerm(res, "bom");
    else requirePerm(res, "sales");

    const settings = await getSettings(deps, actor.tenantId);

    const out = await tx(deps.db, async (conn) => {
      const q = await one<QuoteRow>(
        conn,
        `SELECT * FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!q) throw notFound("Quotation");

      const items = json<QuoteLineInput[]>(q.lines_json, []).filter((it) => String(it.desc ?? "").trim() || Number(it.rate) !== 0);
      const extraCharge = json<QuoteExtraCharge | null>(q.extra_charge_json, null);
      if (!items.length) throw badRequest("This quotation has no line items to convert");

      // Match catalog items by itemId, SKU, or normalized name.
      const catalog = await rows<{ id: string; name: string; sku: string | null; hsn: string | null; unit: string; gst_rate: string }>(
        conn,
        `SELECT id, name, sku, hsn, unit, gst_rate FROM ims_items WHERE tenant_id = :tenantId AND active = 1 LIMIT 20000`,
        { tenantId: actor.tenantId },
      );
      const byId = new Map(catalog.map((i) => [i.id, i]));
      const bySku = new Map(catalog.filter((i) => i.sku).map((i) => [i.sku!.trim().toLowerCase(), i]));
      const byName = new Map(catalog.map((i) => [nameKey(i.name), i]));

      const imsLines: ImsLineInput[] = items
        .filter((it) => (Number(it.qty) || 0) * (Number(it.rate) || 0) >= 0)
        .map((it) => {
          const match =
            (it.itemId ? byId.get(it.itemId) : undefined) ??
            (it.sku ? bySku.get(it.sku.trim().toLowerCase()) : undefined) ??
            byName.get(nameKey(it.desc));
          return {
            itemId: match?.id ?? null,
            name: String(it.desc || match?.name || "Item").slice(0, 200),
            sku: match?.sku ?? it.sku ?? null,
            hsn: it.hsn || match?.hsn || null,
            unit: it.unit || match?.unit || "nos",
            qty: Math.max(0.001, Number(it.qty) || 1),
            rate: Math.max(0, Number(it.rate) || 0),
            discountPct: Math.max(0, Number(it.discount) || 0),
            gstRate: Number.isFinite(Number(it.gst)) ? Number(it.gst) : Number(match?.gst_rate ?? settings.defaultGstRate),
          };
        });
      if (extraCharge && Number(extraCharge.amount) > 0) {
        imsLines.push({
          itemId: null,
          name: extraCharge.label || "Additional charges",
          sku: null,
          hsn: null,
          unit: "nos",
          qty: 1,
          rate: Number(extraCharge.amount),
          discountPct: 0,
          gstRate: Number(extraCharge.gst) || 0,
        });
      }

      // Ensure customer party exists.
      let partyId = q.party_id;
      const partyName = q.customer_company || q.customer_name || "Customer";
      if (!partyId) {
        const display = json<DisplayJson>(q.display_json, {});
        const up = await upsertParty(conn, actor, {
          kind: "customer",
          name: partyName,
          code: partyCodeOrNull(display.customerCode),
          contactPerson: q.customer_company ? q.customer_name : null,
          mobile: q.customer_phone,
          email: q.customer_email,
          gstin: q.customer_gstin,
          address: q.customer_address,
          city: q.customer_city,
          state: q.customer_state,
        });
        partyId = up.id;
      }

      const fullAddress =
        [q.customer_address, q.customer_city, q.customer_state, q.customer_country].filter(Boolean).join(", ") || null;
      const intraState = isIntraState(settings.state, q.customer_state || settings.state);
      const today = todayISO();

      if (target === "sales_order") {
        if (q.converted_so_id) {
          const existingSo = await one<{ id: string; so_no: string }>(
            conn,
            `SELECT id, so_no FROM ims_sales_orders WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
            { tenantId: actor.tenantId, id: q.converted_so_id },
          );
          if (existingSo) return { target, id: existingSo.id, docNo: existingSo.so_no, alreadyExisted: true };
        }
        const totals = computeTotals(imsLines, intraState);
        const soId = randomUUID();
        const soNo = await nextDocNo(conn, actor.tenantId, "sales_order", settings.soPrefix || "SO", today, docSeriesCode(settings));
        const quoteMilestones = milestonesFromJson(q.billing_milestones_json);
        // Confirmed on convert so the estimate → SO → invoice chain can bill without a second confirm step.
        await exec(
          conn,
          `INSERT INTO ims_sales_orders (
             id, tenant_id, so_no, status, customer_id, customer_name, customer_gstin, customer_email, customer_mobile,
             bill_to_address, ship_to_address, customer_po_ref, quotation_id, order_date, delivery_date, currency_code,
             \`lines\`, subtotal, tax_total, grand_total, notes, terms, billing_milestones_json, confirmed_at, created_by, created_by_name
           ) VALUES (
             :id, :tenantId, :soNo, 'confirmed', :customerId, :customerName, :gstin, :email, :mobile,
             :addr, :addr, :poRef, :quotationId, :orderDate, :deliveryDate, :currency,
             :lines, :subtotal, :taxTotal, :grandTotal, :notes, :terms, :milestonesJson, CURRENT_TIMESTAMP, :userId, :userName
           )`,
          {
            id: soId,
            tenantId: actor.tenantId,
            soNo,
            customerId: partyId,
            customerName: partyName.slice(0, 200),
            gstin: q.customer_gstin,
            email: q.customer_email,
            mobile: q.customer_phone,
            addr: fullAddress,
            poRef: q.quote_no,
            quotationId: q.id,
            orderDate: today,
            deliveryDate: q.valid_until ? isoOf(q.valid_until) : addDaysISO(today, 15),
            currency: settings.baseCurrency || "INR",
            lines: JSON.stringify(totals.lines),
            subtotal: totals.subtotal,
            taxTotal: totals.taxTotal,
            grandTotal: totals.grandTotal,
            notes: `From Quotation ${q.quote_no}`,
            terms: q.notes || settings.terms,
            milestonesJson: quoteMilestones.length ? JSON.stringify(quoteMilestones) : null,
            userId: actor.userId,
            userName: actorName(actor),
          },
        );
        await exec(
          conn,
          `UPDATE ims_quotations SET converted_so_id = :soId, party_id = :partyId WHERE tenant_id = :tenantId AND id = :id`,
          { soId, partyId, tenantId: actor.tenantId, id: q.id },
        );
        return { target, id: soId, docNo: soNo, alreadyExisted: false };
      }

      if (target === "invoice" || target === "proforma") {
        if (q.converted_invoice_id) {
          const existingInv = await one<{ id: string; invoice_no: string }>(
            conn,
            `SELECT id, invoice_no FROM ims_invoices WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
            { tenantId: actor.tenantId, id: q.converted_invoice_id },
          );
          if (existingInv) return { target, id: existingInv.id, docNo: existingInv.invoice_no, alreadyExisted: true };
        }
        // Prefer the estimate → SO → invoice chain when a sales order already exists.
        if (target === "invoice" && q.converted_so_id) {
          const so = await one<{ id: string; so_no: string; status: string }>(
            conn,
            `SELECT id, so_no, status FROM ims_sales_orders WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
            { tenantId: actor.tenantId, id: q.converted_so_id },
          );
          if (so && so.status === "draft") {
            await exec(
              conn,
              `UPDATE ims_sales_orders SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP
               WHERE tenant_id = :tenantId AND id = :id AND status = 'draft'`,
              { tenantId: actor.tenantId, id: so.id },
            );
          }
          if (so) {
            return {
              target: "sales_order",
              id: so.id,
              docNo: so.so_no,
              alreadyExisted: true,
              via: "invoice_via_so" as const,
            };
          }
        }
        const totals = computeTotals(imsLines, intraState);
        const invId = randomUUID();
        const invNo = draftInvoiceNo(invId);
        await insertImsInvoice(conn, actor, {
          id: invId,
          status: "draft",
          invoiceNo: invNo,
          customerId: partyId,
          customerName: partyName,
          customerGstin: q.customer_gstin,
          customerAddress: fullAddress,
          customerMobile: q.customer_phone,
          placeOfSupply: q.customer_state || settings.state || null,
          intraState,
          invoiceDate: today,
          dueDate: addDaysISO(today, settings.paymentTermsDays),
          totals,
          amountPaid: 0,
          payMode: null,
          stockPosted: false,
          sourceTool: "ims_quotation",
          sourceRef: q.id,
          notes: `From Quotation ${q.quote_no}`,
          terms: q.notes || settings.terms,
        });
        await exec(
          conn,
          `UPDATE ims_invoices SET doc_kind = :kind, quotation_id = :quotationId, sales_order_id = :soId WHERE tenant_id = :tenantId AND id = :id`,
          {
            kind: target === "proforma" ? "proforma" : "tax_invoice",
            quotationId: q.id,
            soId: q.converted_so_id ?? null,
            tenantId: actor.tenantId,
            id: invId,
          },
        );
        await exec(
          conn,
          `UPDATE ims_quotations SET converted_invoice_id = :invId, party_id = :partyId WHERE tenant_id = :tenantId AND id = :id`,
          { invId, partyId, tenantId: actor.tenantId, id: q.id },
        );
        return { target, id: invId, docNo: invNo, alreadyExisted: false };
      }

      // target === "bom"
      if (q.converted_bom_id) {
        const existingBom = await one<{ id: string; doc_no: string }>(
          conn,
          `SELECT id, doc_no FROM ims_bom_docs WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
          { tenantId: actor.tenantId, id: q.converted_bom_id },
        );
        if (existingBom) return { target, id: existingBom.id, docNo: existingBom.doc_no, alreadyExisted: true };
      }
      const bomId = randomUUID();
      const bomNo = await nextDocNo(conn, actor.tenantId, "bom", settings.bomPrefix || "BOM", today, docSeriesCode(settings));
      const materialsTotal = round2(imsLines.reduce((s, l) => s + l.qty * l.rate, 0));
      const taxPct = Number(settings.defaultGstRate || 18);
      const taxAmount = round2((materialsTotal * taxPct) / 100);
      const grandTotal = round2(materialsTotal + taxAmount);

      await exec(
        conn,
        `INSERT INTO ims_bom_docs (
           id, tenant_id, doc_no, status, doc_date, title, customer_name, location, quotation_ref, party_id,
           margin_pct, tax_pct, materials_total, margin_amount, tax_amount, grand_total, notes, prepared_by, created_by_name
         ) VALUES (
           :id, :tenantId, :docNo, 'draft', :docDate, :title, :customerName, :location, :quoteNo, :partyId,
           0, :taxPct, :materialsTotal, 0, :taxAmount, :grandTotal, :notes, :preparedBy, :createdByName
         )`,
        {
          id: bomId,
          tenantId: actor.tenantId,
          docNo: bomNo,
          docDate: today,
          title: `BOM for ${q.quote_no}`.slice(0, 200),
          customerName: partyName.slice(0, 200),
          location: [q.customer_city, q.customer_state, q.customer_country].filter(Boolean).join(", ") || null,
          quoteNo: q.quote_no,
          partyId,
          taxPct,
          materialsTotal,
          taxAmount,
          grandTotal,
          notes: q.notes,
          preparedBy: q.prepared_by || actorName(actor),
          createdByName: actorName(actor),
        },
      );

      let sortNo = 1;
      for (const l of imsLines) {
        await exec(
          conn,
          `INSERT INTO ims_bom_doc_lines (
             id, tenant_id, doc_id, section, sort_no, line_kind, item_id, description, qty, unit, scale_by_capacity, rate, amount
           ) VALUES (
             :id, :tenantId, :docId, 'Main Items', :sortNo, :lineKind, :itemId, :desc, :qty, :unit, 0, :rate, :amount
           )`,
          {
            id: randomUUID(),
            tenantId: actor.tenantId,
            docId: bomId,
            sortNo: sortNo++,
            lineKind: l.itemId ? "stock" : "service",
            itemId: l.itemId ?? null,
            desc: l.name,
            qty: round3(l.qty),
            unit: l.unit || "nos",
            rate: round2(l.rate),
            amount: round2(l.qty * l.rate),
          },
        );
      }

      await exec(
        conn,
        `UPDATE ims_quotations SET converted_bom_id = :bomId, party_id = :partyId WHERE tenant_id = :tenantId AND id = :id`,
        { bomId, partyId, tenantId: actor.tenantId, id: q.id },
      );
      return { target, id: bomId, docNo: bomNo, alreadyExisted: false };
    });

    if (!out.alreadyExisted) {
      await recordEvent(deps, actor, {
        type: `quotation.convert.${out.target}`,
        entityType: "quotation",
        entityId: req.params.id,
        summary: `Converted quotation to ${out.target.replace("_", " ")} ${out.docNo}`,
        payload: { target: out.target, targetId: out.id, docNo: out.docNo },
        ip: req.ip,
      });
      if (out.target === "bom") {
        const qMeta = await one<{ quote_no: string; party_id: string | null }>(
          deps.db,
          `SELECT quote_no, party_id FROM ims_quotations WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
          { tenantId: actor.tenantId, id: req.params.id },
        );
        await syncOpportunityAfterBomConvert(deps, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId ?? null,
          actorName: actorName(actor) || "System",
          quotationId: String(req.params.id),
          quoteNo: qMeta?.quote_no ?? "",
          bomId: out.id,
          bomNo: out.docNo,
          partyId: qMeta?.party_id ?? null,
        }).catch(() => undefined);
      }
    }
    res.json(out);
  });
}
