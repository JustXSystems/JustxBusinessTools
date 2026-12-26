/**
 * Typed client for the Inventory Management System API (`/api/ims/*`). Area clients
 * (`purchase.ts`, `finance.ts`…) build on the request helpers exported here.
 */
import { apiUrl } from "@/lib/api-base";
import type { BomQuotationStatus } from "./bom-quotation-status";
import type { DocRequiredFieldMap } from "./doc-required-fields";
import type { ImsModuleConfigs } from "./module-configs";

export class ImsApiError extends Error {
  status: number;
  code?: string;
  details?: string[];
  /** Raw JSON body from failed responses (e.g. BOM confirm gates). */
  data?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, details?: string[], data?: Record<string, unknown>) {
    super(message);
    this.name = "ImsApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.data = data;
  }

  get schemaPending(): boolean {
    return this.code === "IMS_SCHEMA_PENDING";
  }

  /** IMS isn't Live for the caller's org yet (Admin → Tools → Inventory Management System). */
  get notEnabled(): boolean {
    return this.code === "IMS_NOT_ENABLED";
  }

  get insufficientStock(): boolean {
    return this.code === "IMS_INSUFFICIENT_STOCK";
  }
}

export async function imsApi<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const res = await fetch(apiUrl(`/api/ims${path}`), {
    method,
    credentials: "include",
    cache: "no-store",
    signal: init?.signal,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-cache" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const details = Array.isArray(data.details) ? (data.details as string[]) : undefined;
    const message = details?.length ? details.join(" · ") : typeof data.error === "string" ? data.error : `Request failed (${res.status})`;
    throw new ImsApiError(res.status, message, typeof data.code === "string" ? data.code : undefined, details, data);
  }
  return data as T;
}

export const errorText = (err: unknown): string => {
  if (err instanceof Error) return err.message || "Something went wrong";
  if (typeof err === "string" && err.trim()) return err;
  return "Something went wrong";
};

