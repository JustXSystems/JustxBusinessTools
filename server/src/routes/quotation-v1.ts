import { Router } from "express";
import {
  formatLetterheadAddress,
  formatQuoteMonthStamp,
  formatStructuredQuoteNo,
  maxStructuredQuoteSeq,
  normalizeQuoteNumbering,
  quoteMonthLikePatterns,
  quoteNoMatchesFormat,
  quoteNoRevisionSuffix,
  resolveQuoteCompanyCode,
  structuredCategoryCode,
  structuredClientCode,
  partyCodeOrNull,
  type QuoteNumberingSettings,
} from "@jbt/shared";
import { loadQuoteNumbering } from "../lib/quote-numbering.js";
import { quotationNumberTaken, rewriteQuotationNumber } from "../lib/quote-number-rewrite.js";
import { isPartyCodeConflict } from "../parties/index.js";
import { pool } from "../db.js";
import { ensureProfilePincodeColumn } from "../lib/profile-pincode.js";
import { logAudit } from "../lib/audit.js";
import { jsonVal } from "../lib/admin/approvals.js";
import { newDocumentId } from "../lib/documents.js";
import {
  getActiveOrgId,
  getActiveProfileId,
  getActiveRole,
  getActiveUserId,
} from "../lib/request-context.js";
import { LimitReachedError, runCreateWithLimit } from "../lib/usage-limits.js";
import {
  getWhatsAppDeliveryConfig,
  normalizeWaPhone,
  postWhatsAppWebhook,
  sendWhatsAppCloudDocuments,
} from "../lib/whatsapp-cloud.js";
import { requireWriteAccess } from "../middleware/require-write.js";
import { publishNotificationAsync } from "../lib/notification-publish.js";
import { notifyDocumentOutbound } from "../lib/notification-billing.js";
import { withFileAccessToken } from "../lib/storage.js";
import {
  ensureDocumentAccentColorColumn,
  normalizeDocumentAccentColor,
  normalizeDocumentTextTone,
  type DocumentTextTone,
} from "../lib/document-accent.js";
import {
  ensureLetterheadLogoColumns,
  normalizeLetterheadLogoMode,
} from "../lib/letterhead-logo.js";
import {
  ensureDocumentFooterColumn,
  normalizeDocumentFooter,
  type DocumentFooterSettings,
} from "../lib/document-footer.js";
import {
  ensureShowGstinOnQuotationColumn,
  normalizeShowGstinOnQuotation,
} from "../lib/show-gstin-on-quotation.js";
import {
  createEmailOutbox,
  emailWebhookConfigured,
  mapOutboxPublic,
  postEmailWebhookPayload,
} from "../lib/email-outbox.js";
import {
  FOLLOW_UP_REMINDER_TIMEZONE_DEFAULT,
  localDateParts,
  runFollowUpRemindersForProfile,
} from "../lib/quotation-followup-reminders.js";
import { requireBusinessProfileOwner } from "../middleware/require-business-profile-owner.js";
import { signatureOf, signatureUpdateDecision } from "../lib/quotation-signature.js";
import { loadRegistryParty, upsertRegistryParty } from "../parties/index.js";

const TOOL_ID = "quotationv1";
const COMPANY_KEY = "quotation_v1_company";
const HISTORY_KEY = "quotation_v1_history";
const NOTIF_KEY = "quotation_v1_notifications";
const COUNTER_KEY = "quotation_v1_counters";

const router = Router();

router.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") {
    next();
    return;
  }
  void requireWriteAccess(req, res, next);
});

type QuoteBody = Record<string, unknown>;

function parseData(data: unknown): QuoteBody {
  if (typeof data === "string") {
    try {
      return JSON.parse(data) as QuoteBody;
    } catch {
      return {};
    }
  }
  return (data as QuoteBody) ?? {};
}

async function getConfig(key: string): Promise<unknown> {
  const orgId = getActiveOrgId();
  const [rows] = await pool.query(
    `SELECT value FROM platform_config WHERE config_key = :key LIMIT 1`,
    { key: `${key}:${orgId}` },
  );
  const row = Array.isArray(rows) ? (rows[0] as { value: unknown } | undefined) : undefined;
  if (!row) return null;
  return typeof row.value === "string" ? JSON.parse(row.value) : jsonVal(row.value) ?? row.value;
}

async function setConfig(key: string, value: unknown): Promise<void> {
  const orgId = getActiveOrgId();
  await pool.query(
    `INSERT INTO platform_config (config_key, value) VALUES (:key, :value)
     ON DUPLICATE KEY UPDATE value = :value`,
    { key: `${key}:${orgId}`, value: JSON.stringify(value) },
  );
}

function mapRow(row: Record<string, unknown>) {
  const data = parseData(row.data);
  return {
    ...data,
    id: String(row.id),
    quoteNo: row.doc_no ? String(row.doc_no) : (data.quoteNo as string | null) ?? null,
    date: row.doc_date ? String(row.doc_date) : data.date,
    validTill: row.extra_date ? String(row.extra_date) : data.validTill,
    status: String(row.status ?? data.status ?? "draft"),
    createdAt: String(row.created_at ?? data.createdAt ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    _grandTotal: Number(row.grand_total ?? 0),
  };
}

async function hydrateQuoteCustomerCodes<T extends Record<string, unknown>>(quotations: T[]): Promise<T[]> {
  const profileId = getActiveProfileId();
  if (!profileId) return quotations;
  const missing = quotations.filter((q) => {
    const customer = (q.customer && typeof q.customer === "object" ? q.customer : {}) as { code?: unknown };
    return Boolean(q.partyId) && !partyCodeOrNull(customer.code);
  });
  const ids = [...new Set(missing.map((q) => String(q.partyId)))];
  if (!ids.length) return quotations;
  const codes = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      const party = await loadRegistryParty(pool, profileId, id).catch(() => null);
      if (party?.code) codes.set(id, party.code);
    }),
  );
  return quotations.map((q) => {
    const code = codes.get(String(q.partyId ?? ""));
    if (!code) return q;
    const customer = (q.customer && typeof q.customer === "object" ? { ...(q.customer as Record<string, unknown>) } : {}) as Record<string, unknown>;
    if (partyCodeOrNull(customer.code)) return q;
    return { ...q, customer: { ...customer, code } };
  });
}

