/**
 * Typed client & UI metadata for the native IMS Enquiry Management System (`/api/ims/enquiries/*`).
 */
import type { BosBadgeTone } from "@/components/bos";
import { del, get, patch, post, type ImsEnquirySettings } from "./api";

export type EnquiryStage =
  | "new"
  | "acknowledged"
  | "analyzing"
  | "followup"
  | "site_visit_scheduled"
  | "site_visit_done"
  | "quoted"
  | "won"
  | "lost"
  | "disqualified";

export type EnquirySource =
  | "website"
  | "phone"
  | "whatsapp"
  | "social_media"
  | "campaign"
  | "email"
  | "walk_in"
  | "referral"
  | "marketplace"
  | "partner"
  | "other";

export type EnquiryPriority = "low" | "medium" | "high" | "urgent";
export type EnquiryTemperature = "cold" | "warm" | "hot";
export type AckStatus = "pending" | "sent" | "skipped_by_parent" | "failed";
export type AckChannel = "email" | "whatsapp" | "phone" | "sms" | "parent_system" | "in_person";

export type EnquiryActivityKind =
  | "call"
  | "whatsapp"
  | "email"
  | "meeting"
  | "analysis"
  | "acknowledgement"
  | "site_visit"
  | "quote_link"
  | "stage_change"
  | "note";

export type EnquiryActivityDirection = "inbound" | "outbound" | "internal";

export type EnquiryActivityOutcome =
  | "connected"
  | "no_answer"
  | "busy"
  | "callback"
  | "interested"
  | "needs_info"
  | "site_visit_agreed"
  | "quote_requested"
  | "not_interested"
  | "sent"
  | "completed";

export type SiteVisitStatus = "scheduled" | "in_progress" | "completed" | "cancelled" | "rescheduled";
export type SiteVisitFeasibility = "pending" | "feasible" | "conditional" | "not_feasible";

export type EnquiryBant = {
  budgetStatus?: "confirmed" | "estimated" | "tight" | "unknown";
  authority?: "decision_maker" | "influencer" | "procurement" | "unknown";
  needClarity?: "clear" | "exploring" | "vague";
  timeline?: "immediate" | "this_month" | "this_quarter" | "later" | "unknown";
  competitor?: string;
  technicalSpecs?: string;
};

export type LeadScoreFactor = {
  key: string;
  label: string;
  points: number;
  max: number;
};

export type EnquirySlaState = {
  ackSlaState: "met" | "ok" | "due_soon" | "breached" | "skipped";
  ackMinutesRemaining: number | null;
  ackResponseMinutes: number | null;
  followupOverdue: boolean;
  followupDueToday: boolean;
};

export type EnquiryNextBestAction = {
  title: string;
  detail: string;
  tone: "coral" | "amber" | "blue" | "emerald";
  cta: "acknowledge" | "log_followup" | "schedule_visit" | "complete_visit" | "create_quote" | "open_quote" | "none";
  ctaLabel: string;
};

export type ImsEnquiry = {
  id: string;
  enquiryNo: string;
  stage: EnquiryStage;
  priority: EnquiryPriority;
  temperature: EnquiryTemperature;
  leadScore: number;
  scoreFactors: LeadScoreFactor[];
  source: EnquirySource;
  subSource: string;
  campaignName: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  parentSystem: string;
  externalRefId: string;
  parentAcknowledged: boolean;
  ackStatus: AckStatus;
  ackChannel: AckChannel | null;
  ackAt: string | null;
  ackBy: string;
  ackNote: string;
  ackSlaDueAt: string | null;
  partyId: string | null;
  customer: {
    name: string;
    company: string;
    phone: string;
    email: string;
    city: string;
    state: string;
    address: string;
    gstin: string;
  };
  subject: string;
  category: "solar" | "ups" | "battery" | "inverter" | "other";
  engagement: "epc" | "amc" | "srv" | "setup" | "sale" | "pm" | "stin" | "gsr" | "misc";
  requirements: string;
  analysisNotes: string;
  estimatedValue: number;
  expectedCloseDate: string;
  siteVisitRequired: boolean;
  bant: EnquiryBant;
  tags: string[];
  ownerUserId: number | null;
  ownerName: string;
  nextFollowUpAt: string | null;
  nextAction: string;
  lastContactedAt: string | null;
  activityCount: number;
  siteVisitCount: number;
  primaryQuotationId: string | null;
  primaryQuoteNo: string | null;
  opportunityId?: string | null;
  opportunityNo?: string | null;
  closedAt: string | null;
  closedBy: string;
  lostReason: string;
  lostNotes: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  sla: EnquirySlaState;
  nextBestAction: EnquiryNextBestAction;
};

