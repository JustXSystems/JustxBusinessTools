/**
 * Pure business logic for IMS Enquiry Management System (zero I/O).
 *
 * Synthesizes best-in-class mechanics from SAP Sales Cloud, Zoho CRM,
 * LeadSquared, TeleCRM/Xale, Meritto (NoPaperForms), and Salesforce Sales Cloud:
 *   - Omnichannel source attribution & phone/email deduplication keys
 *   - Smart acknowledgement state machine (respects parentSystem acks to avoid double-messaging)
 *   - Transparent multi-factor AI Lead Score (0-100) + Hot/Warm/Cold temperature
 *   - SLA countdown & breach detection
 *   - Next-Best-Action advisor
 *   - Stage governance (closing as 'quoted' requires creating/linking a quotation)
 *   - Round-robin owner assignment
 */

export const ENQUIRY_STAGES = [
  "new",
  "acknowledged",
  "analyzing",
  "followup",
  "site_visit_scheduled",
  "site_visit_done",
  "quoted",
  "won",
  "lost",
  "disqualified",
] as const;
export type EnquiryStage = (typeof ENQUIRY_STAGES)[number];

export const OPEN_ENQUIRY_STAGES: ReadonlySet<EnquiryStage> = new Set([
  "new",
  "acknowledged",
  "analyzing",
  "followup",
  "site_visit_scheduled",
  "site_visit_done",
]);

export const CLOSED_ENQUIRY_STAGES: ReadonlySet<EnquiryStage> = new Set([
  "quoted",
  "won",
  "lost",
  "disqualified",
]);

export const ENQUIRY_SOURCES = [
  "website",
  "phone",
  "whatsapp",
  "social_media",
  "campaign",
  "email",
  "walk_in",
  "referral",
  "marketplace",
  "partner",
  "other",
] as const;
export type EnquirySource = (typeof ENQUIRY_SOURCES)[number];

export const ENQUIRY_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type EnquiryPriority = (typeof ENQUIRY_PRIORITIES)[number];

export const ENQUIRY_TEMPERATURES = ["cold", "warm", "hot"] as const;
export type EnquiryTemperature = (typeof ENQUIRY_TEMPERATURES)[number];

export const ACK_STATUSES = ["pending", "sent", "skipped_by_parent", "failed"] as const;
export type AckStatus = (typeof ACK_STATUSES)[number];

export const ACK_CHANNELS = ["email", "whatsapp", "phone", "sms", "parent_system", "in_person"] as const;
export type AckChannel = (typeof ACK_CHANNELS)[number];

export const ACTIVITY_KINDS = [
  "call",
  "whatsapp",
  "email",
  "meeting",
  "analysis",
  "acknowledgement",
  "site_visit",
  "quote_link",
  "stage_change",
  "note",
] as const;
export type EnquiryActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_DIRECTIONS = ["inbound", "outbound", "internal"] as const;
export type EnquiryActivityDirection = (typeof ACTIVITY_DIRECTIONS)[number];

export const CALL_OUTCOMES = [
  "connected",
  "no_answer",
  "busy",
  "callback",
  "interested",
  "needs_info",
  "site_visit_agreed",
  "quote_requested",
  "not_interested",
  "sent",
  "completed",
] as const;
export type EnquiryActivityOutcome = (typeof CALL_OUTCOMES)[number];

export const VISIT_STATUSES = ["scheduled", "in_progress", "completed", "cancelled", "rescheduled"] as const;
export type SiteVisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_FEASIBILITIES = ["pending", "feasible", "conditional", "not_feasible"] as const;
export type SiteVisitFeasibility = (typeof VISIT_FEASIBILITIES)[number];

export const DEFAULT_LOST_REASONS = [
  "Price / budget mismatch",
  "Went with competitor",
  "Project postponed / on hold",
  "No response after follow-ups",
  "Site not technically feasible",
  "Requirement out of scope",
  "Duplicate enquiry",
  "Spam / invalid contact",
  "Other",
] as const;

export type EnquiryBant = {
  budgetStatus?: "confirmed" | "estimated" | "tight" | "unknown";
  authority?: "decision_maker" | "influencer" | "procurement" | "unknown";
  needClarity?: "clear" | "exploring" | "vague";
  timeline?: "immediate" | "this_month" | "this_quarter" | "later" | "unknown";
  competitor?: string;
  technicalSpecs?: string;
};

export type EnquiryCategory = "solar" | "ups" | "battery" | "inverter" | "other";
export const ENQUIRY_CATEGORIES: readonly EnquiryCategory[] = ["solar", "ups", "battery", "inverter", "other"];