async function loadActiveBusinessBrand(): Promise<{
  businessName: string;
  logo: string | null;
  logoLarge: string | null;
  letterheadLogoMode: "mark" | "large";
  addressLine1: string | null;
  addressLine2: string | null;
  state: string | null;
  stateCode: string | null;
  pincode: string | null;
  gstin: string | null;
  phone: string | null;
  email: string | null;
  documentAccentColor: string;
  documentTextTone: DocumentTextTone;
  documentFooter: DocumentFooterSettings;
  showGstinOnQuotation: boolean;
  quoteNumbering: QuoteNumberingSettings;
} | null> {
  await ensureDocumentAccentColorColumn();
  await ensureDocumentFooterColumn();
  await ensureShowGstinOnQuotationColumn();
  await ensureLetterheadLogoColumns();
  await ensureProfilePincodeColumn();
  const quoteNumbering = await loadQuoteNumbering(getActiveProfileId());
  let rows: unknown;
  try {
    const [found] = await pool.query(
      `SELECT business_name, logo_data_url, logo_large_data_url, letterhead_logo_mode,
              address_line1, address_line2, state, state_code, pincode, gstin, phone, email,
              document_accent_color, document_text_tone, document_footer, show_gstin_on_quotation
       FROM business_profiles WHERE id = :id LIMIT 1`,
      { id: getActiveProfileId() },
    );
    rows = found;
  } catch {
    return {
      businessName: "",
      logo: null,
      logoLarge: null,
      letterheadLogoMode: "large",
      addressLine1: null,
      addressLine2: null,
      state: null,
      stateCode: null,
      pincode: null,
      gstin: null,
      phone: null,
      email: null,
      documentAccentColor: normalizeDocumentAccentColor(null),
      documentTextTone: normalizeDocumentTextTone(null),
      documentFooter: normalizeDocumentFooter(null),
      showGstinOnQuotation: true,
      quoteNumbering,
    };
  }
  const row = Array.isArray(rows)
    ? (rows[0] as
        | {
            business_name: string;
            logo_data_url: string | null;
            logo_large_data_url?: string | null;
            letterhead_logo_mode?: string | null;
            address_line1: string | null;
            address_line2: string | null;
            state: string | null;
            state_code: string | null;
            pincode: string | null;
            gstin: string | null;
            phone: string | null;
            email: string | null;
            document_accent_color?: string | null;
            document_text_tone?: string | null;
            document_footer?: unknown;
            show_gstin_on_quotation?: number | boolean | string | null;
          }
        | undefined)
    : undefined;
  if (!row) return null;
  return {
    businessName: row.business_name,
    logo: withFileAccessToken(row.logo_data_url),
    logoLarge: withFileAccessToken(row.logo_large_data_url ?? null),
    letterheadLogoMode: normalizeLetterheadLogoMode(row.letterhead_logo_mode),
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    state: row.state,
    stateCode: row.state_code,
    pincode: row.pincode,
    gstin: row.gstin,
    phone: row.phone,
    email: row.email,
    documentAccentColor: normalizeDocumentAccentColor(row.document_accent_color),
    documentTextTone: normalizeDocumentTextTone(row.document_text_tone),
    documentFooter: normalizeDocumentFooter(row.document_footer),
    showGstinOnQuotation: normalizeShowGstinOnQuotation(row.show_gstin_on_quotation),
    quoteNumbering,
  };
}

function mergeCompanyWithBusinessBrand(
  stored: Record<string, unknown> | null,
  brand: Awaited<ReturnType<typeof loadActiveBusinessBrand>>,
): Record<string, unknown> {
  const storedObj = stored && typeof stored === "object" ? { ...stored } : {};
  delete (storedObj as { send?: unknown }).send;
  const company: Record<string, unknown> = {
    name: "Your Company",
    logo: null,
    logoLarge: null,
    letterheadLogoMode: "large",
    tagline: "Quotations · Service · Sales",
    address: "",
    state: "Karnataka",
    gstin: "",
    landline: "",
    phone: "",
    email: "",
    salesEmail: "",
    managerEmail: "",
    website: "",
    quotePrefix: "QT",
    place: "Bengaluru",
    includeClientInQuoteNo: false,
    clientQuoteNoSource: "code",
    documentFontFamily: "",
    documentFontSize: 12,
    documentFontWeight: 400,
    bankName: "",
    bankBranch: "",
    bankAccount: "",
    bankIfsc: "",
    bankUpi: "",
    authorizedSignatureUrl: null,
    documentAccentColor: normalizeDocumentAccentColor(null),
    documentTextTone: normalizeDocumentTextTone(null),
    showGstinOnQuotation: true,
    quoteNumbering: normalizeQuoteNumbering(null),
    ...storedObj,
  };
  if (!brand) {
    return {
      ...company,
      documentAccentColor: normalizeDocumentAccentColor(company.documentAccentColor),
      documentTextTone: normalizeDocumentTextTone(company.documentTextTone),
      documentFooter: normalizeDocumentFooter(company.documentFooter),
      showGstinOnQuotation: normalizeShowGstinOnQuotation(company.showGstinOnQuotation),
      quoteNumbering: normalizeQuoteNumbering(company.quoteNumbering, company.name),
    };
  }

  const name = String(brand.businessName ?? "").trim();
  const addressFromProfile = formatLetterheadAddress({
    addressLine1: brand.addressLine1,
    addressLine2: brand.addressLine2,
    state: brand.state,
    pincode: brand.pincode,
  });
  const storedAddress = String(company.address ?? "").trim();
  const storedGstin = String(company.gstin ?? "").trim();
  const storedPhone = String(company.phone ?? "").trim();
  const storedEmail = String(company.email ?? "").trim();
  const storedState = String(company.state ?? "").trim();
  const storedPrefix = String(company.quotePrefix ?? "").trim();
  const prefixFromName = name.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();

  return {
    ...company,
    name: name || company.name,
    logo: brand.logo || company.logo || null,
    logoLarge: brand.logoLarge || company.logoLarge || null,
    letterheadLogoMode: brand.letterheadLogoMode,
    // Profile registered address (incl. State + pincode on line 2) wins for letterhead.
    address: addressFromProfile || storedAddress || company.address,
    state: storedState && storedState !== "Karnataka" ? storedState : brand.state || company.state,
    gstin: storedGstin || brand.gstin || company.gstin,
    phone: String(brand.phone ?? "").trim() || storedPhone || company.phone,
    email: String(brand.email ?? "").trim() || storedEmail || company.email,
    quotePrefix:
      storedPrefix && storedPrefix !== "QT" ? storedPrefix : prefixFromName || company.quotePrefix,
    documentAccentColor: brand.documentAccentColor,
    documentTextTone: brand.documentTextTone,
    documentFooter: brand.documentFooter,
    showGstinOnQuotation: brand.showGstinOnQuotation,
    quoteNumbering: brand.quoteNumbering,
  };
}

