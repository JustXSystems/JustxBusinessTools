export type HybridEntityType =
  | "party"
  | "item"
  | "quotation"
  | "sales_order"
  | "invoice"
  | "purchase_order"
  | "bom";
export type HybridOp = "upsert" | "soft_delete";
export type HybridOrigin = "saas" | "onprem";
export type HybridOutboxStatus = "pending" | "sent" | "acked" | "failed" | "dead";

/** Plural keys stored on hybrid_sync_link.entities_json. */
export type HybridEntityGroup =
  | "parties"
  | "items"
  | "quotations"
  | "sales_orders"
  | "invoices"
  | "purchase_orders"
  | "boms";

export function hybridEntityGroup(entityType: HybridEntityType): HybridEntityGroup {
  switch (entityType) {
    case "party":
      return "parties";
    case "item":
      return "items";
    case "quotation":
      return "quotations";
    case "sales_order":
      return "sales_orders";
    case "invoice":
      return "invoices";
    case "purchase_order":
      return "purchase_orders";
    case "bom":
      return "boms";
  }
}

export type HybridPartyPayload = {
  id: string;
  kind: string;
  name: string;
  code?: string | null;
  company: string | null;
  contactPerson: string | null;
  mobile: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  paymentTermsDays: number | null;
  creditLimit: number | null;
  openingBalance: number;
  tags: string[];
  notes: string | null;
  active: boolean;
  updatedAt: string;
};

/** Item master only — never includes stock quantities. */
export type HybridItemPayload = {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  category: string | null;
  brand: string | null;
  unit: string;
  hsn: string | null;
  gstRate: number;
  purchasePrice: number;
  sellingPrice: number;
  mrp: number | null;
  minStock: number;
  maxStock: number | null;
  reorderQty: number | null;
  location: string | null;
  notes: string | null;
  active: boolean;
  trackSerials: boolean;
  updatedAt: string;
};

/** Open commercial drafts only — issued/confirmed/cancelled docs stay local SoR. */
export type HybridOpenDocPayload = {
  id: string;
  /** Must be a draft-class status on apply. */
  status: string;
  docNo: string;
  customerId: string | null;
  customerName: string;
  customerGstin: string | null;
  customerEmail?: string | null;
  customerMobile?: string | null;
  customerAddress?: string | null;
  customerCompany?: string | null;
  customerCity?: string | null;
  customerState?: string | null;
  customerCountry?: string | null;
  placeOfSupply?: string | null;
  billToAddress?: string | null;
  shipToAddress?: string | null;
  customerPoRef?: string | null;
  docDate: string;
  dueOrDeliveryDate?: string | null;
  lines: unknown;
  /** Quotation-specific JSON blobs. */
  extraCharge?: unknown;
  gstOverride?: unknown;
  display?: unknown;
  companySnapshot?: unknown;
  history?: unknown;
  notes?: string | null;
  terms?: string | null;
  subtotal: number;
  discountTotal?: number;
  taxable?: number;
  taxTotal?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
  totalGst?: number;
  buybackLess?: number;
  roundOff?: number;
  grandTotal: number;
  currencyCode?: string;
  fxRate?: number;
  docKind?: string;
  category?: string;
  engagement?: string;
  preparedBy?: string;
  preparedByPhone?: string | null;
  preparedByEmail?: string | null;
  approvalToken?: string | null;
  revision?: number;
  validUntil?: string | null;
  followUpDate?: string | null;
  partyId?: string | null;
  /** Purchase order draft extras (supplier mapped onto customer*). */
  paymentTermsDays?: number | null;
  intraState?: boolean;
  /** BOM draft extras (lines carry full BOM line shape). */
  packageId?: string | null;
  packageName?: string | null;
  capacityLabel?: string | null;
  title?: string | null;
  location?: string | null;
  projectRef?: string | null;
  quotationRef?: string | null;
  marginPct?: number;
  taxPct?: number;
  materialsTotal?: number;
  marginAmount?: number;
  taxAmount?: number;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  warrantyTerms?: string | null;
  scopeOfSupply?: string | null;
  exclusions?: string | null;
  paper?: unknown;
  options?: unknown;
  variables?: unknown;
  updatedAt: string;
};

export type HybridChangeEnvelope = {
  entityType: HybridEntityType;
  entityId: string;
  op: HybridOp;
  origin: HybridOrigin;
  rowUpdatedAt: string;
  payload: HybridPartyPayload | HybridItemPayload | HybridOpenDocPayload | { id: string; active: false };
};

export type HybridApplyDecision = "applied" | "skipped_stale" | "skipped_duplicate" | "failed" | "skipped_not_draft";
