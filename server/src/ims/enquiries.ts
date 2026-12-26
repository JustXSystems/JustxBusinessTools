import type { Router } from "express";
import type { PoolConnection } from "mysql2/promise";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { upsertParty } from "./connect.js";
import { createOpportunityFromEnquiry, fireAutomation } from "./crm.js";
import { requireBuyingCommitteeForWon } from "./crm-logic.js";
import { actorName, actorOf, isOwner, optText, parse, qstr, recordEvent, requireAnyPerm, type ImsDeps } from "./context.js";
import { exec, isoOf, json, likeOf, money, one, rows, tsOf, tx, type Queryable } from "./db.js";
import { badRequest, conflict, normalizeImsWhatsAppPhone, notFound, type ImsActor, type ImsHost } from "./host.js";
import { addDaysISO, computeTotals, docSeriesCode, gstStateName, intraStateFor, round2, todayISO } from "./logic.js";
import {
  ACK_CHANNELS,
  ACTIVITY_DIRECTIONS,
  ACTIVITY_KINDS,
  CALL_OUTCOMES,
  CLOSED_ENQUIRY_STAGES,
  computeLeadScore,
  computeNextBestAction,
  computeSlaState,
  ENQUIRY_PRIORITIES,
  ENQUIRY_SOURCES,
  ENQUIRY_STAGES,
  normalizeAckStatus,
  normalizeEnquiryPriority,
  normalizeEnquirySettings,
  normalizeEnquirySource,
  normalizeEnquiryStage,
  normalizePhoneDigits,
  OPEN_ENQUIRY_STAGES,
  pickRoundRobinOwner,
  renderAckTemplate,
  validateStageTransition,
  VISIT_FEASIBILITIES,
  VISIT_STATUSES,
  type AckChannel,
  type AckStatus,
  type EnquiryBant,
  type EnquiryPriority,
  type EnquirySource,
  type EnquiryStage,
  type ImsEnquirySettings,
  type SiteVisitFeasibility,
  type SiteVisitStatus,
} from "./enquiry-logic.js";
import {
  normalizeQuoteCategory,
  normalizeQuoteEngagement,
  QUOTE_CATEGORIES,
  QUOTE_ENGAGEMENTS,
} from "./quote-logic.js";
import { allocateQuoteNo, loadQuotationConfig } from "./quotations.js";
import { getSettings, listMembers, type ImsSettings } from "./settings.js";
import { nextDocNo } from "./stock.js";

/* ---------- Row types & helpers ---------- */

export type EnquiryRow = {
  id: string;
  tenant_id: number;
  enquiry_no: string;
  stage: string;
  priority: string;
  temperature: string;
  lead_score: number;
  source: string;
  sub_source: string | null;
  campaign_name: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  parent_system: string | null;
  external_ref_id: string | null;
  parent_acknowledged: number;
  ack_status: string;
  ack_channel: string | null;
  ack_at: unknown;
  ack_by: string | null;
  ack_note: string | null;
  ack_sla_due_at: unknown;
  party_id: string | null;
  customer_name: string;
  customer_company: string | null;
  customer_phone: string | null;
  customer_phone_norm: string | null;
  customer_email: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_address: string | null;
  customer_gstin: string | null;
  subject: string;
  category: string;
  engagement: string;
  requirements: string | null;
  analysis_notes: string | null;
  estimated_value: string;
  expected_close_date: unknown;
  site_visit_required: number;
  bant_json: unknown;
  tags_json: unknown;
  owner_user_id: number | null;
  owner_name: string | null;
  next_follow_up_at: unknown;
  next_action: string | null;
  last_contacted_at: unknown;
  activity_count: number;
  site_visit_count: number;
  primary_quotation_id: string | null;
  primary_quote_no: string | null;
  opportunity_id: string | null;
  opportunity_no: string | null;
  closed_at: unknown;
  closed_by: string | null;
  lost_reason: string | null;
  lost_notes: string | null;
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_at: unknown;
  updated_at: unknown;
  // Optional joined fields
  latest_visit_feasibility?: string | null;
  scheduled_visit_count?: number;
};

type ActivityRow = {
  id: string;
  tenant_id: number;
  enquiry_id: string;
  kind: string;
  direction: string;
  outcome: string | null;
  summary: string;
  details: string | null;
  duration_min: number | null;
  next_follow_up_at: unknown;
  next_action: string | null;
  meta_json: unknown;
  actor_user_id: number | null;
  actor_name: string | null;
  created_at: unknown;
};

type SiteVisitRow = {
  id: string;
  tenant_id: number;
  enquiry_id: string;
  status: string;
  scheduled_at: unknown;
  visited_at: unknown;
  assigned_user_id: number | null;
  assigned_user_name: string | null;
  site_address: string | null;
  city: string | null;
  lat: string | null;
  lng: string | null;
  contact_person: string | null;
  contact_phone: string | null;
  feasibility: string;
  findings: string | null;
  measurements_json: unknown;
  recommended_scope: string | null;
  photo_note: string | null;
  field_task_id: string | null;
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_at: unknown;
  updated_at: unknown;
};

type LinkedQuoteRow = {
  id: string;
  quotation_id: string;
  quote_no: string;
  is_primary: number;
  linked_by: string | null;
  linked_at: unknown;
  q_status?: string | null;
  q_grand_total?: string | null;
  q_date?: unknown;
  q_valid_until?: unknown;
  converted_so_id?: string | null;
  so_no?: string | null;
  converted_invoice_id?: string | null;
  invoice_no?: string | null;
  converted_bom_id?: string | null;
  bom_doc_no?: string | null;
};

const clip = (v: unknown, max: number): string | null => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
};

/** Parse an ISO timestamp / datetime-local string into MySQL DATETIME `YYYY-MM-DD HH:MM:SS` or null. */
function toMysqlDateTime(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} 10:00:00`;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

function addMinutesMysql(now: Date, minutes: number): string {
  return new Date(now.getTime() + minutes * 60_000).toISOString().slice(0, 19).replace("T", " ");
}

function mapActivity(r: ActivityRow) {
  return {
    id: r.id,
    enquiryId: r.enquiry_id,
    kind: r.kind,
    direction: r.direction,
    outcome: r.outcome ?? null,
    summary: r.summary,
    details: r.details ?? "",
    durationMin: r.duration_min == null ? null : Number(r.duration_min),
    nextFollowUpAt: tsOf(r.next_follow_up_at),
    nextAction: r.next_action ?? "",
    meta: json<Record<string, unknown> | null>(r.meta_json, null),
    actorUserId: r.actor_user_id == null ? null : Number(r.actor_user_id),
    actorName: r.actor_name ?? "",
    createdAt: tsOf(r.created_at) ?? "",
  };
}

function mapSiteVisit(r: SiteVisitRow) {
  return {
    id: r.id,
    enquiryId: r.enquiry_id,
    status: r.status as SiteVisitStatus,
    scheduledAt: tsOf(r.scheduled_at),
    visitedAt: tsOf(r.visited_at),
    assignedUserId: r.assigned_user_id == null ? null : Number(r.assigned_user_id),
    assignedUserName: r.assigned_user_name ?? "",
    siteAddress: r.site_address ?? "",
    city: r.city ?? "",
    lat: r.lat == null ? null : Number(r.lat),
    lng: r.lng == null ? null : Number(r.lng),
    contactPerson: r.contact_person ?? "",
    contactPhone: r.contact_phone ?? "",
    feasibility: (r.feasibility || "pending") as SiteVisitFeasibility,
    findings: r.findings ?? "",
    measurements: json<Array<{ label: string; value: string }>>(r.measurements_json, []),
    recommendedScope: r.recommended_scope ?? "",
    photoNote: r.photo_note ?? "",
    fieldTaskId: r.field_task_id ?? null,
    createdByName: r.created_by_name ?? "",
    createdAt: tsOf(r.created_at) ?? "",
    updatedAt: tsOf(r.updated_at) ?? "",
  };
}

export function mapEnquiry(
  r: EnquiryRow,
  nowMs = Date.now(),
  today = todayISO(),
  eqSettings?: ImsEnquirySettings,
) {
  const stage = normalizeEnquiryStage(r.stage);
  const ackStatus = normalizeAckStatus(r.ack_status);
  const priority = normalizeEnquiryPriority(r.priority);
  const source = normalizeEnquirySource(r.source);
  const bant = json<EnquiryBant>(r.bant_json, {});
  const tags = json<string[]>(r.tags_json, []);
  const latestVisitFeasibility = (r.latest_visit_feasibility ?? null) as SiteVisitFeasibility | null;

  const scoreInfo = computeLeadScore(
    {
      customerPhone: r.customer_phone,
      customerEmail: r.customer_email,
      customerCompany: r.customer_company,
      customerCity: r.customer_city,
      estimatedValue: money(r.estimated_value),
      priority,
      source,
      ackStatus,
      stage,
      bant,
      analysisNotes: r.analysis_notes,
      activityCount: Number(r.activity_count ?? 0),
      siteVisitCount: Number(r.site_visit_count ?? 0),
      latestVisitFeasibility,
      hasQuotation: Boolean(r.primary_quotation_id),
    },
    eqSettings,
  );

  const sla = computeSlaState(
    {
      stage,
      ackStatus,
      createdAt: tsOf(r.created_at),
      ackAt: tsOf(r.ack_at),
      ackSlaDueAt: tsOf(r.ack_sla_due_at),
      nextFollowUpAt: tsOf(r.next_follow_up_at),
    },
    nowMs,
    today,
  );

  const nextBestAction = computeNextBestAction({
    stage,
    ackStatus,
    siteVisitRequired: Boolean(r.site_visit_required),
    hasScheduledVisit: Number(r.scheduled_visit_count ?? 0) > 0,
    latestVisitFeasibility,
    primaryQuoteNo: r.primary_quote_no,
    sla,
  });

  return {
    id: r.id,
    enquiryNo: r.enquiry_no,
    stage,
    priority,
    temperature: scoreInfo.temperature,
    leadScore: scoreInfo.score,
    scoreFactors: scoreInfo.factors,
    source,
    subSource: r.sub_source ?? "",
    campaignName: r.campaign_name ?? "",
    utmSource: r.utm_source ?? "",
    utmMedium: r.utm_medium ?? "",
    utmCampaign: r.utm_campaign ?? "",
    parentSystem: r.parent_system ?? "",
    externalRefId: r.external_ref_id ?? "",
    parentAcknowledged: Boolean(r.parent_acknowledged),
    ackStatus,
    ackChannel: (r.ack_channel ?? null) as AckChannel | null,
    ackAt: tsOf(r.ack_at),
    ackBy: r.ack_by ?? "",
    ackNote: r.ack_note ?? "",
    ackSlaDueAt: tsOf(r.ack_sla_due_at),
    partyId: r.party_id ?? null,
    customer: {
      name: r.customer_name,
      company: r.customer_company ?? "",
      phone: r.customer_phone ?? "",
      email: r.customer_email ?? "",
      city: r.customer_city ?? "",
      state: r.customer_state ?? "",
      address: r.customer_address ?? "",
      gstin: r.customer_gstin ?? "",
    },
    subject: r.subject,
    category: normalizeQuoteCategory(r.category),
    engagement: normalizeQuoteEngagement(r.engagement),
    requirements: r.requirements ?? "",
    analysisNotes: r.analysis_notes ?? "",
    estimatedValue: round2(money(r.estimated_value)),
    expectedCloseDate: r.expected_close_date ? isoOf(r.expected_close_date) : "",
    siteVisitRequired: Boolean(r.site_visit_required),
    bant,
    tags,
    ownerUserId: r.owner_user_id == null ? null : Number(r.owner_user_id),
    ownerName: r.owner_name ?? "",
    nextFollowUpAt: tsOf(r.next_follow_up_at),
    nextAction: r.next_action ?? "",
    lastContactedAt: tsOf(r.last_contacted_at),
    activityCount: Number(r.activity_count ?? 0),
    siteVisitCount: Number(r.site_visit_count ?? 0),
    primaryQuotationId: r.primary_quotation_id ?? null,
    primaryQuoteNo: r.primary_quote_no ?? null,
    opportunityId: r.opportunity_id ?? null,
    opportunityNo: r.opportunity_no ?? null,
    closedAt: tsOf(r.closed_at),
    closedBy: r.closed_by ?? "",
    lostReason: r.lost_reason ?? "",
    lostNotes: r.lost_notes ?? "",
    createdByName: r.created_by_name ?? "",
    createdAt: tsOf(r.created_at) ?? "",
    updatedAt: tsOf(r.updated_at) ?? "",
    sla,
    nextBestAction,
  };
}

const SELECT_ENQUIRY_WITH_VISIT = `
  SELECT e.*,
    (SELECT v.feasibility FROM ims_enquiry_site_visits v
     WHERE v.tenant_id = e.tenant_id AND v.enquiry_id = e.id AND v.status = 'completed'
     ORDER BY COALESCE(v.visited_at, v.updated_at) DESC LIMIT 1) AS latest_visit_feasibility,
    (SELECT COUNT(*) FROM ims_enquiry_site_visits v2
     WHERE v2.tenant_id = e.tenant_id AND v2.enquiry_id = e.id AND v2.status IN ('scheduled', 'in_progress', 'rescheduled')) AS scheduled_visit_count
  FROM ims_enquiries e
