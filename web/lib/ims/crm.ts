/**
 * Typed client & UI metadata for the IMS CRM suite (`/api/ims/crm/*`).
 * Dealer ERP relationship layer — Accounts, Contacts, Opportunities, 360, Service, Automation, Action Desk.
 */
import type { BosBadgeTone } from "@/components/bos";
import type { ImsModuleKey } from "./api";
import { del, get, patch, post } from "./api";
import { waHref } from "./enquiries";

/* ---------- Vocabulary ---------- */

export type AccountTier = "A" | "B" | "C";
export type AccountLifecycle = "prospect" | "active" | "at_risk" | "churned";
export type DecisionRole = "champion" | "economic" | "technical" | "user";
export type OpportunityStage = "qualify" | "propose" | "negotiate" | "verbal_commit" | "won" | "lost";
export type ServiceChannel = "whatsapp" | "phone" | "email" | "portal" | "walk_in";
export type ServiceTicketStatus = "open" | "in_progress" | "waiting" | "resolved" | "closed";
export type ServiceTicketPriority = "low" | "normal" | "high" | "urgent";
export type AutomationTrigger =
  | "enquiry.created"
  | "ack.sla_breach"
  | "followup.overdue"
  | "opportunity.stage_changed"
  | "service.sla_breach"
  | "invoice.overdue";
export type AutomationActionKind =
  | "assign_owner"
  | "set_stage"
  | "notify_inapp"
  | "send_whatsapp_template"
  | "send_email_template"
  | "create_task"
  | "create_field_task"
  | "create_service_ticket";
export type ActionDeskBucket =
  | "ack_breached"
  | "needs_ack"
  | "followup_overdue"
  | "today"
  | "close_due"
  | "hot_deals"
  | "service_sla"
  | "field_due"
  | "collections";
export type ActionDeskKind = "enquiry" | "opportunity" | "service" | "field" | "collections";
export type DocumentFlowNodeKey =
  | "enquiry"
  | "site_visit"
  | "quotation"
  | "opportunity"
  | "bom"
  | "bom_dc"
  | "sales_order"
  | "delivery"
  | "invoice"
  | "payment";

/* ---------- Entities ---------- */

export type CrmAccount = {
  partyId: string;
  name: string;
  code: string;
  kind: "customer" | "both";
  contactPerson: string;
  mobile: string;
  email: string;
  gstin: string;
  city: string;
  state: string;
  industry: string;
  website: string;
  accountTier: AccountTier | null;
  parentPartyId: string | null;
  parentPartyName: string;
  lifecycleStage: AccountLifecycle;
  accountManagerId: number | null;
  accountManagerName: string;
  tags: string[];
  openPipelineValue: number;
  receivableDue: number;
  openOpportunityCount: number;
  openEnquiryCount: number;
  active: boolean;
  notes: string;
  updatedAt: string | null;
  createdAt: string | null;
};

export type CrmAccountInput = {
  name?: string;
  contactPerson?: string | null;
  mobile?: string | null;
  email?: string | null;
  gstin?: string | null;
  city?: string | null;
  state?: string | null;
  address?: string | null;
  industry?: string | null;
  website?: string | null;
  accountTier?: AccountTier | null;
  parentPartyId?: string | null;
  lifecycleStage?: AccountLifecycle;
  accountManagerId?: number | null;
  tags?: string[];
  notes?: string | null;
  kind?: "customer" | "both";
};

export type CrmCustomFieldValues = Record<string, string | number | boolean | null>;

export type CrmContact = {
  id: string;
  partyId: string;
  partyName: string;
  name: string;
  phone: string;
  email: string;
  title: string;
  decisionRole: DecisionRole | null;
  isPrimary: boolean;
  whatsappOptIn: boolean;
  notes: string;
  customFields?: CrmCustomFieldValues;
  createdAt: string;
  updatedAt: string;
};

export type CrmContactInput = {
  partyId: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  title?: string | null;
  decisionRole?: DecisionRole | null;
  isPrimary?: boolean;
  whatsappOptIn?: boolean;
  notes?: string | null;
  customFields?: CrmCustomFieldValues;
};

export type CrmOpportunity = {
  id: string;
  oppNo: string;
  name: string;
  partyId: string;
  partyName: string;
  primaryContactId: string | null;
  primaryContactName: string;
  enquiryId: string | null;
  enquiryNo: string | null;
  stage: OpportunityStage;
  amount: number;
  probability: number;
  expectedClose: string | null;
  ownerUserId: number | null;
  ownerName: string;
  lostReason: string;
  wonAt: string | null;
  quotationId: string | null;
  quoteNo: string | null;
  salesOrderId: string | null;
  salesOrderNo: string | null;
  invoiceId: string | null;
  invoiceNo: string | null;
  nextAction: string;
  nextFollowUpAt: string | null;
  activityCount: number;
  customFields?: CrmCustomFieldValues;
  /** Playbook checklist item ids ticked on this deal (server-persisted). */
  playbookDoneIds?: string[];
  createdAt: string;
  updatedAt: string;
};