export type QueryValue = string | number | boolean | null | undefined;
export const qs = (params: Record<string, QueryValue>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
export const get = <T>(path: string, params?: Record<string, QueryValue>) => imsApi<T>(`${path}${params ? qs(params) : ""}`);
export const post = <T>(path: string, body?: unknown) => imsApi<T>(path, { method: "POST", body: body ?? {} });
export const put = <T>(path: string, body: unknown) => imsApi<T>(path, { method: "PUT", body });
export const patch = <T>(path: string, body: unknown) => imsApi<T>(path, { method: "PATCH", body });
export const del = <T = void>(path: string) => imsApi<T>(path, { method: "DELETE" });

/* ---------- Shared vocabulary (mirrors server/src/ims/logic.ts) ---------- */

export type ImsRole = "owner" | "manager" | "incharge" | "staff" | "accountant" | "auditor" | "field" | "viewer";
export type ImsPermission =
  | "stockIn"
  | "stockOut"
  | "damage"
  | "stockCheck"
  | "items"
  | "suppliers"
  | "po"
  | "approvals"
  | "enquiries"
  | "quotations"
  | "sales"
  | "bom"
  | "bomPackages"
  | "receivables"
  | "payables"
  | "closing"
  | "field"
  | "reports"
  | "integrations"
  | "audit"
  | "settings"
  | "crmAccounts"
  | "crmOpportunities"
  | "crmService"
  | "crmAutomation";
export type PermissionMatrix = Record<Exclude<ImsRole, "owner">, Record<ImsPermission, boolean>>;

export type Period = "today" | "yesterday" | "7d" | "30d" | "mtd" | "lastmonth" | "qtd" | "fytd" | "custom";
export type DateRange = { from: string; to: string };

export type StockStatus = "GOOD" | "LOW" | "OUT_OF_STOCK" | "OVERSTOCK";
export type MovementType = "OPENING" | "IN" | "OUT" | "DAMAGE" | "ADJUSTMENT" | "RETURN_IN" | "RETURN_OUT" | "WRITE_OFF";
/** Aging bucket key derived from Settings → aging breaks (e.g. `0-15`, `90+`). */
export type AgingKey = string;

export type Taxonomy = {
  categories: Array<{ name: string; hsn?: string | null; gstRate?: number | null }>;
  brands: string[];
  units: string[];
  locations: string[];
  damageReasons: string[];
  adjustmentReasons: string[];
  returnReasons: string[];
  holdReasons: string[];
  expenseCategories: string[];
};

export type ReminderRuleKey = "3b" | "due" | "7d" | "15d" | "30d" | "60d" | "90d";
export type ReminderTemplate = { key: string; label: string; channel: "whatsapp" | "sms" | "email"; subject?: string; body: string };
export type ReminderSettings = {
  autoEnabled: boolean;
  rules: Record<ReminderRuleKey, boolean>;
  /** Day delta vs due date for each rule (`due` is always 0). */
  offsets?: Record<ReminderRuleKey, number>;
  channels: Array<"whatsapp" | "sms" | "email">;
  templates: ReminderTemplate[];
};

export type ArPriorityThresholds = { critical: number; high: number; medium: number };

/** Bank statement matching knobs (mirrors server `BankMatchSettings`). */
export type BankMatchSettings = { windowDays: number; autoScore: number; amountTolerance: number };

/** Audit rule thresholds (tenant ops prefs; statutory GST stays in code). */
export type AuditRuleSettings = {
  overdueArDays: number;
  overdueApDays: number;
  largeAdjustment: number;
  largeWriteOff: number;
  gstTolerance: number;
  unreconciledDays: number;
  b2cLargeLimit: number;
};

/** ₹ cut-offs that lift an audit finding to high / critical severity. */
export type AuditSeverityAmount = { critical: number; high: number };

export type BomPaperTemplateId =
  | "proposal"
  | "executive"
  | "technical"
  | "field"
  | "share"
  | "aether"
  | "classic"
  | "tiered"
  | "epc"
  | "aurora"
  | "ledger"
  | "atelier"
  | "prism"
  | "orbit"
  | "forge"
  | "nova"
  | "folio";

export type BomIndustryPackId =
  | "general"
  | "epc"
  | "solar"
  | "manufacturing"
  | "services"
  | "procurement";

export type BomPaperTone = "neutral" | "bold" | "editorial";
export type BomPaperDensity = "compact" | "comfort";
export type BomScheduleColumnId =
  | "index"
  | "item"
  | "sku"
  | "hsn"
  | "make"
  | "kind"
  | "qty"
  | "unit"
  | "rate"
  | "amount"
  | "remarks";

export type DunningTone = "friendly" | "firm" | "final";
export type DunningLevel = { key: string; label: string; minDaysOverdue: number; tone: DunningTone };

export type QuoteNumberingMode = "v1_category" | "ims_fy";
/** Wire/DTO shape for quoteSettings.taxonomy (normalize before typed use). */
export type ImsQuoteTaxonomy = {
  categories: Array<{ key: string; label: string; code: string; enabled: boolean }>;
  engagements: Array<{ key: string; label: string; code: string; enabled: boolean }>;
  byCategory: Record<string, string[]>;
  labelOverrides?: Record<string, Record<string, string>>;
};
export type ImsQuoteSettings = {
  quotePrefix: string;
  numberingMode: QuoteNumberingMode;
  /** Insert client code/name into quotation numbers. */
  includeClientInQuoteNo?: boolean;
  clientQuoteNoSource?: "code" | "name";
  documentFontFamily?: string;
  documentFontSize?: number;
  documentFontWeight?: number;
  defaultValidityDays: number;
  tagline: string;
  landline: string;
  website: string;
  place: string;
  salesEmail: string;
  managerEmail: string;
  defaultShowGstColumns: boolean;
  defaultShowGstNote: boolean;
  defaultShowDiscountColumns: boolean;
  defaultGstNote: string;
  defaultBuybackLabel: string;
  termsByEngagement: Record<string, string>;
  defaultEmailTemplateId: string;
  autoFollowUpDays?: number;
  /** Shared Category + For taxonomy (Quotations, Enquiries, CRM Service). */
  taxonomy?: ImsQuoteTaxonomy;
};

export type ImsEnquirySettings = {
  enquiryPrefix: string;
  ackSlaMinutes: number;
  followupSlaHours: number;
  autoAckOnIngest: boolean;
  autoAckOnManualCreate: boolean;
  autoAckChannel: "email" | "whatsapp" | "both";
  allowPublicWebhook: boolean;
  roundRobinEnabled: boolean;
  roundRobinUserIds: number[];
  lastAssignedUserId: number | null;
  defaultOwnerUserId: number | null;
  captureToken: string;
  defaultSource:
    | "website"
    | "phone"
    | "whatsapp"
    | "social_media"
    | "campaign"
    | "email"
    | "walk_in"
    | "referral"
    | "marketplace"
    | "partner"
    | "other";
  defaultPriority: "low" | "medium" | "high" | "urgent";
  defaultCategory: "solar" | "ups" | "battery" | "inverter" | "other";
  defaultEngagement: "epc" | "amc" | "srv" | "setup" | "sale" | "pm" | "stin" | "gsr" | "misc";
  enabledSources: Array<
    | "website"
    | "phone"
    | "whatsapp"
    | "social_media"
    | "campaign"
    | "email"
    | "walk_in"
    | "referral"
    | "marketplace"
    | "partner"
    | "other"
  >;
  parentAckedSources: Array<
    | "website"
    | "phone"
    | "whatsapp"
    | "social_media"
    | "campaign"
    | "email"
    | "walk_in"
    | "referral"
    | "marketplace"
    | "partner"
    | "other"
  >;
  requireQuotationToClose: boolean;
  requireLostReason: boolean;
  autoCloseOnQuotation: boolean;
  enableSiteVisits: boolean;
  autoSyncSiteVisitToFieldTrack: boolean;
  dedupeWindowDays: number;
  hotScoreThreshold: number;
  warmScoreThreshold: number;
  highValueThreshold: number;
  midValueThreshold: number;
  ackEmailSubject: string;
  ackEmailBody: string;
  ackWhatsappBody: string;
  lostReasons: string[];
  customTags: string[];
};

export type ImsSettings = {
  businessName: string;
  /** Explicit Multi-GSTIN / branch series code (2–8 alnum) for document numbers. */
  seriesCode: string | null;
  businessType: string;
  gstin: string | null;
  /** ISO-4217 base currency (default INR). Foreign-currency documents lock an FX rate against it. */
  baseCurrency: string;
  state: string | null;
  stateCode: string | null;
  address: string | null;
  phone: string | null;
  bankUpi: string | null;
  bankAccountName: string | null;
  bankAccountNo: string | null;
  bankIfsc: string | null;
  bankName: string | null;
  msmeRegistered: boolean;
  msmeUdyam: string | null;
  email: string | null;
  fiscalYearStart: number;
  poPrefix: string;
  invoicePrefix: string;
  cnPrefix: string;
  dnPrefix: string;
  proformaPrefix: string;
  retainerPrefix: string;
  soPrefix: string;
  soDcPrefix: string;
  billPrefix: string;
  payrunPrefix: string;
  returnPrefix: string;
  checkPrefix: string;
  ticketPrefix: string;
  bomPrefix: string;
  bomDcPrefix: string;
  bomDcReturnPrefix: string;
  /** Default BOM document purpose for live preview + print/PDF. */
  bomPaperTemplate: BomPaperTemplateId;
  bomIndustryPack: BomIndustryPackId;
  bomPaperTone: BomPaperTone;
  bomPaperDensity: BomPaperDensity;
  /** Tax invoice DocumentPaper density (Classic template). */
  invoicePaperDensity?: BomPaperDensity;
  bomHideMargin: boolean;
  /** When true, confirming a BOM requires Approvals permission (owners always can). */
  bomConfirmNeedsApproval?: boolean;
  bomRequireQuotationRef?: boolean;
  /** Quotation V1 statuses offered as BOM quotation-reference suggestions. Never empty. */
  bomQuotationStatuses?: BomQuotationStatus[];
  /** Configurable required fields enforced at the final step of each IMS document. */
  docRequiredFields?: DocRequiredFieldMap;
  /** IMS Quotation settings (V1 parity). */
  quoteSettings?: ImsQuoteSettings;
  /** IMS Enquiry settings (SLA, auto-ack templates, round-robin assignment, webhook capture token). */
  enquirySettings?: ImsEnquirySettings;
  /** Per-module operational configurations (Inventory, Purchasing, Sales, BOM, Closing, Field, Helpdesk). */
  moduleConfigs?: ImsModuleConfigs;
  /** Null/omitted = industry-pack column defaults. */
  bomScheduleColumns?: BomScheduleColumnId[] | null;
  poApprovalLimit: number;
  invoiceApprovalLimit: number;
  /** Multi-level dunning letter sequence (L1 → L3 by days overdue). */
  dunningSequences: DunningLevel[];
  draftPoPurgeDays: number;
  paymentTermsDays: number;
  defaultGstRate: number;
  allowNegativeStock: boolean;
  /** Max invoices in a Sales print-pack batch. */
  printPackMax: number;
  /** Max attachment upload size in bytes. */
  attachmentMaxBytes: number;
  /** Four ascending day caps for AR/stock aging; fifth bucket is open-ended. */
  agingBreaks: number[];
  arPriority: ArPriorityThresholds;
  /** Payables “due soon” window (days). */
  apDueSoonDays: number;
  /** Quick-pick payment term chips (days) on invoices. */
  paymentTermPresets: number[];
  /** New invoices start with “round total to nearest rupee”. */
  defaultRoundToRupee: boolean;
  /** Default retention % on new invoices. */
  defaultRetentionPct: number;
  /** GST rates offered in line / item / settings pick-lists. */
  gstRateOptions: number[];
  /** Enabled payment methods (subset of cash, upi, card, bank, cheque). */
  payMethods: string[];
  defaultPayMethod: string;
  /** Counter (POS) methods — subset of cash, upi, card. */
  posPayMethods: string[];
  posRoundToRupee: boolean;
  defaultInstallmentCount: number;
  installmentEveryMonths: number;
  /** Ceiling on installments per plan (1–60). */
  maxInstallments: number;
  /** Reorder target = this × min stock when an item has no max / reorder qty (1–20, default 2). */
  reorderFallbackFactor: number;
  bankMatchDefaults: BankMatchSettings;
  auditRules: AuditRuleSettings;
  auditSeverityAmount: AuditSeverityAmount;
  /** Firm-tone dunning letters say “within the next N days” (1–90, default 7). */
  dunningFirmPayWithinDays: number;
  /** ISO currency suggestions on the Business tab and invoice / bill editors. */
  commonCurrencies: string[];
  exciseEnabled: boolean;
  /** Excise applies (enabled, or a liquor / bar business type). */
  exciseActive: boolean;
  permissions: PermissionMatrix;
  taxonomy: Taxonomy;
  reminders: ReminderSettings;
  terms: string | null;
};

export type ImsSourceRef = { id: string; label: string; icon: string; href: string; description: string; kind: "documents" | "catalog" };

export type ImsBrand = {
  name: string;
  logoUrl: string | null;
  logoLargeUrl?: string | null;
  letterheadLogoMode?: "mark" | "large";
  /** Business Profile document accent (`#rrggbb`) for printable papers. */
  accent?: string | null;
  gstin: string | null;
  state: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
};

/* ---------- Workspace ---------- */

export type ImsModuleKey =
  | "dashboard"
  | "items"
  | "stock"
  | "stockin"
  | "stockout"
  | "checks"
  | "lowstock"
  | "returns"
  | "history"
  | "scanner"
  | "parties"
  | "purchase"
  | "approvals"
  | "crmActionDesk"
  | "accounts"
  | "contacts"
  | "enquiries"
  | "opportunities"
  | "quotations"
  | "customer360"
  | "crmService"
  | "crmAutomation"
  | "crmRevenueCommand"
  | "salesOrders"
  | "sales"
  | "bom"
  | "bomPackages"
  | "bomRateCards"
  | "bomCompare"
  | "bomDc"
  | "receivables"
  | "payables"
  | "ledger"
  | "closing"
  | "field"
  | "reports"
  | "gst"
  | "excise"
  | "audit"
  | "integrations"
  | "connect"
  | "helpdesk"
  | "settings"
  | "more";

export type ImsSession = {
  host: string;
  tenantId: number;
  actor: { userId: number | null; name: string | null; email: string | null; platformRole: string };
  access: { role: ImsRole; roleLabel: string; perms: ImsPermission[] };
  /** Admin ceiling for left-nav modules. `null` / omitted = all modules allowed for this profile. */
  enabledModules?: ImsModuleKey[] | null;
  settings: ImsSettings;
  brand: ImsBrand | null;
  sources: ImsSourceRef[];
  catalogs: ImsSourceRef[];
  today: string;
};

export type ImsNotification = { id: string; tone: "coral" | "amber" | "blue" | "emerald"; title: string; body: string; module: ImsModuleKey; open?: string; at: string | null };

export type ImsDashboard = {
  today: string;
  range: DateRange;
  kpis: {
    totalItems: number;
    stockValue: number;
    retailValue: number;
    lowStock: number;
    outOfStock: number;
    overStock: number;
    goodStock: number;
    damagedUnits: number;
    stockIn: number;
    stockOut: number;
    damaged: number;
    salesValue: number;
    todayIn: number;
    todayOut: number;
    todayEntries: number;
    salesMtd: number;
    receivable: number;
    overdue: number;
    overdueCount: number;
    payable: number;
    pendingApprovals: number;
  };
  pending: { po: number; bills: number; checks: number; dcs?: number };
  aging: Array<{ key: AgingKey; label: string; color: string; items: number; value: number }>;
  categories: Array<{ category: string; items: number; units: number; value: number }>;
  series: Array<{ date: string; in: number; out: number }>;
  topMovers: Array<{ itemId: string; name: string; qty: number; value: number }>;
  recent: Array<{ id: string; itemId: string; itemName: string; type: MovementType; qty: number; after: number; refType: string | null; refNo: string | null; partyName: string | null; actorName: string | null; createdAt: string | null }>;
  notifications: ImsNotification[];
};

export type ImsEvent = { id: number; actorName: string | null; type: string; entityType: string | null; entityId: string | null; summary: string; createdAt: string | null };

export type ImsSearchResult = {
  kind: "item" | "party" | "enquiry" | "quotation" | "invoice" | "po" | "bill" | "bom" | "bom_package" | "bom_dc" | "bom_dc_return" | "opportunity" | "contact";
  id: string;
  title: string;
  sub: string;
  module: ImsModuleKey;
  /** Bare entity id, or a prefixed intent (`return:<id>`, `new-return:<dcId>`). */
  open: string;
};

/* ---------- Settings & team ---------- */

export type ImsMember = {
  userId: number;
  name: string | null;
  email: string | null;
  platformRole: string;
  imsRole: ImsRole;
  phone: string | null;
  isAccountManager: boolean;
  active: boolean;
  locked: boolean;
};

export type ImsSettingsMeta = {
  settings: ImsSettings;
  businessTypes: ReadonlyArray<{ key: string; label: string }>;
  permissionKeys: ReadonlyArray<{ key: ImsPermission; label: string }>;
  roles: ImsRole[];
  defaults: PermissionMatrix;
};

/* ---------- Inventory ---------- */

export type ImsItem = {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  category: string | null;
  brand: string | null;
  unit: string;
  hsn: string | null;
  gstRate: number;
  supplierId: string | null;
  supplierName: string | null;
  purchasePrice: number;
  sellingPrice: number;
  mrp: number | null;
  currentStock: number;
  damagedStock: number;
  reservedStock?: number;
  availableStock?: number;
  onOrderStock?: number;
  minStock: number;
  maxStock: number | null;
  reorderQty: number | null;
  suggestedReorder: number;
  location: string | null;
  volumeMl: number | null;
  exciseCategory: string | null;
  notes: string | null;
  active: boolean;
  trackSerials?: boolean;
  serialCount?: number;
  serialMismatch?: boolean;
  status: StockStatus;
  stockValue: number;
  damagedValue?: number;
  idleDays: number;
  agingBucket: AgingKey;
  movement30d: number;
  lastMovementAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type ItemInput = {
  name: string;
  sku?: string | null;
  barcode?: string | null;
  category?: string | null;
  brand?: string | null;
  unit?: string;
  hsn?: string | null;
  gstRate?: number;
  supplierId?: string | null;
  purchasePrice?: number;
  sellingPrice?: number;
  mrp?: number | null;
  minStock?: number;
  maxStock?: number | null;
  reorderQty?: number | null;
  location?: string | null;
  volumeMl?: number | null;
  exciseCategory?: string | null;
  notes?: string | null;
  active?: boolean;
  trackSerials?: boolean;
};

export type SerialStatus = "in_stock" | "out" | "damaged" | "returned";

export type ImsItemSerial = {
  id: string;
  serialNo: string;
  status: SerialStatus;
  purchasePrice: number | null;
  notes: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type SerialCounts = { inStock: number; out: number; damaged: number; returned: number };

export type ItemList = {
  items: ImsItem[];
  facets: { categories: string[]; brands: string[]; units: string[] };
  summary: { count: number; value: number; units: number; low: number; out: number; over: number; damaged: number };
};

export type ImsMovement = {
  id: string;
  itemId: string;
  itemName: string;
  sku: string | null;
  unit: string | null;
  category: string | null;
  type: MovementType;
  qty: number;
  delta: number;
  before: number;
  after: number;
  unitCost: number | null;
  unitPrice: number | null;
  value: number;
  refType: string;
  refId: string | null;
  refNo: string | null;
  partyId: string | null;
  partyName: string | null;
  reason: string | null;
  refundStatus: string | null;
  exciseDuty: number | null;
  notes: string | null;
  date: string;
  actorName: string | null;
  createdAt: string | null;
};

export type PostedMovement = { id: string; itemId: string; itemName: string; type: MovementType; qty: number; delta: number; before: number; after: number; value: number };

export type MovementInput = {
  type: MovementType;
  lines: Array<{ itemId: string; qty: number; unitCost?: number | null; unitPrice?: number | null; exciseDuty?: number | null; notes?: string | null; serials?: string[] }>;
  partyId?: string | null;
  partyName?: string | null;
  refNo?: string | null;
  reason?: string | null;
  refundStatus?: string | null;
  notes?: string | null;
  date?: string;
  damaged?: boolean;
};

export type CheckStatus = "counting" | "submitted" | "approved" | "adjusted" | "cancelled";
export type CheckLine = { itemId: string; name: string; sku: string | null; unit: string; category: string | null; systemQty: number; physicalQty: number | null; difference: number; unitCost: number; note: string | null };
export type ImsStockCheck = {
  id: string;
  checkNo: string;
  title: string;
  status: CheckStatus;
  scope: { category?: string | null; location?: string | null; lowOnly?: boolean; itemIds?: number };
  itemCount: number;
  countedCount: number;
  mismatchCount: number;
  varianceQty: number;
  varianceValue: number;
  notes: string | null;
  countedByName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  lines?: CheckLine[];
};

export type RefundStatus = "none" | "pending" | "refunded" | "credit_note";
export type ImsReturn = {
  id: string;
  returnNo: string;
  kind: "customer" | "supplier";
  status: "open" | "completed" | "cancelled";
  partyId: string | null;
  partyName: string;
  refDocId: string | null;
  refDocNo: string | null;
  date: string;
  lines: Array<{ itemId: string; name: string; unit: string | null; qty: number; rate: number; amount: number; serials?: string[] }>;
  total: number;
  reason: string | null;
  disposition: "restock" | "damaged";
  refundStatus: RefundStatus;
  refundAmount: number;
  notes: string | null;
  createdByName: string | null;
  createdAt: string | null;
};

export type ReturnInput = {
  kind: "customer" | "supplier";
  partyId?: string | null;
  partyName: string;
  refDocId?: string | null;
  refDocNo?: string | null;
  date?: string;
  lines: Array<{ itemId: string; qty: number; rate?: number; serials?: string[] }>;
  reason?: string | null;
  disposition?: "restock" | "damaged";
  refundStatus?: RefundStatus;
  refundAmount?: number;
  notes?: string | null;
};

export type LowStockGroup = { supplierId: string | null; supplierName: string; items: ImsItem[]; value: number };

/* ---------- Parties (minimal shape every picker relies on; full shape in purchase.ts) ---------- */

export type PartyKind = "supplier" | "customer" | "both";
export type PartyOption = {
  id: string;
  kind: PartyKind;
  name: string;
  code: string | null;
  contactPerson: string | null;
  mobile: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  paymentTermsDays: number | null;
  tdsSection?: string | null;
  tdsRatePct?: number | null;
  creditLimit: number | null;
  priceListId?: string | null;
};

/* ---------- Endpoints ---------- */

export const ims = {
  session: () => get<ImsSession>("/session"),
  dashboard: (params: { period?: Period; from?: string; to?: string } = {}) => get<ImsDashboard>("/dashboard", params),
  notifications: () => get<{ notifications: ImsNotification[] }>("/notifications"),
  events: (params: { entityType?: string; entityId?: string; q?: string; from?: string; to?: string; limit?: number } = {}) => get<{ events: ImsEvent[] }>("/events", params),
  search: (q: string) => get<{ results: ImsSearchResult[] }>("/search", { q }),

  settings: () => get<ImsSettingsMeta>("/settings"),
  saveSettings: (input: Partial<Omit<ImsSettings, "exciseActive">>) => put<{ settings: ImsSettings }>("/settings", input),
  /** JBT Super Admin only — wipe all IMS-created module data (keeps settings, team, integrations). */
  clearOperational: (confirmName: string) =>
    post<{
      businessName: string;
      deleted: Record<string, number>;
      sequencesCleared: number;
    }>("/settings/clear-operational", { confirmName }),
  hybridSyncStatus: () =>
    get<{
      available: boolean;
      outbox: {
        pending: number;
        sent: number;
        failed: number;
        dead: number;
        recentProblems: Array<{
          id: string;
          entityType: string;
          entityId: string;
          op: string;
          status: string;
          attemptCount: number;
          lastError: string | null;
          updatedAt: string;
        }>;
      } | null;
      note: string;
    }>("/settings/hybrid-sync"),
  team: () => get<{ members: ImsMember[]; canManage: boolean }>("/team"),
  saveMember: (userId: number, input: { imsRole?: Exclude<ImsRole, "owner">; phone?: string | null; displayName?: string | null; isAccountManager?: boolean; active?: boolean }) =>
    put<{ members: ImsMember[] }>(`/team/${userId}`, input),

  items: (params: { q?: string; category?: string; brand?: string; supplierId?: string; status?: StockStatus | "ATTENTION"; includeInactive?: boolean } = {}) => get<ItemList>("/items", params),
  item: (id: string) =>
    get<{
      item: ImsItem;
      movements: ImsMovement[];
      stats90d: Partial<Record<MovementType, { qty: number; value: number }>>;
      serials?: ImsItemSerial[];
      serialCounts?: SerialCounts;
    }>(`/items/${id}`),
  lookupItem: (code: string) =>
    get<{
      item: ImsItem | null;
      serial?: { id: string; serialNo: string; status: SerialStatus; purchasePrice: number | null } | null;
    }>("/items/lookup", { code }),
  itemSerials: (itemId: string, params: { status?: SerialStatus; q?: string; limit?: number } = {}) =>
    get<{ serials: ImsItemSerial[] }>(`/items/${itemId}/serials`, params),
  traceSerial: (code: string) =>
    get<{
      serial: ImsItemSerial | null;
      item: ImsItem | null;
      inMovement: ImsMovement | null;
      outMovement: ImsMovement | null;
    }>("/serials/trace", { code }),
  createItem: (input: ItemInput & { openingStock?: number }) => post<{ item: ImsItem }>("/items", input),
  updateItem: (id: string, input: Partial<ItemInput>) => patch<{ item: ImsItem }>(`/items/${id}`, input),
  deleteItem: (id: string) => del<{ archived?: boolean } | undefined>(`/items/${id}`),
  importItems: (items: Array<Record<string, unknown>>, mode: "sku" | "serialized" = "sku") =>
    post<{ created: number; updated: number; serialsAdded?: number; errors: string[] }>("/items/bulk", { mode, items }),
  /** Link existing catalogue rows or create missing ones (BOM + Items). */
  ensureItems: (input: {
    source?: string;
    items: Array<{
      /** Item Description → Item name */
      name: string;
      /** Vendor / Make → Brand */
      brand?: string | null;
      sku?: string | null;
      barcode?: string | null;
      /** Unit → Unit */
      unit?: string;
      /** Price Per Unit → Selling price */
      sellingPrice?: number;
      category?: string | null;
      section?: string | null;
      remarks?: string | null;
      typicalQty?: number;
      notes?: string | null;
    }>;
  }) =>
    post<{ created: number; linked: number; results: Array<{ index: number; id: string; status: "linked" | "created" }> }>(
      "/items/ensure",
      input,
    ),
  inventoryMeta: () => get<{ taxonomy: Taxonomy; suppliers: Array<{ id: string; name: string }>; allowNegativeStock: boolean; canSeeCost: boolean }>("/inventory/meta"),

  postMovements: (input: MovementInput) => post<{ movements: PostedMovement[] }>("/movements", input),
  movements: (params: { period?: Period; from?: string; to?: string; type?: string; itemId?: string; partyId?: string; q?: string; limit?: number } = {}) =>
    get<{ range: DateRange; movements: ImsMovement[]; totals: Partial<Record<MovementType, { qty: number; value: number; count: number }>> }>("/movements", params),
  lowStock: () => get<{ items: ImsItem[]; bySupplier: LowStockGroup[] }>("/low-stock"),

  checks: () => get<{ checks: ImsStockCheck[] }>("/checks"),
  check: (id: string) => get<{ check: ImsStockCheck }>(`/checks/${id}`),
  createCheck: (input: { title: string; category?: string | null; location?: string | null; itemIds?: string[]; lowOnly?: boolean; notes?: string | null }) => post<{ check: ImsStockCheck }>("/checks", input),
  saveCount: (id: string, input: { lines: Array<{ itemId: string; physicalQty: number | null; note?: string | null }>; notes?: string | null }) => patch<{ check: ImsStockCheck }>(`/checks/${id}`, input),
  submitCheck: (id: string) => post<{ check: ImsStockCheck }>(`/checks/${id}/submit`),
  approveCheck: (id: string) => post<{ check: ImsStockCheck }>(`/checks/${id}/approve`),
  rejectCheck: (id: string, note?: string) => post<{ check: ImsStockCheck }>(`/checks/${id}/reject`, { note }),
  cancelCheck: (id: string) => post<{ check: ImsStockCheck }>(`/checks/${id}/cancel`),

  /** Active parties for pickers. `supplier` / `customer` also include `both`. */
  partyOptions: (kind?: "supplier" | "customer", q?: string) => get<{ parties: PartyOption[] }>("/parties", { kind, q }),

  returns: (kind?: "customer" | "supplier") => get<{ returns: ImsReturn[]; damage: ImsMovement[]; quarantine: ImsItem[] }>("/returns", { kind }),
  createReturn: (input: ReturnInput) => post<{ return: ImsReturn }>("/returns", input),
  updateReturn: (id: string, input: { refundStatus?: RefundStatus; refundAmount?: number; notes?: string | null }) => patch<{ return: ImsReturn }>(`/returns/${id}`, input),
  cancelReturn: (id: string) => post<{ ok: true }>(`/returns/${id}/cancel`),
};
