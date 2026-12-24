/**
 * Whether quotation preview / PDF should print GSTIN.
 * Missing / undefined keeps the historical default (show).
 */
export function normalizeShowGstinOnQuotation(raw: unknown): boolean {
  if (raw === false || raw === 0 || raw === "0") return false;
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "false" || s === "off" || s === "hide" || s === "no") return false;
  return true;
}