export type CrmOpportunityInput = {
  name: string;
  partyId: string;
  primaryContactId?: string | null;
  enquiryId?: string | null;
  stage?: OpportunityStage;
  amount?: number;
  probability?: number;
  expectedClose?: string | null;
  ownerUserId?: number | null;
  nextAction?: string;
  nextFollowUpAt?: string | null;
  customFields?: CrmCustomFieldValues;
};

export type CrmOpportunityActivity = {
  id: string;
  opportunityId: string;
  kind: string;
  summary: string;
  details: string;
  actorName: string;
  createdAt: string;
};

export type CrmServiceTicket = {
  id: string;
  ticketNo: string;
  subject: string;
  description: string;
  status: ServiceTicketStatus;
  priority: ServiceTicketPriority;
  /** Product Category (same keys as Quotations). */
  category?: string;
  /** For / Engagement (same keys as Quotations). */
  engagement?: string | null;
  channel: ServiceChannel;
  partyId: string | null;
  partyName: string;
  contactId: string | null;
  contactName: string;
  contactPhone: string;
  slaDueAt: string | null;
  slaBreached: boolean;
  assignedToName: string;
  raisedByName: string;
  createdAt: string;
  updatedAt: string;
};

/** Guess a commercial follow-up deal name/amount from a service ticket (AMC / spare / upgrade). */
export function serviceUpsellHint(
  ticket: Pick<CrmServiceTicket, "subject" | "description" | "category" | "engagement" | "partyName">,
): {
  name: string;
  amount: number;
  nextAction: string;
} {
  const eng = String(ticket.engagement ?? "").toLowerCase();
  const blob = `${ticket.category ?? ""} ${eng} ${ticket.subject} ${ticket.description}`.toLowerCase();
  const party = ticket.partyName?.split(" ")[0] || "Customer";
  if (eng === "amc" || blob.includes("amc") || blob.includes("renewal") || blob.includes("comprehensive")) {
    return {
      name: `${party} — AMC renewal`,
      amount: 85_000,
      nextAction: "Send AMC comprehensive vs non-comprehensive quote",
    };
  }
  if (eng === "srv" || eng === "gsr" || blob.includes("spare") || blob.includes("contactor") || blob.includes("repair")) {
    return {
      name: `${party} — Spares / repair follow-up`,
      amount: 45_000,
      nextAction: "Confirm spare kit + labour quote",
    };
  }
  if (eng === "pm" || blob.includes("preventive")) {
    return {
      name: `${party} — Preventive / health-check plan`,
      amount: 40_000,
      nextAction: "Propose PM schedule or convert to AMC",
    };
  }
  if (blob.includes("warranty") && (blob.includes("extend") || blob.includes("add-on") || blob.includes("upsell"))) {
    return {
      name: `${party} — Extended warranty`,
      amount: 35_000,
      nextAction: "Share extended warranty options",
    };
  }
  if (eng === "sale" || blob.includes("upgrade") || blob.includes("replacement") || blob.includes("refresh")) {
    return {
      name: `${party} — Upgrade / replacement`,
      amount: 1_50_000,
      nextAction: "Scope upgrade quote after site notes",
    };
  }
  return {
    name: `${party} — Service follow-up deal`,
    amount: 50_000,
    nextAction: "Qualify commercial intent from resolved ticket",
  };
}

export type CrmServiceTicketInput = {
  subject: string;
  description?: string;
  priority?: ServiceTicketPriority;
  channel?: ServiceChannel;
  category?: string;
  engagement?: string;
  partyId?: string | null;
  contactId?: string | null;
  assignedToUserId?: number | null;
};

