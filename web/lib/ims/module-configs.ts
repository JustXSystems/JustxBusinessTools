/**
 * Per-module operational configurations for IMS (mirrors server/src/ims/module-configs.ts).
 */

export const CREDIT_LIMIT_ACTIONS = ["off", "warn", "block"] as const;
export type CreditLimitAction = (typeof CREDIT_LIMIT_ACTIONS)[number];

export const BOM_CONVERT_MODES = ["lump_sum", "explode_lines"] as const;
export type BomConvertMode = (typeof BOM_CONVERT_MODES)[number];

export type FieldTaskPriority = "low" | "normal" | "high" | "urgent";
export type FieldTaskType = "delivery" | "collection" | "visit" | "audit" | "installation" | "service" | "other";
export type TicketPriority = "low" | "normal" | "high" | "urgent";

export type ImsInventoryConfig = {
  defaultUnit: string;
  stockCheckAutoApproveMax: number;
  requireSerialsOnOut: boolean;
};

export type ImsPurchasingConfig = {
  billApprovalLimit: number;
  poAutoCreateBill: boolean;
  defaultCreditLimit: number;
};

export type ImsSalesConfig = {
  creditLimitAction: CreditLimitAction;
  maxDiscountPct: number;
  invoiceTerms: string;
  posDefaultCustomer: string;
  recurringAutoIssue: boolean;
};

export type ImsBomConfig = {
  defaultMarginPct: number;
  defaultTaxPct: number | null;
  defaultValidityDays: number;
  defaultConvertMode: BomConvertMode;
  defaultPaymentTerms: string;
  defaultDeliveryTerms: string;
  defaultWarrantyTerms: string;
};

export type ImsClosingConfig = {
  varianceNoteThreshold: number;
  varianceAlertThreshold: number;
};

export type ImsFieldConfig = {
  maxAccuracyM: number;
  minStepM: number;
  maxSpeedKmh: number;
  requireGpsOnCheckin: boolean;
  defaultTaskPriority: FieldTaskPriority;
  defaultVisitPurpose: FieldTaskType;
};

export type ImsHelpdeskConfig = {
  defaultCategory: string;
  defaultPriority: TicketPriority;
  slaHours: number;
  defaultAssigneeUserId: number | null;
};

export type ImsCrmModuleConfig = {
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
  requirePrimaryContactOnHighValue: boolean;
  requireBuyingCommitteeOnHighValue: boolean;
  highValueWonContactInr: number;
  hotDealAmountInr: number;
  hotDealProbability: number;
  atRiskAfterOverdueDays: number;
  defaultCreateSoOnWon: boolean;
  serviceSlaHours: number;
  digestPushEnabled: boolean;
  showRevenueCommand: boolean;
  digestCronEnabled: boolean;
  digestCronHourLocal: number;
  mergeRehomeDocs: boolean;
  lostReasonAnalyticsEnabled: boolean;
  dealIntelligenceEnabled: boolean;
  dealScoreWeightActivity: number;
  dealScoreWeightStageAge: number;
  dealScoreWeightCommittee: number;
  dealScoreWeightArHealth: number;
  dealScoreWeightAmount: number;
  forecastEnabled: boolean;
  forecastHorizonMonths: number;
  cadencesEnabled: boolean;
  cadenceQuietHourStart: number;
  cadenceQuietHourEnd: number;
  ticketToFieldEnabled: boolean;
  installedBaseEnabled: boolean;
  partsToStockHintEnabled: boolean;
  customFieldsEnabled: boolean;
  playbooksEnabled: boolean;
  playbookEnforceChecklist: boolean;
  quotasEnabled: boolean;
  sourceAnalyticsEnabled: boolean;
  atRiskRadarEnabled: boolean;
  staleDealDays: number;
  silentAccountDays: number;
  discountApprovalPct: number;
  creditApprovalInr: number;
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

export function hydrateModuleConfigs(raw?: Partial<ImsModuleConfigs> | null): ImsModuleConfigs {
  const d = DEFAULT_IMS_MODULE_CONFIGS;
  return {
    inventory: { ...d.inventory, ...(raw?.inventory ?? {}) },
    purchasing: { ...d.purchasing, ...(raw?.purchasing ?? {}) },
    sales: { ...d.sales, ...(raw?.sales ?? {}) },
    bom: { ...d.bom, ...(raw?.bom ?? {}) },
    closing: { ...d.closing, ...(raw?.closing ?? {}) },
    field: { ...d.field, ...(raw?.field ?? {}) },
    helpdesk: { ...d.helpdesk, ...(raw?.helpdesk ?? {}) },
    crm: { ...d.crm, ...(raw?.crm ?? {}) },
  };
}
