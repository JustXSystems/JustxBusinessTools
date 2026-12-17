import { z } from "zod";
import { FIELD_TASK_PRIORITIES, FIELD_TASK_TYPES, TICKET_CATEGORIES, TICKET_PRIORITIES, type FieldTaskPriority, type FieldTaskType, type TicketPriority } from "./logic.js";

export const CREDIT_LIMIT_ACTIONS = ["off", "warn", "block"] as const;
export type CreditLimitAction = (typeof CREDIT_LIMIT_ACTIONS)[number];

export const BOM_CONVERT_MODES = ["lump_sum", "explode_lines"] as const;
export type BomConvertMode = (typeof BOM_CONVERT_MODES)[number];

const TICKET_CATEGORY_KEYS = TICKET_CATEGORIES.map((c) => c.key) as [string, ...string[]];

export type ImsInventoryConfig = {
  /** Default unit of measure pre-filled on new items. */
  defaultUnit: string;
  /** 0 = every stock check needs Approvals. Above 0, checks with |varianceValue| <= this auto-approve on submit. */
  stockCheckAutoApproveMax: number;
  /** When true, stock OUT & tax invoices for serialized items require exact serial numbers. */
  requireSerialsOnOut: boolean;
};

export type ImsPurchasingConfig = {
  /** 0 = manual bills need Approvals unless approver approves on create. Above 0, bills strictly below this auto-approve. */
  billApprovalLimit: number;
  /** Default checked state of "Create supplier bill" on PO goods receipt. */
  poAutoCreateBill: boolean;
  /** Default credit limit (₹) pre-filled when adding a new customer (0 = no limit). */
  defaultCreditLimit: number;
};

export type ImsSalesConfig = {
  /** How customer credit limits behave when issuing tax invoices: off, warn in UI, or block on server. */
  creditLimitAction: CreditLimitAction;
  /** Max line discount % for non-approver staff (0–100; 100 = unrestricted). */
  maxDiscountPct: number;
  /** Default terms & conditions for Sales Invoices and Sales Orders (blank falls back to PO/general terms). */
  invoiceTerms: string;
  /** Default walk-in customer name for POS counter sales. */
  posDefaultCustomer: string;
  /** Default auto-issue toggle when creating a new recurring invoice profile. */
  recurringAutoIssue: boolean;
};

export type ImsBomConfig = {
  /** Default margin % on new standalone BOMs (0–100). */
  defaultMarginPct: number;
  /** Default tax % on new standalone BOMs (null = inherit business defaultGstRate). */
  defaultTaxPct: number | null;
  /** Auto-fill Valid Until on new BOMs (days from BOM date; 0 = leave blank). */
  defaultValidityDays: number;
  /** Default invoice conversion mode when billing from a BOM. */
  defaultConvertMode: BomConvertMode;
  defaultPaymentTerms: string;
  defaultDeliveryTerms: string;
  defaultWarrantyTerms: string;
};

export type ImsClosingConfig = {
  /** Cash variance (₹) at or above which an explanatory note is required on close. */
  varianceNoteThreshold: number;
  /** Cash variance (₹) at or above which a high-visibility alert notification is raised. */
  varianceAlertThreshold: number;
};

export type ImsFieldConfig = {
  /** GPS fixes worse than this accuracy (meters) are ignored in travel distance (10–5000). */
  maxAccuracyM: number;
  /** Movements shorter than this (meters) are treated as stationary jitter (5–1000). */
  minStepM: number;
  /** Speed jumps faster than this (km/h) are discarded as GPS glitches (20–500). */
  maxSpeedKmh: number;
  /** When true, field visit check-ins must include GPS coordinates. */
  requireGpsOnCheckin: boolean;
  defaultTaskPriority: FieldTaskPriority;
  defaultVisitPurpose: FieldTaskType;
};

export type ImsHelpdeskConfig = {
  defaultCategory: string;
  defaultPriority: TicketPriority;
  /** Target resolution SLA in hours (1–720). */
  slaHours: number;
  /** Optional team member userId automatically assigned to new tickets. */
  defaultAssigneeUserId: number | null;
};