export type EnquiryEngagement = "epc" | "amc" | "srv" | "setup" | "sale" | "pm" | "stin" | "gsr" | "misc";
export const ENQUIRY_ENGAGEMENTS: readonly EnquiryEngagement[] = ["epc", "amc", "srv", "setup", "sale", "pm", "stin", "gsr", "misc"];

export type ImsEnquirySettings = {
  enquiryPrefix: string;
  /** Target minutes to acknowledge a new enquiry when not acknowledged by parent system (5–10080, default 30). */
  ackSlaMinutes: number;
  /** Target hours to first follow-up after creation (1–720, default 24). */
  followupSlaHours: number;
  /** Automatically send Email/WhatsApp acknowledgement on webhook capture when parentAcknowledged=false. */
  autoAckOnIngest: boolean;
  /** Also auto-send acknowledgement when staff manually creates an enquiry with parentAcknowledged=false. */
  autoAckOnManualCreate: boolean;
  /** Default channel when auto-acknowledging ("email" | "whatsapp" | "both"). */
  autoAckChannel: "email" | "whatsapp" | "both";
  /** Master switch to enable/pause the public omnichannel capture webhook without rotating the token. */
  allowPublicWebhook: boolean;
  /** Round-robin auto-assignment for unassigned enquiries. */
  roundRobinEnabled: boolean;
  roundRobinUserIds: number[];
  lastAssignedUserId: number | null;
  /** Fallback owner when round-robin is disabled or pool is empty. */
  defaultOwnerUserId: number | null;
  /** Per-tenant secret token for public omnichannel webhook capture (/api/public/ims-enquiry/:token). */
  captureToken: string;
  /** Default field values for new enquiries. */
  defaultSource: EnquirySource;
  defaultPriority: EnquiryPriority;
  defaultCategory: EnquiryCategory;
  defaultEngagement: EnquiryEngagement;
  /** Active sources shown in New Enquiry & filters. */
  enabledSources: EnquirySource[];
  /** Sources whose upstream system already acknowledges the customer by default. */
  parentAckedSources: EnquirySource[];
  /** Lifecycle & governance rules. */
  requireQuotationToClose: boolean;
  requireLostReason: boolean;
  autoCloseOnQuotation: boolean;
  enableSiteVisits: boolean;
  autoSyncSiteVisitToFieldTrack: boolean;
  /** Lookback window (days) for duplicate phone/email detection (0 = all time). */
  dedupeWindowDays: number;
  /** Configurable AI Lead Score thresholds. */
  hotScoreThreshold: number;
  warmScoreThreshold: number;
  highValueThreshold: number;
  midValueThreshold: number;
  /** Acknowledgement templates. */
  ackEmailSubject: string;
  ackEmailBody: string;
  ackWhatsappBody: string;
  /** Custom dropdown lists. */
  lostReasons: string[];
  customTags: string[];
};

export const DEFAULT_ENQUIRY_TAGS = ["VIP", "Urgent", "Commercial", "Residential", "Subsidy", "Tender", "Repeat Customer"] as const;

export const DEFAULT_IMS_ENQUIRY_SETTINGS: ImsEnquirySettings = {
  enquiryPrefix: "ENQ",
  ackSlaMinutes: 30,
  followupSlaHours: 24,
  autoAckOnIngest: true,
  autoAckOnManualCreate: false,
  autoAckChannel: "both",
  allowPublicWebhook: true,
  roundRobinEnabled: false,
  roundRobinUserIds: [],
  lastAssignedUserId: null,
  defaultOwnerUserId: null,
  captureToken: "",
  defaultSource: "website",
  defaultPriority: "medium",
  defaultCategory: "solar",
  defaultEngagement: "epc",
  enabledSources: [...ENQUIRY_SOURCES],
  parentAckedSources: [],
  requireQuotationToClose: true,
  requireLostReason: true,
  autoCloseOnQuotation: true,
  enableSiteVisits: true,
  autoSyncSiteVisitToFieldTrack: true,
  dedupeWindowDays: 90,
  hotScoreThreshold: 68,
  warmScoreThreshold: 40,
  highValueThreshold: 500_000,
  midValueThreshold: 200_000,
  ackEmailSubject: "Thank you for your enquiry ({{enquiryNo}}) — {{businessName}}",
  ackEmailBody:
    "Dear {{customerName}},\n\nThank you for reaching out to {{businessName}} regarding \"{{subject}}\".\n\nWe have registered your enquiry under reference {{enquiryNo}}. {{ownerLine}}will review your requirements and get in touch shortly.\n\nWarm regards,\n{{businessName}}",
  ackWhatsappBody:
    "Hello {{customerName}}, thank you for contacting {{businessName}}! Your enquiry ({{enquiryNo}}) for \"{{subject}}\" has been received. {{ownerLine}}will connect with you shortly.",
  lostReasons: [...DEFAULT_LOST_REASONS],
  customTags: [...DEFAULT_ENQUIRY_TAGS],
};