export type ImsEnquiryActivity = {
  id: string;
  enquiryId: string;
  kind: EnquiryActivityKind;
  direction: EnquiryActivityDirection;
  outcome: EnquiryActivityOutcome | null;
  summary: string;
  details: string;
  durationMin: number | null;
  nextFollowUpAt: string | null;
  nextAction: string;
  meta: Record<string, unknown> | null;
  actorUserId: number | null;
  actorName: string;
  createdAt: string;
};

export type ImsEnquirySiteVisit = {
  id: string;
  enquiryId: string;
  status: SiteVisitStatus;
  scheduledAt: string | null;
  visitedAt: string | null;
  assignedUserId: number | null;
  assignedUserName: string;
  siteAddress: string;
  city: string;
  lat: number | null;
  lng: number | null;
  contactPerson: string;
  contactPhone: string;
  feasibility: SiteVisitFeasibility;
  findings: string;
  measurements: Array<{ label: string; value: string }>;
  recommendedScope: string;
  photoNote: string;
  fieldTaskId: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
};

export type ImsEnquiryLinkedQuote = {
  id: string;
  quotationId: string;
  quoteNo: string;
  isPrimary: boolean;
  linkedBy: string;
  linkedAt: string;
  status: string;
  grandTotal: number;
  date: string;
  validTill: string;
  conversions: {
    salesOrderId: string | null;
    salesOrderNo: string | null;
    invoiceId: string | null;
    invoiceNo: string | null;
    bomId: string | null;
    bomDocNo: string | null;
  };
};

export type ImsEnquiryDuplicate = {
  id: string;
  enquiryNo: string;
  customerName: string;
  phone: string;
  email: string;
  subject: string;
  stage: string;
  createdAt: string;
};

export type ImsEnquiryTeamMember = {
  userId: number;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
};

export type ImsEnquiryMeta = {
  enquirySettings: ImsEnquirySettings;
  businessName: string;
  team: ImsEnquiryTeamMember[];
  channels: {
    emailWebhookConfigured: boolean;
    whatsappCloudConfigured: boolean;
    whatsappWebhookConfigured: boolean;
  };
  stages: EnquiryStage[];
  sources: EnquirySource[];
  priorities: EnquiryPriority[];
};

export type ImsEnquiryKpis = {
  total: number;
  open: number;
  needsAck: number;
  ackBreached: number;
  followupOverdue: number;
  followupToday: number;
  siteVisit: number;
  hot: number;
  quoted: number;
  lost: number;
  pipelineValue: number;
  quotedValue: number;
};

export type ImsEnquiryAnalytics = {
  summary: {
    total: number;
    open: number;
    acked: number;
    parentAcked: number;
    visited: number;
    quoted: number;
    lost: number;
    conversionRate: number;
    ackRate: number;
    openPipelineValue: number;
    quotedValue: number;
    avgAckMinutes: number | null;
    avgDaysToQuote: number | null;
  };
  funnel: Array<{ key: string; label: string; count: number }>;
  bySource: Array<{ source: string; total: number; acked: number; visited: number; quoted: number; lost: number; value: number; quotedValue: number }>;
  byStage: Array<{ stage: string; count: number; value: number }>;
  byOwner: Array<{ ownerName: string; total: number; open: number; quoted: number; pendingAck: number; value: number }>;
  lostReasons: Array<{ reason: string; count: number }>;
};

/* ---------- UI Metadata ---------- */