/** CRM suite knobs (stored under module_configs_json.crm). */
export type ImsCrmModuleConfig = {
  /** Master switch — when false, CRM-native nav modules are hidden (enquiries/quotes still respect their own flags). */
  enabled: boolean;
  showActionDesk: boolean;
  showAccounts: boolean;
  showContacts: boolean;
  showEnquiries: boolean;
  showOpportunities: boolean;
  showQuotations: boolean;
  showCustomer360: boolean;
  showService: boolean;
  showAutomation: boolean;
  /** Require any primary contact on deals ≥ highValueWonContactInr before Mark Won. */
  requirePrimaryContactOnHighValue: boolean;
  /** When true, Mark Won on deals ≥ threshold requires champion/economic buyer contact. */
  requireBuyingCommitteeOnHighValue: boolean;
  /** INR threshold for high-value Won contact / role gates (default 1,00,000). */
  highValueWonContactInr: number;
  /** Action Desk “hot deal” amount floor (₹). */
  hotDealAmountInr: number;
  /** Action Desk “hot deal” probability floor (0–100). */
  hotDealProbability: number;
  /** Customer 360 AR → at_risk after this many overdue days. */
  atRiskAfterOverdueDays: number;
  /** Default “Draft SO on win” checkbox. */
  defaultCreateSoOnWon: boolean;
  /** Default SLA hours for new CRM service tickets. */
  serviceSlaHours: number;
  /** Allow POST /crm/digest/push to notify owners with non-empty desks. */
  digestPushEnabled: boolean;
  /** Show the Revenue Command home panel. */
  showRevenueCommand: boolean;
  /** Run the scheduled daily CRM digest. */
  digestCronEnabled: boolean;
  /** Local hour (0–23) the daily digest fires. */
  digestCronHourLocal: number;
  /** Re-home linked docs (quotes, tickets, etc.) when accounts are merged. */
  mergeRehomeDocs: boolean;
  /** Enable lost-reason analytics. */
  lostReasonAnalyticsEnabled: boolean;
  /** Enable deal scoring / intelligence. */
  dealIntelligenceEnabled: boolean;
  /** Deal score weights (0–100 each). */
  dealScoreWeightActivity: number;
  dealScoreWeightStageAge: number;
  dealScoreWeightCommittee: number;
  dealScoreWeightArHealth: number;
  dealScoreWeightAmount: number;
  /** Enable pipeline forecast. */
  forecastEnabled: boolean;
  /** Forecast horizon in months (1–12). */
  forecastHorizonMonths: number;
  /** Enable follow-up cadences. */
  cadencesEnabled: boolean;
  /** Cadence quiet hours (local, 0–23); no sends from start until end. */
  cadenceQuietHourStart: number;
  cadenceQuietHourEnd: number;
  /** Allow converting a CRM ticket into a field task. */
  ticketToFieldEnabled: boolean;
  /** Enable installed-base tracking. */
  installedBaseEnabled: boolean;
  /** Show stock hints for parts on service tickets. */
  partsToStockHintEnabled: boolean;
  /** Enable custom fields on CRM entities. */
  customFieldsEnabled: boolean;
  /** Enable stage playbooks. */
  playbooksEnabled: boolean;
  /** Block stage moves until the playbook checklist is complete. */
  playbookEnforceChecklist: boolean;
  /** Enable sales quotas. */
  quotasEnabled: boolean;
  /** Enable lead-source analytics. */
  sourceAnalyticsEnabled: boolean;
  /** Enable the at-risk radar. */
  atRiskRadarEnabled: boolean;
  /** Deal is stale after this many days without activity. */
  staleDealDays: number;
  /** Account is silent after this many days without contact. */
  silentAccountDays: number;
  /** Discount % above which approval is required (0 = off). */
  discountApprovalPct: number;
  /** Credit amount (₹) above which approval is required (0 = off). */
  creditApprovalInr: number;
  /** Enable the lightweight customer portal. */
  portalLiteEnabled: boolean;
};