export function normalizeEnquiryStage(v: unknown): EnquiryStage {
  const s = String(v ?? "").trim().toLowerCase();
  return (ENQUIRY_STAGES as readonly string[]).includes(s) ? (s as EnquiryStage) : "new";
}

export function normalizeEnquirySource(v: unknown): EnquirySource {
  const s = String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if ((ENQUIRY_SOURCES as readonly string[]).includes(s)) return s as EnquirySource;
  if (/web|site|form|landing/.test(s)) return "website";
  if (/wa|whats/.test(s)) return "whatsapp";
  if (/call|tel|ivr|phone/.test(s)) return "phone";
  if (/fb|facebook|insta|linkedin|social|meta|twitter|youtube/.test(s)) return "social_media";
  if (/ad|campaign|google|ppc|utm|promo/.test(s)) return "campaign";
  if (/mail/.test(s)) return "email";
  if (/walk|store|showroom|visit/.test(s)) return "walk_in";
  if (/ref/.test(s)) return "referral";
  if (/india\s?mart|just\s?dial|trade\s?india|market|portal|sulekha/.test(s)) return "marketplace";
  if (/partner|dealer|channel|agent/.test(s)) return "partner";
  return "other";
}

export function normalizeEnquiryPriority(v: unknown): EnquiryPriority {
  const s = String(v ?? "").trim().toLowerCase();
  return (ENQUIRY_PRIORITIES as readonly string[]).includes(s) ? (s as EnquiryPriority) : "medium";
}

export function normalizeAckStatus(v: unknown): AckStatus {
  const s = String(v ?? "").trim().toLowerCase();
  return (ACK_STATUSES as readonly string[]).includes(s) ? (s as AckStatus) : "pending";
}

/** Normalize phone to last 10 digits (or full digits if <10) for reliable duplicate matching. */
export function normalizePhoneDigits(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length < 7) return null;
  if (digits.length > 10) return digits.slice(-10);
  return digits;
}

