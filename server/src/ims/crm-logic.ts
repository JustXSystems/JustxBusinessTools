/**
 * Pure CRM business logic (zero I/O) — dealer-native, ERP-document-flow oriented.
 * Not a Salesforce clone: WhatsApp/field/cash conversion first.
 */

export const ACCOUNT_TIERS = ["A", "B", "C"] as const;
export type AccountTier = (typeof ACCOUNT_TIERS)[number];

export const ACCOUNT_LIFECYCLES = ["prospect", "active", "at_risk", "churned"] as const;
export type AccountLifecycle = (typeof ACCOUNT_LIFECYCLES)[number];

export const CONTACT_DECISION_ROLES = ["champion", "economic", "technical", "user", "gatekeeper"] as const;
export type ContactDecisionRole = (typeof CONTACT_DECISION_ROLES)[number];

export const OPPORTUNITY_STAGES = [
  "qualify",
  "propose",
  "negotiate",
  "verbal_commit",
  "won",
  "lost",
] as const;
export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];

export const OPEN_OPPORTUNITY_STAGES: ReadonlySet<OpportunityStage> = new Set([
  "qualify",
  "propose",
  "negotiate",
  "verbal_commit",
]);

export const CLOSED_OPPORTUNITY_STAGES: ReadonlySet<OpportunityStage> = new Set(["won", "lost"]);

export const OPP_STAGE_PROBABILITY: Record<OpportunityStage, number> = {
  qualify: 20,
  propose: 40,
  negotiate: 60,
  verbal_commit: 80,
  won: 100,
  lost: 0,
};

export const AUTOMATION_TRIGGERS = [
  "enquiry.created",
  "ack.sla_breach",
  "followup.overdue",
  "opportunity.stage_changed",
  "service.sla_breach",
  "invoice.overdue",
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const AUTOMATION_ACTION_KINDS = [
  "assign_owner",
  "notify_inapp",
  "send_whatsapp_template",
  "send_email_template",
  "create_field_task",
  "create_service_ticket",
  "set_stage",
] as const;
export type AutomationActionKind = (typeof AUTOMATION_ACTION_KINDS)[number];

export const SERVICE_CHANNELS = ["whatsapp", "phone", "email", "portal", "walk_in", "field"] as const;
export type ServiceChannel = (typeof SERVICE_CHANNELS)[number];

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

export type DocumentFlowNode = {
  key: DocumentFlowNodeKey;
  label: string;
  status: "empty" | "active" | "done";
  module?: string;
  open?: string;
  caption?: string | null;
};

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D+/g, "");
  if (digits.length < 8) return null;
  return digits.length > 12 ? digits.slice(-12) : digits;
}

export function normalizeOppStage(raw: unknown): OpportunityStage {
  const s = String(raw ?? "").trim();
  return (OPPORTUNITY_STAGES as readonly string[]).includes(s) ? (s as OpportunityStage) : "qualify";
}

export function normalizeAccountTier(raw: unknown): AccountTier {
  const s = String(raw ?? "B").trim().toUpperCase();
  return (ACCOUNT_TIERS as readonly string[]).includes(s) ? (s as AccountTier) : "B";
}

export function normalizeLifecycle(raw: unknown): AccountLifecycle {
  const s = String(raw ?? "prospect").trim();
  return (ACCOUNT_LIFECYCLES as readonly string[]).includes(s) ? (s as AccountLifecycle) : "prospect";
}

export function normalizeDecisionRole(raw: unknown): ContactDecisionRole {
  const s = String(raw ?? "user").trim();
  return (CONTACT_DECISION_ROLES as readonly string[]).includes(s) ? (s as ContactDecisionRole) : "user";
}

export function validateOppStageTransition(
  to: OpportunityStage,
  ctx: { lostReason?: string | null },
): { ok: true } | { ok: false; reason: string } {
  if (to === "lost" && !String(ctx.lostReason ?? "").trim()) {
    return { ok: false, reason: "Select a lost reason before closing the opportunity." };
  }
  return { ok: true };
}

export function weightedPipelineValue(amount: number, stage: OpportunityStage, probability?: number): number {
  const p = typeof probability === "number" ? probability : OPP_STAGE_PROBABILITY[stage];
  return Math.round((Math.max(0, amount) * Math.max(0, Math.min(100, p))) / 100);
}

