/**
 * Competitive CRM intelligence — explainable scores, forecast, cadences,
 * at-risk radar, quotas, approvals, playbooks. Zero I/O.
 */

import { OPEN_OPPORTUNITY_STAGES, type OpportunityStage, normalizeOppStage } from "./crm-logic.js";

export type DealHealthWeights = {
  activity: number;
  stageAge: number;
  committee: number;
  arHealth: number;
  amountFit: number;
};

export const DEFAULT_DEAL_HEALTH_WEIGHTS: DealHealthWeights = {
  activity: 25,
  stageAge: 20,
  committee: 20,
  arHealth: 15,
  amountFit: 20,
};

export function normalizeDealHealthWeights(raw?: Partial<DealHealthWeights> | null): DealHealthWeights {
  const d = DEFAULT_DEAL_HEALTH_WEIGHTS;
  const w: DealHealthWeights = {
    activity: clamp(Number(raw?.activity ?? d.activity), 0, 100),
    stageAge: clamp(Number(raw?.stageAge ?? d.stageAge), 0, 100),
    committee: clamp(Number(raw?.committee ?? d.committee), 0, 100),
    arHealth: clamp(Number(raw?.arHealth ?? d.arHealth), 0, 100),
    amountFit: clamp(Number(raw?.amountFit ?? d.amountFit), 0, 100),
  };
  const sum = w.activity + w.stageAge + w.committee + w.arHealth + w.amountFit;
  if (sum <= 0) return { ...d };
  if (sum === 100) return w;
  // Renormalize to 100 while keeping proportions.
  const scale = 100 / sum;
  return {
    activity: Math.round(w.activity * scale),
    stageAge: Math.round(w.stageAge * scale),
    committee: Math.round(w.committee * scale),
    arHealth: Math.round(w.arHealth * scale),
    amountFit: Math.round(w.amountFit * scale),
  };
}

export type DealHealthInput = {
  stage: OpportunityStage | string;
  amount: number;
  probability: number;
  daysSinceActivity: number | null;
  daysInStage: number | null;
  hasChampionOrEconomic: boolean;
  hasPrimaryContact: boolean;
  overdueArAmount: number;
  hotDealAmountInr: number;
  weights?: Partial<DealHealthWeights> | null;
};

export type DealHealthFactor = { key: string; label: string; score: number; weight: number; note: string };

export function computeDealHealthScore(input: DealHealthInput): {
  score: number;
  band: "critical" | "watch" | "healthy" | "elite";
  factors: DealHealthFactor[];
  rationale: string;
} {
  const stage = normalizeOppStage(input.stage);
  if (stage === "won") {
    return { score: 100, band: "elite", factors: [], rationale: "Won deal — convert to cash/stock path." };
  }
  if (stage === "lost") {
    return { score: 0, band: "critical", factors: [], rationale: "Closed lost — coach from lost-reason analytics." };
  }

  const w = normalizeDealHealthWeights(input.weights);
  const factors: DealHealthFactor[] = [];

  // Activity freshness (0–100)
  const dAct = input.daysSinceActivity;
  let activityScore = 55;
  let activityNote = "No recent activity logged — assume mid risk.";
  if (dAct == null) {
    activityScore = 40;
    activityNote = "No activity timestamp — log a call or WhatsApp.";
  } else if (dAct <= 2) {
    activityScore = 100;
    activityNote = "Touched in last 2 days.";
  } else if (dAct <= 7) {
    activityScore = 75;
    activityNote = "Touched this week.";
  } else if (dAct <= 14) {
    activityScore = 45;
    activityNote = "Quiet for 1–2 weeks.";
  } else {
    activityScore = 15;
    activityNote = "Stale >14 days — chase today.";
  }
  factors.push({ key: "activity", label: "Activity", score: activityScore, weight: w.activity, note: activityNote });

  // Stage age
  const dStage = input.daysInStage;
  let stageScore = 60;
  let stageNote = "Stage age unknown.";
  if (dStage == null) {
    stageScore = 55;
  } else if (dStage <= 5) {
    stageScore = 95;
    stageNote = "Fresh in stage.";
  } else if (dStage <= 14) {
    stageScore = 70;
    stageNote = "Normal stage dwell.";
  } else if (dStage <= 30) {
    stageScore = 40;
    stageNote = "Lingering in stage — advance or re-qualify.";
  } else {
    stageScore = 15;
    stageNote = "Stuck >30 days — rescue or mark lost.";
  }
  factors.push({ key: "stageAge", label: "Stage age", score: stageScore, weight: w.stageAge, note: stageNote });

  // Buying committee
  let committeeScore = 35;
  let committeeNote = "No primary contact.";
  if (input.hasChampionOrEconomic) {
    committeeScore = 100;
    committeeNote = "Champion / economic buyer present.";
  } else if (input.hasPrimaryContact) {
    committeeScore = 65;
    committeeNote = "Primary contact set — add decision role.";
  }
  factors.push({
    key: "committee",
    label: "Buying committee",
    score: committeeScore,
    weight: w.committee,
    note: committeeNote,
  });

  // AR health on account
  let arScore = 100;
  let arNote = "No overdue AR pressure.";
  if (input.overdueArAmount > 0.005) {
    arScore = input.overdueArAmount >= input.hotDealAmountInr ? 20 : 50;
    arNote =
      arScore === 20
        ? "Heavy overdue AR — collections before expansion."
        : "Some overdue AR — mention collections on next call.";
  }
  factors.push({ key: "arHealth", label: "AR health", score: arScore, weight: w.arHealth, note: arNote });

  // Amount fit vs hot threshold + probability
  const amt = Math.max(0, Number(input.amount) || 0);
  const prob = clamp(Number(input.probability) || 0, 0, 100);
  const hot = Math.max(1, Number(input.hotDealAmountInr) || 100_000);
  const amountRatio = Math.min(1, amt / hot);
  const amountScore = Math.round(40 + amountRatio * 35 + (prob / 100) * 25);
  factors.push({
    key: "amountFit",
    label: "Value & probability",
    score: clamp(amountScore, 0, 100),
    weight: w.amountFit,
    note: `₹${Math.round(amt).toLocaleString("en-IN")} at ${prob}% vs hot floor ₹${Math.round(hot).toLocaleString("en-IN")}.`,
  });

  const weightSum = factors.reduce((s, f) => s + f.weight, 0) || 1;
  const score = Math.round(factors.reduce((s, f) => s + (f.score * f.weight) / weightSum, 0));
  const band = score >= 85 ? "elite" : score >= 65 ? "healthy" : score >= 40 ? "watch" : "critical";
  const top = [...factors].sort((a, b) => a.score - b.score)[0];
  const rationale = top ? `${band.toUpperCase()} ${score}/100 — focus: ${top.note}` : `${band} ${score}/100`;
  return { score, band, factors, rationale };
}