export function normalizeEnquirySettings(raw: unknown): ImsEnquirySettings {
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>;
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  const prefix = String(obj.enquiryPrefix ?? DEFAULT_IMS_ENQUIRY_SETTINGS.enquiryPrefix)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8) || "ENQ";

  const ackSlaRaw = Number(obj.ackSlaMinutes);
  const ackSlaMinutes = Number.isFinite(ackSlaRaw)
    ? Math.max(5, Math.min(10080, Math.round(ackSlaRaw)))
    : DEFAULT_IMS_ENQUIRY_SETTINGS.ackSlaMinutes;

  const fuSlaRaw = Number(obj.followupSlaHours);
  const followupSlaHours = Number.isFinite(fuSlaRaw)
    ? Math.max(1, Math.min(720, Math.round(fuSlaRaw)))
    : DEFAULT_IMS_ENQUIRY_SETTINGS.followupSlaHours;

  const autoAckChannel =
    obj.autoAckChannel === "email" || obj.autoAckChannel === "whatsapp" || obj.autoAckChannel === "both"
      ? obj.autoAckChannel
      : DEFAULT_IMS_ENQUIRY_SETTINGS.autoAckChannel;

  const roundRobinUserIds = Array.isArray(obj.roundRobinUserIds)
    ? [...new Set(obj.roundRobinUserIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))]
    : [];

  const lastAssignedRaw = Number(obj.lastAssignedUserId);
  const lastAssignedUserId = Number.isInteger(lastAssignedRaw) && lastAssignedRaw > 0 ? lastAssignedRaw : null;

  const defaultOwnerRaw = Number(obj.defaultOwnerUserId);
  const defaultOwnerUserId = Number.isInteger(defaultOwnerRaw) && defaultOwnerRaw > 0 ? defaultOwnerRaw : null;

  const defaultSource = (ENQUIRY_SOURCES as readonly string[]).includes(String(obj.defaultSource ?? ""))
    ? (String(obj.defaultSource) as EnquirySource)
    : DEFAULT_IMS_ENQUIRY_SETTINGS.defaultSource;

  const defaultPriority = normalizeEnquiryPriority(obj.defaultPriority ?? DEFAULT_IMS_ENQUIRY_SETTINGS.defaultPriority);

  const defaultCategory = (ENQUIRY_CATEGORIES as readonly string[]).includes(String(obj.defaultCategory ?? ""))
    ? (String(obj.defaultCategory) as EnquiryCategory)
    : DEFAULT_IMS_ENQUIRY_SETTINGS.defaultCategory;

  const defaultEngagement = (ENQUIRY_ENGAGEMENTS as readonly string[]).includes(String(obj.defaultEngagement ?? ""))
    ? (String(obj.defaultEngagement) as EnquiryEngagement)
    : DEFAULT_IMS_ENQUIRY_SETTINGS.defaultEngagement;

  const enabledSourcesRaw = Array.isArray(obj.enabledSources)
    ? [...new Set(obj.enabledSources.map((s) => String(s ?? "")).filter((s): s is EnquirySource => (ENQUIRY_SOURCES as readonly string[]).includes(s)))]
    : [...ENQUIRY_SOURCES];
  const enabledSources: EnquirySource[] = enabledSourcesRaw.length ? enabledSourcesRaw : [...ENQUIRY_SOURCES];

  const parentAckedSources: EnquirySource[] = Array.isArray(obj.parentAckedSources)
    ? [...new Set(obj.parentAckedSources.map((s) => String(s ?? "")).filter((s): s is EnquirySource => (ENQUIRY_SOURCES as readonly string[]).includes(s)))]
    : [];

  const dedupeRaw = Number(obj.dedupeWindowDays);
  const dedupeWindowDays = Number.isFinite(dedupeRaw)
    ? Math.max(0, Math.min(365, Math.round(dedupeRaw)))
    : DEFAULT_IMS_ENQUIRY_SETTINGS.dedupeWindowDays;

  const hotRaw = Number(obj.hotScoreThreshold);
  const hotScoreThreshold = Number.isFinite(hotRaw)
    ? Math.max(40, Math.min(95, Math.round(hotRaw)))
    : DEFAULT_IMS_ENQUIRY_SETTINGS.hotScoreThreshold;

  const warmRaw = Number(obj.warmScoreThreshold);
  const warmScoreThreshold = Number.isFinite(warmRaw)
    ? Math.max(10, Math.min(hotScoreThreshold - 5, Math.round(warmRaw)))
    : Math.min(hotScoreThreshold - 5, DEFAULT_IMS_ENQUIRY_SETTINGS.warmScoreThreshold);

  const highValRaw = Number(obj.highValueThreshold);
  const highValueThreshold = Number.isFinite(highValRaw) && highValRaw >= 1000
    ? Math.min(1e9, Math.round(highValRaw))
    : DEFAULT_IMS_ENQUIRY_SETTINGS.highValueThreshold;

  const midValRaw = Number(obj.midValueThreshold);
  const midValueThreshold = Number.isFinite(midValRaw) && midValRaw >= 500
    ? Math.min(highValueThreshold, Math.round(midValRaw))
    : Math.min(highValueThreshold, DEFAULT_IMS_ENQUIRY_SETTINGS.midValueThreshold);

  const lostReasons = Array.isArray(obj.lostReasons)
    ? [...new Set(obj.lostReasons.map((s) => String(s ?? "").trim()).filter(Boolean))].slice(0, 40)
    : [...DEFAULT_LOST_REASONS];

  const customTags = Array.isArray(obj.customTags)
    ? [...new Set(obj.customTags.map((s) => String(s ?? "").trim().slice(0, 40)).filter(Boolean))].slice(0, 40)
    : [...DEFAULT_ENQUIRY_TAGS];

  return {
    enquiryPrefix: prefix,
    ackSlaMinutes,
    followupSlaHours,
    autoAckOnIngest: typeof obj.autoAckOnIngest === "boolean" ? obj.autoAckOnIngest : DEFAULT_IMS_ENQUIRY_SETTINGS.autoAckOnIngest,
    autoAckOnManualCreate: typeof obj.autoAckOnManualCreate === "boolean" ? obj.autoAckOnManualCreate : DEFAULT_IMS_ENQUIRY_SETTINGS.autoAckOnManualCreate,
    autoAckChannel,
    allowPublicWebhook: typeof obj.allowPublicWebhook === "boolean" ? obj.allowPublicWebhook : DEFAULT_IMS_ENQUIRY_SETTINGS.allowPublicWebhook,
    roundRobinEnabled: typeof obj.roundRobinEnabled === "boolean" ? obj.roundRobinEnabled : false,
    roundRobinUserIds,
    lastAssignedUserId,
    defaultOwnerUserId,
    captureToken: typeof obj.captureToken === "string" ? obj.captureToken.trim().slice(0, 96) : "",
    defaultSource,
    defaultPriority,
    defaultCategory,
    defaultEngagement,
    enabledSources,
    parentAckedSources,
    requireQuotationToClose: typeof obj.requireQuotationToClose === "boolean" ? obj.requireQuotationToClose : DEFAULT_IMS_ENQUIRY_SETTINGS.requireQuotationToClose,
    requireLostReason: typeof obj.requireLostReason === "boolean" ? obj.requireLostReason : DEFAULT_IMS_ENQUIRY_SETTINGS.requireLostReason,
    autoCloseOnQuotation: typeof obj.autoCloseOnQuotation === "boolean" ? obj.autoCloseOnQuotation : DEFAULT_IMS_ENQUIRY_SETTINGS.autoCloseOnQuotation,
    enableSiteVisits: typeof obj.enableSiteVisits === "boolean" ? obj.enableSiteVisits : DEFAULT_IMS_ENQUIRY_SETTINGS.enableSiteVisits,
    autoSyncSiteVisitToFieldTrack:
      typeof obj.autoSyncSiteVisitToFieldTrack === "boolean"
        ? obj.autoSyncSiteVisitToFieldTrack
        : DEFAULT_IMS_ENQUIRY_SETTINGS.autoSyncSiteVisitToFieldTrack,
    dedupeWindowDays,
    hotScoreThreshold,
    warmScoreThreshold,
    highValueThreshold,
    midValueThreshold,
    ackEmailSubject:
      typeof obj.ackEmailSubject === "string" && obj.ackEmailSubject.trim()
        ? obj.ackEmailSubject.trim().slice(0, 240)
        : DEFAULT_IMS_ENQUIRY_SETTINGS.ackEmailSubject,
    ackEmailBody:
      typeof obj.ackEmailBody === "string" && obj.ackEmailBody.trim()
        ? obj.ackEmailBody.trim().slice(0, 4000)
        : DEFAULT_IMS_ENQUIRY_SETTINGS.ackEmailBody,
    ackWhatsappBody:
      typeof obj.ackWhatsappBody === "string" && obj.ackWhatsappBody.trim()
        ? obj.ackWhatsappBody.trim().slice(0, 1500)
        : DEFAULT_IMS_ENQUIRY_SETTINGS.ackWhatsappBody,
    lostReasons: lostReasons.length ? lostReasons : [...DEFAULT_LOST_REASONS],
    customTags,
  };
}