export const STAGE_META: Record<EnquiryStage, { label: string; short: string; tone: BosBadgeTone; dot: string; order: number }> = {
  new: { label: "New", short: "New", tone: "amber", dot: "var(--bos-amber)", order: 1 },
  acknowledged: { label: "Acknowledged", short: "Ack'd", tone: "blue", dot: "var(--bos-blue)", order: 2 },
  analyzing: { label: "Under Analysis", short: "Analysis", tone: "blue", dot: "var(--bos-ims-lavender, var(--bos-blue-600))", order: 3 },
  followup: { label: "Follow-up", short: "Follow-up", tone: "blue", dot: "var(--bos-ims-cyan, var(--bos-blue))", order: 4 },
  site_visit_scheduled: { label: "Site Visit Planned", short: "Visit Planned", tone: "amber", dot: "var(--bos-amber)", order: 5 },
  site_visit_done: { label: "Site Visit Done", short: "Visit Done", tone: "emerald", dot: "var(--bos-emerald)", order: 6 },
  quoted: { label: "Closed — Quoted", short: "Quoted", tone: "emerald", dot: "var(--bos-emerald)", order: 7 },
  won: { label: "Won Deal", short: "Won", tone: "emerald", dot: "var(--bos-emerald-600, var(--bos-emerald))", order: 8 },
  lost: { label: "Closed — Lost", short: "Lost", tone: "coral", dot: "var(--bos-coral)", order: 9 },
  disqualified: { label: "Disqualified", short: "Disqualified", tone: "neutral", dot: "var(--bos-text-muted)", order: 10 },
};

export const PIPELINE_STAGES: ReadonlyArray<EnquiryStage> = [
  "new",
  "acknowledged",
  "analyzing",
  "followup",
  "site_visit_scheduled",
  "site_visit_done",
  "quoted",
  "won",
];

export const SOURCE_META: Record<EnquirySource, { label: string; icon: string }> = {
  website: { label: "Company Website", icon: "🌐" },
  phone: { label: "Phone / IVR", icon: "📞" },
  whatsapp: { label: "WhatsApp", icon: "💬" },
  social_media: { label: "Social Media", icon: "📱" },
  campaign: { label: "Ad Campaign", icon: "📣" },
  email: { label: "Email", icon: "✉️" },
  walk_in: { label: "Walk-in", icon: "🏪" },
  referral: { label: "Referral", icon: "🤝" },
  marketplace: { label: "Marketplace / Portal", icon: "🛍️" },
  partner: { label: "Partner / Dealer", icon: "🏢" },
  other: { label: "Other", icon: "📌" },
};

export const PRIORITY_META: Record<EnquiryPriority, { label: string; tone: BosBadgeTone }> = {
  low: { label: "Low", tone: "neutral" },
  medium: { label: "Medium", tone: "blue" },
  high: { label: "High", tone: "amber" },
  urgent: { label: "Urgent", tone: "coral" },
};

export const TEMP_META: Record<EnquiryTemperature, { label: string; tone: BosBadgeTone; emoji: string }> = {
  hot: { label: "Hot", tone: "coral", emoji: "🔥" },
  warm: { label: "Warm", tone: "amber", emoji: "☀️" },
  cold: { label: "Cold", tone: "neutral", emoji: "❄️" },
};

export const ACK_STATUS_META: Record<AckStatus, { label: string; tone: BosBadgeTone }> = {
  pending: { label: "Ack Pending", tone: "amber" },
  sent: { label: "Acknowledged", tone: "emerald" },
  skipped_by_parent: { label: "Parent Ack'd", tone: "blue" },
  failed: { label: "Ack Failed", tone: "coral" },
};

export const ACTIVITY_KIND_META: Record<EnquiryActivityKind, { label: string; icon: string }> = {
  call: { label: "Phone Call", icon: "📞" },
  whatsapp: { label: "WhatsApp", icon: "💬" },
  email: { label: "Email", icon: "✉️" },
  meeting: { label: "Meeting", icon: "🤝" },
  analysis: { label: "Requirement Analysis", icon: "🔍" },
  acknowledgement: { label: "Acknowledgement", icon: "✅" },
  site_visit: { label: "Site Visit", icon: "🧭" },
  quote_link: { label: "Quotation", icon: "📑" },
  stage_change: { label: "Stage Update", icon: "➡️" },
  note: { label: "Note", icon: "📝" },
};