/** Build ERP document-flow strip from whatever links exist on a CRM/ERP record.
 *  Includes both stock path (BOM → BOM DC) and order path (SO → Delivery). */
export function buildDocumentFlow(input: {
  enquiryId?: string | null;
  enquiryNo?: string | null;
  hasSiteVisit?: boolean;
  siteVisitId?: string | null;
  quotationId?: string | null;
  quotationNo?: string | null;
  opportunityId?: string | null;
  opportunityNo?: string | null;
  bomId?: string | null;
  bomNo?: string | null;
  bomDcId?: string | null;
  bomDcNo?: string | null;
  salesOrderId?: string | null;
  salesOrderNo?: string | null;
  deliveryId?: string | null;
  deliveryNo?: string | null;
  invoiceId?: string | null;
  invoiceNo?: string | null;
  paymentDone?: boolean;
}): DocumentFlowNode[] {
  const node = (
    key: DocumentFlowNodeKey,
    label: string,
    id: string | null | undefined,
    no: string | null | undefined,
    module: string,
    doneHint?: boolean,
  ): DocumentFlowNode => {
    if (id) {
      return {
        key,
        label,
        status: doneHint === false ? "active" : "done",
        module,
        open: id,
        caption: no ?? null,
      };
    }
    return { key, label, status: "empty", caption: null };
  };

  return [
    node("enquiry", "Enquiry", input.enquiryId, input.enquiryNo, "enquiries"),
    {
      key: "site_visit",
      label: "Site visit",
      status: input.hasSiteVisit || input.siteVisitId ? "done" : "empty",
      module: input.enquiryId ? "enquiries" : undefined,
      open: input.enquiryId ?? undefined,
      caption: input.siteVisitId ? "Logged" : null,
    },
    node("quotation", "Quotation", input.quotationId, input.quotationNo, "quotations"),
    node("opportunity", "Opportunity", input.opportunityId, input.opportunityNo, "opportunities"),
    node("bom", "BOM", input.bomId, input.bomNo, "bom"),
    node("bom_dc", "BOM DC", input.bomDcId, input.bomDcNo, "bomDc"),
    node("sales_order", "Sales order", input.salesOrderId, input.salesOrderNo, "salesOrders"),
    node("delivery", "SO Delivery", input.deliveryId, input.deliveryNo, "salesOrders"),
    node("invoice", "Invoice", input.invoiceId, input.invoiceNo, "sales"),
    {
      key: "payment",
      label: "Payment",
      status: input.paymentDone ? "done" : input.invoiceId ? "active" : "empty",
      module: input.invoiceId ? "receivables" : undefined,
      open: input.invoiceId ?? undefined,
      caption: input.paymentDone ? "Collected" : null,
    },
  ];
}

export function matchAutomationConditions(
  conditions: Record<string, unknown> | null | undefined,
  context: Record<string, unknown>,
): boolean {
  if (!conditions || typeof conditions !== "object") return true;
  for (const [key, expected] of Object.entries(conditions)) {
    if (expected == null) continue;
    const actual = context[key];
    if (Array.isArray(expected)) {
      if (!expected.map(String).includes(String(actual ?? ""))) return false;
    } else if (String(actual ?? "") !== String(expected)) {
      return false;
    }
  }
  return true;
}

export type AutomationAction = {
  kind: AutomationActionKind;
  [key: string]: unknown;
};

export function parseAutomationActions(raw: unknown): AutomationAction[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is AutomationAction => !!a && typeof a === "object" && typeof (a as AutomationAction).kind === "string")
    .filter((a) => (AUTOMATION_ACTION_KINDS as readonly string[]).includes(a.kind));
}

export const DOCUMENT_FLOW_LABELS: Record<DocumentFlowNodeKey, string> = {
  enquiry: "Enquiry",
  site_visit: "Site visit",
  quotation: "Quotation",
  opportunity: "Opportunity",
  bom: "BOM",
  bom_dc: "BOM DC",
  sales_order: "Sales order",
  delivery: "SO Delivery",
  invoice: "Invoice",
  payment: "Payment",
};