async function companyWithProfileNumbering(
  stored: Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  const brand = await loadActiveBusinessBrand();
  const company = mergeCompanyWithBusinessBrand(stored, brand);
  company.quoteNumbering = await loadQuoteNumbering(getActiveProfileId());
  return company;
}

router.get("/company", async (_req, res) => {
  const stored = ((await getConfig(COMPANY_KEY)) as Record<string, unknown> | null) ?? null;
  res.json({ company: await companyWithProfileNumbering(stored) });
});

router.put("/company", async (req, res) => {
  const body = req.body?.company ?? req.body;
  if (!body || typeof body !== "object") {
    res.status(400).json({ error: "company object required" });
    return;
  }
  const incoming = { ...(body as Record<string, unknown>) };
  delete incoming.send;
  const company = await companyWithProfileNumbering(incoming);
  await setConfig(COMPANY_KEY, company);
  res.json({ company });
});

router.post("/send/email", async (req, res) => {
  const to = String(req.body?.to ?? "").trim();
  const cc = String(req.body?.cc ?? "").trim();
  const subject = String(req.body?.subject ?? "").trim();
  const body = String(req.body?.message ?? req.body?.body ?? "").trim();
  const htmlRaw = req.body?.html;
  const html =
    typeof htmlRaw === "string" && htmlRaw.trim().length > 0 ? htmlRaw.trim() : undefined;
  const templateId = String(req.body?.templateId ?? "").trim() || undefined;
  const replyTo = String(req.body?.replyTo ?? "").trim() || undefined;
  const fromName = String(req.body?.fromName ?? "").trim() || undefined;
  const fromEmail = String(req.body?.fromEmail ?? "").trim() || undefined;
  const queueOnly = Boolean(req.body?.queueOnly);
  if (!to) {
    res.status(400).json({ error: "Email To is required" });
    return;
  }
  if (!subject || !body) {
    res.status(400).json({ error: "Subject and message are required" });
    return;
  }

  const webhookOn = await emailWebhookConfigured();
  let outboxId: string | null = null;
  try {
    if (webhookOn && !queueOnly) {
      try {
        await postEmailWebhookPayload({
          channel: "email",
          to,
          cc: cc || undefined,
          subject,
          body,
          html: html || undefined,
          templateId,
          replyTo,
          fromName,
          fromEmail,
          from:
            fromEmail && fromName
              ? `${fromName} <${fromEmail}>`
              : fromEmail || fromName || undefined,
          kind: "quotationv1.send",
          quotationId: req.body?.quotationId ?? null,
          quoteNo: req.body?.quoteNo ?? null,
          pdfBase64: req.body?.pdfBase64 ?? null,
          filename: req.body?.filename ?? null,
        });
        const outbox = await createEmailOutbox({
          toolId: "quotation-v1",
          entityType: "quotation",
          entityId: req.body?.quotationId ? String(req.body.quotationId) : null,
          quoteNo: req.body?.quoteNo ? String(req.body.quoteNo) : null,
          to,
          cc,
          subject,
          body,
          html: html ?? null,
          templateId: templateId ?? null,
          replyTo: replyTo ?? null,
          fromName: fromName ?? null,
          fromEmail: fromEmail ?? null,
          filename: req.body?.filename ? String(req.body.filename) : null,
          pdfBase64: req.body?.pdfBase64 ? String(req.body.pdfBase64) : null,
          status: "sent",
          lastChannel: "webhook",
        });
        outboxId = outbox.id;
        await logAudit(
          "quotationv1.send.email",
          "document",
          String(req.body?.quotationId ?? ""),
          { quoteNo: req.body?.quoteNo, to, cc, via: "webhook", outboxId },
          req.ip,
        );
        notifyDocumentOutbound({
          channel: "email",
          title: "Quotation emailed",
          body: `${req.body?.quoteNo ?? "Quotation"} sent to ${to}${cc ? ` (cc ${cc})` : ""}.`,
          entityType: "document",
          entityId: String(req.body?.quotationId ?? ""),
          href: "/tools/quotationv1",
        });
        res.json({
          ok: true,
          delivered: true,
          via: "webhook",
          outboxId,
          outbox: mapOutboxPublic(outbox),
        });
        return;
      } catch (err) {
        // Fall through to pending outbox so staff can retry / mailto / Outlook.
        console.warn("[quotation-v1:email] webhook failed — queuing outbox", err);
        const outbox = await createEmailOutbox({
          toolId: "quotation-v1",
          entityType: "quotation",
          entityId: req.body?.quotationId ? String(req.body.quotationId) : null,
          quoteNo: req.body?.quoteNo ? String(req.body.quoteNo) : null,
          to,
          cc,
          subject,
          body,
          html: html ?? null,
          templateId: templateId ?? null,
          replyTo: replyTo ?? null,
          fromName: fromName ?? null,
          fromEmail: fromEmail ?? null,
          filename: req.body?.filename ? String(req.body.filename) : null,
          pdfBase64: req.body?.pdfBase64 ? String(req.body.pdfBase64) : null,
          status: "failed",
          lastChannel: "webhook",
          lastError: err instanceof Error ? err.message : "Webhook send failed",
        });
        outboxId = outbox.id;
        res.status(502).json({
          error: err instanceof Error ? err.message : "Email send failed",
          outboxId,
          outbox: mapOutboxPublic(outbox),
          hint: "Saved to Email Outbox — retry webhook, open mail app, or Open in Outlook via desktop agent.",
        });
        return;
      }
    }

    const outbox = await createEmailOutbox({
      toolId: "quotation-v1",
      entityType: "quotation",
      entityId: req.body?.quotationId ? String(req.body.quotationId) : null,
      quoteNo: req.body?.quoteNo ? String(req.body.quoteNo) : null,
      to,
      cc,
      subject,
      body,
      html: html ?? null,
      templateId: templateId ?? null,
      replyTo: replyTo ?? null,
      fromName: fromName ?? null,
      fromEmail: fromEmail ?? null,
      filename: req.body?.filename ? String(req.body.filename) : null,
      pdfBase64: req.body?.pdfBase64 ? String(req.body.pdfBase64) : null,
      status: "pending",
      lastChannel: queueOnly ? "queued" : "mailto",
    });
    outboxId = outbox.id;
    console.log(
      `[quotation-v1:email] via=${queueOnly ? "queued" : "mailto-fallback"} outbox=${outboxId} to=${to}`,
    );
    await logAudit(
      "quotationv1.send.email",
      "document",
      String(req.body?.quotationId ?? ""),
      {
        quoteNo: req.body?.quoteNo,
        to,
        cc,
        via: queueOnly ? "queued" : "mailto",
        outboxId,
        templateId: templateId ?? null,
        hasHtml: Boolean(html),
      },
      req.ip,
    );
    notifyDocumentOutbound({
      channel: "email",
      title: queueOnly ? "Quotation email queued" : "Quotation email ready",
      body: queueOnly
        ? `${req.body?.quoteNo ?? "Quotation"} saved to Email Outbox for ${to}.`
        : `${req.body?.quoteNo ?? "Quotation"} — open mail app or Email Outbox for ${to}.`,
      entityType: "document",
      entityId: String(req.body?.quotationId ?? ""),
      href: "/email-outbox",
    });
    res.json({
      ok: true,
      delivered: false,
      via: queueOnly ? "queued" : "mailto",
      outboxId,
      outbox: mapOutboxPublic(outbox),
      webhookConfigured: webhookOn,
      hint: queueOnly
        ? "Saved to Email Outbox. Open Sync Center / Email Outbox to send later."
        : "No EMAIL_WEBHOOK_URL — open mailto, download PDF to attach, or use Email Outbox → Open in Outlook (desktop agent).",
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : "Email send failed",
      outboxId,
    });
  }
});

