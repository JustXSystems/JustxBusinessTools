import { round2 } from "./logic.js";

export type TimeEntryLineSource = {
  id: string;
  entryDate: string;
  projectName: string | null;
  taskName: string | null;
  description: string | null;
  hours: number;
  rate: number;
  gstRate: number;
  userName: string | null;
};

/** Build a tax-invoice line name from a time entry (Zoho-style individual entries). */
export function timeEntryLineName(e: TimeEntryLineSource): string {
  const bits = [e.projectName?.trim(), e.taskName?.trim()].filter(Boolean);
  const head = bits.length ? bits.join(" · ") : "Professional services";
  const who = e.userName?.trim();
  return who ? `${head} (${who})` : head;
}

/** Optional line description: notes + date. */
export function timeEntryLineNotes(e: TimeEntryLineSource): string | null {
  const parts = [e.description?.trim(), e.entryDate ? `Logged ${e.entryDate}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** Map selected time entries to invoice line inputs (qty = hours). */
export function timeEntriesToInvoiceLines(entries: TimeEntryLineSource[]): Array<{
  name: string;
  qty: number;
  rate: number;
  gstRate: number;
  discountPct: number;
  unit: string;
}> {
  return entries.map((e) => {
    const notes = timeEntryLineNotes(e);
    const base = timeEntryLineName(e);
    const name = notes ? `${base} — ${notes}`.slice(0, 200) : base.slice(0, 200);
    return {
      name,
      qty: round2(Math.max(0, e.hours)),
      rate: round2(Math.max(0, e.rate)),
      gstRate: round2(Math.max(0, Math.min(100, e.gstRate))),
      discountPct: 0,
      unit: "Hrs",
    };
  });
}

/** Entries must share one customer identity to bill together. */
export function assertSameCustomer(
  entries: Array<{ customerId: string | null; customerName: string }>,
): { customerId: string | null; customerName: string } {
  if (!entries.length) throw new Error("Pick at least one time entry");
  const first = entries[0]!;
  const key = (e: { customerId: string | null; customerName: string }) =>
    (e.customerId || e.customerName.trim().toLowerCase()).toString();
  const want = key(first);
  for (const e of entries) {
    if (key(e) !== want) throw new Error("Select time entries for a single customer");
  }
  return { customerId: first.customerId, customerName: first.customerName.trim() };
}
