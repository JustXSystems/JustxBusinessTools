import type { ImsInvoice } from "./finance";

const PUSHABLE = new Set(["yet_to_push", "failed", null, undefined, ""]);

/** Invoices that can be sent to the IRP via batch push. */
export function filterPushableEInvoiceIds(invoices: ReadonlyArray<Pick<ImsInvoice, "id" | "status" | "irn" | "customerGstin" | "einvStatus" | "docKind">>): string[] {
  return invoices
    .filter((inv) => {
      if (inv.status !== "issued") return false;
      if (inv.irn) return false;
      if (!String(inv.customerGstin ?? "").trim()) return false;
      const kind = inv.docKind || "tax_invoice";
      if (kind !== "tax_invoice" && kind !== "credit_note" && kind !== "debit_note") return false;
      return PUSHABLE.has(inv.einvStatus as string | null | undefined);
    })
    .map((inv) => inv.id);
}
