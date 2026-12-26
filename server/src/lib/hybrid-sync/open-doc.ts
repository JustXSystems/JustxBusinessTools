import { enqueueHybridChange, type HybridDb } from "./outbox.js";
import type { HybridOpenDocPayload, HybridOp } from "./types.js";

function localOrigin(): "saas" | "onprem" {
  return process.env.JBT_DEPLOYMENT === "onprem" || process.env.ONPREM_MODE === "1" ? "onprem" : "saas";
}

/** Enqueue a draft open-doc change (no-op when hybrid_sync_outbox is absent). */
export async function enqueueOpenDocChange(
  db: HybridDb,
  opts: {
    tenantId: number;
    entityType: "quotation" | "sales_order" | "invoice" | "purchase_order" | "bom";
    entityId: string;
    op: HybridOp;
    payload: HybridOpenDocPayload | { id: string; active: false };
    rowUpdatedAt?: string | Date;
  },
): Promise<string | null> {
  return enqueueHybridChange(db, {
    ...opts,
    rowUpdatedAt: opts.rowUpdatedAt ?? new Date(),
    origin: localOrigin(),
  });
}

/** Draft BOM payload — commercial header + full line array (stock issue fields stay local). */
export function bomOpenDocPayload(doc: {
  id: string;
  docNo: string;
  status: string;
  docDate: string;
  packageId?: string | null;
  packageName?: string | null;
  capacityLabel?: string | null;
  title?: string | null;
  customerName: string;
  location?: string | null;
  projectRef?: string | null;
  quotationRef?: string | null;
  partyId?: string | null;
  marginPct: number;
  taxPct: number;
  materialsTotal: number;
  marginAmount: number;
  taxAmount: number;
  grandTotal: number;
  notes?: string | null;
  preparedBy?: string | null;
  validUntil?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  warrantyTerms?: string | null;
  scopeOfSupply?: string | null;
  exclusions?: string | null;
  paper?: unknown;
  options?: unknown;
  variables?: unknown;
  revision?: number;
  lines?: unknown;
  updatedAt?: string | null;
}): HybridOpenDocPayload {
  return {
    id: doc.id,
    status: doc.status || "draft",
    docNo: doc.docNo,
    docKind: "bom",
    customerId: doc.partyId ?? null,
    customerName: doc.customerName || "",
    customerGstin: null,
    partyId: doc.partyId ?? null,
    docDate: doc.docDate,
    dueOrDeliveryDate: doc.validUntil ?? null,
    validUntil: doc.validUntil ?? null,
    lines: doc.lines ?? [],
    notes: doc.notes ?? null,
    terms: doc.paymentTerms ?? null,
    subtotal: Number(doc.materialsTotal) || 0,
    taxTotal: Number(doc.taxAmount) || 0,
    grandTotal: Number(doc.grandTotal) || 0,
    currencyCode: "INR",
    fxRate: 1,
    preparedBy: doc.preparedBy ?? undefined,
    revision: doc.revision ?? 1,
    packageId: doc.packageId ?? null,
    packageName: doc.packageName ?? null,
    capacityLabel: doc.capacityLabel ?? null,
    title: doc.title ?? null,
    location: doc.location ?? null,
    projectRef: doc.projectRef ?? null,
    quotationRef: doc.quotationRef ?? null,
    marginPct: Number(doc.marginPct) || 0,
    taxPct: Number(doc.taxPct) || 0,
    materialsTotal: Number(doc.materialsTotal) || 0,
    marginAmount: Number(doc.marginAmount) || 0,
    taxAmount: Number(doc.taxAmount) || 0,
    paymentTerms: doc.paymentTerms ?? null,
    deliveryTerms: doc.deliveryTerms ?? null,
    warrantyTerms: doc.warrantyTerms ?? null,
    scopeOfSupply: doc.scopeOfSupply ?? null,
    exclusions: doc.exclusions ?? null,
    paper: doc.paper ?? null,
    options: doc.options ?? null,
    variables: doc.variables ?? null,
    updatedAt: doc.updatedAt ? String(doc.updatedAt) : new Date().toISOString(),
  };
}