export type ImsModuleConfigs = {
  inventory: ImsInventoryConfig;
  purchasing: ImsPurchasingConfig;
  sales: ImsSalesConfig;
  bom: ImsBomConfig;
  closing: ImsClosingConfig;
  field: ImsFieldConfig;
  helpdesk: ImsHelpdeskConfig;
  crm: ImsCrmModuleConfig;
};

export const DEFAULT_IMS_MODULE_CONFIGS: ImsModuleConfigs = {
  inventory: {
    defaultUnit: "pcs",
    stockCheckAutoApproveMax: 0,
    requireSerialsOnOut: false,
  },
  purchasing: {
    billApprovalLimit: 0,
    poAutoCreateBill: true,
    defaultCreditLimit: 0,
  },
  sales: {
    creditLimitAction: "warn",
    maxDiscountPct: 100,
    invoiceTerms: "",
    posDefaultCustomer: "Walk-in Customer",
    recurringAutoIssue: false,
  },
  bom: {
    defaultMarginPct: 0,
    defaultTaxPct: null,
    defaultValidityDays: 15,
    defaultConvertMode: "lump_sum",
    defaultPaymentTerms: "",
    defaultDeliveryTerms: "",
    defaultWarrantyTerms: "",
  },
  closing: {
    varianceNoteThreshold: 1,
    varianceAlertThreshold: 100,
  },
  field: {
    maxAccuracyM: 250,
    minStepM: 50,
    maxSpeedKmh: 160,
    requireGpsOnCheckin: false,
    defaultTaskPriority: "normal",
    defaultVisitPurpose: "visit",
  },
  helpdesk: {
    defaultCategory: "general",
    defaultPriority: "normal",
    slaHours: 24,
    defaultAssigneeUserId: null,
  },
  crm: {
    enabled: true,
    showActionDesk: true,
    showAccounts: true,
    showContacts: true,
    showEnquiries: true,
    showOpportunities: true,
    /** Off by default — Launchpad sells Quotation V1 (`quotationv1`), not the IMS-native duplicate. */
    showQuotations: false,
    showCustomer360: true,
    showService: true,
    showAutomation: true,
    requirePrimaryContactOnHighValue: true,
    requireBuyingCommitteeOnHighValue: false,
    highValueWonContactInr: 100_000,
    hotDealAmountInr: 100_000,
    hotDealProbability: 60,
    atRiskAfterOverdueDays: 30,
    defaultCreateSoOnWon: true,
    serviceSlaHours: 24,
    digestPushEnabled: true,
    showRevenueCommand: true,
    digestCronEnabled: true,
    digestCronHourLocal: 9,
    mergeRehomeDocs: true,
    lostReasonAnalyticsEnabled: true,
    dealIntelligenceEnabled: true,
    dealScoreWeightActivity: 25,
    dealScoreWeightStageAge: 20,
    dealScoreWeightCommittee: 20,
    dealScoreWeightArHealth: 15,
    dealScoreWeightAmount: 20,
    forecastEnabled: true,
    forecastHorizonMonths: 3,
    cadencesEnabled: true,
    cadenceQuietHourStart: 21,
    cadenceQuietHourEnd: 8,
    ticketToFieldEnabled: true,
    installedBaseEnabled: true,
    partsToStockHintEnabled: true,
    customFieldsEnabled: true,
    playbooksEnabled: true,
    playbookEnforceChecklist: false,
    quotasEnabled: true,
    sourceAnalyticsEnabled: true,
    atRiskRadarEnabled: true,
    staleDealDays: 14,
    silentAccountDays: 45,
    discountApprovalPct: 0,
    creditApprovalInr: 0,
    portalLiteEnabled: true,
  },
};