/** Render acknowledgement template placeholders cleanly. */
export function renderAckTemplate(
  template: string,
  vars: {
    enquiryNo: string;
    customerName: string;
    businessName: string;
    subject: string;
    ownerName?: string | null;
    ownerPhone?: string | null;
  },
): string {
  const ownerLine = vars.ownerName
    ? `${vars.ownerName}${vars.ownerPhone ? ` (${vars.ownerPhone})` : ""} `
    : "Our team ";
  const map: Record<string, string> = {
    enquiryNo: vars.enquiryNo || "",
    customerName: vars.customerName || "Customer",
    businessName: vars.businessName || "Our Company",
    subject: vars.subject || "your enquiry",
    ownerName: vars.ownerName || "Our team",
    ownerPhone: vars.ownerPhone || "",
    ownerLine,
  };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k: string) => map[k] ?? "");
}

/** Round-robin owner picker — returns next userId in list after lastAssignedUserId. */
export function pickRoundRobinOwner(userIds: ReadonlyArray<number>, lastAssignedUserId: number | null): number | null {
  const clean = userIds.filter((id) => Number.isInteger(id) && id > 0);
  if (!clean.length) return null;
  if (lastAssignedUserId == null) return clean[0];
  const idx = clean.indexOf(lastAssignedUserId);
  if (idx < 0 || idx === clean.length - 1) return clean[0];
  return clean[idx + 1];
}

/* ---------- AI Lead Score & Temperature ---------- */

export type LeadScoreFactor = {
  key: string;
  label: string;
  points: number;
  max: number;
};

export type LeadScoreResult = {
  score: number;
  temperature: EnquiryTemperature;
  factors: LeadScoreFactor[];
};

export type LeadScoreInput = {
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerCompany?: string | null;
  customerCity?: string | null;
  estimatedValue?: number;
  priority?: EnquiryPriority;
  source?: EnquirySource;
  ackStatus?: AckStatus;
  stage?: EnquiryStage;
  bant?: EnquiryBant | null;
  analysisNotes?: string | null;
  activityCount?: number;
  siteVisitCount?: number;
  latestVisitFeasibility?: SiteVisitFeasibility | null;
  hasQuotation?: boolean;
};