export const OUTCOME_LABELS: Record<EnquiryActivityOutcome, string> = {
  connected: "Connected",
  no_answer: "No answer",
  busy: "Busy",
  callback: "Callback requested",
  interested: "Interested",
  needs_info: "Needs more info",
  site_visit_agreed: "Site visit agreed",
  quote_requested: "Quotation requested",
  not_interested: "Not interested",
  sent: "Sent",
  completed: "Completed",
};

export const FEASIBILITY_META: Record<SiteVisitFeasibility, { label: string; tone: BosBadgeTone }> = {
  pending: { label: "Pending", tone: "neutral" },
  feasible: { label: "Feasible", tone: "emerald" },
  conditional: { label: "Conditional", tone: "amber" },
  not_feasible: { label: "Not Feasible", tone: "coral" },
};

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
  enabledSources: [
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
  ],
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
  lostReasons: [
    "Price / budget mismatch",
    "Went with competitor",
    "Project postponed / on hold",
    "No response after follow-ups",
    "Site not technically feasible",
    "Requirement out of scope",
    "Duplicate enquiry",
    "Spam / invalid contact",
    "Other",
  ],
  customTags: ["VIP", "Urgent", "Commercial", "Residential", "Subsidy", "Tender", "Repeat Customer"],
};

export function renderAckPreview(
  template: string,
  enq: ImsEnquiry,
  businessName: string,
): string {
  const ownerLine = enq.ownerName ? `${enq.ownerName} ` : "Our team ";
  const vars: Record<string, string> = {
    enquiryNo: enq.enquiryNo,
    customerName: enq.customer.name || "Customer",
    businessName: businessName || "Our Company",
    subject: enq.subject || "your enquiry",
    ownerName: enq.ownerName || "Our team",
    ownerPhone: "",
    ownerLine,
  };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k: string) => vars[k] ?? "");
}