export type CrmAutomationRule = {
  id: string;
  name: string;
  trigger: AutomationTrigger;
  conditionsJson: Record<string, unknown> | null;
  actionsJson: Array<{ kind: AutomationActionKind; [k: string]: unknown }>;
  active: boolean;
  priority: number;
  lastRunAt: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CrmAutomationRun = {
  id: string;
  ruleId: string;
  ruleName: string;
  trigger: AutomationTrigger;
  status: "success" | "skipped" | "failed";
  summary: string;
  entityType: string;
  entityId: string;
  createdAt: string;
};

export type ActionDeskItem = {
  id: string;
  kind: ActionDeskKind;
  bucket: ActionDeskBucket;
  title: string;
  subtitle: string;
  partyId: string | null;
  partyName: string;
  phone: string;
  module: ImsModuleKey;
  open: string;
  /** Underlying entity id (enquiry/opp/invoice/…) for API actions. */
  refId?: string;
  dueAt: string | null;
  tone: "coral" | "amber" | "blue" | "emerald";
  meta?: string;
  balance?: number;
};

export type ActionDeskResponse = {
  buckets: Array<{ key: ActionDeskBucket; label: string; count: number }>;
  items: ActionDeskItem[];
};

export type DocumentFlowLink = {
  node: DocumentFlowNodeKey;
  id: string | null;
  label: string;
  module?: ImsModuleKey;
  open?: string;
  active?: boolean;
};

export type Customer360 = {
  account: CrmAccount;
  contacts: CrmContact[];
  enquiries: Array<{
    id: string;
    enquiryNo: string;
    subject: string;
    stage: string;
    estimatedValue: number;
    ownerName: string;
    updatedAt: string;
  }>;
  opportunities: CrmOpportunity[];
  quotations: Array<{
    id: string;
    quoteNo: string;
    status: string;
    grandTotal: number;
    date: string;
  }>;
  salesOrders: Array<{
    id: string;
    soNo: string;
    status: string;
    grandTotal: number;
    orderDate: string;
  }>;
  boms: Array<{
    id: string;
    docNo: string;
    status: string;
    title: string;
    grandTotal: number;
    docDate: string;
  }>;
  bomDcs: Array<{
    id: string;
    docNo: string;
    status: string;
    bomDocNo: string;
    bomId: string;
    docDate: string;
  }>;
  invoices: Array<{
    id: string;
    invoiceNo: string;
    status: string;
    grandTotal: number;
    amountPaid: number;
    invoiceDate: string;
    dueDate: string | null;
  }>;
  receivables: {
    outstanding: number;
    overdue: number;
    promises: Array<{ id: string; amount: number; promiseDate: string; note: string }>;
  };
  field: Array<{
    id: string;
    title: string;
    status: string;
    scheduledAt: string | null;
    assigneeName: string;
  }>;
  tickets: CrmServiceTicket[];
  timeline: Array<{
    id: string;
    at: string;
    kind: string;
    title: string;
    detail: string;
    module?: ImsModuleKey;
    open?: string;
  }>;
  documentFlow: DocumentFlowLink[];
};

/* ---------- Competitive CRM (mirrors server/src/ims/crm-competitive.ts) ---------- */

export type LostReasonRow = { reason: string; count: number; amount: number };
export type LostReasonsResponse = { enabled: boolean; reasons: LostReasonRow[] };

export type SourceRow = { source: string; count: number; value: number };
export type SourcesResponse = { enabled: boolean; sources: SourceRow[] };

export type ForecastMonth = { ym: string; label: string; weighted: number; bestCase: number; dealCount: number };
export type ForecastResponse = {
  enabled: boolean;
  months: ForecastMonth[];
  totalWeighted: number;
  totalBestCase: number;
  undatedWeighted: number;
};

export type DealHealthBand = "critical" | "watch" | "healthy" | "elite";
export type DealHealthFactor = { key: string; label: string; score: number; weight: number; note: string };
export type OpportunityHealthResponse =
  | { enabled: false; score: null }
  | { enabled: true; score: number; band: DealHealthBand; factors: DealHealthFactor[]; rationale: string };

export type RadarDeal = { id: string; reason: string; severity: "high" | "medium"; name: string; amount: number };
export type RadarAccount = { partyId: string; reason: string; name: string };
export type RadarResponse = { enabled: boolean; deals: RadarDeal[]; accounts: RadarAccount[] };

export type CommandCenterResponse =
  | { enabled: false }
  | {
      enabled: true;
      openDeals: number;
      openPipelineValue: number;
      wonThisMonth: number;
      wonThisMonthValue: number;
      overdueInvoices: number;
      overdueValue: number;
      serviceSlaBreaches: number;
      renewalsDueSoon: number;
      generatedAt: string;
    };

export type CadenceChannel = "whatsapp" | "call" | "email" | "task";
export type CadenceStep = { dayOffset: number; channel: CadenceChannel; template: string };
export type CrmCadence = {
  id: string;
  name: string;
  targetKind: "opportunity" | "enquiry";
  active: boolean;
  steps: CadenceStep[];
  createdByName: string;
  updatedAt: string | null;
};

export type ContractKind = "amc" | "warranty" | "installed" | "subscription";
export type ContractStatus = "active" | "expired" | "cancelled";
export type ContractRenewal = "expired" | "due_soon" | "active" | "none";
export type CrmContract = {
  id: string;
  partyId: string;
  partyName: string;
  kind: ContractKind;
  title: string;
  serialNo: string;
  productName: string;
  startsOn: string | null;
  endsOn: string | null;
  amount: number;
  status: ContractStatus;
  notes: string;
  renewal: ContractRenewal;
};
export type CrmContractInput = {
  partyId: string;
  kind?: ContractKind;
  title: string;
  serialNo?: string | null;
  productName?: string | null;
  startsOn?: string | null;
  endsOn?: string | null;
  amount?: number;
  status?: ContractStatus;
  notes?: string | null;
};

export type PlaybookStage = "qualify" | "propose" | "negotiate" | "verbal_commit";
export type PlaybookItem = { id: string; label: string; required?: boolean };
export type CrmPlaybook = { id: string; name: string; stage: PlaybookStage; checklist: PlaybookItem[]; active: boolean };
export type PlaybookProgress = { done: number; total: number; pct: number; missingRequired: string[]; complete: boolean };

export type CrmQuota = {
  id: string;
  ownerUserId: number;
  ownerName: string;
  periodYm: string;
  targetAmount: number;
  targetDeals: number;
  wonAmount: number;
  wonDeals: number;
  amountPct: number;
  dealsPct: number;
  onTrack: boolean;
};
export type CrmQuotaInput = {
  ownerUserId: number;
  ownerName?: string | null;
  periodYm: string;
  targetAmount: number;
  targetDeals?: number;
};

export type ApprovalCheckResponse = { required: boolean; reasons: string[] };

export type DispatchFieldInput = {
  title?: string | null;
  dueOn?: string;
  priority?: ServiceTicketPriority;
  notes?: string | null;
};

export type PortalTokenPurpose = "status" | "quote" | "service";

export type MergePreviewResponse = {
  mergeRehomeDocs: boolean;
  plan: { steps: Array<{ table: string; label: string; count: number }>; total: number };
};

/* ---------- UI metadata ---------- */

export const CONTRACT_KIND_META: Record<ContractKind, { label: string }> = {
  amc: { label: "AMC" },
  warranty: { label: "Warranty" },
  installed: { label: "Installed base" },
  subscription: { label: "Subscription" },
};

export const CONTRACT_RENEWAL_META: Record<ContractRenewal, { label: string; tone: BosBadgeTone }> = {
  expired: { label: "Expired", tone: "coral" },
  due_soon: { label: "Renewal due", tone: "amber" },
  active: { label: "Active", tone: "emerald" },
  none: { label: "No end date", tone: "neutral" },
};

export const DEAL_HEALTH_META: Record<DealHealthBand, { label: string; tone: BosBadgeTone }> = {
  critical: { label: "Critical", tone: "coral" },
  watch: { label: "Watch", tone: "amber" },
  healthy: { label: "Healthy", tone: "blue" },
  elite: { label: "Elite", tone: "emerald" },
};

export const ACCOUNT_TIER_META: Record<AccountTier, { label: string; tone: BosBadgeTone }> = {
  A: { label: "Tier A", tone: "emerald" },
  B: { label: "Tier B", tone: "blue" },
  C: { label: "Tier C", tone: "neutral" },
};

export const LIFECYCLE_META: Record<AccountLifecycle, { label: string; tone: BosBadgeTone }> = {
  prospect: { label: "Prospect", tone: "amber" },
  active: { label: "Active", tone: "emerald" },
  at_risk: { label: "At risk", tone: "coral" },
  churned: { label: "Churned", tone: "neutral" },
};

export const DECISION_ROLE_META: Record<DecisionRole, { label: string; tone: BosBadgeTone }> = {
  champion: { label: "Champion", tone: "emerald" },
  economic: { label: "Economic buyer", tone: "amber" },
  technical: { label: "Technical", tone: "blue" },
  user: { label: "End user", tone: "neutral" },
};

export const OPP_STAGE_META: Record<OpportunityStage, { label: string; short: string; tone: BosBadgeTone; dot: string; order: number; probability: number }> = {
  qualify: { label: "Qualify", short: "Qualify", tone: "amber", dot: "var(--bos-amber)", order: 1, probability: 20 },
  propose: { label: "Propose", short: "Propose", tone: "blue", dot: "var(--bos-blue)", order: 2, probability: 40 },
  negotiate: { label: "Negotiate", short: "Negotiate", tone: "blue", dot: "var(--bos-ims-cyan, var(--bos-blue))", order: 3, probability: 60 },
  verbal_commit: { label: "Verbal commit", short: "Verbal", tone: "emerald", dot: "var(--bos-emerald)", order: 4, probability: 80 },
  won: { label: "Won", short: "Won", tone: "emerald", dot: "var(--bos-emerald)", order: 5, probability: 100 },
  lost: { label: "Lost", short: "Lost", tone: "coral", dot: "var(--bos-coral)", order: 6, probability: 0 },
};

export const OPEN_OPP_STAGES: ReadonlyArray<OpportunityStage> = ["qualify", "propose", "negotiate", "verbal_commit"];

export const SERVICE_CHANNEL_META: Record<ServiceChannel, { label: string; icon: string }> = {
  whatsapp: { label: "WhatsApp", icon: "💬" },
  phone: { label: "Phone", icon: "📞" },
  email: { label: "Email", icon: "✉️" },
  portal: { label: "Portal", icon: "🌐" },
  walk_in: { label: "Walk-in", icon: "🏪" },
};

export const SERVICE_STATUS_META: Record<ServiceTicketStatus, { label: string; tone: BosBadgeTone }> = {
  open: { label: "Open", tone: "amber" },
  in_progress: { label: "In progress", tone: "blue" },
  waiting: { label: "Waiting", tone: "neutral" },
  resolved: { label: "Resolved", tone: "emerald" },
  closed: { label: "Closed", tone: "neutral" },
};

export const SERVICE_PRIORITY_META: Record<ServiceTicketPriority, { label: string; tone: BosBadgeTone }> = {
  low: { label: "Low", tone: "neutral" },
  normal: { label: "Normal", tone: "blue" },
  high: { label: "High", tone: "amber" },
  urgent: { label: "Urgent", tone: "coral" },
};

export const AUTOMATION_TRIGGER_META: Record<AutomationTrigger, { label: string }> = {
  "enquiry.created": { label: "Enquiry created" },
  "ack.sla_breach": { label: "Ack SLA breach" },
  "followup.overdue": { label: "Follow-up overdue" },
  "opportunity.stage_changed": { label: "Opportunity stage changed" },
  "service.sla_breach": { label: "Service SLA breach" },
  "invoice.overdue": { label: "Invoice overdue" },
};

export const ACTION_DESK_BUCKET_META: Record<ActionDeskBucket, { label: string; tone: "coral" | "amber" | "blue" | "emerald"; order: number }> = {
  ack_breached: { label: "Ack breached", tone: "coral", order: 1 },
  needs_ack: { label: "Needs ack", tone: "amber", order: 2 },
  followup_overdue: { label: "Overdue follow-ups", tone: "coral", order: 3 },
  today: { label: "Today", tone: "blue", order: 4 },
  close_due: { label: "Close date due", tone: "coral", order: 5 },
  hot_deals: { label: "Hot deals", tone: "amber", order: 6 },
  service_sla: { label: "Service SLA", tone: "coral", order: 7 },
  field_due: { label: "Field visits due", tone: "emerald", order: 8 },
  collections: { label: "Collections", tone: "coral", order: 9 },
};

export const DOCUMENT_FLOW_NODES: ReadonlyArray<{ key: DocumentFlowNodeKey; label: string; short: string }> = [
  { key: "enquiry", label: "Enquiry", short: "ENQ" },
  { key: "site_visit", label: "Site Visit", short: "Visit" },
  { key: "quotation", label: "Quotation", short: "Quotation" },
  { key: "opportunity", label: "Opportunity", short: "Opportunity" },
  { key: "bom", label: "Bill of Materials", short: "Bill of Materials" },
  { key: "bom_dc", label: "Bill of Materials Delivery Challan", short: "Bill of Materials DC" },
  { key: "sales_order", label: "Sales Order", short: "SO" },
  { key: "delivery", label: "SO Delivery", short: "SO-DC" },
  { key: "invoice", label: "Invoice", short: "Inv" },
  { key: "payment", label: "Payment", short: "Pay" },
];

export const DOCUMENT_FLOW_MODULE: Partial<Record<DocumentFlowNodeKey, ImsModuleKey>> = {
  enquiry: "enquiries",
  site_visit: "field",
  quotation: "quotations",
  opportunity: "opportunities",
  bom: "bom",
  bom_dc: "bomDc",
  sales_order: "salesOrders",
  delivery: "salesOrders",
  invoice: "sales",
  payment: "receivables",
};

export { waHref };

export function telHref(phone: string): string {
  const digits = String(phone || "").replace(/[^\d+]/g, "");
  return digits ? `tel:${digits}` : "";
}

/** Deals at/above this amount need a primary contact before Mark Won — keep in sync with server. */
export const HIGH_VALUE_WON_CONTACT_INR = 100_000;

export function requiresPrimaryContactForWon(amount: number, primaryContactId?: string | null): boolean {
  return Math.max(0, Number(amount) || 0) >= HIGH_VALUE_WON_CONTACT_INR && !String(primaryContactId ?? "").trim();
}

/** Dealer WA reminder copy — keep in sync with server `waReminderText`. */
export function waReminderText(
  kind: "collections" | "close_due" | "followup" | "ack" | "service",
  vars: { partyName?: string; title?: string; meta?: string },
): string {
  const name = vars.partyName?.trim() ? ` ${vars.partyName.trim()}` : "";
  const title = vars.title?.trim() || "your account";
  const meta = vars.meta?.trim() ? ` (${vars.meta.trim()})` : "";
  switch (kind) {
    case "collections":
      return `Hello${name}, gentle reminder on ${title}${meta}. Please confirm payment status.`;
    case "close_due":
      return `Hello${name}, checking in on ${title} — expected close is due. Shall we confirm the order?`;
    case "followup":
      return `Hello${name}, following up on ${title}. When is a good time to connect?`;
    case "ack":
      return `Hello${name}, we received your enquiry ${title}. Confirming we are on it.`;
    case "service":
      return `Hello${name}, updating you on service ticket ${title}${meta}.`;
    default:
      return `Hello${name}, following up on ${title}.`;
  }
}

/* ---------- API client ---------- */

export const imsCrm = {
  accounts: {
    list: (params?: { q?: string; tier?: string; lifecycle?: string; ownerUserId?: string }) =>
      get<{ accounts: CrmAccount[] }>("/crm/accounts", params),
    get: (partyId: string) => get<{ account: CrmAccount }>(`/crm/accounts/${encodeURIComponent(partyId)}`),
    create: (payload: CrmAccountInput) => post<{ account: CrmAccount }>("/crm/accounts", payload),
    update: (partyId: string, payload: CrmAccountInput) =>
      patch<{ account: CrmAccount }>(`/crm/accounts/${encodeURIComponent(partyId)}`, payload),
  },
  contacts: {
    list: (params?: { partyId?: string; q?: string }) => get<{ contacts: CrmContact[] }>("/crm/contacts", params),
    get: (id: string) => get<{ contact: CrmContact }>(`/crm/contacts/${encodeURIComponent(id)}`),
    create: (payload: CrmContactInput) => post<{ contact: CrmContact }>("/crm/contacts", payload),
    update: (id: string, payload: Partial<CrmContactInput>) =>
      patch<{ contact: CrmContact }>(`/crm/contacts/${encodeURIComponent(id)}`, payload),
    remove: (id: string) => del<void>(`/crm/contacts/${encodeURIComponent(id)}`),
  },
  opportunities: {
    list: (params?: { stage?: string; partyId?: string; ownerUserId?: string; q?: string; openOnly?: boolean }) =>
      get<{ opportunities: CrmOpportunity[] }>("/crm/opportunities", params),
    get: (id: string) =>
      get<{ opportunity: CrmOpportunity; activities: CrmOpportunityActivity[]; documentFlow: DocumentFlowLink[] }>(
        `/crm/opportunities/${encodeURIComponent(id)}`,
      ),
    create: (payload: CrmOpportunityInput) => post<{ opportunity: CrmOpportunity }>("/crm/opportunities", payload),
    update: (id: string, payload: Partial<CrmOpportunityInput> & { lostReason?: string }) =>
      patch<{ opportunity: CrmOpportunity }>(`/crm/opportunities/${encodeURIComponent(id)}`, payload),
    addActivity: (id: string, payload: { kind?: string; summary: string; details?: string }) =>
      post<{ activity: CrmOpportunityActivity; opportunity: CrmOpportunity }>(
        `/crm/opportunities/${encodeURIComponent(id)}/activities`,
        payload,
      ),
    markWon: (id: string, payload?: { createSalesOrder?: boolean }) =>
      post<{ opportunity: CrmOpportunity; salesOrderId?: string | null; salesOrderNo?: string | null }>(
        `/crm/opportunities/${encodeURIComponent(id)}/mark-won`,
        payload ?? {},
      ),
    markLost: (id: string, payload: { lostReason: string }) =>
      post<{ opportunity: CrmOpportunity }>(`/crm/opportunities/${encodeURIComponent(id)}/mark-lost`, payload),
  },
  customer360: (partyId: string) => get<Customer360>(`/crm/customer-360/${encodeURIComponent(partyId)}`),
  actionDesk: (params?: { bucket?: ActionDeskBucket }) => get<ActionDeskResponse>("/crm/action-desk", params),
  sendWhatsAppReminder: (payload: {
    phone: string;
    kind?: "collections" | "close_due" | "followup" | "ack" | "service";
    bucket?: ActionDeskBucket | string;
    partyName?: string;
    title?: string;
    meta?: string;
    message?: string;
    entityType?: "enquiry" | "opportunity" | "invoice" | "service" | "field" | "party";
    entityId?: string;
    refNo?: string;
  }) =>
    post<{
      delivered: boolean;
      via: string;
      link: string;
      phone: string;
      message: string;
      kind: string;
      error: string | null;
      hint: string | null;
      audited?: boolean;
    }>("/crm/reminders/whatsapp", payload),
  logCollectionPromise: (payload: {
    invoiceId: string;
    date: string;
    amount?: number;
    note?: string;
    sendWhatsApp?: boolean;
  }) =>
    post<{
      ok: true;
      invoiceId: string;
      invoiceNo: string;
      promiseDate: string;
      promiseAmount: number;
      whatsapp: { delivered: boolean; via: string; link: string } | null;
    }>("/crm/collections/promise", payload),
  serviceTickets: {
    list: (params?: { status?: string; partyId?: string; q?: string }) =>
      get<{ tickets: CrmServiceTicket[]; counts: Record<string, number> }>("/crm/service-tickets", params),
    get: (id: string) => get<{ ticket: CrmServiceTicket }>(`/crm/service-tickets/${encodeURIComponent(id)}`),
    create: (payload: CrmServiceTicketInput) => post<{ ticket: CrmServiceTicket }>("/crm/service-tickets", payload),
    update: (id: string, payload: Partial<CrmServiceTicketInput> & { status?: ServiceTicketStatus }) =>
      patch<{ ticket: CrmServiceTicket }>(`/crm/service-tickets/${encodeURIComponent(id)}`, payload),
  },
  automation: {
    rules: {
      list: () => get<{ rules: CrmAutomationRule[] }>("/crm/automation/rules"),
      create: (payload: Partial<CrmAutomationRule> & { name: string; trigger: AutomationTrigger }) =>
        post<{ rule: CrmAutomationRule }>("/crm/automation/rules", payload),
      update: (id: string, payload: Partial<CrmAutomationRule>) =>
        patch<{ rule: CrmAutomationRule }>(`/crm/automation/rules/${encodeURIComponent(id)}`, payload),
    },
    runs: (params?: { ruleId?: string; limit?: number }) =>
      get<{ runs: CrmAutomationRun[] }>("/crm/automation/runs", params),
    runNow: (payload?: { ruleId?: string; dryRun?: boolean }) =>
      post<{ runs: CrmAutomationRun[]; dryRun: boolean }>("/crm/automation/run-now", payload ?? {}),
  },
  analytics: () =>
    get<{
      funnel: Array<{ key: string; label: string; count: number; value: number }>;
      openPipelineValue: number;
      byEnquiryStage: Array<{ stage: string; count: number; value: number }>;
      byOpportunityStage: Array<{ stage: string; count: number; value: number }>;
      owners: Array<{ owner: string; openDeals: number; pipeline: number; won: number }>;
    }>("/crm/analytics"),
  digest: (params?: { ownerUserId?: number }) =>
    get<{
      ownerUserId: number | null;
      counts: { followupOverdue: number; closeDue: number; collections: number; hotDeals: number };
      summary: string;
      generatedAt: string;
    }>("/crm/digest", params),
  accountDuplicates: () =>
    get<{
      suggestions: Array<{
        a: { id: string; name: string };
        b: { id: string; name: string };
        score: number;
        reasons: string[];
      }>;
    }>("/crm/accounts/duplicates"),
  mergeAccounts: (payload: { keepPartyId: string; mergePartyId: string; note?: string }) =>
    post<{ ok: true; keep: CrmAccount; merged: CrmAccount }>("/crm/accounts/merge", payload),
  settings: {
    get: () => get<{ crm: import("./module-configs").ImsCrmModuleConfig }>("/crm/settings"),
    update: (payload: Partial<import("./module-configs").ImsCrmModuleConfig>) =>
      patch<{ crm: import("./module-configs").ImsCrmModuleConfig }>("/crm/settings", payload),
  },
  pushDigest: (payload?: { dryRun?: boolean }) =>
    post<{
      dryRun: boolean;
      pushed: number;
      skipped: number;
      owners: Array<{ ownerUserId: number; ownerName: string; summary: string; skipped: boolean }>;
    }>("/crm/digest/push", payload ?? {}),
  linkQuotation: (opportunityId: string, quotationId: string) =>
    post<{ opportunity: CrmOpportunity }>(`/crm/opportunities/${encodeURIComponent(opportunityId)}/link-quotation`, {
      quotationId,
    }),

  /* ---- Competitive CRM (W14–W18) ---- */
  analyticsLostReasons: () => get<LostReasonsResponse>("/crm/analytics/lost-reasons"),
  analyticsSources: () => get<SourcesResponse>("/crm/analytics/sources"),
  forecast: () => get<ForecastResponse>("/crm/forecast"),
  opportunityHealth: (id: string) =>
    get<OpportunityHealthResponse>(`/crm/opportunities/${encodeURIComponent(id)}/health`),
  radar: () => get<RadarResponse>("/crm/radar"),
  commandCenter: () => get<CommandCenterResponse>("/crm/command-center"),
  cadences: {
    list: () => get<{ enabled: boolean; cadences: CrmCadence[] }>("/crm/cadences"),
    create: (payload: {
      name: string;
      targetKind?: "opportunity" | "enquiry";
      steps: CadenceStep[];
      active?: boolean;
    }) => post<{ cadence: CrmCadence }>("/crm/cadences", payload),
    enroll: (
      id: string,
      payload: { targetKind: "opportunity" | "enquiry"; targetId: string; partyId?: string; ownerUserId?: number },
    ) =>
      post<{ enrollment: { id: string; cadenceId: string; stepIndex: number; status: string } }>(
        `/crm/cadences/${encodeURIComponent(id)}/enroll`,
        payload,
      ),
  },
  contracts: {
    list: (params?: { partyId?: string }) =>
      get<{ enabled: boolean; contracts: CrmContract[] }>("/crm/contracts", params),
    create: (payload: CrmContractInput) => post<{ id: string; ok: true }>("/crm/contracts", payload),
  },
  playbooks: {
    list: (params?: { stage?: PlaybookStage }) =>
      get<{ enabled: boolean; enforceChecklist?: boolean; playbooks: CrmPlaybook[] }>("/crm/playbooks", params),
    create: (payload: { name: string; stage: PlaybookStage; checklist: PlaybookItem[] }) =>
      post<{ id: string; ok: true }>("/crm/playbooks", payload),
  },
  opportunityPlaybookProgress: (id: string, doneIds: string[]) =>
    post<{ progress: PlaybookProgress; enforceChecklist: boolean }>(
      `/crm/opportunities/${encodeURIComponent(id)}/playbook-progress`,
      { doneIds },
    ),
  quotas: {
    list: (params?: { periodYm?: string }) =>
      get<{ enabled: boolean; periodYm?: string; quotas: CrmQuota[] }>("/crm/quotas", params),
    create: (payload: CrmQuotaInput) => post<{ ok: true }>("/crm/quotas", payload),
  },
  approvalsCheck: (payload: { discountPct?: number; creditExposureInr?: number }) =>
    post<ApprovalCheckResponse>("/crm/approvals/check", payload),
  dispatchField: (ticketId: string, payload: DispatchFieldInput = {}) =>
    post<{ ok: true; fieldTaskId: string; alreadyLinked: boolean }>(
      `/crm/service-tickets/${encodeURIComponent(ticketId)}/dispatch-field`,
      payload,
    ),
  partsUsed: (
    ticketId: string,
    payload: {
      parts: Array<{ sku?: string; name: string; qty: number; itemId?: string }>;
      note?: string | null;
    },
  ) =>
    post<{
      ok: true;
      ticketId: string;
      ticketNo: string;
      partyId: string | null;
      hints: Array<{
        name: string;
        sku: string;
        qty: number;
        itemId: string | null;
        onHand: number | null;
        stockOutSuggested: boolean;
      }>;
      nextStep: string;
      deepLinks: { stockOut: string; bomDc: string };
    }>(`/crm/service-tickets/${encodeURIComponent(ticketId)}/parts-used`, payload),
  createPortalToken: (payload: { partyId: string; purpose?: PortalTokenPurpose; expiresInDays?: number }) =>
    post<{ id: string; token: string; path: string; expiresAt: string; purpose: PortalTokenPurpose }>(
      "/crm/portal-tokens",
      payload,
    ),
  mergePreview: (params: { keepPartyId: string; mergePartyId: string }) =>
    get<MergePreviewResponse>("/crm/merge/preview", params),
};