export function computeLeadScore(
  input: LeadScoreInput,
  cfg?: Pick<ImsEnquirySettings, "hotScoreThreshold" | "warmScoreThreshold" | "highValueThreshold" | "midValueThreshold">,
): LeadScoreResult {
  const factors: LeadScoreFactor[] = [];
  const highVal = cfg?.highValueThreshold ?? DEFAULT_IMS_ENQUIRY_SETTINGS.highValueThreshold;
  const midVal = cfg?.midValueThreshold ?? DEFAULT_IMS_ENQUIRY_SETTINGS.midValueThreshold;
  const lowVal = Math.max(1000, Math.round(midVal / 4));
  const hotMin = cfg?.hotScoreThreshold ?? DEFAULT_IMS_ENQUIRY_SETTINGS.hotScoreThreshold;
  const warmMin = cfg?.warmScoreThreshold ?? DEFAULT_IMS_ENQUIRY_SETTINGS.warmScoreThreshold;

  // 1. Contact completeness (max 15)
  let contactPts = 0;
  if (input.customerPhone && normalizePhoneDigits(input.customerPhone)) contactPts += 6;
  if (input.customerEmail && input.customerEmail.includes("@")) contactPts += 4;
  if (input.customerCompany?.trim()) contactPts += 3;
  if (input.customerCity?.trim()) contactPts += 2;
  factors.push({ key: "contact", label: "Contact completeness", points: contactPts, max: 15 });

  // 2. Commercial potential (max 20)
  const val = Math.max(0, Number(input.estimatedValue) || 0);
  let valuePts = 0;
  if (val >= highVal) valuePts = 20;
  else if (val >= midVal) valuePts = 16;
  else if (val >= lowVal) valuePts = 12;
  else if (val > 0) valuePts = 7;
  factors.push({ key: "value", label: "Deal value potential", points: valuePts, max: 20 });

  // 3. Priority & source intent (max 15)
  const prioMap: Record<EnquiryPriority, number> = { urgent: 10, high: 8, medium: 5, low: 2 };
  const sourceBonus =
    input.source === "referral" || input.source === "walk_in" || input.source === "partner"
      ? 5
      : input.source === "website" || input.source === "whatsapp" || input.source === "phone"
        ? 4
        : 2;
  const intentPts = Math.min(15, (prioMap[input.priority ?? "medium"] ?? 5) + sourceBonus);
  factors.push({ key: "intent", label: "Urgency & source quality", points: intentPts, max: 15 });

  // 4. BANT & requirement qualification (max 20)
  const b = input.bant ?? {};
  let qualPts = 0;
  if (b.budgetStatus === "confirmed") qualPts += 6;
  else if (b.budgetStatus === "estimated") qualPts += 4;
  else if (b.budgetStatus === "tight") qualPts += 2;
  if (b.authority === "decision_maker") qualPts += 5;
  else if (b.authority === "influencer" || b.authority === "procurement") qualPts += 3;
  if (b.needClarity === "clear") qualPts += 4;
  else if (b.needClarity === "exploring") qualPts += 2;
  if (b.timeline === "immediate") qualPts += 5;
  else if (b.timeline === "this_month") qualPts += 4;
  else if (b.timeline === "this_quarter") qualPts += 2;
  if (qualPts < 20 && input.analysisNotes && input.analysisNotes.trim().length >= 20) {
    qualPts = Math.min(20, qualPts + 3);
  }
  factors.push({ key: "qualification", label: "Requirement & BANT depth", points: Math.min(20, qualPts), max: 20 });

  // 5. Engagement & acknowledgement velocity (max 15)
  let engPts = 0;
  if (input.ackStatus === "sent" || input.ackStatus === "skipped_by_parent") engPts += 5;
  const acts = Math.max(0, Number(input.activityCount) || 0);
  engPts += Math.min(10, acts * 3);
  factors.push({ key: "engagement", label: "Engagement velocity", points: Math.min(15, engPts), max: 15 });

  // 6. Site visit & quote readiness (max 15)
  let progressPts = 0;
  if (input.hasQuotation || input.stage === "quoted") {
    progressPts = 15;
  } else if (input.latestVisitFeasibility === "feasible") {
    progressPts = 14;
  } else if (input.latestVisitFeasibility === "conditional") {
    progressPts = 9;
  } else if (input.latestVisitFeasibility === "not_feasible") {
    progressPts = 0;
  } else if (input.stage === "site_visit_done") {
    progressPts = 12;
  } else if (input.stage === "site_visit_scheduled" || (input.siteVisitCount ?? 0) > 0) {
    progressPts = 8;
  } else if (input.stage === "followup" || input.stage === "analyzing") {
    progressPts = 5;
  }
  factors.push({ key: "progress", label: "Site visit & quote readiness", points: progressPts, max: 15 });

  const rawScore = factors.reduce((s, f) => s + f.points, 0);
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const temperature: EnquiryTemperature = score >= hotMin ? "hot" : score >= warmMin ? "warm" : "cold";

  return { score, temperature, factors };
}