export function waHref(phone: string, text?: string): string {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/* ---------- API Client ---------- */

export const imsEnquiries = {
  meta: () => get<ImsEnquiryMeta>("/enquiries/meta"),
  list: (params?: {
    stage?: string;
    source?: string;
    priority?: string;
    temperature?: string;
    ownerUserId?: string;
    bucket?: string;
    q?: string;
  }) => get<{ enquiries: ImsEnquiry[]; kpis: ImsEnquiryKpis }>("/enquiries", params),
  get: (id: string) =>
    get<{
      enquiry: ImsEnquiry;
      activities: ImsEnquiryActivity[];
      siteVisits: ImsEnquirySiteVisit[];
      linkedQuotations: ImsEnquiryLinkedQuote[];
      duplicates: ImsEnquiryDuplicate[];
    }>(`/enquiries/${encodeURIComponent(id)}`),
  checkDuplicate: (params: { phone?: string; email?: string; excludeId?: string }) =>
    get<{ duplicates: ImsEnquiryDuplicate[] }>("/enquiries/check-duplicate", params),
  analytics: (params?: { from?: string; to?: string }) =>
    get<ImsEnquiryAnalytics>("/enquiries/analytics", params),
  create: (payload: Record<string, unknown>) =>
    post<{ enquiry: ImsEnquiry; deduplicated: boolean; duplicates: ImsEnquiryDuplicate[] }>("/enquiries", payload),
  update: (id: string, payload: Record<string, unknown>) =>
    patch<{ enquiry: ImsEnquiry }>(`/enquiries/${encodeURIComponent(id)}`, payload),
  remove: (id: string) => del<void>(`/enquiries/${encodeURIComponent(id)}`),
  acknowledge: (
    id: string,
    payload: {
      channel: AckChannel;
      subject?: string;
      message?: string;
      note?: string;
      toEmail?: string;
      toPhone?: string;
    },
  ) =>
    post<{
      enquiry: ImsEnquiry;
      delivery: { ackStatus: AckStatus; delivered: boolean; via: string; whatsappUrl?: string; hint?: string };
    }>(`/enquiries/${encodeURIComponent(id)}/acknowledge`, payload),
  addActivity: (id: string, payload: Record<string, unknown>) =>
    post<{ activity: ImsEnquiryActivity; enquiry: ImsEnquiry }>(`/enquiries/${encodeURIComponent(id)}/activities`, payload),
  addSiteVisit: (id: string, payload: Record<string, unknown>) =>
    post<{ siteVisit: ImsEnquirySiteVisit; enquiry: ImsEnquiry }>(`/enquiries/${encodeURIComponent(id)}/site-visits`, payload),
  updateSiteVisit: (id: string, visitId: string, payload: Record<string, unknown>) =>
    patch<{ siteVisit: ImsEnquirySiteVisit; enquiry: ImsEnquiry }>(
      `/enquiries/${encodeURIComponent(id)}/site-visits/${encodeURIComponent(visitId)}`,
      payload,
    ),
  createQuotation: (
    id: string,
    payload?: { category?: string; engagement?: string; closeEnquiry?: boolean; includeSiteFindingsInNotes?: boolean },
  ) =>
    post<{ quotationId: string; quoteNo: string; enquiry: ImsEnquiry }>(
      `/enquiries/${encodeURIComponent(id)}/create-quotation`,
      payload ?? {},
    ),
  linkQuotation: (
    id: string,
    payload: { quotationId: string; closeEnquiry?: boolean; setPrimary?: boolean; note?: string },
  ) =>
    post<{ quotationId: string; quoteNo: string; enquiry: ImsEnquiry }>(
      `/enquiries/${encodeURIComponent(id)}/link-quotation`,
      payload,
    ),
  closeLost: (id: string, payload: { stage?: "lost" | "disqualified"; lostReason: string; lostNotes?: string }) =>
    post<{ enquiry: ImsEnquiry }>(`/enquiries/${encodeURIComponent(id)}/close-lost`, payload),
  markWon: (
    id: string,
    payload?: { createSalesOrder?: boolean; opportunityName?: string; amount?: number },
  ) =>
    post<{
      enquiry: ImsEnquiry;
      opportunityId: string;
      opportunityNo: string;
      partyId: string;
      salesOrderId?: string | null;
    }>(`/enquiries/${encodeURIComponent(id)}/mark-won`, payload ?? {}),
  reopen: (id: string) => post<{ enquiry: ImsEnquiry }>(`/enquiries/${encodeURIComponent(id)}/reopen`, {}),
  convertToParty: (id: string) =>
    post<{ partyId: string; partyName: string; created: boolean; enquiry: ImsEnquiry }>(
      `/enquiries/${encodeURIComponent(id)}/convert-party`,
      {},
    ),
  rotateCaptureToken: () => post<{ captureToken: string }>("/enquiries/capture-token/rotate", {}),
};

/** Build RFC-4180 CSV string for filtered enquiries export. */
export function buildEnquiriesCsv(enquiries: ReadonlyArray<ImsEnquiry>): string {
  const esc = (v: unknown): string => {
    const s = String(v ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    "Enquiry No",
    "Created At",
    "Customer Name",
    "Company",
    "Phone",
    "Email",
    "City",
    "Subject",
    "Source",
    "Campaign",
    "Stage",
    "Ack Status",
    "Lead Score",
    "Temperature",
    "Priority",
    "Estimated Value",
    "Owner",
    "Primary Quote",
    "Tags",
  ];
  const rows = enquiries.map((e) => [
    e.enquiryNo,
    e.createdAt ?? "",
    e.customer.name,
    e.customer.company,
    e.customer.phone,
    e.customer.email,
    e.customer.city,
    e.subject,
    SOURCE_META[e.source]?.label ?? e.source,
    e.campaignName,
    STAGE_META[e.stage]?.label ?? e.stage,
    ACK_STATUS_META[e.ackStatus]?.label ?? e.ackStatus,
    e.leadScore,
    e.temperature,
    e.priority,
    e.estimatedValue,
    e.ownerName,
    e.primaryQuoteNo ?? "",
    (e.tags ?? []).join("; "),
  ]);
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
}