router.get("/send/email/status", async (_req, res) => {
  res.json({ webhookConfigured: await emailWebhookConfigured() });
});

/** Owner/Admin: send today's follow-up reminders for this profile now (same once-per-day guard as the scheduler). */
router.post("/follow-up-reminders/run-now", requireBusinessProfileOwner, async (req, res) => {
  const { date } = localDateParts(
    new Date(),
    process.env.FOLLOWUP_REMINDER_TZ?.trim() || FOLLOW_UP_REMINDER_TIMEZONE_DEFAULT,
  );
  try {
    const result = await runFollowUpRemindersForProfile(getActiveProfileId(), date);
    await logAudit(
      "quotationv1.followup_reminders.run",
      "business_profile",
      String(getActiveProfileId()),
      { date, ...result },
      req.ip,
    );
    res.json({ ok: true, date, ...result });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Follow-up reminders failed",
    });
  }
});

router.get("/send/whatsapp/status", async (_req, res) => {
  res.json(await getWhatsAppDeliveryConfig());
});

router.post("/send/whatsapp", async (req, res) => {
  const message = String(req.body?.message ?? "").trim();
  const filename = String(req.body?.filename ?? "quotation.pdf").trim() || "quotation.pdf";
  const pdfBase64 = String(req.body?.pdfBase64 ?? "").trim();
  const phonesRaw = Array.isArray(req.body?.phones) ? (req.body.phones as unknown[]) : [];
  const phones: string[] = [
    ...new Set(
      phonesRaw
        .map((p) => normalizeWaPhone(String(p ?? "")))
        .filter((p): p is string => p.length >= 10),
    ),
  ];

  if (!phones.length) {
    res.status(400).json({ error: "At least one WhatsApp number is required" });
    return;
  }
  if (!message) {
    res.status(400).json({ error: "WhatsApp message is required" });
    return;
  }
  if (!pdfBase64) {
    res.status(400).json({ error: "PDF attachment is required" });
    return;
  }

  const cfg = await getWhatsAppDeliveryConfig();
  if (!cfg.canAutoAttach) {
    res.json({
      ok: true,
      delivered: false,
      via: "manual",
      hint:
        "Configure WhatsApp under Admin → Integrations (Cloud API or webhook) for automatic PDF delivery. Browser WhatsApp links cannot attach files.",
    });
    return;
  }

  try {
    if (cfg.cloudConfigured) {
      const result = await sendWhatsAppCloudDocuments({
        phones,
        message,
        filename,
        pdfBase64,
      });
      if (!result.sent.length) {
        const first = result.errors[0]?.error ?? "WhatsApp Cloud API send failed";
        res.status(502).json({ error: first, errors: result.errors });
        return;
      }
      await logAudit(
        "quotationv1.send.whatsapp",
        "document",
        String(req.body?.quotationId ?? ""),
        {
          quoteNo: req.body?.quoteNo,
          phones: result.sent,
          errors: result.errors,
          via: "cloud",
        },
        req.ip,
      );
      notifyDocumentOutbound({
        channel: "whatsapp",
        title: "Quotation sent on WhatsApp",
        body: `${req.body?.quoteNo ?? "Quotation"} delivered to ${result.sent.join(", ")}.`,
        entityType: "document",
        entityId: String(req.body?.quotationId ?? ""),
        href: "/tools/quotationv1",
      });
      res.json({
        ok: true,
        delivered: true,
        via: "cloud",
        sent: result.sent,
        errors: result.errors,
      });
      return;
    }

    await postWhatsAppWebhook({
      channel: "whatsapp",
      phones,
      message,
      kind: "quotationv1.send",
      quotationId: req.body?.quotationId ?? null,
      quoteNo: req.body?.quoteNo ?? null,
      pdfBase64,
      filename,
    });
    await logAudit(
      "quotationv1.send.whatsapp",
      "document",
      String(req.body?.quotationId ?? ""),
      { quoteNo: req.body?.quoteNo, phones, via: "webhook" },
      req.ip,
    );
    notifyDocumentOutbound({
      channel: "whatsapp",
      title: "Quotation sent on WhatsApp",
      body: `${req.body?.quoteNo ?? "Quotation"} queued for ${phones.join(", ")}.`,
      entityType: "document",
      entityId: String(req.body?.quotationId ?? ""),
      href: "/tools/quotationv1",
    });
    res.json({ ok: true, delivered: true, via: "webhook", sent: phones, errors: [] });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : "WhatsApp send failed" });
  }
});