/* ---------- SLA Engine ---------- */

export type SlaState = {
  ackSlaState: "met" | "ok" | "due_soon" | "breached" | "skipped";
  ackMinutesRemaining: number | null;
  ackResponseMinutes: number | null;
  followupOverdue: boolean;
  followupDueToday: boolean;
};

export function computeSlaState(
  input: {
    stage: EnquiryStage;
    ackStatus: AckStatus;
    createdAt: string | null;
    ackAt: string | null;
    ackSlaDueAt: string | null;
    nextFollowUpAt: string | null;
  },
  nowMs = Date.now(),
  todayIso?: string,
): SlaState {
  const isClosed = CLOSED_ENQUIRY_STAGES.has(input.stage);
  let ackSlaState: SlaState["ackSlaState"] = "ok";
  let ackMinutesRemaining: number | null = null;
  let ackResponseMinutes: number | null = null;

  const createdMs = input.createdAt ? Date.parse(input.createdAt) : NaN;
  const ackMs = input.ackAt ? Date.parse(input.ackAt) : NaN;
  const dueMs = input.ackSlaDueAt ? Date.parse(input.ackSlaDueAt) : NaN;

  if (Number.isFinite(createdMs) && Number.isFinite(ackMs) && ackMs >= createdMs) {
    ackResponseMinutes = Math.round((ackMs - createdMs) / 60_000);
  }

  if (input.ackStatus === "skipped_by_parent") {
    ackSlaState = "skipped";
  } else if (input.ackStatus === "sent") {
    ackSlaState = "met";
  } else if (isClosed) {
    ackSlaState = "skipped";
  } else if (Number.isFinite(dueMs)) {
    const mins = Math.round((dueMs - nowMs) / 60_000);
    ackMinutesRemaining = mins;
    if (mins < 0) ackSlaState = "breached";
    else if (mins <= 15) ackSlaState = "due_soon";
    else ackSlaState = "ok";
  }

  let followupOverdue = false;
  let followupDueToday = false;
  if (!isClosed && input.nextFollowUpAt) {
    const fuIso = input.nextFollowUpAt.slice(0, 10);
    const fuMs = Date.parse(input.nextFollowUpAt.includes("T") ? input.nextFollowUpAt : `${input.nextFollowUpAt}T23:59:59Z`);
    const today = todayIso ?? new Date(nowMs).toISOString().slice(0, 10);
    if (fuIso === today) followupDueToday = true;
    if (Number.isFinite(fuMs) && fuMs < nowMs && fuIso <= today) {
      followupOverdue = fuIso < today || fuMs < nowMs;
    }
  }

  return {
    ackSlaState,
    ackMinutesRemaining,
    ackResponseMinutes,
    followupOverdue,
    followupDueToday,
  };
}

/* ---------- Next-Best-Action Advisor ---------- */

export type NextBestActionCta =
  | "acknowledge"
  | "log_followup"
  | "schedule_visit"
  | "complete_visit"
  | "create_quote"
  | "open_quote"
  | "none";

export type NextBestAction = {
  title: string;
  detail: string;
  tone: "coral" | "amber" | "blue" | "emerald";
  cta: NextBestActionCta;
  ctaLabel: string;
};