`;

async function recomputeAndPersistScore(conn: Queryable, tenantId: number, enquiryId: string): Promise<void> {
  const row = await one<EnquiryRow>(
    conn,
    `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :enquiryId LIMIT 1`,
    { tenantId, enquiryId },
  );
  if (!row) return;
  const mapped = mapEnquiry(row);
  await exec(
    conn,
    `UPDATE ims_enquiries SET lead_score = :score, temperature = :temp WHERE tenant_id = :tenantId AND id = :enquiryId`,
    { tenantId, enquiryId, score: mapped.leadScore, temp: mapped.temperature },
  );
}

async function findDuplicates(
  db: Queryable,
  tenantId: number,
  params: { phone?: string | null; email?: string | null; excludeId?: string | null; windowDays?: number },
) {
  const phoneNorm = normalizePhoneDigits(params.phone);
  const email = clip(params.email, 180)?.toLowerCase() ?? null;
  if (!phoneNorm && !email) return [];

  const conds: string[] = [];
  const q: Record<string, unknown> = { tenantId };
  if (phoneNorm) {
    conds.push("customer_phone_norm = :phoneNorm");
    q.phoneNorm = phoneNorm;
  }
  if (email) {
    conds.push("LOWER(customer_email) = :email");
    q.email = email;
  }
  let sql = `SELECT id, enquiry_no, customer_name, customer_company, customer_phone, customer_email, subject, stage, created_at
             FROM ims_enquiries
             WHERE tenant_id = :tenantId AND (${conds.join(" OR ")})`;
  if (params.excludeId) {
    sql += ` AND id <> :excludeId`;
    q.excludeId = params.excludeId;
  }
  if (params.windowDays && params.windowDays > 0) {
    sql += ` AND created_at >= DATE_SUB(NOW(), INTERVAL :windowDays DAY)`;
    q.windowDays = Math.min(365, Math.round(params.windowDays));
  }
  sql += ` ORDER BY created_at DESC LIMIT 5`;
  const list = await rows<{
    id: string;
    enquiry_no: string;
    customer_name: string;
    customer_company: string | null;
    customer_phone: string | null;
    customer_email: string | null;
    subject: string;
    stage: string;
    created_at: unknown;
  }>(db, sql, q);

  return list.map((d) => ({
    id: d.id,
    enquiryNo: d.enquiry_no,
    customerName: d.customer_company || d.customer_name,
    phone: d.customer_phone ?? "",
    email: d.customer_email ?? "",
    subject: d.subject,
    stage: d.stage,
    createdAt: tsOf(d.created_at) ?? "",
  }));
}

/**
 * Send acknowledgement over Email / WhatsApp (best-effort) and update enquiry ack fields.
 * Shared between manual `POST /enquiries/:id/acknowledge` and public webhook auto-ack.
 */
export async function executeAcknowledgement(
  db: Queryable,
  tenantId: number,
  settings: ImsSettings,
  row: EnquiryRow,
  opts: {
    channel: AckChannel;
    actorUserId: number | null;
    actorDisplayName: string;
    subject?: string;
    message?: string;
    note?: string;
    toEmail?: string;
    toPhone?: string;
    host?: ImsHost;
    actor?: ImsActor | null;
  },
): Promise<{
  ackStatus: AckStatus;
  delivered: boolean;
  via: string;
  whatsappUrl?: string;
  hint?: string;
}> {
  const eqSettings = settings.enquirySettings;
  const businessName = settings.businessName || "Our Company";
  const vars = {
    enquiryNo: row.enquiry_no,
    customerName: row.customer_name || "Customer",
    businessName,
    subject: row.subject || "your enquiry",
    ownerName: row.owner_name || opts.actorDisplayName,
    ownerPhone: settings.phone,
  };

  let delivered = false;
  let via: string = opts.channel;
  let ackStatus: AckStatus = "sent";
  let whatsappUrl: string | undefined;
  let hint: string | undefined;

  if (opts.channel === "parent_system") {
    ackStatus = "skipped_by_parent";
    delivered = true;
    via = "parent_system";
  } else if (opts.channel === "phone" || opts.channel === "in_person" || opts.channel === "sms") {
    ackStatus = "sent";
    delivered = true;
    via = opts.channel;
  } else if (opts.channel === "email") {
    const to = (opts.toEmail || row.customer_email || "").trim();
    if (!to) throw badRequest("Customer email address is required to send an email acknowledgement");
    const emailSubject = (opts.subject || renderAckTemplate(eqSettings.ackEmailSubject, vars)).trim();
    const emailBody = (opts.message || renderAckTemplate(eqSettings.ackEmailBody, vars)).trim();

    if (opts.host?.sendEmail) {
      const res = await opts.host
        .sendEmail(opts.actor ?? null, tenantId, {
          toolId: "imsdealer",
          entityType: "enquiry",
          entityId: row.id,
          refNo: row.enquiry_no,
          to,
          subject: emailSubject,
          body: emailBody,
          kind: "ims.enquiry.ack",
          meta: { enquiryId: row.id, enquiryNo: row.enquiry_no },
        })
        .catch((err) => ({
          delivered: false,
          via: "email_outbox",
          error: undefined as string | undefined,
          hint: err instanceof Error ? err.message : "Email send failed",
        }));
      delivered = res.delivered;
      via = res.delivered ? (res.via === "webhook" ? "email_webhook" : res.via) : "email_outbox";
      hint = res.error ?? res.hint;
    } else {
      delivered = false;
      via = "email_outbox";
      hint = "Email delivery is not configured on this host.";
    }
    ackStatus = "sent";
  } else if (opts.channel === "whatsapp") {
    const rawPhone = (opts.toPhone || row.customer_phone || "").trim();
    const phone = normalizeImsWhatsAppPhone(rawPhone);
    if (!phone || phone.length < 10) throw badRequest("A valid customer phone/WhatsApp number is required");
    const msg = (opts.message || renderAckTemplate(eqSettings.ackWhatsappBody, vars)).trim();
    whatsappUrl = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;

    if (opts.host?.sendWhatsApp) {
      const res = await opts.host
        .sendWhatsApp(opts.actor ?? null, tenantId, {
          phones: [phone],
          message: msg,
          kind: "ims.enquiry.ack",
          entityId: row.id,
          refNo: row.enquiry_no,
        })
        .catch((err) => ({
          delivered: false,
          via: "whatsapp_link",
          sent: [] as string[],
          errors: [] as Array<{ phone?: string; error: string }>,
          error: undefined as string | undefined,
          hint: err instanceof Error ? err.message : "WhatsApp delivery failed — open WhatsApp link directly",
        }));
      delivered = res.delivered;
      via = res.delivered ? (res.via === "cloud" ? "whatsapp_cloud" : res.via === "webhook" ? "whatsapp_webhook" : res.via) : "whatsapp_link";
      hint = res.error ?? res.hint;
    } else {
      via = "whatsapp_link";
      hint = "WhatsApp Cloud API is not configured — launch WhatsApp with the pre-filled message below.";
    }
    ackStatus = "sent";
  }

  const nextStage = row.stage === "new" ? "acknowledged" : row.stage;
  const noteText =
    clip(opts.note, 500) ||
    (ackStatus === "skipped_by_parent"
      ? `Already acknowledged by parent system${row.parent_system ? ` (${row.parent_system})` : ""}`
      : `Acknowledged via ${opts.channel} (${via})`);

  await exec(
    db,
    `UPDATE ims_enquiries
     SET ack_status = :ackStatus,
         ack_channel = :ackChannel,
         ack_at = CURRENT_TIMESTAMP,
         ack_by = :ackBy,
         ack_note = :ackNote,
         parent_acknowledged = CASE WHEN :isParent = 1 THEN 1 ELSE parent_acknowledged END,
         stage = :nextStage,
         last_contacted_at = CURRENT_TIMESTAMP,
         activity_count = activity_count + 1
     WHERE tenant_id = :tenantId AND id = :id`,
    {
      tenantId,
      id: row.id,
      ackStatus,
      ackChannel: opts.channel,
      ackBy: opts.actorDisplayName,
      ackNote: noteText,
      isParent: opts.channel === "parent_system" ? 1 : 0,
      nextStage,
    },
  );

  await exec(
    db,
    `INSERT INTO ims_enquiry_activities
       (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, meta_json, actor_user_id, actor_name)
     VALUES
       (:id, :tenantId, :enquiryId, 'acknowledgement', 'outbound', 'sent', :summary, :details, :meta, :actorUserId, :actorName)`,
    {
      id: randomUUID(),
      tenantId,
      enquiryId: row.id,
      summary:
        ackStatus === "skipped_by_parent"
          ? `Confirmed parent-system acknowledgement${row.parent_system ? ` (${row.parent_system})` : ""}`
          : `Sent acknowledgement via ${opts.channel}`,
      details: clip(opts.message || noteText, 2000),
      meta: JSON.stringify({ channel: opts.channel, via, delivered }),
      actorUserId: opts.actorUserId,
      actorName: opts.actorDisplayName,
    },
  );

  await recomputeAndPersistScore(db, tenantId, row.id);
  return { ackStatus, delivered, via, whatsappUrl, hint };
}

/* ---------- Shared Creation Engine (Authenticated + Public Webhook) ---------- */

export type CreateEnquiryPayload = {
  customerName: string;
  customerCompany?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerCity?: string | null;
  customerState?: string | null;
  customerAddress?: string | null;
  customerGstin?: string | null;
  subject: string;
  category?: string | null;
  engagement?: string | null;
  requirements?: string | null;
  analysisNotes?: string | null;
  source?: string | null;
  subSource?: string | null;
  campaignName?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  parentSystem?: string | null;
  externalRefId?: string | null;
  parentAcknowledged?: boolean;
  ackNote?: string | null;
  priority?: string | null;
  estimatedValue?: number;
  expectedCloseDate?: string | null;
  siteVisitRequired?: boolean;
  bant?: EnquiryBant | null;
  tags?: string[];
  ownerUserId?: number | null;
  ownerName?: string | null;
  nextFollowUpAt?: string | null;
  nextAction?: string | null;
  partyId?: string | null;
};

export async function createEnquiryRecord(
  conn: PoolConnection,
  tenantId: number,
  settings: ImsSettings,
  payload: CreateEnquiryPayload,
  creator: { userId: number | null; name: string },
  teamLookup?: ReadonlyMap<number, { name: string | null; email: string | null }>,
): Promise<{ row: EnquiryRow; deduplicated: boolean }> {
  const extRef = clip(payload.externalRefId, 120);
  if (extRef) {
    const existingByExt = await one<EnquiryRow>(
      conn,
      `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.external_ref_id = :extRef LIMIT 1`,
      { tenantId, extRef },
    );
    if (existingByExt) {
      return { row: existingByExt, deduplicated: true };
    }
  }

  const eqSettings: ImsEnquirySettings = settings.enquirySettings;
  const today = todayISO();
  const enquiryNo = await nextDocNo(
    conn,
    tenantId,
    "enquiry",
    eqSettings.enquiryPrefix || "ENQ",
    today,
    settings.businessName || "JBT",
  );

  // Resolve owner: explicit owner → round-robin (if enabled) → defaultOwnerUserId → creator
  let ownerUserId = payload.ownerUserId ?? null;
  let ownerName = clip(payload.ownerName, 120);
  if (!ownerUserId && eqSettings.roundRobinEnabled && eqSettings.roundRobinUserIds.length > 0) {
    const picked = pickRoundRobinOwner(eqSettings.roundRobinUserIds, eqSettings.lastAssignedUserId);
    if (picked) {
      ownerUserId = picked;
      const member = teamLookup?.get(picked);
      ownerName = clip(member?.name || member?.email, 120) || ownerName;
      const updatedSettings: ImsEnquirySettings = { ...eqSettings, lastAssignedUserId: picked };
      await exec(
        conn,
        `UPDATE ims_settings SET enquiry_settings_json = :json WHERE tenant_id = :tenantId`,
        { tenantId, json: JSON.stringify(updatedSettings) },
      ).catch(() => undefined);
    }
  } else if (!ownerUserId && eqSettings.defaultOwnerUserId) {
    ownerUserId = eqSettings.defaultOwnerUserId;
    const member = teamLookup?.get(ownerUserId);
    ownerName = clip(member?.name || member?.email, 120) || ownerName;
  } else if (ownerUserId && !ownerName && teamLookup) {
    const member = teamLookup.get(ownerUserId);
    ownerName = clip(member?.name || member?.email, 120);
  }
  if (!ownerUserId && creator.userId) {
    ownerUserId = creator.userId;
    ownerName = ownerName || creator.name;
  }

  const source: EnquirySource = normalizeEnquirySource(payload.source ?? eqSettings.defaultSource);
  const parentAck =
    payload.parentAcknowledged !== undefined
      ? Boolean(payload.parentAcknowledged)
      : eqSettings.parentAckedSources.includes(source);
  const ackStatus: AckStatus = parentAck ? "skipped_by_parent" : "pending";
  const stage: EnquiryStage = parentAck ? "acknowledged" : "new";
  const priority: EnquiryPriority = normalizeEnquiryPriority(payload.priority ?? eqSettings.defaultPriority);
  const category = normalizeQuoteCategory(payload.category ?? eqSettings.defaultCategory);
  const engagement = normalizeQuoteEngagement(payload.engagement ?? eqSettings.defaultEngagement);
  const phoneNorm = normalizePhoneDigits(payload.customerPhone);
  const estVal = round2(Math.max(0, Number(payload.estimatedValue) || 0));
  const bant = payload.bant ?? {};
  const tags = Array.isArray(payload.tags) ? [...new Set(payload.tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 20) : [];

  const scoreInfo = computeLeadScore(
    {
      customerPhone: payload.customerPhone,
      customerEmail: payload.customerEmail,
      customerCompany: payload.customerCompany,
      customerCity: payload.customerCity,
      estimatedValue: estVal,
      priority,
      source,
      ackStatus,
      stage,
      bant,
      analysisNotes: payload.analysisNotes,
      activityCount: 1,
      siteVisitCount: 0,
    },
    eqSettings,
  );

  const now = new Date();
  const ackSlaDueAt = addMinutesMysql(now, eqSettings.ackSlaMinutes || 30);
  const nextFollowUpAt =
    toMysqlDateTime(payload.nextFollowUpAt) ??
    addMinutesMysql(now, (eqSettings.followupSlaHours || 24) * 60);

  const id = randomUUID();
  await exec(
    conn,
    `INSERT INTO ims_enquiries (
       id, tenant_id, enquiry_no, stage, priority, temperature, lead_score,
       source, sub_source, campaign_name, utm_source, utm_medium, utm_campaign, parent_system, external_ref_id,
       parent_acknowledged, ack_status, ack_channel, ack_at, ack_by, ack_note, ack_sla_due_at,
       party_id, customer_name, customer_company, customer_phone, customer_phone_norm, customer_email,
       customer_city, customer_state, customer_address, customer_gstin,
       subject, category, engagement, requirements, analysis_notes, estimated_value, expected_close_date,
       site_visit_required, bant_json, tags_json,
       owner_user_id, owner_name, next_follow_up_at, next_action, activity_count,
       created_by_user_id, created_by_name
     ) VALUES (
       :id, :tenantId, :enquiryNo, :stage, :priority, :temperature, :leadScore,
       :source, :subSource, :campaignName, :utmSource, :utmMedium, :utmCampaign, :parentSystem, :extRef,
       :parentAck, :ackStatus, :ackChannel, :ackAt, :ackBy, :ackNote, :ackSlaDueAt,
       :partyId, :cName, :cCompany, :cPhone, :cPhoneNorm, :cEmail,
       :cCity, :cState, :cAddress, :cGstin,
       :subject, :category, :engagement, :requirements, :analysisNotes, :estVal, :expectedCloseDate,
       :siteVisitRequired, :bantJson, :tagsJson,
       :ownerUserId, :ownerName, :nextFollowUpAt, :nextAction, 1,
       :createdByUserId, :createdByName
     )`,
    {
      id,
      tenantId,
      enquiryNo,
      stage,
      priority,
      temperature: scoreInfo.temperature,
      leadScore: scoreInfo.score,
      source,
      subSource: clip(payload.subSource, 80),
      campaignName: clip(payload.campaignName, 120),
      utmSource: clip(payload.utmSource, 80),
      utmMedium: clip(payload.utmMedium, 80),
      utmCampaign: clip(payload.utmCampaign, 120),
      parentSystem: clip(payload.parentSystem, 80),
      extRef,
      parentAck: parentAck ? 1 : 0,
      ackStatus,
      ackChannel: parentAck ? "parent_system" : null,
      ackAt: parentAck ? now.toISOString().slice(0, 19).replace("T", " ") : null,
      ackBy: parentAck ? clip(payload.parentSystem, 120) || "Parent system" : null,
      ackNote: parentAck
        ? clip(payload.ackNote, 500) || `Already acknowledged by ${clip(payload.parentSystem, 80) || "parent system"}`
        : null,
      ackSlaDueAt,
      partyId: clip(payload.partyId, 64),
      cName: clip(payload.customerName, 200) || "Prospect",
      cCompany: clip(payload.customerCompany, 200),
      cPhone: clip(payload.customerPhone, 40),
      cPhoneNorm: phoneNorm,
      cEmail: clip(payload.customerEmail, 180),
      cCity: clip(payload.customerCity, 80),
      cState: clip(payload.customerState, 80),
      cAddress: clip(payload.customerAddress, 500),
      cGstin: clip(payload.customerGstin, 20)?.toUpperCase() ?? null,
      subject: clip(payload.subject, 240) || "General Enquiry",
      category,
      engagement,
      requirements: clip(payload.requirements, 5000),
      analysisNotes: clip(payload.analysisNotes, 5000),
      estVal,
      expectedCloseDate: payload.expectedCloseDate && /^\d{4}-\d{2}-\d{2}$/.test(payload.expectedCloseDate) ? payload.expectedCloseDate : null,
      siteVisitRequired: payload.siteVisitRequired ? 1 : 0,
      bantJson: JSON.stringify(bant),
      tagsJson: JSON.stringify(tags),
      ownerUserId,
      ownerName,
      nextFollowUpAt,
      nextAction: clip(payload.nextAction, 240) || (parentAck ? "Requirement discovery call" : "Acknowledge enquiry & connect"),
      createdByUserId: creator.userId,
      createdByName: creator.name,
    },
  );

  // Initial timeline activity
  await exec(
    conn,
    `INSERT INTO ims_enquiry_activities
       (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name)
     VALUES
       (:id, :tenantId, :enquiryId, 'note', 'inbound', 'completed', :summary, :details, :actorUserId, :actorName)`,
    {
      id: randomUUID(),
      tenantId,
      enquiryId: id,
      summary: `Enquiry captured via ${source.replace(/_/g, " ")}${payload.parentSystem ? ` (${payload.parentSystem})` : ""}${parentAck ? " · Already acknowledged by parent system" : " · Acknowledgement pending"}`,
      details: clip(payload.requirements, 2000),
      actorUserId: creator.userId,
      actorName: creator.name,
    },
  );

  const fresh = await one<EnquiryRow>(
    conn,
    `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
    { tenantId, id },
  );
  return { row: fresh!, deduplicated: false };
}

