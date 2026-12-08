/**
 * Last-write-wins on updated_at. Tie-break by SoR:
 * - SaaS: parties, quotations (HQ CRM / quote book)
 * - On-Prem: items, sales_orders, invoices, purchase_orders, boms (plant catalogue / local draft ops)
 */
export function shouldApplyRemote(opts: {
  entityType: "party" | "item" | "quotation" | "sales_order" | "invoice" | "purchase_order" | "bom";
  incomingUpdatedAt: string | Date;
  localUpdatedAt: string | Date | null | undefined;
  incomingOrigin: "saas" | "onprem";
}): boolean {
  const incomingMs = toMs(opts.incomingUpdatedAt);
  if (!Number.isFinite(incomingMs)) return false;
  if (opts.localUpdatedAt == null || opts.localUpdatedAt === "") return true;
  const localMs = toMs(opts.localUpdatedAt);
  if (!Number.isFinite(localMs)) return true;
  if (incomingMs > localMs) return true;
  if (incomingMs < localMs) return false;
  if (opts.entityType === "party" || opts.entityType === "quotation") return opts.incomingOrigin === "saas";
  return opts.incomingOrigin === "onprem";
}

function toMs(v: string | Date): number {
  if (v instanceof Date) return v.getTime();
  const t = Date.parse(String(v).replace(" ", "T"));
  return t;
}