export type ForecastDeal = {
  id: string;
  amount: number;
  probability: number;
  expectedClose: string | null | undefined;
  stage: string;
};

export function buildForecastPulse(
  deals: ReadonlyArray<ForecastDeal>,
  opts: { todayISO: string; horizonMonths: number },
): {
  months: Array<{ ym: string; label: string; weighted: number; bestCase: number; dealCount: number }>;
  totalWeighted: number;
  totalBestCase: number;
  undatedWeighted: number;
} {
  const horizon = clamp(Math.floor(opts.horizonMonths || 3), 1, 12);
  const start = parseYm(opts.todayISO.slice(0, 7));
  const months: Array<{ ym: string; label: string; weighted: number; bestCase: number; dealCount: number }> = [];
  const map = new Map<string, { weighted: number; bestCase: number; dealCount: number }>();
  for (let i = 0; i < horizon; i++) {
    const ym = addMonthsYm(start, i);
    map.set(ym, { weighted: 0, bestCase: 0, dealCount: 0 });
  }
  let undatedWeighted = 0;
  for (const d of deals) {
    const stage = normalizeOppStage(d.stage);
    if (!OPEN_OPPORTUNITY_STAGES.has(stage)) continue;
    const amt = Math.max(0, Number(d.amount) || 0);
    const prob = clamp(Number(d.probability) || 0, 0, 100) / 100;
    const weighted = amt * prob;
    const close = String(d.expectedClose ?? "").slice(0, 10);
    const ym = /^\d{4}-\d{2}-\d{2}$/.test(close) ? close.slice(0, 7) : "";
    if (!ym || !map.has(ym)) {
      undatedWeighted += weighted;
      continue;
    }
    const bucket = map.get(ym)!;
    bucket.weighted += weighted;
    bucket.bestCase += amt;
    bucket.dealCount += 1;
  }
  for (const [ym, b] of map) {
    months.push({
      ym,
      label: labelYm(ym),
      weighted: round2(b.weighted),
      bestCase: round2(b.bestCase),
      dealCount: b.dealCount,
    });
  }
  return {
    months,
    totalWeighted: round2(months.reduce((s, m) => s + m.weighted, 0)),
    totalBestCase: round2(months.reduce((s, m) => s + m.bestCase, 0)),
    undatedWeighted: round2(undatedWeighted),
  };
}