router.get("/history", async (_req, res) => {
  const list = ((await getConfig(HISTORY_KEY)) as unknown[]) ?? [];
  res.json({ history: Array.isArray(list) ? list : [] });
});

router.get("/notifications", async (_req, res) => {
  const list = ((await getConfig(NOTIF_KEY)) as unknown[]) ?? [];
  res.json({ notifications: Array.isArray(list) ? list : [] });
});

router.post("/notifications/read-all", async (_req, res) => {
  const list = (((await getConfig(NOTIF_KEY)) as Array<Record<string, unknown>>) ?? []).slice();
  let count = 0;
  for (const n of list) {
    if (!n.read) {
      n.read = true;
      count += 1;
    }
  }
  await setConfig(NOTIF_KEY, list);
  res.json({ ok: true, count });
});

router.post("/notifications/:id/read", async (req, res) => {
  const list = (((await getConfig(NOTIF_KEY)) as Array<Record<string, unknown>>) ?? []).slice();
  const id = req.params.id;
  for (const n of list) {
    if (String(n.id) === id) n.read = true;
  }
  await setConfig(NOTIF_KEY, list);
  res.json({ ok: true });
});

router.get("/", async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT id, tool_id, doc_no, doc_date, extra_date, party_name, grand_total, status, data, created_at, updated_at
     FROM document_records
     WHERE business_profile_id = :profileId AND tool_id = :toolId
     ORDER BY updated_at DESC`,
    { profileId: getActiveProfileId(), toolId: TOOL_ID },
  );
  const quotations = await hydrateQuoteCustomerCodes(
    (Array.isArray(rows) ? rows : []).map((r) => mapRow(r as Record<string, unknown>)),
  );
  res.json({ quotations });
});

router.get("/:id", async (req, res) => {
  const [rows] = await pool.query(
    `SELECT * FROM document_records
     WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId`,
    { id: req.params.id, profileId: getActiveProfileId(), toolId: TOOL_ID },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    res.status(404).json({ error: "Quotation not found" });
    return;
  }
  const [quotation] = await hydrateQuoteCustomerCodes([mapRow(row as Record<string, unknown>)]);
  res.json({ quotation });
});

async function nextStructuredQuoteNo(
  q: QuoteBody,
  numbering: QuoteNumberingSettings,
  businessName: string,
): Promise<string> {
  const profileId = getActiveProfileId();
  const dateIso = /^\d{4}-\d{2}/.test(String(q.date ?? ""))
    ? String(q.date)
    : new Date().toISOString().slice(0, 10);
  const yyyy = dateIso.slice(0, 4);
  const mm = dateIso.slice(5, 7);
  const key = `s:${profileId}:${yyyy}-${mm}`;
  const counters = ((await getConfig(COUNTER_KEY)) as Record<string, number>) ?? {};
  let nextSeq = (counters[key] || 0) + 1;
  if (!counters[key]) {
    const [existing] = await pool.query(
      `SELECT doc_no FROM document_records
       WHERE business_profile_id = :profileId AND tool_id = :toolId
         AND (doc_no LIKE :slash OR doc_no LIKE :dash OR doc_no LIKE :compact)`,
      { profileId, toolId: TOOL_ID, ...quoteMonthLikePatterns(yyyy, mm) },
    );
    const quoteNos = (Array.isArray(existing) ? existing : []).map((row) =>
      String((row as { doc_no?: string }).doc_no ?? ""),
    );
    try {
      const [imsExisting] = await pool.query(
        `SELECT quote_no FROM ims_quotations
         WHERE tenant_id = :profileId AND (quote_no LIKE :slash OR quote_no LIKE :dash OR quote_no LIKE :compact)`,
        { profileId, ...quoteMonthLikePatterns(yyyy, mm) },
      );
      for (const row of Array.isArray(imsExisting) ? imsExisting : []) {
        quoteNos.push(String((row as { quote_no?: string }).quote_no ?? ""));
      }
    } catch {
      /* IMS quotations table is absent on some deployments */
    }
    nextSeq = maxStructuredQuoteSeq(quoteNos) + 1;
  }
  counters[key] = nextSeq;
  await setConfig(COUNTER_KEY, counters);

  const cust = (q.customer && typeof q.customer === "object" ? q.customer : {}) as Record<string, unknown>;
  const category = String(q.category ?? "other");
  return formatStructuredQuoteNo({
    companyCode: resolveQuoteCompanyCode(numbering, businessName),
    productCode: numbering.productCode,
    clientCode: structuredClientCode({
      code: String(cust.code ?? ""),
      name: String(cust.name ?? ""),
      company: String(cust.company ?? ""),
    }),
    categoryCode: structuredCategoryCode(q._catCode ?? category.slice(0, 3).toUpperCase(), "OTH"),
    dateIso,
    seq: nextSeq,
    dateSeparator: numbering.dateSeparator,
  });
}

async function nextQuoteNo(q: QuoteBody, prefix: string, companyCfg?: Record<string, unknown>): Promise<string> {
  const numbering = normalizeQuoteNumbering(
    companyCfg?.quoteNumbering,
    companyCfg?.name,
  );
  if (numbering.format === "structured") {
    return nextStructuredQuoteNo(q, numbering, String(companyCfg?.name ?? ""));
  }
  return nextLegacyQuoteNo(q, prefix, companyCfg, undefined, numbering.dateSeparator);
}

function quoteDateIso(q: QuoteBody): string {
  const raw = q.date;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.toISOString().slice(0, 10);
  const text = String(raw ?? "");
  if (/^\d{4}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = text ? new Date(text) : null;
  if (parsed && !Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function legacyQuoteNoParts(
  q: QuoteBody,
  prefix: string,
  companyCfg?: Record<string, unknown>,
  dateIso = new Date().toISOString().slice(0, 10),
) {
  const category = String(q.category ?? "other");
  const engagement = String(q.engagement ?? "misc");
  const yyyy = dateIso.slice(0, 4);
  const mm = dateIso.slice(5, 7);
  const catCode = String(q._catCode ?? category.slice(0, 3).toUpperCase()).slice(0, 6);
  const engCode = String(q._engCode ?? engagement.slice(0, 3).toUpperCase()).slice(0, 6);
  const p = (prefix || "QT").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "QT";
  const includeClient = companyCfg?.includeClientInQuoteNo === true;
  let mid = `${catCode}/${engCode}`;
  if (includeClient) {
    const cust = (q.customer && typeof q.customer === "object" ? q.customer : {}) as Record<string, unknown>;
    const source = companyCfg?.clientQuoteNoSource === "name" ? "name" : "code";
    const raw =
      source === "code"
        ? String(cust.code ?? cust.company ?? cust.name ?? "").trim()
        : String(cust.name ?? cust.company ?? cust.code ?? "").trim();
    const seg =
      raw
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "")
        .slice(0, 8) || "CLIENT";
    mid = `${seg}-${catCode}/${engCode}`;
  }
  return { category, engagement, yyyy, mm, key: `${category}-${engagement}-${yyyy}-${mm}`, p, mid };
}

function formatLegacyQuoteNo(
  parts: ReturnType<typeof legacyQuoteNoParts>,
  seq: number,
  dateSeparator?: QuoteNumberingSettings["dateSeparator"],
): string {
  const stamp = formatQuoteMonthStamp(`${parts.yyyy}-${parts.mm}-01`, dateSeparator);
  return `${parts.p}-${parts.mid}-${stamp}-${String(Math.max(1, seq)).padStart(4, "0")}`;
}

async function nextLegacyQuoteNo(
  q: QuoteBody,
  prefix: string,
  companyCfg?: Record<string, unknown>,
  dateIso?: string,
  dateSeparator?: QuoteNumberingSettings["dateSeparator"],
): Promise<string> {
  const parts = legacyQuoteNoParts(q, prefix, companyCfg, dateIso);
  const counters = ((await getConfig(COUNTER_KEY)) as Record<string, number>) ?? {};
  counters[parts.key] = (counters[parts.key] || 0) + 1;
  await setConfig(COUNTER_KEY, counters);
  return formatLegacyQuoteNo(parts, counters[parts.key], dateSeparator);
}

async function nextConvertedQuoteNo(opts: {
  quotation: QuoteBody;
  quotationId: string;
  previousQuoteNo: string;
  prefix: string;
  company: Record<string, unknown>;
}): Promise<string> {
  const numbering = normalizeQuoteNumbering(opts.company.quoteNumbering, opts.company.name);
  const suffix = quoteNoRevisionSuffix(opts.previousQuoteNo);
  const profileId = getActiveProfileId();
  const withSuffix = (base: string) => `${base}${suffix}`;

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const mintedBase =
      numbering.format === "structured"
        ? await nextStructuredQuoteNo(opts.quotation, numbering, String(opts.company.name ?? ""))
        : await nextLegacyQuoteNo(
            opts.quotation,
            opts.prefix,
            opts.company,
            quoteDateIso(opts.quotation),
            numbering.dateSeparator,
          );
    const minted = withSuffix(mintedBase);
    if (!(await quotationNumberTaken(profileId, minted, opts.quotationId))) return minted;
  }
  throw new Error("Could not allocate a unique quotation number in the active format");
}

router.post("/", async (req, res) => {
  const body = (req.body?.quotation ?? req.body ?? {}) as QuoteBody;
  const storedCompany = ((await getConfig(COMPANY_KEY)) as Record<string, unknown> | null) ?? {};
  const company = await companyWithProfileNumbering(storedCompany);
  let quoteNo = body.quoteNo ? String(body.quoteNo) : "";
  const isNew = !quoteNo;

  const id = String(body.id ?? newDocumentId(TOOL_ID));
  const customer = (body.customer as {
    name?: string;
    phone?: string;
    company?: string;
    code?: string;
    email?: string;
    gstin?: string;
    address?: string;
    city?: string;
    state?: string;
  }) ?? {};
  if (!String(body.preparedBy ?? "").trim() || !String(customer.name ?? "").trim() || !String(customer.phone ?? "").trim()) {
    res.status(400).json({ error: "Prepared By, Customer Name, and Customer Phone are required" });
    return;
  }

  /** Keep Quotation customers (including client / party code) in the shared Party Registry. */
  let partyId = body.partyId ? String(body.partyId) : "";
  try {
    const profileId = getActiveProfileId();
    if (profileId) {
      const enteredCode = partyCodeOrNull(customer.code);
      const upserted = await upsertRegistryParty(pool, profileId, {
        kind: "customer",
        name: String(customer.name),
        code: enteredCode,
        company: customer.company ?? null,
        mobile: customer.phone ?? null,
        email: customer.email ?? null,
        gstin: customer.gstin ?? null,
        address: customer.address ?? null,
        city: customer.city ?? null,
        state: customer.state ?? null,
        createdBy: getActiveUserId(),
        sourceTool: TOOL_ID,
        sourceRef: id,
      });
      partyId = upserted.party.id;
      const masterCode = enteredCode || upserted.party.code || "";
      if (masterCode) {
        customer.code = masterCode;
        body.customer = { ...(typeof body.customer === "object" && body.customer ? body.customer : {}), ...customer, code: masterCode };
      }
    }
  } catch (err) {
    if (isPartyCodeConflict(err)) {
      res.status(409).json({ error: err.message, code: "PARTY_CODE_TAKEN" });
      return;
    }
    console.warn("[quotation-v1] party registry upsert skipped", err instanceof Error ? err.message : err);
  }

  if (isNew) {
    quoteNo = await nextQuoteNo(
      body,
      String(company.quotePrefix ?? "QT"),
      company,
    );
  }

  let existing: QuoteBody | null = null;
  let forcedSignature: { before: Record<string, string>; after: Record<string, string> } | null = null;
  if (!isNew) {
    const [existingRows] = await pool.query(
      `SELECT data FROM document_records
       WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId`,
      { id, profileId: getActiveProfileId(), toolId: TOOL_ID },
    );
    const existingRow = Array.isArray(existingRows)
      ? (existingRows[0] as { data: unknown } | undefined)
      : undefined;
    if (!existingRow) {
      res.status(404).json({ error: "Quotation not found" });
      return;
    }
    existing = parseData(existingRow.data);

    const before = signatureOf(existing);
    const after = signatureOf(body);
    const decision = signatureUpdateDecision({
      before,
      after,
      userId: getActiveUserId(),
      creatorUserId: existing.createdByUserId,
      role: getActiveRole(),
      force: req.body?.forceSignature === true,
    });
    if (decision === "locked") {
      res.status(403).json({
        error: `The signature on ${quoteNo} is locked to ${before.preparedBy || "the user who saved it"}. Only the Business Owner can force an update.`,
        code: "QUOTE_SIGNATURE_LOCKED",
      });
      return;
    }
    if (decision === "forced") forcedSignature = { before, after };
  }

  const grandTotal = Number(req.body?.grandTotal ?? body.grandTotal ?? 0);
  const status = String(body.status ?? "draft");
  const docDate = String(body.date ?? new Date().toISOString().slice(0, 10));
  const extraDate = body.validTill ? String(body.validTill) : null;
  const now = new Date().toISOString();
  const payload: QuoteBody = {
    ...body,
    id,
    quoteNo,
    status,
    updatedAt: now,
    ...(partyId ? { partyId } : {}),
  };
  if (isNew) {
    if (getActiveUserId()) payload.createdByUserId = getActiveUserId();
  } else if (existing?.createdByUserId != null) {
    payload.createdByUserId = existing.createdByUserId;
  } else {
    delete payload.createdByUserId;
  }
  if (forcedSignature) {
    const history = Array.isArray(body.history) ? [...(body.history as unknown[])] : [];
    history.push({
      ts: now,
      event: `Signature force-updated by Business Owner: ${forcedSignature.before.preparedBy || "—"} → ${forcedSignature.after.preparedBy || "—"}`,
    });
    payload.history = history;
  }

  try {
    if (isNew) {
      const quotation = await runCreateWithLimit(TOOL_ID, "document", async (conn) => {
        await conn.query(
          `INSERT INTO document_records
           (id, business_profile_id, tool_id, doc_no, doc_date, extra_date, party_name, grand_total, status, data)
           VALUES (:id, :profileId, :toolId, :docNo, :docDate, :extraDate, :partyName, :grandTotal, :status, :data)`,
          {
            id,
            profileId: getActiveProfileId(),
            toolId: TOOL_ID,
            docNo: quoteNo,
            docDate,
            extraDate,
            partyName: customer.name ?? null,
            grandTotal,
            status,
            data: JSON.stringify(payload),
          },
        );
        const [rows] = await conn.query(`SELECT * FROM document_records WHERE id = :id`, { id });
        return mapRow((Array.isArray(rows) ? rows[0] : {}) as Record<string, unknown>);
      });

      await appendHistory(payload, grandTotal, String(req.body?.historyAction ?? "create"));
      await logAudit("quotationv1.create", "document", id, { quoteNo }, req.ip);
      if (status === "submitted") {
        publishNotificationAsync({
          eventType: "document.quotation_submitted",
          title: "Quotation submitted",
          body: `${quoteNo} · ${customer.name ?? "Customer"} — copy queued for company document delivery.`,
          href: "/tools/quotationv1",
          entityType: "document",
          entityId: id,
          dedupeKey: `quote-submitted:${id}`,
          meta: { quoteNo, status },
          expiresInHours: 168,
        });
      }
      if (status === "sent") {
        publishNotificationAsync({
          eventType: "document.quotation_sent",
          title: "Quotation marked as sent",
          body: `${quoteNo} · ${customer.name ?? "Customer"} is awaiting a decision.`,
          href: "/tools/quotationv1",
          entityType: "document",
          entityId: id,
          dedupeKey: `quote-sent:${id}`,
          meta: { quoteNo, status },
          expiresInHours: 336,
        });
      }
      res.status(201).json({ quotation });
      return;
    }

    const [upd] = await pool.query(
      `UPDATE document_records SET
         doc_no = :docNo, doc_date = :docDate, extra_date = :extraDate,
         party_name = :partyName, grand_total = :grandTotal, status = :status, data = :data
       WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId`,
      {
        id,
        profileId: getActiveProfileId(),
        toolId: TOOL_ID,
        docNo: quoteNo,
        docDate,
        extraDate,
        partyName: customer.name ?? null,
        grandTotal,
        status,
        data: JSON.stringify(payload),
      },
    );
    if (Number((upd as { affectedRows?: number }).affectedRows ?? 0) < 1) {
      res.status(404).json({ error: "Quotation not found" });
      return;
    }
    await appendHistory(payload, grandTotal, String(req.body?.historyAction ?? "update"));
    await logAudit("quotationv1.update", "document", id, { quoteNo }, req.ip);
    if (forcedSignature) {
      await logAudit(
        "quotationv1.signature_force_update",
        "document",
        id,
        { quoteNo, before: forcedSignature.before, after: forcedSignature.after },
        req.ip,
      );
    }
    if (status === "submitted") {
      publishNotificationAsync({
        eventType: "document.quotation_submitted",
        title: "Quotation submitted",
        body: `${quoteNo} · ${customer.name ?? "Customer"} — copy queued for company document delivery.`,
        href: "/tools/quotationv1",
        entityType: "document",
        entityId: id,
        dedupeKey: `quote-submitted:${id}`,
        meta: { quoteNo, status },
        expiresInHours: 168,
      });
    }
    if (status === "sent") {
      publishNotificationAsync({
        eventType: "document.quotation_sent",
        title: "Quotation marked as sent",
        body: `${quoteNo} · ${customer.name ?? "Customer"} is awaiting a decision.`,
        href: "/tools/quotationv1",
        entityType: "document",
        entityId: id,
        dedupeKey: `quote-sent:${id}`,
        meta: { quoteNo, status },
        expiresInHours: 336,
      });
    }
    const [rows] = await pool.query(
      `SELECT * FROM document_records
       WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId`,
      { id, profileId: getActiveProfileId(), toolId: TOOL_ID },
    );
    res.json({ quotation: mapRow((Array.isArray(rows) ? rows[0] : {}) as Record<string, unknown>) });
  } catch (err) {
    if (err instanceof LimitReachedError) {
      res.status(403).json({ error: "FREE_LIMIT_REACHED", limit: err.limit });
      return;
    }
    throw err;
  }
});

router.post("/:id/convert-numbering", async (req, res) => {
  const profileId = getActiveProfileId();
  const [rows] = await pool.query(
    `SELECT * FROM document_records
     WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId`,
    { id: req.params.id, profileId, toolId: TOOL_ID },
  );
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  if (!row) {
    res.status(404).json({ error: "Quotation not found" });
    return;
  }

  const existing = mapRow(row);
  const previousQuoteNo = String(existing.quoteNo ?? "").trim();
  if (!previousQuoteNo) {
    res.status(400).json({ error: "Save this quotation before converting its number format." });
    return;
  }

  const storedCompany = ((await getConfig(COMPANY_KEY)) as Record<string, unknown> | null) ?? {};
  const company = await companyWithProfileNumbering(storedCompany);
  const numbering = normalizeQuoteNumbering(company.quoteNumbering, company.name);
  const kind = numbering.format === "structured" ? "structured" : "legacy";
  if (quoteNoMatchesFormat(previousQuoteNo, kind, numbering.dateSeparator)) {
    const [hydrated] = await hydrateQuoteCustomerCodes([existing]);
    res.json({ quotation: hydrated, previousQuoteNo, converted: false });
    return;
  }

  const quotation: QuoteBody = {
    ...existing,
    date: quoteDateIso(existing),
    _catCode: req.body?._catCode,
    _engCode: req.body?._engCode,
  };

  try {
    const nextQuoteNo = await nextConvertedQuoteNo({
      quotation,
      quotationId: String(existing.id),
      previousQuoteNo,
      prefix: String(company.quotePrefix ?? "QT"),
      company,
    });
    if (nextQuoteNo.length > 48) {
      res.status(400).json({ error: "The converted quotation number is too long to store." });
      return;
    }
    const historyEvent = `Converted number format: ${previousQuoteNo} → ${nextQuoteNo}`;
    await rewriteQuotationNumber({
      profileId,
      quotationId: String(existing.id),
      nextQuoteNo,
      historyEvent,
    });
    await appendHistory({ ...existing, quoteNo: nextQuoteNo }, Number(existing._grandTotal ?? 0), "convert-numbering");
    await logAudit(
      "quotationv1.convert_numbering",
      "document",
      String(existing.id),
      { previousQuoteNo, quoteNo: nextQuoteNo },
      req.ip,
    );
    const [freshRows] = await pool.query(
      `SELECT * FROM document_records
       WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId`,
      { id: existing.id, profileId, toolId: TOOL_ID },
    );
    const [hydrated] = await hydrateQuoteCustomerCodes([
      mapRow((Array.isArray(freshRows) ? freshRows[0] : {}) as Record<string, unknown>),
    ]);
    res.json({ quotation: hydrated, previousQuoteNo, converted: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Could not convert quotation number format",
    });
  }
});

async function appendHistory(q: QuoteBody, grand: number, historyAction: string) {
  const history = (((await getConfig(HISTORY_KEY)) as unknown[]) ?? []).slice();
  const category = String(q.category ?? "other");
  const engagement = String(q.engagement ?? "misc");
  history.unshift({
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    quotationId: q.id,
    quoteNo: q.quoteNo,
    customerName: (q.customer as { name?: string })?.name ?? "",
    typeLabel: `${category} · ${engagement}`,
    status: q.status,
    grand,
    savedAt: new Date().toISOString(),
    action: historyAction,
    preparedBy: String(q.preparedBy ?? "").trim(),
    userId: getActiveUserId(),
  });
  await setConfig(HISTORY_KEY, history.slice(0, 500));
}

router.delete("/:id", async (req, res) => {
  await pool.query(
    `DELETE FROM document_records
     WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId`,
    { id: req.params.id, profileId: getActiveProfileId(), toolId: TOOL_ID },
  );
  await logAudit("quotationv1.delete", "document", req.params.id, {}, req.ip);
  res.status(204).send();
});

router.post("/notifications", async (req, res) => {
  const list = (((await getConfig(NOTIF_KEY)) as unknown[]) ?? []).slice();
  const message = String(req.body?.message ?? "");
  const quotationId = String(req.body?.quotationId ?? "");
  const n = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    quotationId,
    message,
    read: false,
    createdAt: new Date().toISOString(),
  };
  list.unshift(n);
  await setConfig(NOTIF_KEY, list.slice(0, 200));

  const lower = message.toLowerCase();
  let eventType: "document.quotation_sent" | "document.quotation_approved" | "document.quotation_rejected" =
    "document.quotation_sent";
  if (lower.includes("approv")) eventType = "document.quotation_approved";
  else if (lower.includes("reject")) eventType = "document.quotation_rejected";

  publishNotificationAsync({
    eventType,
    title: eventType === "document.quotation_sent" ? "Quotation activity" : "Quotation status update",
    body: message || "Quotation notification",
    href: "/tools/quotationv1",
    entityType: "document",
    entityId: quotationId || null,
    dedupeKey: `qgv1:${n.id}`,
    expiresInHours: 168,
  });

  res.status(201).json({ notification: n });
});

export default router;