export const ModuleConfigsInput = z.object({
  inventory: z
    .object({
      defaultUnit: z.string().trim().min(1).max(20).optional(),
      stockCheckAutoApproveMax: z.coerce.number().min(0).max(1e9).optional(),
      requireSerialsOnOut: z.boolean().optional(),
    })
    .optional(),
  purchasing: z
    .object({
      billApprovalLimit: z.coerce.number().min(0).max(1e12).optional(),
      poAutoCreateBill: z.boolean().optional(),
      defaultCreditLimit: z.coerce.number().min(0).max(1e12).optional(),
    })
    .optional(),
  crm: z
    .object({
      enabled: z.boolean().optional(),
      showActionDesk: z.boolean().optional(),
      showAccounts: z.boolean().optional(),
      showContacts: z.boolean().optional(),
      showEnquiries: z.boolean().optional(),
      showOpportunities: z.boolean().optional(),
      showQuotations: z.boolean().optional(),
      showCustomer360: z.boolean().optional(),
      showService: z.boolean().optional(),
      showAutomation: z.boolean().optional(),
      requirePrimaryContactOnHighValue: z.boolean().optional(),
      requireBuyingCommitteeOnHighValue: z.boolean().optional(),
      highValueWonContactInr: z.coerce.number().min(10_000).max(1e9).optional(),
      hotDealAmountInr: z.coerce.number().min(0).max(1e9).optional(),
      hotDealProbability: z.coerce.number().min(0).max(100).optional(),
      atRiskAfterOverdueDays: z.coerce.number().min(1).max(365).optional(),
      defaultCreateSoOnWon: z.boolean().optional(),
      serviceSlaHours: z.coerce.number().min(1).max(720).optional(),
      digestPushEnabled: z.boolean().optional(),
      showRevenueCommand: z.boolean().optional(),
      digestCronEnabled: z.boolean().optional(),
      digestCronHourLocal: z.coerce.number().min(0).max(23).optional(),
      mergeRehomeDocs: z.boolean().optional(),
      lostReasonAnalyticsEnabled: z.boolean().optional(),
      dealIntelligenceEnabled: z.boolean().optional(),
      dealScoreWeightActivity: z.coerce.number().min(0).max(100).optional(),
      dealScoreWeightStageAge: z.coerce.number().min(0).max(100).optional(),
      dealScoreWeightCommittee: z.coerce.number().min(0).max(100).optional(),
      dealScoreWeightArHealth: z.coerce.number().min(0).max(100).optional(),
      dealScoreWeightAmount: z.coerce.number().min(0).max(100).optional(),
      forecastEnabled: z.boolean().optional(),
      forecastHorizonMonths: z.coerce.number().min(1).max(12).optional(),
      cadencesEnabled: z.boolean().optional(),
      cadenceQuietHourStart: z.coerce.number().min(0).max(23).optional(),
      cadenceQuietHourEnd: z.coerce.number().min(0).max(23).optional(),
      ticketToFieldEnabled: z.boolean().optional(),
      installedBaseEnabled: z.boolean().optional(),
      partsToStockHintEnabled: z.boolean().optional(),
      customFieldsEnabled: z.boolean().optional(),
      playbooksEnabled: z.boolean().optional(),
      playbookEnforceChecklist: z.boolean().optional(),
      quotasEnabled: z.boolean().optional(),
      sourceAnalyticsEnabled: z.boolean().optional(),
      atRiskRadarEnabled: z.boolean().optional(),
      staleDealDays: z.coerce.number().min(1).max(365).optional(),
      silentAccountDays: z.coerce.number().min(1).max(365).optional(),
      discountApprovalPct: z.coerce.number().min(0).max(100).optional(),
      creditApprovalInr: z.coerce.number().min(0).max(1e12).optional(),
      portalLiteEnabled: z.boolean().optional(),
    })
    .optional(),
  sales: z
    .object({
      creditLimitAction: z.enum(CREDIT_LIMIT_ACTIONS).optional(),
      maxDiscountPct: z.coerce.number().min(0).max(100).optional(),
      invoiceTerms: z.string().trim().max(4000).optional(),
      posDefaultCustomer: z.string().trim().max(120).optional(),
      recurringAutoIssue: z.boolean().optional(),
    })
    .optional(),
  bom: z
    .object({
      defaultMarginPct: z.coerce.number().min(0).max(100).optional(),
      defaultTaxPct: z.coerce.number().min(0).max(100).nullable().optional(),
      defaultValidityDays: z.coerce.number().int().min(0).max(365).optional(),
      defaultConvertMode: z.enum(BOM_CONVERT_MODES).optional(),
      defaultPaymentTerms: z.string().trim().max(1000).optional(),
      defaultDeliveryTerms: z.string().trim().max(1000).optional(),
      defaultWarrantyTerms: z.string().trim().max(1000).optional(),
    })
    .optional(),
  closing: z
    .object({
      varianceNoteThreshold: z.coerce.number().min(0).max(1e6).optional(),
      varianceAlertThreshold: z.coerce.number().min(0).max(1e6).optional(),
    })
    .optional(),
  field: z
    .object({
      maxAccuracyM: z.coerce.number().int().min(10).max(5000).optional(),
      minStepM: z.coerce.number().int().min(5).max(1000).optional(),
      maxSpeedKmh: z.coerce.number().int().min(20).max(500).optional(),
      requireGpsOnCheckin: z.boolean().optional(),
      defaultTaskPriority: z.enum(FIELD_TASK_PRIORITIES).optional(),
      defaultVisitPurpose: z.enum(FIELD_TASK_TYPES).optional(),
    })
    .optional(),
  helpdesk: z
    .object({
      defaultCategory: z.enum(TICKET_CATEGORY_KEYS).optional(),
      defaultPriority: z.enum(TICKET_PRIORITIES).optional(),
      slaHours: z.coerce.number().int().min(1).max(720).optional(),
      defaultAssigneeUserId: z.coerce.number().int().positive().nullable().optional(),
    })
    .optional(),
});