export function aggregateLostReasons(
  rows: ReadonlyArray<{ lostReason: string | null | undefined; amount?: number }>,
): Array<{ reason: string; count: number; amount: number }> {
  const map = new Map<string, { count: number; amount: number }>();
  for (const r of rows) {
    const reason = normalizeLostReason(r.lostReason);
    const cur = map.get(reason) ?? { count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += Math.max(0, Number(r.amount) || 0);
    map.set(reason, cur);
  }
  return [...map.entries()]
    .map(([reason, v]) => ({ reason, count: v.count, amount: round2(v.amount) }))
    .sort((a, b) => b.count - a.count || b.amount - a.amount);
}

export function normalizeLostReason(raw: string | null | undefined): string {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (!s) return "unspecified";
  if (s.length > 80) return s.slice(0, 80);
  return s;
}

/** Tables/columns to re-home when merging CRM accounts (party_id → keep). */
export const MERGE_REHOME_TARGETS: ReadonlyArray<{ table: string; column: string; label: string }> = [
  { table: "ims_enquiries", column: "party_id", label: "Enquiries" },
  { table: "ims_crm_opportunities", column: "party_id", label: "Opportunities" },
  { table: "ims_quotations", column: "party_id", label: "Quotations" },
  { table: "ims_tickets", column: "party_id", label: "Service tickets" },
  { table: "ims_crm_contracts", column: "party_id", label: "Contracts / AMC" },
  { table: "ims_field_tasks", column: "party_id", label: "Field tasks" },
];

export function planMergeRehome(counts: Record<string, number>): {
  steps: Array<{ table: string; label: string; count: number }>;
  total: number;
} {
  const steps = MERGE_REHOME_TARGETS.map((t) => ({
    table: t.table,
    label: t.label,
    count: Math.max(0, Number(counts[t.table] ?? 0)),
  })).filter((s) => s.count > 0);
  return { steps, total: steps.reduce((s, x) => s + x.count, 0) };
}

export type CadenceStep = {
  dayOffset: number;
  channel: "whatsapp" | "call" | "email" | "task";
  template: string;
};

export function parseCadenceSteps(raw: unknown): CadenceStep[] {
  if (!Array.isArray(raw)) return [];
  const out: CadenceStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const channel = String(o.channel ?? "whatsapp");
    if (!["whatsapp", "call", "email", "task"].includes(channel)) continue;
    const dayOffset = Math.max(0, Math.floor(Number(o.dayOffset) || 0));
    const template = String(o.template ?? "").trim().slice(0, 500);
    if (!template) continue;
    out.push({ dayOffset, channel: channel as CadenceStep["channel"], template });
  }
  return out.sort((a, b) => a.dayOffset - b.dayOffset).slice(0, 20);
}

export function nextCadenceDueAt(
  enrolledAtISO: string,
  steps: ReadonlyArray<CadenceStep>,
  stepIndex: number,
): string | null {
  const step = steps[stepIndex];
  if (!step) return null;
  const base = new Date(enrolledAtISO);
  if (Number.isNaN(base.getTime())) return null;
  base.setUTCDate(base.getUTCDate() + step.dayOffset);
  return base.toISOString();
}

export function isWithinQuietHours(
  hourLocal: number,
  quietStart: number,
  quietEnd: number,
): boolean {
  const h = ((Math.floor(hourLocal) % 24) + 24) % 24;
  const s = ((Math.floor(quietStart) % 24) + 24) % 24;
  const e = ((Math.floor(quietEnd) % 24) + 24) % 24;
  if (s === e) return false;
  if (s < e) return h >= s && h < e;
  return h >= s || h < e;
}

export type AtRiskDealSignal = {
  id: string;
  reason: string;
  severity: "high" | "medium";
};

export function detectAtRiskDeals(
  deals: ReadonlyArray<{
    id: string;
    stage: string;
    daysSinceActivity: number | null;
    daysPastClose: number | null;
    healthScore?: number | null;
  }>,
  opts: { staleDealDays: number },
): AtRiskDealSignal[] {
  const stale = clamp(Math.floor(opts.staleDealDays || 14), 3, 120);
  const out: AtRiskDealSignal[] = [];
  for (const d of deals) {
    const stage = normalizeOppStage(d.stage);
    if (!OPEN_OPPORTUNITY_STAGES.has(stage)) continue;
    if (d.daysPastClose != null && d.daysPastClose > 0) {
      out.push({ id: d.id, reason: `Close date slipped ${d.daysPastClose}d`, severity: "high" });
      continue;
    }
    if (d.daysSinceActivity != null && d.daysSinceActivity >= stale) {
      out.push({
        id: d.id,
        reason: `No activity ${d.daysSinceActivity}d (stale ≥${stale})`,
        severity: d.daysSinceActivity >= stale * 2 ? "high" : "medium",
      });
      continue;
    }
    if (d.healthScore != null && d.healthScore < 40) {
      out.push({ id: d.id, reason: `Health score ${d.healthScore}/100`, severity: "medium" });
    }
  }
  return out;
}