/* ---------- Zod Validation Schemas ---------- */

const BantSchema = z
  .object({
    budgetStatus: z.enum(["confirmed", "estimated", "tight", "unknown"]).optional(),
    authority: z.enum(["decision_maker", "influencer", "procurement", "unknown"]).optional(),
    needClarity: z.enum(["clear", "exploring", "vague"]).optional(),
    timeline: z.enum(["immediate", "this_month", "this_quarter", "later", "unknown"]).optional(),
    competitor: z.string().trim().max(160).optional(),
    technicalSpecs: z.string().trim().max(2000).optional(),
  })
  .optional();

const CreateEnquirySchema = z.object({
  customerName: z.string().trim().min(1, "Customer / contact name is required").max(200),
  customerCompany: optText(200),
  customerPhone: optText(40),
  customerEmail: optText(180),
  customerCity: optText(80),
  customerState: optText(80),
  customerAddress: optText(500),
  customerGstin: optText(20),
  partyId: optText(64),
  subject: z.string().trim().min(1, "Enquiry subject / requirement title is required").max(240),
  category: z.enum(QUOTE_CATEGORIES).optional(),
  engagement: z.enum(QUOTE_ENGAGEMENTS).optional(),
  requirements: optText(5000),
  analysisNotes: optText(5000),
  source: z.string().trim().max(60).optional(),
  subSource: optText(80),
  campaignName: optText(120),
  utmSource: optText(80),
  utmMedium: optText(80),
  utmCampaign: optText(120),
  parentSystem: optText(80),
  externalRefId: optText(120),
  parentAcknowledged: z.boolean().optional(),
  ackNote: optText(500),
  priority: z.enum(ENQUIRY_PRIORITIES).optional(),
  estimatedValue: z.coerce.number().min(0).max(1e12).optional(),
  expectedCloseDate: optText(10),
  siteVisitRequired: z.boolean().optional(),
  bant: BantSchema,
  tags: z.array(z.string().trim().max(40)).max(20).optional(),
  ownerUserId: z.coerce.number().int().positive().nullable().optional(),
  ownerName: optText(120),
  nextFollowUpAt: optText(40),
  nextAction: optText(240),
});

const PatchEnquirySchema = CreateEnquirySchema.partial().extend({
  stage: z.enum(ENQUIRY_STAGES).optional(),
  lostReason: optText(160),
  lostNotes: optText(500),
});

const AcknowledgeSchema = z.object({
  channel: z.enum(ACK_CHANNELS),
  subject: optText(240),
  message: optText(4000),
  note: optText(500),
  toEmail: optText(180),
  toPhone: optText(40),
});

const CreateActivitySchema = z.object({
  kind: z.enum(ACTIVITY_KINDS).default("call"),
  direction: z.enum(ACTIVITY_DIRECTIONS).default("outbound"),
  outcome: z.enum(CALL_OUTCOMES).nullable().optional(),
  summary: z.string().trim().min(1, "Discussion summary is required").max(300),
  details: optText(4000),
  durationMin: z.coerce.number().int().min(0).max(1440).nullable().optional(),
  nextFollowUpAt: optText(40),
  nextAction: optText(240),
  advanceStage: z.enum(ENQUIRY_STAGES).optional(),
});

const MeasurementItemSchema = z.object({
  label: z.string().trim().min(1).max(80),
  value: z.string().trim().max(160),
});

const CreateSiteVisitSchema = z.object({
  status: z.enum(VISIT_STATUSES).default("scheduled"),
  scheduledAt: optText(40),
  visitedAt: optText(40),
  assignedUserId: z.coerce.number().int().positive().nullable().optional(),
  assignedUserName: optText(120),
  siteAddress: optText(500),
  city: optText(80),
  lat: z.coerce.number().min(-90).max(90).nullable().optional(),
  lng: z.coerce.number().min(-180).max(180).nullable().optional(),
  contactPerson: optText(160),
  contactPhone: optText(40),
  feasibility: z.enum(VISIT_FEASIBILITIES).default("pending"),
  findings: optText(4000),
  measurements: z.array(MeasurementItemSchema).max(40).optional(),
  recommendedScope: optText(3000),
  photoNote: optText(500),
  syncToFieldTrack: z.boolean().optional(),
});

const PatchSiteVisitSchema = CreateSiteVisitSchema.partial();

const LinkQuotationSchema = z.object({
  quotationId: z.string().trim().min(1, "Select a quotation to link").max(64),
  closeEnquiry: z.boolean().default(true),
  setPrimary: z.boolean().default(true),
  note: optText(500),
});

const CreateQuotationFromEnquirySchema = z.object({
  category: z.enum(QUOTE_CATEGORIES).optional(),
  engagement: z.enum(QUOTE_ENGAGEMENTS).optional(),
  closeEnquiry: z.boolean().default(true),
  includeSiteFindingsInNotes: z.boolean().default(true),
});

const CloseLostSchema = z.object({
  stage: z.enum(["lost", "disqualified"]).default("lost"),
  lostReason: z.string().trim().min(1, "Select a reason").max(160),
  lostNotes: optText(500),
});

/* ---------- Router Registration ---------- */

