import { round2 } from "./logic.js";

export type BillingMilestone = {
  seq: number;
  label: string;
  /** Prefer pct when set (0–100). */
  pct: number | null;
  /** Fixed amount alternative when pct is null. */
  amount: number | null;
};

/** Normalize / validate quote or SO billing milestones. Σ pct must be ≤ 100. */
export function normalizeBillingMilestones(raw: unknown): BillingMilestone[] {
  if (!Array.isArray(raw) || !raw.length) return [];
  const out: BillingMilestone[] = [];
  let pctSum = 0;
  for (let i = 0; i < Math.min(raw.length, 24); i++) {
    const row = raw[i] as Record<string, unknown>;
    const label = String(row?.label ?? "").trim().slice(0, 120) || `Milestone ${i + 1}`;
    const pctRaw = row?.pct;
    const amountRaw = row?.amount;
    let pct: number | null = null;
    let amount: number | null = null;
    if (pctRaw != null && pctRaw !== "") {
      pct = round2(Math.max(0, Math.min(100, Number(pctRaw) || 0)));
      if (pct <= 0) pct = null;
    }
    if (pct == null && amountRaw != null && amountRaw !== "") {
      amount = round2(Math.max(0, Number(amountRaw) || 0));
      if (amount <= 0) amount = null;
    }
    if (pct == null && amount == null) continue;
    if (pct != null) pctSum = round2(pctSum + pct);
    out.push({
      seq: Number.isFinite(Number(row?.seq)) ? Math.max(1, Math.trunc(Number(row.seq))) : i + 1,
      label,
      pct,
      amount,
    });
  }
  if (pctSum > 100.01) {
    throw new Error(`Billing milestones add up to ${pctSum}% — keep the total at 100% or less`);
  }
  return out.map((m, idx) => ({ ...m, seq: idx + 1 }));
}

export function milestonesFromJson(raw: unknown): BillingMilestone[] {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return normalizeBillingMilestones(parsed);
  } catch {
    return [];
  }
}

/** Remaining progress % that can still be billed on an SO (0–100). */
export function remainingProgressCap(billedPct: number, milestones: BillingMilestone[]): number {
  const billed = Math.max(0, Math.min(100, Number(billedPct) || 0));
  const planned = milestones.reduce((s, m) => s + (m.pct ?? 0), 0);
  const ceiling = planned > 0 ? Math.min(100, planned) : 100;
  return round2(Math.max(0, ceiling - billed));
}

/** Pick a milestone by seq, or null. */
export function milestoneBySeq(milestones: BillingMilestone[], seq: number | null | undefined): BillingMilestone | null {
  if (seq == null) return null;
  return milestones.find((m) => m.seq === Number(seq)) ?? null;
}

/** Scale SO line qtys by progress pct (e.g. 25 → 0.25 of each remaining qty). */
export function scaleQtysByProgressPct<T extends { qty: number }>(lines: T[], pct: number): T[] {
  const factor = Math.max(0, Math.min(100, pct)) / 100;
  if (factor <= 0) return [];
  return lines
    .map((l) => ({ ...l, qty: round2(l.qty * factor) }))
    .filter((l) => l.qty > 0);
}