export function detectSilentAccounts(
  accounts: ReadonlyArray<{ partyId: string; daysSinceTouch: number | null; openPipeline: number }>,
  opts: { silentAccountDays: number },
): Array<{ partyId: string; reason: string }> {
  const silent = clamp(Math.floor(opts.silentAccountDays || 45), 7, 365);
  return accounts
    .filter((a) => a.daysSinceTouch != null && a.daysSinceTouch >= silent && a.openPipeline <= 0.005)
    .map((a) => ({
      partyId: a.partyId,
      reason: `Silent ${a.daysSinceTouch}d — no open pipeline (threshold ${silent}d)`,
    }));
}

export function quotaAttainment(input: {
  targetAmount: number;
  wonAmount: number;
  targetDeals: number;
  wonDeals: number;
}): { amountPct: number; dealsPct: number; onTrack: boolean } {
  const amountPct =
    input.targetAmount > 0 ? Math.round((Math.max(0, input.wonAmount) / input.targetAmount) * 100) : 0;
  const dealsPct =
    input.targetDeals > 0 ? Math.round((Math.max(0, input.wonDeals) / input.targetDeals) * 100) : 0;
  const onTrack = amountPct >= 80 || dealsPct >= 80;
  return { amountPct, dealsPct, onTrack };
}

export function approvalGateRequired(input: {
  discountPct: number;
  discountApprovalPct: number;
  creditExposureInr: number;
  creditApprovalInr: number;
}): { required: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (input.discountApprovalPct > 0 && input.discountPct > input.discountApprovalPct) {
    reasons.push(`Discount ${input.discountPct}% exceeds ${input.discountApprovalPct}% gate`);
  }
  if (input.creditApprovalInr > 0 && input.creditExposureInr > input.creditApprovalInr) {
    reasons.push(
      `Credit exposure ₹${Math.round(input.creditExposureInr).toLocaleString("en-IN")} exceeds ₹${Math.round(input.creditApprovalInr).toLocaleString("en-IN")}`,
    );
  }
  return { required: reasons.length > 0, reasons };
}

export type PlaybookItem = { id: string; label: string; required?: boolean };

export function playbookProgress(
  checklist: ReadonlyArray<PlaybookItem>,
  doneIds: ReadonlyArray<string>,
): { done: number; total: number; pct: number; missingRequired: string[]; complete: boolean } {
  const doneSet = new Set(doneIds.map(String));
  const total = checklist.length;
  const done = checklist.filter((c) => doneSet.has(c.id)).length;
  const missingRequired = checklist.filter((c) => c.required && !doneSet.has(c.id)).map((c) => c.label);
  const pct = total ? Math.round((done / total) * 100) : 100;
  return { done, total, pct, missingRequired, complete: missingRequired.length === 0 && done === total };
}

export function contractRenewalBucket(
  endsOn: string | null | undefined,
  todayISO: string,
  warnDays = 30,
): "expired" | "due_soon" | "active" | "none" {
  const end = String(endsOn ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return "none";
  if (end < todayISO) return "expired";
  const warn = addDaysISO(todayISO, warnDays);
  if (end <= warn) return "due_soon";
  return "active";
}

export function sourceAttributionRollup(
  rows: ReadonlyArray<{ source: string | null | undefined; count?: number; value?: number }>,
): Array<{ source: string; count: number; value: number }> {
  const map = new Map<string, { count: number; value: number }>();
  for (const r of rows) {
    const source = String(r.source ?? "").trim() || "unknown";
    const cur = map.get(source) ?? { count: 0, value: 0 };
    cur.count += Math.max(1, Number(r.count) || 1);
    cur.value += Math.max(0, Number(r.value) || 0);
    map.set(source, cur);
  }
  return [...map.entries()]
    .map(([source, v]) => ({ source, count: v.count, value: round2(v.value) }))
    .sort((a, b) => b.value - a.value || b.count - a.count);
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function parseYm(ym: string): { y: number; m: number } {
  const [ys, ms] = ym.split("-");
  return { y: Number(ys) || 1970, m: Number(ms) || 1 };
}

function addMonthsYm(start: { y: number; m: number }, add: number): string {
  const idx = start.y * 12 + (start.m - 1) + add;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}

function labelYm(ym: string): string {
  const { y, m } = parseYm(ym);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[m - 1] ?? ym} ${y}`;
}

function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