export function registerEnquiries(router: Router, deps: ImsDeps): void {
  const CAN_ENQ = ["enquiries", "quotations", "sales", "field"] as const;

  /* ---------- Meta / Settings / Team ---------- */
  router.get("/enquiries/meta", async (_req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const [settings, team, emailStatus, waCfg] = await Promise.all([
      getSettings(deps, actor.tenantId),
      listMembers(deps, actor).catch(() => []),
      deps.host.emailStatus
        ? deps.host.emailStatus(actor.tenantId).catch(() => ({ webhookConfigured: false }))
        : Promise.resolve({ webhookConfigured: false }),
      deps.host.whatsappStatus
        ? deps.host.whatsappStatus(actor.tenantId).catch(() => ({ cloudConfigured: false, webhookConfigured: false, canAutoAttach: false }))
        : Promise.resolve({ cloudConfigured: false, webhookConfigured: false, canAutoAttach: false }),
    ]);
    const emailWebhookOn = emailStatus.webhookConfigured;

    let enquirySettings = settings.enquirySettings;
    // Auto-provision a capture token on first open so Webhook integration is ready immediately
    if (!enquirySettings.captureToken) {
      const token = randomBytes(20).toString("hex");
      enquirySettings = { ...enquirySettings, captureToken: token };
      await exec(
        deps.db,
        `UPDATE ims_settings SET enquiry_settings_json = :json WHERE tenant_id = :tenantId`,
        { tenantId: actor.tenantId, json: JSON.stringify(enquirySettings) },
      ).catch(() => undefined);
    }

    res.json({
      enquirySettings,
      businessName: settings.businessName,
      team: team
        .filter((m) => m.active)
        .map((m) => ({
          userId: m.userId,
          name: m.name || m.email || `User #${m.userId}`,
          email: m.email,
          phone: m.phone,
          role: m.imsRole,
        })),
      channels: {
        emailWebhookConfigured: emailWebhookOn,
        whatsappCloudConfigured: waCfg.cloudConfigured,
        whatsappWebhookConfigured: waCfg.webhookConfigured,
      },
      stages: ENQUIRY_STAGES,
      sources: ENQUIRY_SOURCES,
      priorities: ENQUIRY_PRIORITIES,
    });
  });

  /* ---------- Rotate Capture Webhook Token ---------- */
  router.post("/enquiries/capture-token/rotate", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["enquiries", "settings"]);
    const settings = await getSettings(deps, actor.tenantId);
    const nextToken = randomBytes(20).toString("hex");
    const updated: ImsEnquirySettings = { ...settings.enquirySettings, captureToken: nextToken };
    await exec(
      deps.db,
      `UPDATE ims_settings SET enquiry_settings_json = :json WHERE tenant_id = :tenantId`,
      { tenantId: actor.tenantId, json: JSON.stringify(updated) },
    );
    await recordEvent(deps, actor, {
      type: "enquiry.token_rotated",
      entityType: "settings",
      entityId: String(actor.tenantId),
      summary: "Rotated omnichannel enquiry capture webhook token",
      ip: req.ip,
    });
    res.json({ captureToken: nextToken });
  });

  /* ---------- Duplicate Check ---------- */
  router.get("/enquiries/check-duplicate", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const settings = await getSettings(deps, actor.tenantId);
    const eqSettings = normalizeEnquirySettings(settings.enquirySettings);
    const duplicates = await findDuplicates(deps.db, actor.tenantId, {
      phone: qstr(req.query.phone, 40),
      email: qstr(req.query.email, 180),
      excludeId: qstr(req.query.excludeId, 64) || null,
      windowDays: eqSettings.dedupeWindowDays,
    });
    res.json({ duplicates });
  });

  /* ---------- Analytics & Attribution ---------- */
  router.get("/enquiries/analytics", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const from = qstr(req.query.from, 10);
    const to = qstr(req.query.to, 10);

    const where = ["tenant_id = :tenantId"];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };
    if (from) {
      where.push("created_at >= :from");
      params.from = `${from} 00:00:00`;
    }
    if (to) {
      where.push("created_at <= :to");
      params.to = `${to} 23:59:59`;
    }

    const all = await rows<EnquiryRow>(
      deps.db,
      `SELECT * FROM ims_enquiries WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT 2000`,
      params,
    );

    const total = all.length;
    const acked = all.filter((e) => e.ack_status === "sent" || e.ack_status === "skipped_by_parent").length;
    const parentAcked = all.filter((e) => e.ack_status === "skipped_by_parent").length;
    const analyzedOrBeyond = all.filter((e) => !["new", "acknowledged"].includes(e.stage)).length;
    const visited = all.filter((e) => Number(e.site_visit_count) > 0 || e.stage === "site_visit_done").length;
    const quoted = all.filter((e) => e.stage === "quoted").length;
    const lost = all.filter((e) => e.stage === "lost" || e.stage === "disqualified").length;
    const open = all.filter((e) => OPEN_ENQUIRY_STAGES.has(normalizeEnquiryStage(e.stage))).length;

    const ackMins: number[] = [];
    const quoteDays: number[] = [];
    let totalPipeline = 0;
    let quotedValue = 0;

    const bySource = new Map<string, { source: string; total: number; acked: number; visited: number; quoted: number; lost: number; value: number; quotedValue: number }>();
    const byStage = new Map<string, { stage: string; count: number; value: number }>();
    const byOwner = new Map<string, { ownerName: string; total: number; open: number; quoted: number; pendingAck: number; value: number }>();
    const byLostReason = new Map<string, number>();

    for (const e of all) {
      const val = round2(money(e.estimated_value));
      const st = normalizeEnquiryStage(e.stage);
      if (OPEN_ENQUIRY_STAGES.has(st)) totalPipeline += val;
      if (st === "quoted") quotedValue += val;

      // Ack response time (only for IMS-sent acks)
      if (e.ack_status === "sent" && e.ack_at && e.created_at) {
        const cMs = Date.parse(tsOf(e.created_at) ?? "");
        const aMs = Date.parse(tsOf(e.ack_at) ?? "");
        if (Number.isFinite(cMs) && Number.isFinite(aMs) && aMs >= cMs) {
          ackMins.push(Math.round((aMs - cMs) / 60_000));
        }
      }
      if (st === "quoted" && e.closed_at && e.created_at) {
        const cMs = Date.parse(tsOf(e.created_at) ?? "");
        const clMs = Date.parse(tsOf(e.closed_at) ?? "");
        if (Number.isFinite(cMs) && Number.isFinite(clMs) && clMs >= cMs) {
          quoteDays.push((clMs - cMs) / 86_400_000);
        }
      }

      const src = normalizeEnquirySource(e.source);
      const sRow = bySource.get(src) ?? { source: src, total: 0, acked: 0, visited: 0, quoted: 0, lost: 0, value: 0, quotedValue: 0 };
      sRow.total += 1;
      if (e.ack_status === "sent" || e.ack_status === "skipped_by_parent") sRow.acked += 1;
      if (Number(e.site_visit_count) > 0 || st === "site_visit_done") sRow.visited += 1;
      if (st === "quoted") {
        sRow.quoted += 1;
        sRow.quotedValue = round2(sRow.quotedValue + val);
      }
      if (st === "lost" || st === "disqualified") sRow.lost += 1;
      sRow.value = round2(sRow.value + val);
      bySource.set(src, sRow);

      const stRow = byStage.get(st) ?? { stage: st, count: 0, value: 0 };
      stRow.count += 1;
      stRow.value = round2(stRow.value + val);
      byStage.set(st, stRow);

      const ownerKey = e.owner_name || "Unassigned";
      const oRow = byOwner.get(ownerKey) ?? { ownerName: ownerKey, total: 0, open: 0, quoted: 0, pendingAck: 0, value: 0 };
      oRow.total += 1;
      if (OPEN_ENQUIRY_STAGES.has(st)) {
        oRow.open += 1;
        if (e.ack_status === "pending" || e.ack_status === "failed") oRow.pendingAck += 1;
      }
      if (st === "quoted") oRow.quoted += 1;
      oRow.value = round2(oRow.value + val);
      byOwner.set(ownerKey, oRow);

      if ((st === "lost" || st === "disqualified") && e.lost_reason) {
        byLostReason.set(e.lost_reason, (byLostReason.get(e.lost_reason) ?? 0) + 1);
      }
    }

    const avgAckMinutes = ackMins.length ? Math.round(ackMins.reduce((s, n) => s + n, 0) / ackMins.length) : null;
    const avgDaysToQuote = quoteDays.length ? round2(quoteDays.reduce((s, n) => s + n, 0) / quoteDays.length) : null;

    res.json({
      summary: {
        total,
        open,
        acked,
        parentAcked,
        visited,
        quoted,
        lost,
        conversionRate: total ? round2((quoted / total) * 100) : 0,
        ackRate: total ? round2((acked / total) * 100) : 0,
        openPipelineValue: round2(totalPipeline),
        quotedValue: round2(quotedValue),
        avgAckMinutes,
        avgDaysToQuote,
      },
      funnel: [
        { key: "captured", label: "Captured", count: total },
        { key: "acknowledged", label: "Acknowledged", count: acked },
        { key: "analyzed", label: "Analyzed / Follow-up", count: analyzedOrBeyond },
        { key: "visited", label: "Site Visit", count: visited },
        { key: "quoted", label: "Closed — Quoted", count: quoted },
      ],
      bySource: [...bySource.values()].sort((a, b) => b.total - a.total),
      byStage: ENQUIRY_STAGES.map((st) => byStage.get(st) ?? { stage: st, count: 0, value: 0 }),
      byOwner: [...byOwner.values()].sort((a, b) => b.quoted - a.quoted || b.total - a.total),
      lostReasons: [...byLostReason.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    });
  });

  /* ---------- List Enquiries ---------- */
  router.get("/enquiries", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);

    const stage = qstr(req.query.stage, 32);
    const source = qstr(req.query.source, 32);
    const priority = qstr(req.query.priority, 16);
    const temperature = qstr(req.query.temperature, 16);
    const ownerUserId = qstr(req.query.ownerUserId, 20);
    const bucket = qstr(req.query.bucket, 24);
    const q = qstr(req.query.q, 120);

    const where = ["e.tenant_id = :tenantId"];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };

    if (stage) {
      where.push("e.stage = :stage");
      params.stage = stage;
    }
    if (source) {
      where.push("e.source = :source");
      params.source = source;
    }
    if (priority) {
      where.push("e.priority = :priority");
      params.priority = priority;
    }
    if (temperature) {
      where.push("e.temperature = :temperature");
      params.temperature = temperature;
    }
    if (ownerUserId) {
      if (ownerUserId === "unassigned") where.push("e.owner_user_id IS NULL");
      else if (ownerUserId === "mine" && actor.userId) {
        where.push("e.owner_user_id = :mineId");
        params.mineId = actor.userId;
      } else if (/^\d+$/.test(ownerUserId)) {
        where.push("e.owner_user_id = :ownerId");
        params.ownerId = Number(ownerUserId);
      }
    }
    if (q) {
      where.push(
        "(e.enquiry_no LIKE :q OR e.customer_name LIKE :q OR IFNULL(e.customer_company,'') LIKE :q OR IFNULL(e.customer_phone,'') LIKE :q OR IFNULL(e.customer_email,'') LIKE :q OR e.subject LIKE :q OR IFNULL(e.campaign_name,'') LIKE :q OR IFNULL(e.primary_quote_no,'') LIKE :q)",
      );
      params.q = likeOf(q);
    }

    const [list, settings] = await Promise.all([
      rows<EnquiryRow>(
        deps.db,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE ${where.join(" AND ")} ORDER BY e.updated_at DESC LIMIT 500`,
        params,
      ),
      getSettings(deps, actor.tenantId),
    ]);

    const eqSettings = normalizeEnquirySettings(settings.enquirySettings);
    const nowMs = Date.now();
    const today = todayISO();
    const mappedAll = list.map((r) => mapEnquiry(r, nowMs, today, eqSettings));

    // Compute live KPI counts over the matched set before bucket slicing
    const kpis = {
      total: mappedAll.length,
      open: mappedAll.filter((e) => OPEN_ENQUIRY_STAGES.has(e.stage)).length,
      needsAck: mappedAll.filter((e) => OPEN_ENQUIRY_STAGES.has(e.stage) && (e.ackStatus === "pending" || e.ackStatus === "failed")).length,
      ackBreached: mappedAll.filter((e) => e.sla.ackSlaState === "breached").length,
      followupOverdue: mappedAll.filter((e) => e.sla.followupOverdue).length,
      followupToday: mappedAll.filter((e) => e.sla.followupDueToday).length,
      siteVisit: mappedAll.filter((e) => e.stage === "site_visit_scheduled" || e.stage === "site_visit_done").length,
      hot: mappedAll.filter((e) => OPEN_ENQUIRY_STAGES.has(e.stage) && e.temperature === "hot").length,
      quoted: mappedAll.filter((e) => e.stage === "quoted").length,
      lost: mappedAll.filter((e) => e.stage === "lost" || e.stage === "disqualified").length,
      pipelineValue: round2(mappedAll.filter((e) => OPEN_ENQUIRY_STAGES.has(e.stage)).reduce((s, e) => s + e.estimatedValue, 0)),
      quotedValue: round2(mappedAll.filter((e) => e.stage === "quoted").reduce((s, e) => s + e.estimatedValue, 0)),
    };

    let enquiries = mappedAll;
    if (bucket === "needs_ack") {
      enquiries = mappedAll.filter((e) => OPEN_ENQUIRY_STAGES.has(e.stage) && (e.ackStatus === "pending" || e.ackStatus === "failed"));
    } else if (bucket === "overdue") {
      enquiries = mappedAll.filter((e) => e.sla.followupOverdue);
    } else if (bucket === "today") {
      enquiries = mappedAll.filter((e) => e.sla.followupDueToday);
    } else if (bucket === "site_visit") {
      enquiries = mappedAll.filter((e) => e.stage === "site_visit_scheduled" || e.stage === "site_visit_done" || e.siteVisitRequired);
    } else if (bucket === "hot") {
      enquiries = mappedAll.filter((e) => OPEN_ENQUIRY_STAGES.has(e.stage) && e.temperature === "hot");
    } else if (bucket === "open") {
      enquiries = mappedAll.filter((e) => OPEN_ENQUIRY_STAGES.has(e.stage));
    } else if (bucket === "quoted") {
      enquiries = mappedAll.filter((e) => e.stage === "quoted");
    } else if (bucket === "lost") {
      enquiries = mappedAll.filter((e) => e.stage === "lost" || e.stage === "disqualified");
    }

    res.json({ enquiries, kpis });
  });

  /* ---------- Get 360° Enquiry Detail ---------- */
  router.get("/enquiries/:id", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);

    const row = await one<EnquiryRow>(
      deps.db,
      `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id: req.params.id },
    );
    if (!row) throw notFound("Enquiry");

    const [activities, visits, linkedQuotes, duplicates, settingsForGet] = await Promise.all([
      rows<ActivityRow>(
        deps.db,
        `SELECT * FROM ims_enquiry_activities WHERE tenant_id = :tenantId AND enquiry_id = :id ORDER BY created_at DESC LIMIT 200`,
        { tenantId: actor.tenantId, id: row.id },
      ),
      rows<SiteVisitRow>(
        deps.db,
        `SELECT * FROM ims_enquiry_site_visits WHERE tenant_id = :tenantId AND enquiry_id = :id ORDER BY COALESCE(scheduled_at, visited_at, created_at) DESC LIMIT 50`,
        { tenantId: actor.tenantId, id: row.id },
      ),
      rows<LinkedQuoteRow>(
        deps.db,
        `SELECT eq.*, q.status AS q_status, q.grand_total AS q_grand_total, q.quote_date AS q_date, q.valid_until AS q_valid_until,
                q.converted_so_id, so.so_no, q.converted_invoice_id, inv.invoice_no, q.converted_bom_id, b.doc_no AS bom_doc_no
         FROM ims_enquiry_quotations eq
         LEFT JOIN ims_quotations q ON q.tenant_id = eq.tenant_id AND q.id = eq.quotation_id
         LEFT JOIN ims_sales_orders so ON so.tenant_id = eq.tenant_id AND so.id = q.converted_so_id
         LEFT JOIN ims_invoices inv ON inv.tenant_id = eq.tenant_id AND inv.id = q.converted_invoice_id
         LEFT JOIN ims_bom_docs b ON b.tenant_id = eq.tenant_id AND b.id = q.converted_bom_id
         WHERE eq.tenant_id = :tenantId AND eq.enquiry_id = :id
         ORDER BY eq.is_primary DESC, eq.linked_at DESC`,
        { tenantId: actor.tenantId, id: row.id },
      ),
      findDuplicates(deps.db, actor.tenantId, {
        phone: row.customer_phone,
        email: row.customer_email,
        excludeId: row.id,
      }),
      getSettings(deps, actor.tenantId),
    ]);

    const eqSettings = normalizeEnquirySettings(settingsForGet.enquirySettings);
    res.json({
      enquiry: mapEnquiry(row, Date.now(), todayISO(), eqSettings),
      activities: activities.map(mapActivity),
      siteVisits: visits.map(mapSiteVisit),
      linkedQuotations: linkedQuotes.map((q) => ({
        id: q.id,
        quotationId: q.quotation_id,
        quoteNo: q.quote_no,
        isPrimary: Boolean(q.is_primary),
        linkedBy: q.linked_by ?? "",
        linkedAt: tsOf(q.linked_at) ?? "",
        status: q.q_status ?? "draft",
        grandTotal: round2(money(q.q_grand_total)),
        date: q.q_date ? isoOf(q.q_date) : "",
        validTill: q.q_valid_until ? isoOf(q.q_valid_until) : "",
        conversions: {
          salesOrderId: q.converted_so_id ?? null,
          salesOrderNo: q.so_no ?? null,
          invoiceId: q.converted_invoice_id ?? null,
          invoiceNo: q.invoice_no ?? null,
          bomId: q.converted_bom_id ?? null,
          bomDocNo: q.bom_doc_no ?? null,
        },
      })),
      duplicates,
    });
  });

  /* ---------- Create Enquiry ---------- */
  router.post("/enquiries", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const input = parse(CreateEnquirySchema, req.body);

    const [settings, members] = await Promise.all([
      getSettings(deps, actor.tenantId),
      listMembers(deps, actor).catch(() => []),
    ]);
    const teamMap = new Map(members.map((m) => [m.userId, { name: m.name, email: m.email }]));

    const created = await tx(deps.db, async (conn) =>
      createEnquiryRecord(
        conn,
        actor.tenantId,
        settings,
        input,
        { userId: actor.userId, name: actorName(actor) || "Team member" },
        teamMap,
      ),
    );

    const eqSettings = normalizeEnquirySettings(settings.enquirySettings);
    let finalRow = created.row;

    // Optional auto-acknowledgement on manual create when enabled in Settings
    if (!created.deduplicated && eqSettings.autoAckOnManualCreate && finalRow.ack_status === "pending") {
      const ch = eqSettings.autoAckChannel;
      const tryEmail = (ch === "email" || ch === "both") && Boolean(finalRow.customer_email);
      const tryWa = (ch === "whatsapp" || ch === "both") && Boolean(finalRow.customer_phone);
      const chosen = tryEmail ? "email" : tryWa ? "whatsapp" : null;
      if (chosen) {
        const resAck = await executeAcknowledgement(deps.db, actor.tenantId, settings, finalRow, {
          channel: chosen,
          actorUserId: actor.userId,
          actorDisplayName: actorName(actor) || "Team member",
          host: deps.host,
          actor,
        }).catch(() => null);
        if (resAck) {
          const refreshed = await one<EnquiryRow>(
            deps.db,
            `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
            { tenantId: actor.tenantId, id: finalRow.id },
          );
          if (refreshed) finalRow = refreshed;
        }
      }
    }

    if (!created.deduplicated) {
      await fireAutomation(deps, actor.tenantId, "enquiry.created", "enquiry", finalRow.id, {
        stage: finalRow.stage,
        source: finalRow.source,
        partyId: finalRow.party_id,
      }).catch(() => undefined);
    }

    const mapped = mapEnquiry(finalRow, Date.now(), todayISO(), eqSettings);
    const duplicates = await findDuplicates(deps.db, actor.tenantId, {
      phone: finalRow.customer_phone,
      email: finalRow.customer_email,
      excludeId: finalRow.id,
      windowDays: eqSettings.dedupeWindowDays,
    });

    await recordEvent(deps, actor, {
      type: "enquiry.create",
      entityType: "enquiry",
      entityId: mapped.id,
      summary: `Created enquiry ${mapped.enquiryNo} (${mapped.customer.company || mapped.customer.name} · ${mapped.source})`,
      payload: { enquiryNo: mapped.enquiryNo, source: mapped.source, parentAcknowledged: mapped.parentAcknowledged },
      notice:
        mapped.ownerUserId && mapped.ownerUserId !== actor.userId
          ? {
              kind: "activity",
              title: `New enquiry assigned: ${mapped.enquiryNo}`,
              body: `${mapped.customer.company || mapped.customer.name} · ${mapped.subject}`,
              targetUserId: mapped.ownerUserId,
              path: `?m=enquiries&open=${mapped.id}`,
            }
          : undefined,
      ip: req.ip,
    });

    res.status(created.deduplicated ? 200 : 201).json({
      enquiry: mapped,
      deduplicated: created.deduplicated,
      duplicates,
    });
  });

  /* ---------- Update Enquiry (Analysis, BANT, Stage, Owner, Details) ---------- */
  router.patch("/enquiries/:id", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const input = parse(PatchEnquirySchema, req.body);

    const settings = await getSettings(deps, actor.tenantId);
    const eqSettings = normalizeEnquirySettings(settings.enquirySettings);

    const updated = await tx(deps.db, async (conn) => {
      const existing = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Enquiry");

      const sets: string[] = [];
      const params: Record<string, unknown> = { tenantId: actor.tenantId, id: existing.id };
      const add = (col: string, key: string, val: unknown) => {
        sets.push(`${col} = :${key}`);
        params[key] = val;
      };

      const nextStage = input.stage ? normalizeEnquiryStage(input.stage) : normalizeEnquiryStage(existing.stage);
      const stageChanged = input.stage !== undefined && nextStage !== existing.stage;
      if (stageChanged) {
        const check = validateStageTransition(
          nextStage,
          {
            hasLinkedQuotation: Boolean(existing.primary_quotation_id),
            lostReason: input.lostReason ?? existing.lost_reason,
          },
          eqSettings,
        );
        if (!check.ok) throw badRequest(check.reason);
        add("stage", "stage", nextStage);
        if (CLOSED_ENQUIRY_STAGES.has(nextStage) && !existing.closed_at) {
          sets.push("closed_at = CURRENT_TIMESTAMP");
          add("closed_by", "closedBy", actorName(actor));
        } else if (OPEN_ENQUIRY_STAGES.has(nextStage) && existing.closed_at) {
          sets.push("closed_at = NULL", "closed_by = NULL");
        }
      }

      if (input.customerName !== undefined) add("customer_name", "cName", clip(input.customerName, 200) || existing.customer_name);
      if (input.customerCompany !== undefined) add("customer_company", "cCompany", clip(input.customerCompany, 200));
      if (input.customerPhone !== undefined) {
        add("customer_phone", "cPhone", clip(input.customerPhone, 40));
        add("customer_phone_norm", "cPhoneNorm", normalizePhoneDigits(input.customerPhone));
      }
      if (input.customerEmail !== undefined) add("customer_email", "cEmail", clip(input.customerEmail, 180));
      if (input.customerCity !== undefined) add("customer_city", "cCity", clip(input.customerCity, 80));
      if (input.customerState !== undefined) add("customer_state", "cState", clip(input.customerState, 80));
      if (input.customerAddress !== undefined) add("customer_address", "cAddress", clip(input.customerAddress, 500));
      if (input.customerGstin !== undefined) add("customer_gstin", "cGstin", clip(input.customerGstin, 20)?.toUpperCase() ?? null);
      if (input.partyId !== undefined) add("party_id", "partyId", clip(input.partyId, 64));

      if (input.subject !== undefined) add("subject", "subject", clip(input.subject, 240) || existing.subject);
      if (input.category !== undefined) add("category", "category", normalizeQuoteCategory(input.category));
      if (input.engagement !== undefined) add("engagement", "engagement", normalizeQuoteEngagement(input.engagement));
      if (input.requirements !== undefined) add("requirements", "requirements", clip(input.requirements, 5000));
      if (input.analysisNotes !== undefined) add("analysis_notes", "analysisNotes", clip(input.analysisNotes, 5000));
      if (input.source !== undefined) add("source", "source", normalizeEnquirySource(input.source));
      if (input.subSource !== undefined) add("sub_source", "subSource", clip(input.subSource, 80));
      if (input.campaignName !== undefined) add("campaign_name", "campaignName", clip(input.campaignName, 120));
      if (input.utmSource !== undefined) add("utm_source", "utmSource", clip(input.utmSource, 80));
      if (input.utmMedium !== undefined) add("utm_medium", "utmMedium", clip(input.utmMedium, 80));
      if (input.utmCampaign !== undefined) add("utm_campaign", "utmCampaign", clip(input.utmCampaign, 120));
      if (input.parentSystem !== undefined) add("parent_system", "parentSystem", clip(input.parentSystem, 80));
      if (input.priority !== undefined) add("priority", "priority", normalizeEnquiryPriority(input.priority));
      if (input.estimatedValue !== undefined) add("estimated_value", "estVal", round2(Math.max(0, input.estimatedValue)));
      if (input.expectedCloseDate !== undefined) {
        add("expected_close_date", "expClose", input.expectedCloseDate && /^\d{4}-\d{2}-\d{2}$/.test(input.expectedCloseDate) ? input.expectedCloseDate : null);
      }
      if (input.siteVisitRequired !== undefined) add("site_visit_required", "svReq", input.siteVisitRequired ? 1 : 0);
      if (input.bant !== undefined) {
        const merged = { ...json<EnquiryBant>(existing.bant_json, {}), ...input.bant };
        add("bant_json", "bantJson", JSON.stringify(merged));
      }
      if (input.tags !== undefined) {
        add("tags_json", "tagsJson", JSON.stringify([...new Set(input.tags.map((t) => t.trim()).filter(Boolean))].slice(0, 20)));
      }
      if (input.ownerUserId !== undefined) add("owner_user_id", "ownerUserId", input.ownerUserId);
      if (input.ownerName !== undefined) add("owner_name", "ownerName", clip(input.ownerName, 120));
      if (input.nextFollowUpAt !== undefined) add("next_follow_up_at", "nextFu", toMysqlDateTime(input.nextFollowUpAt));
      if (input.nextAction !== undefined) add("next_action", "nextAction", clip(input.nextAction, 240));
      if (input.lostReason !== undefined) add("lost_reason", "lostReason", clip(input.lostReason, 160));
      if (input.lostNotes !== undefined) add("lost_notes", "lostNotes", clip(input.lostNotes, 500));

      if (sets.length) {
        await exec(conn, `UPDATE ims_enquiries SET ${sets.join(", ")} WHERE tenant_id = :tenantId AND id = :id`, params);
      }

      if (stageChanged) {
        await exec(
          conn,
          `INSERT INTO ims_enquiry_activities
             (id, tenant_id, enquiry_id, kind, direction, outcome, summary, actor_user_id, actor_name)
           VALUES
             (:actId, :tenantId, :enquiryId, 'stage_change', 'internal', 'completed', :summary, :actorUserId, :actorName)`,
          {
            actId: randomUUID(),
            tenantId: actor.tenantId,
            enquiryId: existing.id,
            summary: `Stage moved: ${existing.stage.replace(/_/g, " ")} → ${nextStage.replace(/_/g, " ")}`,
            actorUserId: actor.userId,
            actorName: actorName(actor),
          },
        );
      } else if (input.analysisNotes !== undefined || input.bant !== undefined) {
        await exec(
          conn,
          `INSERT INTO ims_enquiry_activities
             (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name)
           VALUES
             (:actId, :tenantId, :enquiryId, 'analysis', 'internal', 'completed', 'Updated requirement & qualification analysis', :details, :actorUserId, :actorName)`,
          {
            actId: randomUUID(),
            tenantId: actor.tenantId,
            enquiryId: existing.id,
            details: clip(input.analysisNotes, 2000),
            actorUserId: actor.userId,
            actorName: actorName(actor),
          },
        );
      }

      await recomputeAndPersistScore(conn, actor.tenantId, existing.id);
      return (await one<EnquiryRow>(
        conn,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: existing.id },
      ))!;
    });

    const mapped = mapEnquiry(updated);
    await recordEvent(deps, actor, {
      type: "enquiry.update",
      entityType: "enquiry",
      entityId: mapped.id,
      summary: `Updated enquiry ${mapped.enquiryNo} (${mapped.stage.replace(/_/g, " ")})`,
      ip: req.ip,
    });

    res.json({ enquiry: mapped });
  });

  /* ---------- Delete Enquiry ---------- */
  router.delete("/enquiries/:id", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["enquiries", "quotations", "sales"]);
    const row = await one<EnquiryRow>(
      deps.db,
      `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id: req.params.id },
    );
    if (!row) throw notFound("Enquiry");
    if (row.primary_quotation_id && !isOwner(res)) {
      throw conflict("This enquiry is linked to a quotation. Only an owner can delete it.");
    }
    await tx(deps.db, async (conn) => {
      await exec(conn, `DELETE FROM ims_enquiry_activities WHERE tenant_id = :tenantId AND enquiry_id = :id`, { tenantId: actor.tenantId, id: row.id });
      await exec(conn, `DELETE FROM ims_enquiry_site_visits WHERE tenant_id = :tenantId AND enquiry_id = :id`, { tenantId: actor.tenantId, id: row.id });
      await exec(conn, `DELETE FROM ims_enquiry_quotations WHERE tenant_id = :tenantId AND enquiry_id = :id`, { tenantId: actor.tenantId, id: row.id });
      await exec(conn, `DELETE FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id`, { tenantId: actor.tenantId, id: row.id });
    });
    await recordEvent(deps, actor, {
      type: "enquiry.delete",
      entityType: "enquiry",
      entityId: row.id,
      summary: `Deleted enquiry ${row.enquiry_no}`,
      ip: req.ip,
    });
    res.status(204).send();
  });

  /* ---------- Smart Acknowledgement ---------- */
  router.post("/enquiries/:id/acknowledge", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const input = parse(AcknowledgeSchema, req.body);

    const [settings, row] = await Promise.all([
      getSettings(deps, actor.tenantId),
      one<EnquiryRow>(
        deps.db,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: req.params.id },
      ),
    ]);
    if (!row) throw notFound("Enquiry");

    const result = await executeAcknowledgement(deps.db, actor.tenantId, settings, row, {
      channel: input.channel,
      actorUserId: actor.userId,
      actorDisplayName: actorName(actor) || "Team member",
      subject: input.subject ?? undefined,
      message: input.message ?? undefined,
      note: input.note ?? undefined,
      toEmail: input.toEmail ?? undefined,
      toPhone: input.toPhone ?? undefined,
      host: deps.host,
      actor,
    });

    const fresh = (await one<EnquiryRow>(
      deps.db,
      `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id: row.id },
    ))!;

    await recordEvent(deps, actor, {
      type: "enquiry.acknowledged",
      entityType: "enquiry",
      entityId: row.id,
      summary: `Acknowledged enquiry ${row.enquiry_no} via ${input.channel}`,
      payload: { channel: input.channel, via: result.via, delivered: result.delivered },
      ip: req.ip,
    });

    res.json({ enquiry: mapEnquiry(fresh), delivery: result });
  });

  /* ---------- Log Discussion / Follow-up Activity ---------- */
  router.post("/enquiries/:id/activities", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const input = parse(CreateActivitySchema, req.body);

    const saved = await tx(deps.db, async (conn) => {
      const existing = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Enquiry");

      const actId = randomUUID();
      const nextFu = toMysqlDateTime(input.nextFollowUpAt);
      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, duration_min, next_follow_up_at, next_action, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, :kind, :direction, :outcome, :summary, :details, :durationMin, :nextFu, :nextAction, :actorUserId, :actorName)`,
        {
          id: actId,
          tenantId: actor.tenantId,
          enquiryId: existing.id,
          kind: input.kind,
          direction: input.direction,
          outcome: input.outcome ?? null,
          summary: input.summary,
          details: clip(input.details, 4000),
          durationMin: input.durationMin ?? null,
          nextFu,
          nextAction: clip(input.nextAction, 240),
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      );

      // Smart stage progression on follow-up logging
      let nextStage = normalizeEnquiryStage(existing.stage);
      if (input.advanceStage && input.advanceStage !== "quoted" && input.advanceStage !== "lost" && input.advanceStage !== "disqualified") {
        nextStage = input.advanceStage;
      } else if (nextStage === "acknowledged" || nextStage === "analyzing") {
        nextStage = input.kind === "analysis" ? "analyzing" : "followup";
      }

      const siteVisitReq = input.outcome === "site_visit_agreed" ? 1 : existing.site_visit_required;

      await exec(
        conn,
        `UPDATE ims_enquiries
         SET activity_count = activity_count + 1,
             last_contacted_at = CURRENT_TIMESTAMP,
             stage = :nextStage,
             site_visit_required = :svReq,
             next_follow_up_at = COALESCE(:nextFu, next_follow_up_at),
             next_action = COALESCE(:nextAction, next_action)
         WHERE tenant_id = :tenantId AND id = :id`,
        {
          tenantId: actor.tenantId,
          id: existing.id,
          nextStage,
          svReq: siteVisitReq,
          nextFu,
          nextAction: clip(input.nextAction, 240),
        },
      );

      await recomputeAndPersistScore(conn, actor.tenantId, existing.id);

      const [actRow, enqRow] = await Promise.all([
        one<ActivityRow>(conn, `SELECT * FROM ims_enquiry_activities WHERE tenant_id = :tenantId AND id = :id LIMIT 1`, { tenantId: actor.tenantId, id: actId }),
        one<EnquiryRow>(conn, `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`, { tenantId: actor.tenantId, id: existing.id }),
      ]);
      return { activity: actRow!, enquiry: enqRow! };
    });

    await recordEvent(deps, actor, {
      type: "enquiry.activity",
      entityType: "enquiry",
      entityId: saved.enquiry.id,
      summary: `${saved.enquiry.enquiry_no}: ${input.summary}`,
      ip: req.ip,
    });

    res.status(201).json({
      activity: mapActivity(saved.activity),
      enquiry: mapEnquiry(saved.enquiry),
    });
  });

  /* ---------- Record / Schedule Site Visit (with optional Onsite Track Sync) ---------- */
  router.post("/enquiries/:id/site-visits", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const input = parse(CreateSiteVisitSchema, req.body);

    const saved = await tx(deps.db, async (conn) => {
      const existing = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Enquiry");

      const visitId = randomUUID();
      const status = input.status;
      const scheduledAt = toMysqlDateTime(input.scheduledAt);
      const visitedAt = status === "completed" ? toMysqlDateTime(input.visitedAt) ?? new Date().toISOString().slice(0, 19).replace("T", " ") : toMysqlDateTime(input.visitedAt);
      const siteAddress = clip(input.siteAddress, 500) || existing.customer_address || [existing.customer_city, existing.customer_state].filter(Boolean).join(", ") || null;
      const assigneeId = input.assignedUserId ?? existing.owner_user_id ?? actor.userId;
      const assigneeName = clip(input.assignedUserName, 120) || existing.owner_name || actorName(actor);

      // Optional: Create synced Field Task in IMS Onsite Track (`ims_field_tasks`)
      let fieldTaskId: string | null = null;
      if (input.syncToFieldTrack && status !== "cancelled") {
        fieldTaskId = randomUUID();
        const dueOn = (scheduledAt || visitedAt || `${todayISO()} 10:00:00`).slice(0, 10);
        const dueTime = (scheduledAt || visitedAt)?.slice(11, 16) ?? null;
        await exec(
          conn,
          `INSERT INTO ims_field_tasks
             (id, tenant_id, title, task_type, status, priority, assignee_user_id, assignee_name, party_id, party_name, site_address, lat, lng, due_on, due_time, amount, notes, created_by, created_by_name)
           VALUES
             (:id, :tenantId, :title, 'visit', :fStatus, :priority, :assigneeId, :assigneeName, :partyId, :partyName, :siteAddress, :lat, :lng, :dueOn, :dueTime, :amount, :notes, :createdBy, :createdByName)`,
          {
            id: fieldTaskId,
            tenantId: actor.tenantId,
            title: `Site visit: ${existing.enquiry_no} — ${existing.customer_company || existing.customer_name}`,
            fStatus: status === "completed" ? "done" : "open",
            priority: existing.priority === "urgent" ? "urgent" : existing.priority === "high" ? "high" : "normal",
            assigneeId,
            assigneeName,
            partyId: existing.party_id,
            partyName: existing.customer_company || existing.customer_name,
            siteAddress,
            lat: input.lat ?? null,
            lng: input.lng ?? null,
            dueOn,
            dueTime,
            amount: money(existing.estimated_value) > 0 ? round2(money(existing.estimated_value)) : null,
            notes: clip(input.findings || existing.requirements || existing.subject, 1000),
            createdBy: actor.userId,
            createdByName: actorName(actor),
          },
        ).catch(() => {
          fieldTaskId = null;
        });
      }

      await exec(
        conn,
        `INSERT INTO ims_enquiry_site_visits (
           id, tenant_id, enquiry_id, status, scheduled_at, visited_at,
           assigned_user_id, assigned_user_name, site_address, city, lat, lng,
           contact_person, contact_phone, feasibility, findings, measurements_json,
           recommended_scope, photo_note, field_task_id, created_by_user_id, created_by_name
         ) VALUES (
           :id, :tenantId, :enquiryId, :status, :scheduledAt, :visitedAt,
           :assignedUserId, :assignedUserName, :siteAddress, :city, :lat, :lng,
           :contactPerson, :contactPhone, :feasibility, :findings, :measurementsJson,
           :recommendedScope, :photoNote, :fieldTaskId, :createdByUserId, :createdByName
         )`,
        {
          id: visitId,
          tenantId: actor.tenantId,
          enquiryId: existing.id,
          status,
          scheduledAt,
          visitedAt,
          assignedUserId: assigneeId,
          assignedUserName: assigneeName,
          siteAddress,
          city: clip(input.city, 80) || existing.customer_city,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          contactPerson: clip(input.contactPerson, 160) || existing.customer_name,
          contactPhone: clip(input.contactPhone, 40) || existing.customer_phone,
          feasibility: input.feasibility,
          findings: clip(input.findings, 4000),
          measurementsJson: JSON.stringify(input.measurements ?? []),
          recommendedScope: clip(input.recommendedScope, 3000),
          photoNote: clip(input.photoNote, 500),
          fieldTaskId,
          createdByUserId: actor.userId,
          createdByName: actorName(actor),
        },
      );

      // Update stage & counters on enquiry (unless already closed)
      let nextStage = normalizeEnquiryStage(existing.stage);
      if (OPEN_ENQUIRY_STAGES.has(nextStage)) {
        if (status === "completed") nextStage = "site_visit_done";
        else if (status === "scheduled" || status === "in_progress" || status === "rescheduled") nextStage = "site_visit_scheduled";
      }

      await exec(
        conn,
        `UPDATE ims_enquiries
         SET site_visit_required = 1,
             site_visit_count = site_visit_count + 1,
             activity_count = activity_count + 1,
             stage = :nextStage,
             last_contacted_at = CURRENT_TIMESTAMP,
             next_action = :nextAction
         WHERE tenant_id = :tenantId AND id = :id`,
        {
          tenantId: actor.tenantId,
          id: existing.id,
          nextStage,
          nextAction:
            status === "completed"
              ? "Prepare & raise quotation based on site visit findings"
              : `Conduct site visit${scheduledAt ? ` on ${scheduledAt.slice(0, 10)}` : ""}`,
        },
      );

      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, 'site_visit', 'outbound', :outcome, :summary, :details, :actorUserId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: existing.id,
          outcome: status === "completed" ? "completed" : "site_visit_agreed",
          summary:
            status === "completed"
              ? `Recorded completed site visit (${input.feasibility.replace(/_/g, " ")})`
              : `Scheduled site visit${scheduledAt ? ` for ${scheduledAt.slice(0, 16)}` : ""}${assigneeName ? ` · ${assigneeName}` : ""}`,
          details: clip([input.findings, input.recommendedScope].filter(Boolean).join("\n\nScope: "), 3000),
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      );

      await recomputeAndPersistScore(conn, actor.tenantId, existing.id);

      const [visitRow, enqRow] = await Promise.all([
        one<SiteVisitRow>(conn, `SELECT * FROM ims_enquiry_site_visits WHERE tenant_id = :tenantId AND id = :id LIMIT 1`, { tenantId: actor.tenantId, id: visitId }),
        one<EnquiryRow>(conn, `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`, { tenantId: actor.tenantId, id: existing.id }),
      ]);
      return { visit: visitRow!, enquiry: enqRow! };
    });

    await recordEvent(deps, actor, {
      type: "enquiry.site_visit",
      entityType: "enquiry",
      entityId: saved.enquiry.id,
      summary: `${saved.enquiry.enquiry_no}: Site visit ${saved.visit.status}`,
      ip: req.ip,
    });

    res.status(201).json({
      siteVisit: mapSiteVisit(saved.visit),
      enquiry: mapEnquiry(saved.enquiry),
    });
  });

  /* ---------- Update / Complete Site Visit ---------- */
  router.patch("/enquiries/:id/site-visits/:visitId", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const input = parse(PatchSiteVisitSchema, req.body);

    const saved = await tx(deps.db, async (conn) => {
      const existing = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Enquiry");

      const visit = await one<SiteVisitRow>(
        conn,
        `SELECT * FROM ims_enquiry_site_visits WHERE tenant_id = :tenantId AND enquiry_id = :enquiryId AND id = :visitId LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, enquiryId: existing.id, visitId: req.params.visitId },
      );
      if (!visit) throw notFound("Site visit");

      const sets: string[] = [];
      const params: Record<string, unknown> = { tenantId: actor.tenantId, id: visit.id };
      const add = (col: string, key: string, val: unknown) => {
        sets.push(`${col} = :${key}`);
        params[key] = val;
      };

      const nextStatus = input.status ?? (visit.status as SiteVisitStatus);
      if (input.status !== undefined) add("status", "status", input.status);
      if (input.scheduledAt !== undefined) add("scheduled_at", "scheduledAt", toMysqlDateTime(input.scheduledAt));
      if (input.visitedAt !== undefined) add("visited_at", "visitedAt", toMysqlDateTime(input.visitedAt));
      else if (nextStatus === "completed" && !visit.visited_at) {
        sets.push("visited_at = CURRENT_TIMESTAMP");
      }
      if (input.assignedUserId !== undefined) add("assigned_user_id", "assignedUserId", input.assignedUserId);
      if (input.assignedUserName !== undefined) add("assigned_user_name", "assignedUserName", clip(input.assignedUserName, 120));
      if (input.siteAddress !== undefined) add("site_address", "siteAddress", clip(input.siteAddress, 500));
      if (input.city !== undefined) add("city", "city", clip(input.city, 80));
      if (input.lat !== undefined) add("lat", "lat", input.lat);
      if (input.lng !== undefined) add("lng", "lng", input.lng);
      if (input.contactPerson !== undefined) add("contact_person", "contactPerson", clip(input.contactPerson, 160));
      if (input.contactPhone !== undefined) add("contact_phone", "contactPhone", clip(input.contactPhone, 40));
      if (input.feasibility !== undefined) add("feasibility", "feasibility", input.feasibility);
      if (input.findings !== undefined) add("findings", "findings", clip(input.findings, 4000));
      if (input.measurements !== undefined) add("measurements_json", "measurementsJson", JSON.stringify(input.measurements));
      if (input.recommendedScope !== undefined) add("recommended_scope", "recommendedScope", clip(input.recommendedScope, 3000));
      if (input.photoNote !== undefined) add("photo_note", "photoNote", clip(input.photoNote, 500));

      if (sets.length) {
        await exec(conn, `UPDATE ims_enquiry_site_visits SET ${sets.join(", ")} WHERE tenant_id = :tenantId AND id = :id`, params);
      }

      // Sync linked field task status if present
      if (visit.field_task_id && input.status) {
        const fStatus = nextStatus === "completed" ? "done" : nextStatus === "cancelled" ? "cancelled" : nextStatus === "in_progress" ? "in_progress" : "open";
        await exec(
          conn,
          `UPDATE ims_field_tasks SET status = :fStatus, completed_at = CASE WHEN :fStatus = 'done' THEN CURRENT_TIMESTAMP ELSE completed_at END WHERE tenant_id = :tenantId AND id = :ftId`,
          { tenantId: actor.tenantId, ftId: visit.field_task_id, fStatus },
        ).catch(() => undefined);
      }

      // Auto-advance enquiry to site_visit_done on completion
      if (nextStatus === "completed" && visit.status !== "completed" && OPEN_ENQUIRY_STAGES.has(normalizeEnquiryStage(existing.stage))) {
        await exec(
          conn,
          `UPDATE ims_enquiries
           SET stage = 'site_visit_done',
               activity_count = activity_count + 1,
               last_contacted_at = CURRENT_TIMESTAMP,
               next_action = 'Raise quotation using site visit scope'
           WHERE tenant_id = :tenantId AND id = :id`,
          { tenantId: actor.tenantId, id: existing.id },
        );
        await exec(
          conn,
          `INSERT INTO ims_enquiry_activities
             (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name)
           VALUES
             (:id, :tenantId, :enquiryId, 'site_visit', 'outbound', 'completed', :summary, :details, :actorUserId, :actorName)`,
          {
            id: randomUUID(),
            tenantId: actor.tenantId,
            enquiryId: existing.id,
            summary: `Completed site visit (${(input.feasibility || visit.feasibility || "pending").replace(/_/g, " ")})`,
            details: clip([input.findings ?? visit.findings, input.recommendedScope ?? visit.recommended_scope].filter(Boolean).join("\n\nScope: "), 3000),
            actorUserId: actor.userId,
            actorName: actorName(actor),
          },
        );
      }

      await recomputeAndPersistScore(conn, actor.tenantId, existing.id);

      const [visitRow, enqRow] = await Promise.all([
        one<SiteVisitRow>(conn, `SELECT * FROM ims_enquiry_site_visits WHERE tenant_id = :tenantId AND id = :id LIMIT 1`, { tenantId: actor.tenantId, id: visit.id }),
        one<EnquiryRow>(conn, `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`, { tenantId: actor.tenantId, id: existing.id }),
      ]);
      return { visit: visitRow!, enquiry: enqRow! };
    });

    res.json({
      siteVisit: mapSiteVisit(saved.visit),
      enquiry: mapEnquiry(saved.enquiry),
    });
  });

  /* ---------- 1-Click Create Quotation from Enquiry & Close ---------- */
  router.post("/enquiries/:id/create-quotation", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["enquiries", "quotations", "sales"]);
    const input = parse(CreateQuotationFromEnquirySchema, req.body);

    const settings = await getSettings(deps, actor.tenantId);
    const { company, quoteSettings } = await loadQuotationConfig(deps, actor.tenantId, settings);

    const result = await tx(deps.db, async (conn) => {
      const enq = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!enq) throw notFound("Enquiry");

      // Gather latest completed site visit notes if requested
      const latestVisit = input.includeSiteFindingsInNotes
        ? await one<SiteVisitRow>(
            conn,
            `SELECT * FROM ims_enquiry_site_visits WHERE tenant_id = :tenantId AND enquiry_id = :enquiryId AND status = 'completed' ORDER BY COALESCE(visited_at, updated_at) DESC LIMIT 1`,
            { tenantId: actor.tenantId, enquiryId: enq.id },
          )
        : null;

      // Upsert prospect into shared Party Registry
      let partyId = enq.party_id;
      try {
        const up = await upsertParty(conn, actor, {
          kind: "customer",
          name: enq.customer_company || enq.customer_name,
          contactPerson: enq.customer_company ? enq.customer_name : null,
          mobile: enq.customer_phone,
          email: enq.customer_email,
          gstin: enq.customer_gstin,
          address: enq.customer_address,
          city: enq.customer_city,
          state: enq.customer_state,
        });
        partyId = up.id;
      } catch {
        /* non-fatal */
      }

      const category = normalizeQuoteCategory(input.category ?? enq.category);
      const engagement = normalizeQuoteEngagement(input.engagement ?? enq.engagement);
      const quoteDate = todayISO();
      const validUntil = quoteSettings.defaultValidityDays > 0 ? addDaysISO(quoteDate, quoteSettings.defaultValidityDays) : null;
      const quoteNo = await allocateQuoteNo(
        conn,
        actor.tenantId,
        settings,
        company.quotePrefix,
        category,
        engagement,
        quoteDate,
        {
          name: enq.customer_name,
          company: enq.customer_company,
        },
        quoteSettings.taxonomy.categories.find((c) => c.key === category)?.code,
      );
      const quoteId = randomUUID();
      const approvalToken = randomBytes(24).toString("hex");

      const noteParts: string[] = [];
      const engTerms = quoteSettings.termsByEngagement[engagement];
      if (engTerms) noteParts.push(engTerms);
      if (enq.requirements) noteParts.push(`Enquiry Ref (${enq.enquiry_no}): ${enq.subject}\n${enq.requirements}`);
      if (latestVisit?.recommended_scope || latestVisit?.findings) {
        noteParts.push(
          `Site Visit Findings (${latestVisit.feasibility.replace(/_/g, " ")}):\n${[latestVisit.findings, latestVisit.recommended_scope ? `Recommended Scope: ${latestVisit.recommended_scope}` : ""].filter(Boolean).join("\n")}`,
        );
      }

      const seedLines = [
        {
          id: randomUUID().slice(0, 8),
          desc: enq.subject || "Proposed Solution",
          qty: 1,
          rate: money(enq.estimated_value) > 0 ? round2(money(enq.estimated_value)) : 0,
          gst: settings.defaultGstRate || 18,
          discount: 0,
          unit: "nos",
        },
      ];
      const baseAmt = seedLines[0].rate;
      const gstAmt = round2((baseAmt * seedLines[0].gst) / 100);
      const intra = !enq.customer_state || !settings.state || enq.customer_state.trim().toLowerCase() === settings.state.trim().toLowerCase();
      const cgst = intra ? round2(gstAmt / 2) : 0;
      const sgst = intra ? round2(gstAmt - cgst) : 0;
      const igst = intra ? 0 : gstAmt;
      const grandTotal = Math.round(baseAmt + gstAmt);
      const roundOff = round2(grandTotal - (baseAmt + gstAmt));

      const history = [
        { ts: new Date().toISOString(), event: `Created from Enquiry ${enq.enquiry_no} by ${actorName(actor)}` },
      ];

      await exec(
        conn,
        `INSERT INTO ims_quotations (
           id, tenant_id, quote_no, revision, category, engagement, status,
           quote_date, valid_until, party_id, enquiry_id, enquiry_no,
           customer_name, customer_company, customer_city, customer_state, customer_country, customer_gstin, customer_phone, customer_email, customer_address,
           subtotal, discount_total, taxable, cgst, sgst, igst, total_gst, buyback_less, round_off, grand_total,
           lines_json, extra_charge_json, gst_override_json, display_json, notes, company_snapshot_json, history_json,
           prepared_by, prepared_by_email, created_by_user_id, approval_token, finance_sent
         ) VALUES (
           :quoteId, :tenantId, :quoteNo, 1, :category, :engagement, 'draft',
           :quoteDate, :validUntil, :partyId, :enquiryId, :enquiryNo,
           :cName, :cCompany, :cCity, :cState, :cCountry, :cGstin, :cPhone, :cEmail, :cAddress,
           :subtotal, 0, :taxable, :cgst, :sgst, :igst, :totalGst, 0, :roundOff, :grandTotal,
           :linesJson, :extraJson, :gstJson, :displayJson, :notes, :snapshotJson, :historyJson,
           :preparedBy, :preparedByEmail, :createdByUserId, :approvalToken, 0
         )`,
        {
          quoteId,
          tenantId: actor.tenantId,
          quoteNo,
          category,
          engagement,
          quoteDate,
          validUntil,
          partyId,
          enquiryId: enq.id,
          enquiryNo: enq.enquiry_no,
          cName: enq.customer_name,
          cCompany: enq.customer_company,
          cCity: enq.customer_city,
          cState: enq.customer_state,
          cCountry: "India",
          cGstin: enq.customer_gstin,
          cPhone: enq.customer_phone,
          cEmail: enq.customer_email,
          cAddress: enq.customer_address,
          subtotal: baseAmt,
          taxable: baseAmt,
          cgst,
          sgst,
          igst,
          totalGst: gstAmt,
          roundOff,
          grandTotal,
          linesJson: JSON.stringify(seedLines),
          extraJson: JSON.stringify({ label: "", amount: "", gst: 18 }),
          gstJson: JSON.stringify({ mode: "auto", cgst: null, sgst: null, igst: null }),
          displayJson: JSON.stringify({
            showGstColumns: quoteSettings.defaultShowGstColumns,
            showGstNote: quoteSettings.defaultShowGstNote !== false,
            showDiscountColumns: quoteSettings.defaultShowDiscountColumns,
            gstNote: quoteSettings.defaultGstNote || undefined,
            buybackLabel: quoteSettings.defaultBuybackLabel || undefined,
          }),
          notes: clip(noteParts.join("\n\n"), 8000),
          snapshotJson: JSON.stringify(company),
          historyJson: JSON.stringify(history),
          preparedBy: actorName(actor),
          preparedByEmail: actor.email,
          createdByUserId: actor.userId,
          approvalToken,
        },
      );

      // Link in ims_enquiry_quotations & mark primary
      await exec(
        conn,
        `UPDATE ims_enquiry_quotations SET is_primary = 0 WHERE tenant_id = :tenantId AND enquiry_id = :enquiryId`,
        { tenantId: actor.tenantId, enquiryId: enq.id },
      );
      await exec(
        conn,
        `INSERT INTO ims_enquiry_quotations (id, tenant_id, enquiry_id, quotation_id, quote_no, is_primary, linked_by)
         VALUES (:id, :tenantId, :enquiryId, :quotationId, :quoteNo, 1, :linkedBy)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: enq.id,
          quotationId: quoteId,
          quoteNo,
          linkedBy: actorName(actor),
        },
      );

      // Close enquiry as Quoted (default true) & persist party_id
      await exec(
        conn,
        `UPDATE ims_enquiries
         SET party_id = COALESCE(:partyId, party_id),
             primary_quotation_id = :quoteId,
             primary_quote_no = :quoteNo,
             stage = CASE WHEN :closeEnq = 1 THEN 'quoted' ELSE stage END,
             closed_at = CASE WHEN :closeEnq = 1 THEN CURRENT_TIMESTAMP ELSE closed_at END,
             closed_by = CASE WHEN :closeEnq = 1 THEN :closedBy ELSE closed_by END,
             activity_count = activity_count + 1,
             last_contacted_at = CURRENT_TIMESTAMP,
             next_action = :nextAction
         WHERE tenant_id = :tenantId AND id = :enquiryId`,
        {
          tenantId: actor.tenantId,
          enquiryId: enq.id,
          partyId,
          quoteId,
          quoteNo,
          closeEnq: input.closeEnquiry ? 1 : 0,
          closedBy: actorName(actor),
          nextAction: `Follow up on quotation ${quoteNo}`,
        },
      );

      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, meta_json, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, 'quote_link', 'outbound', 'quote_requested', :summary, :meta, :actorUserId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: enq.id,
          summary: input.closeEnquiry
            ? `Raised quotation ${quoteNo} & closed enquiry`
            : `Raised quotation ${quoteNo}`,
          meta: JSON.stringify({ quotationId: quoteId, quoteNo, closed: input.closeEnquiry }),
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      );

      await recomputeAndPersistScore(conn, actor.tenantId, enq.id);
      const fresh = (await one<EnquiryRow>(
        conn,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :enquiryId LIMIT 1`,
        { tenantId: actor.tenantId, enquiryId: enq.id },
      ))!;
      return { quotationId: quoteId, quoteNo, enquiry: fresh };
    });

    await recordEvent(deps, actor, {
      type: "enquiry.quoted",
      entityType: "enquiry",
      entityId: result.enquiry.id,
      summary: `Created quotation ${result.quoteNo} for enquiry ${result.enquiry.enquiry_no}`,
      payload: { quotationId: result.quotationId, quoteNo: result.quoteNo },
      ip: req.ip,
    });

    res.status(201).json({
      quotationId: result.quotationId,
      quoteNo: result.quoteNo,
      enquiry: mapEnquiry(result.enquiry),
    });
  });

  /* ---------- Link Existing Quotation & Close Enquiry ---------- */
  router.post("/enquiries/:id/link-quotation", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["enquiries", "quotations", "sales"]);
    const input = parse(LinkQuotationSchema, req.body);

    const result = await tx(deps.db, async (conn) => {
      const enq = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!enq) throw notFound("Enquiry");

      const quote = await one<{ id: string; quote_no: string; grand_total: string; party_id: string | null }>(
        conn,
        `SELECT id, quote_no, grand_total, party_id FROM ims_quotations WHERE tenant_id = :tenantId AND id = :qId LIMIT 1`,
        { tenantId: actor.tenantId, qId: input.quotationId },
      );
      if (!quote) throw notFound("Quotation");

      if (input.setPrimary) {
        await exec(
          conn,
          `UPDATE ims_enquiry_quotations SET is_primary = 0 WHERE tenant_id = :tenantId AND enquiry_id = :enquiryId`,
          { tenantId: actor.tenantId, enquiryId: enq.id },
        );
      }

      await exec(
        conn,
        `INSERT INTO ims_enquiry_quotations (id, tenant_id, enquiry_id, quotation_id, quote_no, is_primary, linked_by)
         VALUES (:id, :tenantId, :enquiryId, :quotationId, :quoteNo, :isPrimary, :linkedBy)
         ON DUPLICATE KEY UPDATE is_primary = VALUES(is_primary), linked_by = VALUES(linked_by), linked_at = CURRENT_TIMESTAMP`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: enq.id,
          quotationId: quote.id,
          quoteNo: quote.quote_no,
          isPrimary: input.setPrimary ? 1 : 0,
          linkedBy: actorName(actor),
        },
      );

      // Stamp back-reference on ims_quotations
      await exec(
        conn,
        `UPDATE ims_quotations SET enquiry_id = :enquiryId, enquiry_no = :enquiryNo WHERE tenant_id = :tenantId AND id = :qId`,
        { tenantId: actor.tenantId, qId: quote.id, enquiryId: enq.id, enquiryNo: enq.enquiry_no },
      );

      await exec(
        conn,
        `UPDATE ims_enquiries
         SET primary_quotation_id = CASE WHEN :setPrimary = 1 OR primary_quotation_id IS NULL THEN :qId ELSE primary_quotation_id END,
             primary_quote_no = CASE WHEN :setPrimary = 1 OR primary_quote_no IS NULL THEN :quoteNo ELSE primary_quote_no END,
             party_id = COALESCE(party_id, :partyId),
             stage = CASE WHEN :closeEnq = 1 THEN 'quoted' ELSE stage END,
             closed_at = CASE WHEN :closeEnq = 1 THEN CURRENT_TIMESTAMP ELSE closed_at END,
             closed_by = CASE WHEN :closeEnq = 1 THEN :closedBy ELSE closed_by END,
             activity_count = activity_count + 1,
             last_contacted_at = CURRENT_TIMESTAMP
         WHERE tenant_id = :tenantId AND id = :enquiryId`,
        {
          tenantId: actor.tenantId,
          enquiryId: enq.id,
          setPrimary: input.setPrimary ? 1 : 0,
          qId: quote.id,
          quoteNo: quote.quote_no,
          partyId: quote.party_id,
          closeEnq: input.closeEnquiry ? 1 : 0,
          closedBy: actorName(actor),
        },
      );

      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, meta_json, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, 'quote_link', 'internal', 'completed', :summary, :details, :meta, :actorUserId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: enq.id,
          summary: input.closeEnquiry
            ? `Linked quotation ${quote.quote_no} & closed enquiry`
            : `Linked quotation ${quote.quote_no}`,
          details: clip(input.note, 500),
          meta: JSON.stringify({ quotationId: quote.id, quoteNo: quote.quote_no, closed: input.closeEnquiry }),
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      );

      await recomputeAndPersistScore(conn, actor.tenantId, enq.id);
      const fresh = (await one<EnquiryRow>(
        conn,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :enquiryId LIMIT 1`,
        { tenantId: actor.tenantId, enquiryId: enq.id },
      ))!;
      return { quoteNo: quote.quote_no, quotationId: quote.id, enquiry: fresh };
    });

    await recordEvent(deps, actor, {
      type: "enquiry.quote_linked",
      entityType: "enquiry",
      entityId: result.enquiry.id,
      summary: `Linked quotation ${result.quoteNo} to enquiry ${result.enquiry.enquiry_no}`,
      ip: req.ip,
    });

    res.json({
      quotationId: result.quotationId,
      quoteNo: result.quoteNo,
      enquiry: mapEnquiry(result.enquiry),
    });
  });

  /* ---------- Close as Lost / Disqualified ---------- */
  router.post("/enquiries/:id/close-lost", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);
    const input = parse(CloseLostSchema, req.body);

    const fresh = await tx(deps.db, async (conn) => {
      const existing = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Enquiry");

      await exec(
        conn,
        `UPDATE ims_enquiries
         SET stage = :stage,
             lost_reason = :reason,
             lost_notes = :notes,
             closed_at = CURRENT_TIMESTAMP,
             closed_by = :closedBy,
             activity_count = activity_count + 1
         WHERE tenant_id = :tenantId AND id = :id`,
        {
          tenantId: actor.tenantId,
          id: existing.id,
          stage: input.stage,
          reason: input.lostReason,
          notes: clip(input.lostNotes, 500),
          closedBy: actorName(actor),
        },
      );

      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, 'stage_change', 'internal', 'not_interested', :summary, :details, :actorUserId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: existing.id,
          summary: `Closed as ${input.stage}: ${input.lostReason}`,
          details: clip(input.lostNotes, 500),
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      );

      return (await one<EnquiryRow>(
        conn,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: existing.id },
      ))!;
    });

    await recordEvent(deps, actor, {
      type: `enquiry.${input.stage}`,
      entityType: "enquiry",
      entityId: fresh.id,
      summary: `Closed enquiry ${fresh.enquiry_no} as ${input.stage} (${input.lostReason})`,
      ip: req.ip,
    });

    res.json({ enquiry: mapEnquiry(fresh) });
  });

  /* ---------- Mark Won → Opportunity (CRM) ---------- */
  router.post("/enquiries/:id/mark-won", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["enquiries", "quotations", "sales", "field", "crmOpportunities"]);
    const input = parse(
      z.object({
        createSalesOrder: z.boolean().optional(),
        opportunityName: optText(240),
        amount: z.coerce.number().min(0).max(1e12).optional(),
      }),
      req.body,
    );

    const existing = await one<EnquiryRow>(
      deps.db,
      `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id: req.params.id },
    );
    if (!existing) throw notFound("Enquiry");

    // Ensure party exists (reuse convert-party logic via internal upsert)
    let partyId = existing.party_id;
    if (!partyId) {
      const converted = await tx(deps.db, async (conn) => {
        const partyName = clip(existing.customer_company || existing.customer_name, 200) || "Customer";
        const partyIdNew = randomUUID();
        await exec(
          conn,
          `INSERT INTO ims_parties (id, tenant_id, kind, name, contact_person, mobile, email, gstin, address, city, state, notes, created_by)
           VALUES (:id, :tenantId, 'customer', :name, :contactPerson, :mobile, :email, :gstin, :address, :city, :state, :notes, :userId)`,
          {
            id: partyIdNew,
            tenantId: actor.tenantId,
            name: partyName,
            contactPerson: clip(existing.customer_name, 120),
            mobile: clip(existing.customer_phone, 40),
            email: clip(existing.customer_email, 180),
            gstin: clip(existing.customer_gstin, 20)?.toUpperCase() || null,
            address: clip(existing.customer_address, 500),
            city: clip(existing.customer_city, 80),
            state: clip(existing.customer_state, 80),
            notes: `Created from enquiry ${existing.enquiry_no}`,
            userId: actor.userId,
          },
        );
        await exec(conn, `UPDATE ims_enquiries SET party_id = :partyId WHERE tenant_id = :tenantId AND id = :id`, {
          partyId: partyIdNew,
          tenantId: actor.tenantId,
          id: existing.id,
        });
        return partyIdNew;
      });
      partyId = converted;
    }

    const dealAmount = input.amount ?? money(existing.estimated_value);
    let primaryContactId: string | null = null;
    if (existing.opportunity_id) {
      const linkedOpp = await one<{ primary_contact_id: string | null }>(
        deps.db,
        `SELECT primary_contact_id FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: existing.opportunity_id },
      );
      primaryContactId = linkedOpp?.primary_contact_id ? String(linkedOpp.primary_contact_id) : null;
    }
    let decisionRole: string | null = null;
    if (!primaryContactId && partyId) {
      const partyContact = await one<{ id: string; decision_role: string | null }>(
        deps.db,
        `SELECT id, decision_role FROM ims_crm_contacts
         WHERE tenant_id = :tenantId AND party_id = :partyId AND active = 1
         ORDER BY is_primary DESC, created_at ASC LIMIT 1`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => null);
      primaryContactId = partyContact?.id ?? null;
      decisionRole = partyContact?.decision_role ? String(partyContact.decision_role) : null;
    } else if (primaryContactId) {
      const contact = await one<{ decision_role: string | null }>(
        deps.db,
        `SELECT decision_role FROM ims_crm_contacts WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: primaryContactId },
      ).catch(() => null);
      decisionRole = contact?.decision_role ? String(contact.decision_role) : null;
    }
    const settings = await getSettings(deps, actor.tenantId);
    const crmCfg = settings.moduleConfigs.crm;
    const wonGate = requireBuyingCommitteeForWon({
      amount: dealAmount,
      primaryContactId,
      decisionRole,
      enabled: !!crmCfg.requireBuyingCommitteeOnHighValue,
      requirePrimaryContact: crmCfg.requirePrimaryContactOnHighValue !== false,
      thresholdInr: crmCfg.highValueWonContactInr,
    });
    if (!wonGate.ok) throw badRequest(wonGate.reason);
    const opp = await createOpportunityFromEnquiry(deps, {
      tenantId: actor.tenantId,
      enquiry: {
        id: existing.id,
        enquiry_no: existing.enquiry_no,
        subject: input.opportunityName?.trim() || existing.subject,
        party_id: partyId,
        customer_name: existing.customer_name,
        estimated_value: dealAmount,
        expected_close_date: isoOf(existing.expected_close_date),
        owner_user_id: existing.owner_user_id,
        owner_name: existing.owner_name,
        primary_quotation_id: existing.primary_quotation_id,
        primary_quote_no: existing.primary_quote_no,
        opportunity_id: existing.opportunity_id,
      },
      actorUserId: actor.userId,
      actorName: actorName(actor),
      companyCode: docSeriesCode(settings),
    });

    if (primaryContactId) {
      await exec(
        deps.db,
        `UPDATE ims_crm_opportunities SET primary_contact_id = COALESCE(primary_contact_id, :contactId)
         WHERE tenant_id = :tenantId AND id = :id`,
        { contactId: primaryContactId, tenantId: actor.tenantId, id: opp.id },
      ).catch(() => undefined);
    }
    let salesOrderId: string | null = null;
    let salesOrderNo: string | null = null;

    if (input.createSalesOrder && partyId) {
      const party = await one<{
        id: string;
        name: string;
        gstin: string | null;
        email: string | null;
        mobile: string | null;
        address: string | null;
        city: string | null;
        state: string | null;
      }>(deps.db, `SELECT id, name, gstin, email, mobile, address, city, state FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
        tenantId: actor.tenantId,
        id: partyId,
      });
      if (party) {
        const lineName = clip(input.opportunityName || existing.subject, 200) || `Deal ${existing.enquiry_no}`;
        const rate = Math.max(0, dealAmount);
        const gstRate = 18;
        const totals = computeTotals(
          [{ name: lineName, qty: 1, rate, gstRate, unit: "NOS" }],
          intraStateFor(settings, party.state || gstStateName(party.gstin) || settings.state || null),
        );
        salesOrderId = randomUUID();
        salesOrderNo = await nextDocNo(deps.db, actor.tenantId, "sales_order", settings.soPrefix, todayISO(), docSeriesCode(settings));
        await exec(
          deps.db,
          `INSERT INTO ims_sales_orders
             (id, tenant_id, so_no, status, customer_id, customer_name, customer_gstin, customer_email, customer_mobile, bill_to_address,
              order_date, \`lines\`, subtotal, tax_total, grand_total, notes, created_by, created_by_name)
           VALUES
             (:id, :tenantId, :soNo, 'draft', :customerId, :customerName, :gstin, :email, :mobile, :billTo,
              :orderDate, :lines, :subtotal, :taxTotal, :grandTotal, :notes, :userId, :userName)`,
          {
            id: salesOrderId,
            tenantId: actor.tenantId,
            soNo: salesOrderNo,
            customerId: party.id,
            customerName: party.name,
            gstin: party.gstin,
            email: party.email,
            mobile: party.mobile,
            billTo: [party.address, party.city].filter(Boolean).join(", ") || null,
            orderDate: todayISO(),
            lines: JSON.stringify(totals.lines),
            subtotal: totals.subtotal,
            taxTotal: totals.taxTotal,
            grandTotal: totals.grandTotal,
            notes: `Created from won enquiry ${existing.enquiry_no} / ${opp.oppNo}`,
            userId: actor.userId,
            userName: actorName(actor),
          },
        );
      }
    }

    // Promote opportunity to won + enquiry stage won
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities
       SET stage = 'won', probability = 100, amount = COALESCE(:amount, amount),
           name = COALESCE(:name, name),
           sales_order_id = COALESCE(:soId, sales_order_id),
           won_at = COALESCE(won_at, NOW()), closed_at = COALESCE(closed_at, NOW()), party_id = :partyId
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        amount: input.amount ?? null,
        name: input.opportunityName?.trim() || null,
        soId: salesOrderId,
        partyId,
        tenantId: actor.tenantId,
        id: opp.id,
      },
    );

    const fresh = await tx(deps.db, async (conn) => {
      await exec(
        conn,
        `UPDATE ims_enquiries
         SET stage = 'won',
             party_id = :partyId,
             opportunity_id = :oppId,
             opportunity_no = :oppNo,
             estimated_value = COALESCE(:amount, estimated_value),
             closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP),
             closed_by = :closedBy,
             activity_count = activity_count + 1
         WHERE tenant_id = :tenantId AND id = :id`,
        {
          tenantId: actor.tenantId,
          id: existing.id,
          partyId,
          oppId: opp.id,
          oppNo: opp.oppNo,
          amount: input.amount ?? null,
          closedBy: actorName(actor),
        },
      );
      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, 'stage_change', 'internal', 'completed', :summary, :details, :actorUserId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: existing.id,
          summary: `Marked won · Opportunity ${opp.oppNo}${salesOrderNo ? ` · SO ${salesOrderNo}` : ""}`,
          details: salesOrderId ? `Draft sales order ${salesOrderNo}` : null,
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      );
      return (await one<EnquiryRow>(
        conn,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: existing.id },
      ))!;
    });

    await fireAutomation(deps, actor.tenantId, "opportunity.stage_changed", "opportunity", opp.id, {
      stage: "won",
      partyId,
    }).catch(() => undefined);

    await recordEvent(deps, actor, {
      type: "enquiry.won",
      entityType: "enquiry",
      entityId: fresh.id,
      summary: `Won enquiry ${fresh.enquiry_no} → ${opp.oppNo}${salesOrderNo ? ` → ${salesOrderNo}` : ""}`,
      ip: req.ip,
    });

    res.json({
      enquiry: mapEnquiry(fresh),
      opportunityId: opp.id,
      opportunityNo: opp.oppNo,
      partyId: partyId!,
      salesOrderId,
    });
  });

  /* ---------- Reopen Closed Enquiry ---------- */
  router.post("/enquiries/:id/reopen", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);

    const fresh = await tx(deps.db, async (conn) => {
      const existing = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Enquiry");

      await exec(
        conn,
        `UPDATE ims_enquiries
         SET stage = 'followup',
             closed_at = NULL,
             closed_by = NULL,
             activity_count = activity_count + 1
         WHERE tenant_id = :tenantId AND id = :id`,
        { tenantId: actor.tenantId, id: existing.id },
      );
      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, 'stage_change', 'internal', 'completed', 'Reopened enquiry to Follow-up', :actorUserId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: existing.id,
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      );

      await recomputeAndPersistScore(conn, actor.tenantId, existing.id);
      return (await one<EnquiryRow>(
        conn,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: existing.id },
      ))!;
    });

    res.json({ enquiry: mapEnquiry(fresh) });
  });

  /* ---------- Convert Enquiry Prospect to IMS Customer (Party) ---------- */
  router.post("/enquiries/:id/convert-party", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, CAN_ENQ);

    const result = await tx(deps.db, async (conn) => {
      const existing = await one<EnquiryRow>(
        conn,
        `SELECT * FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Enquiry");

      if (existing.party_id) {
        const party = await one<{ id: string; name: string }>(
          conn,
          `SELECT id, name FROM ims_parties WHERE tenant_id = :tenantId AND id = :pid LIMIT 1`,
          { tenantId: actor.tenantId, pid: existing.party_id },
        );
        if (party) {
          const fresh = (await one<EnquiryRow>(
            conn,
            `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
            { tenantId: actor.tenantId, id: existing.id },
          ))!;
          return { partyId: party.id, partyName: party.name, created: false, row: fresh };
        }
      }

      const partyName = clip(existing.customer_company || existing.customer_name, 200) || "Customer";
      const gstin = clip(existing.customer_gstin, 20)?.toUpperCase() || null;
      const mobile = clip(existing.customer_phone, 40);
      const email = clip(existing.customer_email, 180);

      let matched: { id: string; name: string } | null = null;
      if (gstin) {
        matched = await one<{ id: string; name: string }>(
          conn,
          `SELECT id, name FROM ims_parties WHERE tenant_id = :tenantId AND UPPER(gstin) = :gstin LIMIT 1`,
          { tenantId: actor.tenantId, gstin },
        );
      }
      if (!matched && mobile) {
        matched = await one<{ id: string; name: string }>(
          conn,
          `SELECT id, name FROM ims_parties WHERE tenant_id = :tenantId AND mobile = :mobile LIMIT 1`,
          { tenantId: actor.tenantId, mobile },
        );
      }
      if (!matched && email) {
        matched = await one<{ id: string; name: string }>(
          conn,
          `SELECT id, name FROM ims_parties WHERE tenant_id = :tenantId AND LOWER(email) = :email LIMIT 1`,
          { tenantId: actor.tenantId, email: email.toLowerCase() },
        );
      }

      let partyId: string;
      let finalName: string;
      let created = false;
      if (matched) {
        partyId = matched.id;
        finalName = matched.name;
      } else {
        partyId = randomUUID();
        finalName = partyName;
        created = true;
        await exec(
          conn,
          `INSERT INTO ims_parties (id, tenant_id, kind, name, contact_person, mobile, email, gstin, address, city, state, notes, created_by)
           VALUES (:id, :tenantId, 'customer', :name, :contactPerson, :mobile, :email, :gstin, :address, :city, :state, :notes, :userId)`,
          {
            id: partyId,
            tenantId: actor.tenantId,
            name: finalName,
            contactPerson: clip(existing.customer_name, 120),
            mobile,
            email,
            gstin,
            address: clip(existing.customer_address, 500),
            city: clip(existing.customer_city, 80),
            state: clip(existing.customer_state, 80),
            notes: `Created from Enquiry ${existing.enquiry_no}`,
            userId: actor.userId,
          },
        );
      }

      await exec(
        conn,
        `UPDATE ims_enquiries SET party_id = :partyId, activity_count = activity_count + 1 WHERE tenant_id = :tenantId AND id = :id`,
        { tenantId: actor.tenantId, id: existing.id, partyId },
      );

      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, actor_user_id, actor_name)
         VALUES
           (:aid, :tenantId, :eid, 'note', 'internal', 'completed', :summary, :uid, :uname)`,
        {
          aid: randomUUID(),
          tenantId: actor.tenantId,
          eid: existing.id,
          summary: created ? `Created IMS Customer "${finalName}" and linked to enquiry` : `Linked existing IMS Customer "${finalName}"`,
          uid: actor.userId,
          uname: actorName(actor) || "Team member",
        },
      );

      const fresh = (await one<EnquiryRow>(
        conn,
        `${SELECT_ENQUIRY_WITH_VISIT} WHERE e.tenant_id = :tenantId AND e.id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: existing.id },
      ))!;

      return { partyId, partyName: finalName, created, row: fresh };
    });

    const settings = await getSettings(deps, actor.tenantId);
    const eqSettings = normalizeEnquirySettings(settings.enquirySettings);

    await recordEvent(deps, actor, {
      type: "enquiry.convert_party",
      entityType: "enquiry",
      entityId: result.row.id,
      summary: `${result.created ? "Created" : "Linked"} customer party ${result.partyName} for ${result.row.enquiry_no}`,
      ip: req.ip,
    });

    res.json({
      partyId: result.partyId,
      partyName: result.partyName,
      created: result.created,
      enquiry: mapEnquiry(result.row, Date.now(), todayISO(), eqSettings),
    });
  });
}