/** Draft PO payload — supplier fields reuse customer* slots on HybridOpenDocPayload. */
export function purchaseOrderOpenDocPayload(row: {
  id: string;
  po_no: string;
  status: string;
  supplier_id: string | null;
  supplier_name: string;
  order_date: unknown;
  expected_date?: unknown;
  delivery_address?: string | null;
  payment_terms_days?: number | null;
  intra_state?: number;
  lines: unknown;
  subtotal: string | number;
  discount_total?: string | number;
  tax_total: string | number;
  cgst?: string | number;
  sgst?: string | number;
  igst?: string | number;
  grand_total: string | number;
  notes?: string | null;
  terms?: string | null;
  updated_at?: unknown;
}): HybridOpenDocPayload {
  return {
    id: row.id,
    status: row.status || "draft",
    docNo: row.po_no,
    docKind: "purchase_order",
    customerId: row.supplier_id,
    customerName: row.supplier_name,
    customerGstin: null,
    billToAddress: row.delivery_address ?? null,
    docDate: String(row.order_date).slice(0, 10),
    dueOrDeliveryDate: row.expected_date ? String(row.expected_date).slice(0, 10) : null,
    lines: row.lines,
    notes: row.notes ?? null,
    terms: row.terms ?? null,
    subtotal: Number(row.subtotal) || 0,
    discountTotal: Number(row.discount_total) || 0,
    taxTotal: Number(row.tax_total) || 0,
    cgst: Number(row.cgst) || 0,
    sgst: Number(row.sgst) || 0,
    igst: Number(row.igst) || 0,
    grandTotal: Number(row.grand_total) || 0,
    currencyCode: "INR",
    fxRate: 1,
    paymentTermsDays: row.payment_terms_days ?? null,
    intraState: row.intra_state == null ? undefined : Boolean(row.intra_state),
    updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
  };
}

export function salesOrderOpenDocPayload(row: {
  id: string;
  so_no: string;
  status: string;
  customer_id: string | null;
  customer_name: string;
  customer_gstin: string | null;
  customer_email?: string | null;
  customer_mobile?: string | null;
  bill_to_address?: string | null;
  ship_to_address?: string | null;
  customer_po_ref?: string | null;
  order_date: unknown;
  delivery_date?: unknown;
  currency_code?: string | null;
  fx_rate?: string | number | null;
  lines: unknown;
  subtotal: string | number;
  tax_total: string | number;
  grand_total: string | number;
  notes?: string | null;
  terms?: string | null;
  updated_at?: unknown;
}): HybridOpenDocPayload {
  return {
    id: row.id,
    status: row.status || "draft",
    docNo: row.so_no,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerGstin: row.customer_gstin,
    customerEmail: row.customer_email ?? null,
    customerMobile: row.customer_mobile ?? null,
    billToAddress: row.bill_to_address ?? null,
    shipToAddress: row.ship_to_address ?? null,
    customerPoRef: row.customer_po_ref ?? null,
    docDate: String(row.order_date).slice(0, 10),
    dueOrDeliveryDate: row.delivery_date ? String(row.delivery_date).slice(0, 10) : null,
    lines: row.lines,
    notes: row.notes ?? null,
    terms: row.terms ?? null,
    subtotal: Number(row.subtotal) || 0,
    taxTotal: Number(row.tax_total) || 0,
    grandTotal: Number(row.grand_total) || 0,
    currencyCode: row.currency_code || "INR",
    fxRate: row.fx_rate == null ? 1 : Number(row.fx_rate),
    updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
  };
}