/** Early open stages that may advance when a quotation converts to BOM. */
export const OPP_STAGES_ADVANCE_ON_BOM: ReadonlySet<OpportunityStage> = new Set(["qualify", "propose"]);

/** Advance early opportunity stages after Quote → BOM (qualify→propose, propose→negotiate). */
export function nextOppStageAfterBom(stage: OpportunityStage): OpportunityStage | null {
  if (stage === "qualify") return "propose";
  if (stage === "propose") return "negotiate";
  return null;
}

/** Linking a quotation advances qualify → propose (ERP chain start). */
export function stageAfterLinkQuotation(stage: OpportunityStage): OpportunityStage {
  return stage === "qualify" ? "propose" : stage;
}

/**
 * Customer approved the quotation — push mid-funnel deals toward verbal commit.
 * qualify→propose, propose→negotiate, negotiate→verbal_commit.
 */
export function nextOppStageAfterQuoteApproved(stage: OpportunityStage): OpportunityStage | null {
  if (stage === "qualify") return "propose";
  if (stage === "propose") return "negotiate";
  if (stage === "negotiate") return "verbal_commit";
  return null;
}

/** High-value deals prefer champion/economic buyer (nudge; not a hard block). */
export function preferredWonDecisionRoles(): ReadonlySet<string> {
  return new Set(["champion", "economic"]);
}

export function decisionRoleNudgeForWon(input: {
  amount: number;
  decisionRole?: string | null;
  thresholdInr?: number;
}): string | null {
  const threshold = input.thresholdInr ?? HIGH_VALUE_WON_CONTACT_INR;
  if (Math.max(0, Number(input.amount) || 0) < threshold) return null;
  const role = String(input.decisionRole ?? "").trim().toLowerCase();
  if (!role) return "Prefer linking a champion or economic buyer on high-value deals.";
  if (preferredWonDecisionRoles().has(role)) return null;
  return `Contact role is “${role}” — prefer champion or economic buyer for deals ≥ ₹${threshold.toLocaleString("en-IN")}.`;
}

/**
 * Mark Won gates driven by CRM Settings:
 * - requirePrimaryContact (default true): any primary contact above threshold
 * - requireBuyingCommittee: champion/economic buyer above threshold
 */
export function requireBuyingCommitteeForWon(input: {
  amount: number;
  primaryContactId?: string | null;
  decisionRole?: string | null;
  enabled: boolean;
  requirePrimaryContact?: boolean;
  thresholdInr?: number;
}): { ok: true } | { ok: false; reason: string } {
  const threshold = input.thresholdInr ?? HIGH_VALUE_WON_CONTACT_INR;
  const needContact = input.requirePrimaryContact !== false || input.enabled;
  if (needContact) {
    const contactGate = requirePrimaryContactForWon({
      amount: input.amount,
      primaryContactId: input.primaryContactId,
      thresholdInr: threshold,
    });
    if (!contactGate.ok) return contactGate;
  }
  if (!input.enabled) return { ok: true };
  if (Math.max(0, Number(input.amount) || 0) < threshold) return { ok: true };
  const role = String(input.decisionRole ?? "").trim().toLowerCase();
  if (preferredWonDecisionRoles().has(role)) return { ok: true };
  return {
    ok: false,
    reason: `Deals ≥ ₹${threshold.toLocaleString("en-IN")} require a champion or economic buyer as primary contact (CRM setting).`,
  };
}

/** Validate confirmed soft-merge ids (keep survives; merge becomes child). */
export function validateAccountMerge(input: {
  keepPartyId: string;
  mergePartyId: string;
}): { ok: true } | { ok: false; reason: string } {
  const keep = String(input.keepPartyId ?? "").trim();
  const merge = String(input.mergePartyId ?? "").trim();
  if (!keep || !merge) return { ok: false, reason: "Pick both accounts to merge." };
  if (keep === merge) return { ok: false, reason: "Cannot merge an account into itself." };
  return { ok: true };
}

/** Whether owner digest has anything worth pushing. */
export function shouldPushOwnerDigest(counts: {
  followupOverdue: number;
  closeDue: number;
  collections: number;
  hotDeals: number;
}): boolean {
  return (
    Number(counts.followupOverdue) +
      Number(counts.closeDue) +
      Number(counts.collections) +
      Number(counts.hotDeals) >
    0
  );
}