const obj = (raw: unknown): Record<string, unknown> => {
  if (typeof raw === "string" && raw.trim()) {
    try {
      const p = JSON.parse(raw);
      if (p && typeof p === "object" && !Array.isArray(p)) return p as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return {};
};

const sub = (root: Record<string, unknown>, key: string): Record<string, unknown> => {
  const v = root[key];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
};

const clip = (v: unknown, max: number): string => String(v ?? "").trim().slice(0, max);

const numIn = (v: unknown, min: number, max: number, fallback: number, int = false): number => {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const out = int ? Math.trunc(n) : Math.round(n * 100) / 100;
  return Math.max(min, Math.min(max, out));
};

const boolOr = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);

export function normalizeModuleConfigs(raw: unknown): ImsModuleConfigs {
  const root = obj(raw);
  const inv = sub(root, "inventory");
  const pur = sub(root, "purchasing");
  const sal = sub(root, "sales");
  const bom = sub(root, "bom");
  const cls = sub(root, "closing");
  const fld = sub(root, "field");
  const hlp = sub(root, "helpdesk");
  const crm = sub(root, "crm");
  const d = DEFAULT_IMS_MODULE_CONFIGS;

  const creditActionRaw = String(sal.creditLimitAction ?? "").trim().toLowerCase();
  const creditLimitAction: CreditLimitAction = (CREDIT_LIMIT_ACTIONS as readonly string[]).includes(creditActionRaw)
    ? (creditActionRaw as CreditLimitAction)
    : d.sales.creditLimitAction;

  const bomModeRaw = String(bom.defaultConvertMode ?? "").trim().toLowerCase();
  const defaultConvertMode: BomConvertMode = (BOM_CONVERT_MODES as readonly string[]).includes(bomModeRaw)
    ? (bomModeRaw as BomConvertMode)
    : d.bom.defaultConvertMode;

  const taskPrioRaw = String(fld.defaultTaskPriority ?? "").trim().toLowerCase();
  const defaultTaskPriority: FieldTaskPriority = (FIELD_TASK_PRIORITIES as readonly string[]).includes(taskPrioRaw)
    ? (taskPrioRaw as FieldTaskPriority)
    : d.field.defaultTaskPriority;

  const visitPurpRaw = String(fld.defaultVisitPurpose ?? "").trim().toLowerCase();
  const defaultVisitPurpose: FieldTaskType = (FIELD_TASK_TYPES as readonly string[]).includes(visitPurpRaw)
    ? (visitPurpRaw as FieldTaskType)
    : d.field.defaultVisitPurpose;

  const ticketCatRaw = String(hlp.defaultCategory ?? "").trim().toLowerCase();
  const defaultCategory = (TICKET_CATEGORY_KEYS as readonly string[]).includes(ticketCatRaw)
    ? ticketCatRaw
    : d.helpdesk.defaultCategory;

  const ticketPrioRaw = String(hlp.defaultPriority ?? "").trim().toLowerCase();
  const defaultPriority: TicketPriority = (TICKET_PRIORITIES as readonly string[]).includes(ticketPrioRaw)
    ? (ticketPrioRaw as TicketPriority)
    : d.helpdesk.defaultPriority;

  const assigneeRaw = Number(hlp.defaultAssigneeUserId);
  const defaultAssigneeUserId = Number.isInteger(assigneeRaw) && assigneeRaw > 0 ? assigneeRaw : null;

  const rawBomTax = bom.defaultTaxPct;
  const defaultTaxPct =
    rawBomTax === null || rawBomTax === undefined || rawBomTax === ""
      ? null
      : numIn(rawBomTax, 0, 100, 0);

  return {
    inventory: {
      defaultUnit: clip(inv.defaultUnit, 20) || d.inventory.defaultUnit,
      stockCheckAutoApproveMax: numIn(inv.stockCheckAutoApproveMax, 0, 1e9, d.inventory.stockCheckAutoApproveMax),
      requireSerialsOnOut: boolOr(inv.requireSerialsOnOut, d.inventory.requireSerialsOnOut),
    },
    purchasing: {
      billApprovalLimit: numIn(pur.billApprovalLimit, 0, 1e12, d.purchasing.billApprovalLimit),
      poAutoCreateBill: boolOr(pur.poAutoCreateBill, d.purchasing.poAutoCreateBill),
      defaultCreditLimit: numIn(pur.defaultCreditLimit, 0, 1e12, d.purchasing.defaultCreditLimit),
    },
    sales: {
      creditLimitAction,
      maxDiscountPct: numIn(sal.maxDiscountPct, 0, 100, d.sales.maxDiscountPct),
      invoiceTerms: clip(sal.invoiceTerms, 4000),
      posDefaultCustomer: clip(sal.posDefaultCustomer, 120) || d.sales.posDefaultCustomer,
      recurringAutoIssue: boolOr(sal.recurringAutoIssue, d.sales.recurringAutoIssue),
    },
    bom: {
      defaultMarginPct: numIn(bom.defaultMarginPct, 0, 100, d.bom.defaultMarginPct),
      defaultTaxPct,
      defaultValidityDays: numIn(bom.defaultValidityDays, 0, 365, d.bom.defaultValidityDays, true),
      defaultConvertMode,
      defaultPaymentTerms: clip(bom.defaultPaymentTerms, 1000),
      defaultDeliveryTerms: clip(bom.defaultDeliveryTerms, 1000),
      defaultWarrantyTerms: clip(bom.defaultWarrantyTerms, 1000),
    },
    closing: {
      varianceNoteThreshold: numIn(cls.varianceNoteThreshold, 0, 1e6, d.closing.varianceNoteThreshold),
      varianceAlertThreshold: numIn(cls.varianceAlertThreshold, 0, 1e6, d.closing.varianceAlertThreshold),
    },
    field: {
      maxAccuracyM: numIn(fld.maxAccuracyM, 10, 5000, d.field.maxAccuracyM, true),
      minStepM: numIn(fld.minStepM, 5, 1000, d.field.minStepM, true),
      maxSpeedKmh: numIn(fld.maxSpeedKmh, 20, 500, d.field.maxSpeedKmh, true),
      requireGpsOnCheckin: boolOr(fld.requireGpsOnCheckin, d.field.requireGpsOnCheckin),
      defaultTaskPriority,
      defaultVisitPurpose,
    },
    helpdesk: {
      defaultCategory,
      defaultPriority,
      slaHours: numIn(hlp.slaHours, 1, 720, d.helpdesk.slaHours, true),
      defaultAssigneeUserId,
    },
    crm: {
      enabled: boolOr(crm.enabled, d.crm.enabled),
      showActionDesk: boolOr(crm.showActionDesk, d.crm.showActionDesk),
      showAccounts: boolOr(crm.showAccounts, d.crm.showAccounts),
      showContacts: boolOr(crm.showContacts, d.crm.showContacts),
      showEnquiries: boolOr(crm.showEnquiries, d.crm.showEnquiries),
      showOpportunities: boolOr(crm.showOpportunities, d.crm.showOpportunities),
      showQuotations: boolOr(crm.showQuotations, d.crm.showQuotations),
      showCustomer360: boolOr(crm.showCustomer360, d.crm.showCustomer360),
      showService: boolOr(crm.showService, d.crm.showService),
      showAutomation: boolOr(crm.showAutomation, d.crm.showAutomation),
      requirePrimaryContactOnHighValue: boolOr(
        crm.requirePrimaryContactOnHighValue,
        d.crm.requirePrimaryContactOnHighValue,
      ),
      requireBuyingCommitteeOnHighValue: boolOr(
        crm.requireBuyingCommitteeOnHighValue,
        d.crm.requireBuyingCommitteeOnHighValue,
      ),
      highValueWonContactInr: numIn(crm.highValueWonContactInr, 10_000, 1e9, d.crm.highValueWonContactInr, true),
      hotDealAmountInr: numIn(crm.hotDealAmountInr, 0, 1e9, d.crm.hotDealAmountInr, true),
      hotDealProbability: numIn(crm.hotDealProbability, 0, 100, d.crm.hotDealProbability, true),
      atRiskAfterOverdueDays: numIn(crm.atRiskAfterOverdueDays, 1, 365, d.crm.atRiskAfterOverdueDays, true),
      defaultCreateSoOnWon: boolOr(crm.defaultCreateSoOnWon, d.crm.defaultCreateSoOnWon),
      serviceSlaHours: numIn(crm.serviceSlaHours, 1, 720, d.crm.serviceSlaHours, true),
      digestPushEnabled: boolOr(crm.digestPushEnabled, d.crm.digestPushEnabled),
      showRevenueCommand: boolOr(crm.showRevenueCommand, d.crm.showRevenueCommand),
      digestCronEnabled: boolOr(crm.digestCronEnabled, d.crm.digestCronEnabled),
      digestCronHourLocal: numIn(crm.digestCronHourLocal, 0, 23, d.crm.digestCronHourLocal, true),
      mergeRehomeDocs: boolOr(crm.mergeRehomeDocs, d.crm.mergeRehomeDocs),
      lostReasonAnalyticsEnabled: boolOr(crm.lostReasonAnalyticsEnabled, d.crm.lostReasonAnalyticsEnabled),
      dealIntelligenceEnabled: boolOr(crm.dealIntelligenceEnabled, d.crm.dealIntelligenceEnabled),
      dealScoreWeightActivity: numIn(crm.dealScoreWeightActivity, 0, 100, d.crm.dealScoreWeightActivity, true),
      dealScoreWeightStageAge: numIn(crm.dealScoreWeightStageAge, 0, 100, d.crm.dealScoreWeightStageAge, true),
      dealScoreWeightCommittee: numIn(crm.dealScoreWeightCommittee, 0, 100, d.crm.dealScoreWeightCommittee, true),
      dealScoreWeightArHealth: numIn(crm.dealScoreWeightArHealth, 0, 100, d.crm.dealScoreWeightArHealth, true),
      dealScoreWeightAmount: numIn(crm.dealScoreWeightAmount, 0, 100, d.crm.dealScoreWeightAmount, true),
      forecastEnabled: boolOr(crm.forecastEnabled, d.crm.forecastEnabled),
      forecastHorizonMonths: numIn(crm.forecastHorizonMonths, 1, 12, d.crm.forecastHorizonMonths, true),
      cadencesEnabled: boolOr(crm.cadencesEnabled, d.crm.cadencesEnabled),
      cadenceQuietHourStart: numIn(crm.cadenceQuietHourStart, 0, 23, d.crm.cadenceQuietHourStart, true),
      cadenceQuietHourEnd: numIn(crm.cadenceQuietHourEnd, 0, 23, d.crm.cadenceQuietHourEnd, true),
      ticketToFieldEnabled: boolOr(crm.ticketToFieldEnabled, d.crm.ticketToFieldEnabled),
      installedBaseEnabled: boolOr(crm.installedBaseEnabled, d.crm.installedBaseEnabled),
      partsToStockHintEnabled: boolOr(crm.partsToStockHintEnabled, d.crm.partsToStockHintEnabled),
      customFieldsEnabled: boolOr(crm.customFieldsEnabled, d.crm.customFieldsEnabled),
      playbooksEnabled: boolOr(crm.playbooksEnabled, d.crm.playbooksEnabled),
      playbookEnforceChecklist: boolOr(crm.playbookEnforceChecklist, d.crm.playbookEnforceChecklist),
      quotasEnabled: boolOr(crm.quotasEnabled, d.crm.quotasEnabled),
      sourceAnalyticsEnabled: boolOr(crm.sourceAnalyticsEnabled, d.crm.sourceAnalyticsEnabled),
      atRiskRadarEnabled: boolOr(crm.atRiskRadarEnabled, d.crm.atRiskRadarEnabled),
      staleDealDays: numIn(crm.staleDealDays, 1, 365, d.crm.staleDealDays, true),
      silentAccountDays: numIn(crm.silentAccountDays, 1, 365, d.crm.silentAccountDays, true),
      discountApprovalPct: numIn(crm.discountApprovalPct, 0, 100, d.crm.discountApprovalPct),
      creditApprovalInr: numIn(crm.creditApprovalInr, 0, 1e12, d.crm.creditApprovalInr),
      portalLiteEnabled: boolOr(crm.portalLiteEnabled, d.crm.portalLiteEnabled),
    },
  };
}

/** Deep-merge a partial module-configs patch onto current configs, then normalize. */
export function mergeModuleConfigs(current: ImsModuleConfigs, patch: unknown): ImsModuleConfigs {
  const p = obj(patch);
  return normalizeModuleConfigs({
    inventory: { ...current.inventory, ...sub(p, "inventory") },
    purchasing: { ...current.purchasing, ...sub(p, "purchasing") },
    sales: { ...current.sales, ...sub(p, "sales") },
    bom: { ...current.bom, ...sub(p, "bom") },
    crm: { ...current.crm, ...sub(p, "crm") },
    closing: { ...current.closing, ...sub(p, "closing") },
    field: { ...current.field, ...sub(p, "field") },
    helpdesk: { ...current.helpdesk, ...sub(p, "helpdesk") },
  });
}

/** True when a manually created supplier bill auto-approves based on billApprovalLimit. */
export function billAutoApproves(grandTotal: number, billApprovalLimit: number): boolean {
  return billApprovalLimit > 0 && grandTotal < billApprovalLimit;
}

/** True when a submitted stock check auto-approves based on |varianceValue| <= stockCheckAutoApproveMax. */
export function stockCheckAutoApproves(varianceValue: number, stockCheckAutoApproveMax: number): boolean {
  return stockCheckAutoApproveMax > 0 && Math.abs(varianceValue) <= stockCheckAutoApproveMax + 0.005;
}

/** Find the highest line discount % exceeding maxDiscountPct, or null if all lines are within cap. */
export function exceedingDiscountPct(lines: ReadonlyArray<{ discountPct?: number | null }>, maxDiscountPct: number): number | null {
  if (maxDiscountPct >= 100) return null;
  let worst = -1;
  for (const l of lines) {
    const d = Number(l.discountPct ?? 0);
    if (Number.isFinite(d) && d > maxDiscountPct + 0.0001 && d > worst) worst = d;
  }
  return worst >= 0 ? Math.round(worst * 100) / 100 : null;
}

/** True when issuing an invoice would exceed the customer's credit limit under a "block" policy. */
export function creditLimitBreached(
  action: CreditLimitAction,
  creditLimit: number | null | undefined,
  currentOutstanding: number,
  invoiceTotal: number,
): boolean {
  if (action !== "block") return false;
  if (creditLimit == null || !(creditLimit > 0)) return false;
  return currentOutstanding + invoiceTotal > creditLimit + 0.005;
}