export function invoiceOpenDocPayload(row: {
  id: string;
  invoice_no: string;
  status: string;
  doc_kind?: string | null;
  customer_id: string | null;
  customer_name: string;
  customer_gstin: string | null;
  customer_address?: string | null;
  customer_mobile?: string | null;
  place_of_supply?: string | null;
  invoice_date: unknown;
  due_date?: unknown;
  lines: unknown;
  subtotal: string | number;
  discount_total?: string | number;
  tax_total: string | number;
  cgst?: string | number;
  sgst?: string | number;
  igst?: string | number;
  round_off?: string | number;
  grand_total: string | number;
  currency_code?: string | null;
  fx_rate?: string | number | null;
  notes?: string | null;
  terms?: string | null;
  updated_at?: unknown;
}): HybridOpenDocPayload {
  return {
    id: row.id,
    status: row.status || "draft",
    docNo: row.invoice_no,
    docKind: row.doc_kind || "tax_invoice",
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerGstin: row.customer_gstin,
    customerAddress: row.customer_address ?? null,
    customerMobile: row.customer_mobile ?? null,
    placeOfSupply: row.place_of_supply ?? null,
    docDate: String(row.invoice_date).slice(0, 10),
    dueOrDeliveryDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
    lines: row.lines,
    notes: row.notes ?? null,
    terms: row.terms ?? null,
    subtotal: Number(row.subtotal) || 0,
    discountTotal: Number(row.discount_total) || 0,
    taxTotal: Number(row.tax_total) || 0,
    cgst: Number(row.cgst) || 0,
    sgst: Number(row.sgst) || 0,
    igst: Number(row.igst) || 0,
    roundOff: Number(row.round_off) || 0,
    grandTotal: Number(row.grand_total) || 0,
    currencyCode: row.currency_code || "INR",
    fxRate: row.fx_rate == null ? 1 : Number(row.fx_rate),
    updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
  };
}

export function quotationOpenDocPayload(mapped: {
  id: string;
  quoteNo: string;
  status: string;
  revision?: number;
  category?: string;
  engagement?: string;
  date: string;
  validTill?: string;
  followUpDate?: string;
  partyId?: string;
  customer: {
    name: string;
    company?: string;
    city?: string;
    state?: string;
    country?: string;
    gstin?: string;
    phone?: string;
    email?: string;
    address?: string;
  };
  items: unknown;
  extraCharge?: unknown;
  gstOverride?: unknown;
  showGstColumns?: boolean;
  showGstNote?: boolean;
  showDiscountColumns?: boolean;
  gstNote?: string;
  buybackLabel?: string;
  notes?: string;
  companySnapshot?: unknown;
  history?: unknown;
  preparedBy?: string;
  preparedByPhone?: string;
  preparedByEmail?: string;
  approvalToken?: string;
  totals: {
    subtotal: number;
    discountTotal: number;
    taxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalGst: number;
    oldBuybackLess: number;
    roundOff: number;
    grand: number;
  };
  updatedAt?: string;
}): HybridOpenDocPayload {
  return {
    id: mapped.id,
    status: mapped.status || "draft",
    docNo: mapped.quoteNo,
    revision: mapped.revision ?? 1,
    category: mapped.category,
    engagement: mapped.engagement,
    customerId: mapped.partyId ?? null,
    partyId: mapped.partyId ?? null,
    customerName: mapped.customer.name,
    customerCompany: mapped.customer.company ?? null,
    customerCity: mapped.customer.city ?? null,
    customerState: mapped.customer.state ?? null,
    customerCountry: mapped.customer.country ?? null,
    customerGstin: mapped.customer.gstin ?? null,
    customerMobile: mapped.customer.phone ?? null,
    customerEmail: mapped.customer.email ?? null,
    customerAddress: mapped.customer.address ?? null,
    docDate: mapped.date,
    validUntil: mapped.validTill || null,
    followUpDate: mapped.followUpDate || null,
    lines: mapped.items,
    extraCharge: mapped.extraCharge,
    gstOverride: mapped.gstOverride,
    display: {
      showGstColumns: mapped.showGstColumns,
      showGstNote: mapped.showGstNote,
      showDiscountColumns: mapped.showDiscountColumns,
      gstNote: mapped.gstNote,
      buybackLabel: mapped.buybackLabel,
    },
    companySnapshot: mapped.companySnapshot,
    history: mapped.history,
    notes: mapped.notes ?? null,
    subtotal: mapped.totals.subtotal,
    discountTotal: mapped.totals.discountTotal,
    taxable: mapped.totals.taxable,
    cgst: mapped.totals.cgst,
    sgst: mapped.totals.sgst,
    igst: mapped.totals.igst,
    totalGst: mapped.totals.totalGst,
    buybackLess: mapped.totals.oldBuybackLess,
    roundOff: mapped.totals.roundOff,
    grandTotal: mapped.totals.grand,
    preparedBy: mapped.preparedBy,
    preparedByPhone: mapped.preparedByPhone ?? null,
    preparedByEmail: mapped.preparedByEmail ?? null,
    approvalToken: mapped.approvalToken ?? null,
    updatedAt: mapped.updatedAt || new Date().toISOString(),
  };
}
