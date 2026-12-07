export type HybridEntityType = "party" | "item";
export type HybridOp = "upsert" | "soft_delete";
export type HybridOrigin = "saas" | "onprem";
export type HybridOutboxStatus = "pending" | "sent" | "acked" | "failed" | "dead";

export type HybridPartyPayload = {
  id: string;
  kind: string;
  name: string;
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

export type HybridChangeEnvelope = {
  entityType: HybridEntityType;
  entityId: string;
  op: HybridOp;
  origin: HybridOrigin;
  rowUpdatedAt: string;
  payload: HybridPartyPayload | HybridItemPayload | { id: string; active: false };
};

export type HybridApplyDecision = "applied" | "skipped_stale" | "skipped_duplicate" | "failed";