export function computeNextBestAction(
  input: {
    stage: EnquiryStage;
    ackStatus: AckStatus;
    siteVisitRequired: boolean;
    hasScheduledVisit: boolean;
    latestVisitFeasibility?: SiteVisitFeasibility | null;
    primaryQuoteNo?: string | null;
    sla: SlaState;
  },
): NextBestAction {
  if (input.stage === "won") {
    return {
      title: "Won deal",
      detail: "Opportunity is linked. Continue on Sales Order / Invoice, or open Customer 360 for the full account.",
      tone: "emerald",
      cta: "open_quote",
      ctaLabel: input.primaryQuoteNo ? "Open Quotation" : "View Account",
    };
  }
  if (input.stage === "quoted") {
    return {
      title: input.primaryQuoteNo ? `Quoted · ${input.primaryQuoteNo}` : "Quoted — awaiting commit",
      detail: "When the customer confirms, Mark Won to open an Opportunity and continue ERP cash conversion.",
      tone: "emerald",
      cta: "open_quote",
      ctaLabel: "Open Quotation",
    };
  }
  if (input.stage === "lost" || input.stage === "disqualified") {
    return {
      title: input.stage === "lost" ? "Enquiry closed as lost" : "Enquiry disqualified",
      detail: "Reopen any time if the customer re-engages with new scope or budget.",
      tone: "blue",
      cta: "none",
      ctaLabel: "",
    };
  }

  // Priority 1: Must acknowledge if not yet acknowledged by parent system or IMS
  if (input.ackStatus === "pending" || input.ackStatus === "failed") {
    const breached = input.sla.ackSlaState === "breached";
    const mins = input.sla.ackMinutesRemaining;
    return {
      title: breached
        ? `Acknowledgement SLA breached (${Math.abs(mins ?? 0)}m overdue)`
        : mins != null
          ? `Acknowledge enquiry — due in ${Math.max(1, mins)}m`
          : "Send acknowledgement to customer",
      detail: "Parent system did not acknowledge this enquiry. Send instant Email/WhatsApp acknowledgement or confirm callback.",
      tone: breached ? "coral" : "amber",
      cta: "acknowledge",
      ctaLabel: "Acknowledge Now",
    };
  }

  // Priority 2: Overdue follow-up
  if (input.sla.followupOverdue) {
    return {
      title: "Follow-up overdue",
      detail: "Connect with the prospect via Call or WhatsApp and record discussion outcome + next follow-up.",
      tone: "coral",
      cta: "log_followup",
      ctaLabel: "Log Follow-up",
    };
  }

  // Priority 3: Site visit done & feasible → Raise quotation
  if (input.stage === "site_visit_done") {
    if (input.latestVisitFeasibility === "not_feasible") {
      return {
        title: "Site visit marked not feasible",
        detail: "Discuss alternatives with the customer or close this enquiry with a lost reason.",
        tone: "amber",
        cta: "log_followup",
        ctaLabel: "Log Discussion",
      };
    }
    return {
      title: "Site visit complete — ready to raise quotation",
      detail: "Site findings are captured. Raise a pre-filled IMS quotation or link an existing quotation to close this enquiry.",
      tone: "emerald",
      cta: "create_quote",
      ctaLabel: "Raise Quotation",
    };
  }

  // Priority 4: Site visit scheduled → Complete & record findings
  if (input.stage === "site_visit_scheduled" || input.hasScheduledVisit) {
    return {
      title: "Site visit scheduled",
      detail: "Record site visit findings, technical measurements, and feasibility once the visit is done.",
      tone: "blue",
      cta: "complete_visit",
      ctaLabel: "Record Site Visit",
    };
  }

  // Priority 5: Site visit flagged required but not yet scheduled
  if (input.siteVisitRequired) {
    return {
      title: "Schedule site visit",
      detail: "This enquiry needs an onsite survey before accurate quoting. Schedule & sync with Onsite Track.",
      tone: "blue",
      cta: "schedule_visit",
      ctaLabel: "Schedule Site Visit",
    };
  }

  // Priority 6: Analyzing / Follow-up ready for quote or next call
  if (input.stage === "followup") {
    return {
      title: "Advance to Site Visit or Raise Quotation",
      detail: "Once requirements are finalized, raise a quotation to close this enquiry — or schedule a site visit if needed.",
      tone: "blue",
      cta: "create_quote",
      ctaLabel: "Raise Quotation",
    };
  }

  return {
    title: "Analyze requirements & connect with customer",
    detail: "Complete BANT qualification, log initial discovery call, and decide whether a site visit is needed.",
    tone: "blue",
    cta: "log_followup",
    ctaLabel: "Log Discussion",
  };
}

/** Validate stage transitions honoring tenant governance settings. */
export function validateStageTransition(
  to: EnquiryStage,
  ctx: { hasLinkedQuotation: boolean; lostReason?: string | null },
  cfg?: Pick<ImsEnquirySettings, "requireQuotationToClose" | "requireLostReason">,
): { ok: true } | { ok: false; reason: string } {
  const requireQuote = cfg?.requireQuotationToClose ?? DEFAULT_IMS_ENQUIRY_SETTINGS.requireQuotationToClose;
  const requireReason = cfg?.requireLostReason ?? DEFAULT_IMS_ENQUIRY_SETTINGS.requireLostReason;
  if (to === "quoted" && requireQuote && !ctx.hasLinkedQuotation) {
    return {
      ok: false,
      reason: "To close an enquiry as Quoted, create a new quotation or link an existing quotation to it.",
    };
  }
  if ((to === "lost" || to === "disqualified") && requireReason && !String(ctx.lostReason ?? "").trim()) {
    return {
      ok: false,
      reason: `Please select a reason before marking the enquiry as ${to}.`,
    };
  }
  return { ok: true };
}