/** Soft duplicate score for customer accounts (manual merge confirm only). */
export function scoreAccountDuplicatePair(
  a: { name?: string | null; mobile?: string | null; email?: string | null; gstin?: string | null },
  b: { name?: string | null; mobile?: string | null; email?: string | null; gstin?: string | null },
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const gstA = String(a.gstin ?? "").trim().toUpperCase();
  const gstB = String(b.gstin ?? "").trim().toUpperCase();
  if (gstA && gstB && gstA === gstB) {
    score += 100;
    reasons.push("same GSTIN");
  }
  const phoneA = normalizePhone(a.mobile);
  const phoneB = normalizePhone(b.mobile);
  if (phoneA && phoneB && phoneA === phoneB) {
    score += 70;
    reasons.push("same mobile");
  }
  const emailA = String(a.email ?? "").trim().toLowerCase();
  const emailB = String(b.email ?? "").trim().toLowerCase();
  if (emailA && emailB && emailA === emailB) {
    score += 60;
    reasons.push("same email");
  }
  const nameA = String(a.name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const nameB = String(b.name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (nameA && nameB && nameA === nameB) {
    score += 40;
    reasons.push("same name");
  }
  return { score, reasons };
}

/** Build owner digest summary lines (pure; for tests + API). */
export function buildOwnerDigestSummary(input: {
  followupOverdue: number;
  closeDue: number;
  collections: number;
  hotDeals: number;
}): string {
  const parts: string[] = [];
  if (input.followupOverdue) parts.push(`${input.followupOverdue} overdue follow-up${input.followupOverdue === 1 ? "" : "s"}`);
  if (input.closeDue) parts.push(`${input.closeDue} close date due`);
  if (input.collections) parts.push(`${input.collections} collection${input.collections === 1 ? "" : "s"}`);
  if (input.hotDeals) parts.push(`${input.hotDeals} hot deal${input.hotDeals === 1 ? "" : "s"}`);
  return parts.length ? `Your CRM desk: ${parts.join(" · ")}` : "Your CRM desk is clear.";
}

/** Expected-close classifier for Action Desk (YYYY-MM-DD). */
export function classifyExpectedClose(
  todayISO: string,
  expectedClose: string | null | undefined,
  stage: OpportunityStage,
): "overdue" | "today" | null {
  if (!OPEN_OPPORTUNITY_STAGES.has(stage)) return null;
  const d = String(expectedClose ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  if (d < todayISO) return "overdue";
  if (d === todayISO) return "today";
  return null;
}

/** Stable round-robin over owner candidates (empty → null). */
export function pickRoundRobinOwner(
  candidates: ReadonlyArray<{ userId: number; name: string }>,
  seed: string | number,
): { userId: number; name: string } | null {
  if (!candidates.length) return null;
  const n = typeof seed === "number" ? seed : Math.abs(hashString(String(seed)));
  return candidates[n % candidates.length] ?? null;
}

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/** Dealer-native next-best-action hint from deal state (explainable, not opaque AI). */
export function computeNextBestAction(input: {
  stage: OpportunityStage;
  quotationId?: string | null;
  salesOrderId?: string | null;
  bomId?: string | null;
  nextFollowUpAt?: string | null;
  expectedClose?: string | null;
  todayISO: string;
  amount?: number;
}): { action: string; reason: string } {
  const stage = normalizeOppStage(input.stage);
  if (stage === "won") {
    if (!input.salesOrderId && !input.bomId) {
      return { action: "Create draft SO or BOM", reason: "Deal won — convert to ERP document." };
    }
    return { action: "Track delivery / invoice", reason: "Won deal — push cash & stock chain." };
  }
  if (stage === "lost") return { action: "Archive / learn", reason: "Closed lost." };

  const close = classifyExpectedClose(input.todayISO, input.expectedClose, stage);
  if (close === "overdue") {
    return { action: "Chase expected close", reason: "Close date slipped — call or WhatsApp today." };
  }
  if (close === "today") {
    return { action: "Close or re-date", reason: "Expected close is today." };
  }

  const fu = String(input.nextFollowUpAt ?? "").slice(0, 10);
  if (fu && fu < input.todayISO) {
    return { action: "Complete overdue follow-up", reason: "Follow-up date passed." };
  }

  if (!input.quotationId && (stage === "qualify" || stage === "propose")) {
    return { action: "Link or create quotation", reason: "No commercial proposal on the deal yet." };
  }
  if (stage === "propose" || stage === "negotiate") {
    return { action: "Follow up on quote", reason: "Keep pressure on the buying committee." };
  }
  if (stage === "verbal_commit") {
    return { action: "Mark won → draft SO", reason: "Verbal commit — convert to cash path." };
  }
  return { action: "Qualify buying committee", reason: "Confirm need, budget, and decision role." };
}

/** Count lit vs empty document-flow nodes (coverage helper for tests/analytics). */
export function documentFlowCoverage(nodes: ReadonlyArray<DocumentFlowNode>): {
  total: number;
  lit: number;
  keysLit: DocumentFlowNodeKey[];
} {
  const lit = nodes.filter((n) => n.status === "done" || n.status === "active");
  return { total: nodes.length, lit: lit.length, keysLit: lit.map((n) => n.key) };
}

/** Suggest lifecycle when AR overdue days exceed threshold (never forces churned → anything). */
export function suggestLifecycleFromAr(input: {
  current: AccountLifecycle;
  overdueAmount: number;
  maxOverdueDays: number;
  atRiskAfterDays?: number;
}): AccountLifecycle | null {
  const threshold = input.atRiskAfterDays ?? 30;
  if (input.current === "churned") return null;
  if (input.overdueAmount > 0.005 && input.maxOverdueDays >= threshold) {
    return input.current === "at_risk" ? null : "at_risk";
  }
  if (input.current === "at_risk" && input.overdueAmount <= 0.005) {
    return "active";
  }
  if (input.current === "prospect" && input.overdueAmount <= 0 && input.maxOverdueDays === 0) {
    return null;
  }
  return null;
}

/** WhatsApp reminder copy builders — dealer India tone, explainable. */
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

/** Deep-link path for CRM automation notices (relative to IMS appHref). */
export function crmNoticePath(entityType: string, entityId: string): string {
  const open = encodeURIComponent(entityId);
  switch (entityType) {
    case "opportunity":
      return `?m=opportunities&open=${open}`;
    case "enquiry":
      return `?m=enquiries&open=${open}`;
    case "service":
    case "ticket":
      return `?m=crmService&open=${open}`;
    case "invoice":
      return `?m=actionDesk`;
    case "party":
      return `?m=customer360&open=${open}`;
    default:
      return `?m=actionDesk`;
  }
}

/** Deals at/above this amount require a primary contact before Mark Won. */
export const HIGH_VALUE_WON_CONTACT_INR = 100_000;

/** Gate Mark Won when high-value deal lacks buying-committee contact. */
export function requirePrimaryContactForWon(input: {
  amount: number;
  primaryContactId?: string | null;
  thresholdInr?: number;
}): { ok: true } | { ok: false; reason: string } {
  const threshold = input.thresholdInr ?? HIGH_VALUE_WON_CONTACT_INR;
  const amount = Math.max(0, Number(input.amount) || 0);
  if (amount < threshold) return { ok: true };
  if (String(input.primaryContactId ?? "").trim()) return { ok: true };
  return {
    ok: false,
    reason: `Deals ≥ ₹${threshold.toLocaleString("en-IN")} need a primary contact before Mark Won.`,
  };
}

export type CrmWaReminderKind = "collections" | "close_due" | "followup" | "ack" | "service";

/** Map Action Desk bucket → WA reminder kind. */
export function waKindFromDeskBucket(bucket: string): CrmWaReminderKind {
  if (bucket === "collections") return "collections";
  if (bucket === "close_due") return "close_due";
  if (bucket === "ack_breached" || bucket === "needs_ack") return "ack";
  if (bucket === "service_sla") return "service";
  return "followup";
}

/** Build wa.me URL from digits + message (India-friendly; pure helper). */
export function waMeUrl(phoneDigits: string, message: string): string {
  const digits = String(phoneDigits || "").replace(/\D/g, "");
  if (!digits) return "";
  return `https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ""}`;
}
