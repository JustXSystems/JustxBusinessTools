export type AccessMode = "limited" | "unlimited";
export type BillingCycle = "month" | "year";
export type UserCategory = "individual" | "business" | "enterprise";

export type ToolUsageStatus =
  | "included"
  | "licensed"
  | "trial"
  | "expiring_soon"
  | "near_limit"
  | "at_limit"
  | "hard_locked"
  | "freemium";

export type ToolUsageTelemetry = {
  toolId: string;
  recordCount: number;
  limit: number | null;
  utilizationPct: number | null;
  nearLimit: boolean;
  atLimit: boolean;
  status: ToolUsageStatus;
  isTrial: boolean;
  daysLeft: number | null;
  periodEnd: string | null;
};

export type WorkspaceUsageSummary = {
  totalRecords: number;
  activeToolsUsed: number;
  licensedCount: number;
  trialCount: number;
  trialsExpiringSoon: number;
  licensesExpiringSoon: number;
  toolsNearLimit: number;
  toolsAtLimit: number;
  hardLockedCount: number;
};

export type PackRecommendation = {
  packId: string;
  packName: string;
  packPriceInr: number;
  cartPriceInr: number;
  savingsInr: number;
  extraToolCount: number;
  extraToolIds: string[];
  reason: "cheaper" | "more_value";
  billingCycle: BillingCycle;
};

export type SubscriptionPlan = {
  id: string;
  name: string;
  tagline?: string | null;
  description?: string | null;
  recordLimit: number | null;
  priceInr: number;
  billingInterval?: string;
  accessMode: AccessMode;
  features: string[];
  available?: boolean;
  trialDays?: number;
  tierLabel?: string | null;
};

/** One deployment edition of an ERP product (IMS / BOS). */
export type ErpEditionHold = { held: boolean; until: string | null };

/** Cloud-SaaS and On-Premise holdings are independent: an org can hold either, both or neither. */
export type ErpEditions = {
  product: "ims" | "bos";
  saas: ErpEditionHold;
  onprem: ErpEditionHold;
};

export type ToolCatalogSku = {
  toolId: string;
  name: string;
  category: string;
  tagline?: string | null;
  description?: string | null;
  priceInr: number;
  annualPriceInr?: number | null;
  resolvedAnnualPriceInr?: number;
  annualSavingsInr?: number;
  annualSavingsPct?: number;
  billingInterval: string;
  includedFree: boolean;
  accessPolicy?: "soft_cap" | "hard_lock";
  /** Soft-cap freemium record limit while unlicensed (null = platform default). */
  unlicensedRecordLimit?: number | null;
  featured?: boolean;
  trialDays?: number;
  licensed: boolean;
  /**
   * The profile holds a licence row for this tool. Free tools read `licensed: true` without one, but still need
   * their free licence taken (see `licenseFreeTools`) before they show on Home / the profile Tools tab.
   */
  licenseHeld?: boolean;
  /** True when actively trialing or expiring within 7 days — eligible for paid conversion / early renewal. */
  canConvertOrRenew?: boolean;
  /** True when SKU has trialDays and this org has never held a license row for the tool. */
  trialEligible?: boolean;
  /** True when tool is enabled for Personal (no-GSTIN) accounts. */
  personalUsage?: boolean;
  /** Live usage & license telemetry for this tool on the active profile. */
  usage?: ToolUsageTelemetry;
  /** Admin: where the product may be sold / run (SaaS, On-Prem, or both). */
  deploymentMode?: "saas" | "onprem" | "both";
  /**
   * Per-plane holdings for any tool (Cloud SaaS licence vs On-Prem Host package).
   * Independent: holding one plane must not block buying the other later.
   */
  editions?: {
    saas: ErpEditionHold;
    onprem: ErpEditionHold;
  };
  /** IMS / BOS only: which editions (Cloud SaaS / On-Premise) the organization holds. */
  erp?: ErpEditions;
};

export type ProductPack = {
  id: string;
  name: string;
  tagline?: string | null;
  description?: string | null;
  discountPct: number;
  listPriceInr: number;
  priceInr: number;
  annualListPriceInr?: number;
  annualPriceInr?: number;
  annualSavingsInr?: number;
  highlighted?: boolean;
  toolIds: string[];
  toolCount: number;
  savingsInr: number;
  personalCompatible?: boolean;
  personalToolCount?: number;
};

export type ToolLicense = {
  toolId: string;
  name: string;
  status: string;
  periodEnd: string | null;
  recordLimitOverride?: number | null;
  businessProfileId?: number;
};

export type BillingItem = {
  toolId: string;
  name: string;
  unitPriceInr: number;
  /** Seats = business profiles licensed for this tool */
  quantity?: number;
  status: string;
  source: string | null;
  externalRef: string | null;
  periodEnd: string | null;
};

export type CartQuote = {
  lines: Array<{
    toolId: string;
    name: string;
    category: string;
    priceInr: number;
    monthlyPriceInr?: number;
    annualSavingsInr?: number;
    billingInterval: string;
  }>;
  totalInr: number;
  subtotalInr?: number;
  billingInterval: string;
  billingCycle?: BillingCycle;
  durationDays?: number;
  annualSavingsInr?: number;
  periodEndPreview?: string;
  bundleId?: string;
  packName?: string;
  listPriceInr?: number;
  savingsInr?: number;
  promo?: {
    code: string;
    description: string | null;
    discountInr: number;
    label: string;
  } | null;
  promoError?: string | null;
  availablePromos?: Array<{
    code: string;
    description: string | null;
    label: string;
    discountInr: number;
    finalTotalInr: number;
    billingCycle: "all" | BillingCycle;
    userCategory: "all" | UserCategory;
  }>;
  recommendedPack?: PackRecommendation | null;
  categoryDiscountInr?: number;
  categoryDiscountPct?: number;
  /** Pre-GST amount after category + promo discounts. */
  preTaxInr?: number;
  /** GST component (0 when not applied). */
  gstInr?: number;
  gstPricingMode?: GstPricingMode;
  /** When set, On-Prem list price is ₹0/unpublished — self-serve checkout is blocked. */
  onpremQuoteRequired?: string | null;
  /** True when IMS+BOS On-Prem lines were priced with the Suite list price. */
  suiteApplied?: boolean;
  /** Amount saved vs separate IMS+BOS On-Prem list prices when suiteApplied. */
  suiteSavingsInr?: number;
  upi?: UpiPayInfo | null;
};

export type GstPricingMode = "inclusive" | "exclusive";

export type CommercePolicy = {
  annualEnabled: boolean;
  defaultBillingCycle: BillingCycle;
  defaultAnnualMonths: number;
  monthlyDurationDays: number;
  annualDurationDays: number;
  autoSavePackNudgeEnabled: boolean;

  enterpriseMinBranches: number;
  categoryDiscountPct: {
    individual: number;
    business: number;
    enterprise: number;
  };
  allowPersonalBusinessPreview: boolean;
  showTierComparisonMatrix: boolean;

  allowBatchStartAllTrials: boolean;
  maxConcurrentTrialsPerOrg: number | null;
  earlyRenewalWindowDays: number;
  stackEarlyRenewalDays: boolean;
  renewalSweepDays: number;
  urgentWarningDays: number;
  /** When false, storefront hides Hybrid until "Need both?" disclosure (or keeps it off). */
  erpHybridPurchaseEnabled: boolean;

  gstEnabled: boolean;
  gstRatePct: number;
  gstPricingMode: GstPricingMode;
  sacCode: string;
  sellerGstin: string | null;
  proformaQuoteEnabled: boolean;
  proformaValidityDays: number;
  proformaFooterNote: string;

  promosEnabled: boolean;
  showFeaturedPromoChips: boolean;
  maxFeaturedPromoChips: number;
  defaultMaxPerOrg: number | null;
  allowPromoOnPacks: boolean;
  allowPromoOnAnnual: boolean;
  maxCombinedDiscountPct: number;

  nearLimitThresholdPct: number;
  showHomeSubscriptionStrip: boolean;
  defaultCheckoutCycleFromNudge: BillingCycle;
};

export type OnPremSkuPricing = {
  monthlyInr: number;
  yearlyInr: number;
  includedUsers: number;
  includedBranches: number;
  available: boolean;
};

/** Admin-editable On-Premise list prices (IMS / BOS / Suite + support & services). */
export type OnPremPricing = {
  ims: OnPremSkuPricing;
  bos: OnPremSkuPricing;
  suite: OnPremSkuPricing;
  supportMonthlyInr: number;
  supportYearlyInr: number;
  supportAvailable: boolean;
  supportLabel: string;
  supportDescription: string;
  servicesInstallInr: number;
  servicesMigrationInr: number;
  servicesSsoInr: number;
  servicesTrainingInr: number;
  servicesAvailable: boolean;
  showOnPublicStore: boolean;
  notes: string;
};

export const DEFAULT_ONPREM_PRICING: OnPremPricing = {
  ims: { monthlyInr: 5_000, yearlyInr: 50_000, includedUsers: 15, includedBranches: 1, available: true },
  bos: { monthlyInr: 5_000, yearlyInr: 50_000, includedUsers: 15, includedBranches: 1, available: true },
  suite: { monthlyInr: 8_000, yearlyInr: 80_000, includedUsers: 25, includedBranches: 3, available: true },
  supportMonthlyInr: 2_000,
  supportYearlyInr: 20_000,
  supportAvailable: true,
  supportLabel: "On-Premise Support",
  supportDescription: "Priority response, update guidance, and break/fix assistance for your appliance.",
  servicesInstallInr: 15_000,
  servicesMigrationInr: 25_000,
  servicesSsoInr: 10_000,
  servicesTrainingInr: 10_000,
  servicesAvailable: true,
  showOnPublicStore: true,
  notes: "Prices are exclusive of GST. Seat and branch upgrades are quoted separately.",
};

export type OnPremPricingWarning = {
  code: string;
  severity: "info" | "warn";
  message: string;
};

/** Client-side mirror of server analyzeOnPremPricing — soft checks for the admin editor. */
export function analyzeOnPremPricing(pricing: OnPremPricing): OnPremPricingWarning[] {
  const out: OnPremPricingWarning[] = [];
  const skus: Array<{ key: "ims" | "bos" | "suite"; label: string }> = [
    { key: "ims", label: "IMS" },
    { key: "bos", label: "BOS" },
    { key: "suite", label: "Suite" },
  ];
  for (const { key, label } of skus) {
    const sku = pricing[key];
    if (!sku.available) continue;
    if (sku.yearlyInr > sku.monthlyInr * 12) {
      out.push({
        code: "YEARLY_COSTLIER",
        severity: "warn",
        message: `${label} yearly is higher than 12× monthly — buyers will never pick yearly.`,
      });
    }
    if (sku.monthlyInr === 0 && sku.yearlyInr === 0) {
      out.push({
        code: "ZERO_PRICE",
        severity: "info",
        message: `${label} is listed at ₹0 — customer store will show “Custom quote”.`,
      });
    }
  }
  if (pricing.suite.available && pricing.ims.available && pricing.bos.available) {
    const comboMo = pricing.ims.monthlyInr + pricing.bos.monthlyInr;
    const comboYr = pricing.ims.yearlyInr + pricing.bos.yearlyInr;
    if (pricing.suite.monthlyInr >= comboMo && comboMo > 0) {
      out.push({
        code: "SUITE_NOT_DISCOUNTED",
        severity: "warn",
        message: `Suite monthly is not cheaper than IMS+BOS (₹${comboMo.toLocaleString("en-IN")}). Bundle usually needs a discount.`,
      });
    }
    if (pricing.suite.yearlyInr >= comboYr && comboYr > 0) {
      out.push({
        code: "SUITE_NOT_DISCOUNTED",
        severity: "warn",
        message: `Suite yearly is not cheaper than IMS+BOS (₹${comboYr.toLocaleString("en-IN")}).`,
      });
    }
  }
  const listed = skus.filter((s) => pricing[s.key].available).length;
  if (listed === 0) {
    out.push({
      code: "NO_LISTED_SKU",
      severity: "warn",
      message: "No IMS / BOS / Suite SKU is marked available.",
    });
  }
  if (!pricing.showOnPublicStore) {
    out.push({
      code: "HIDDEN_FROM_STORE",
      severity: "info",
      message: "Prices are hidden from the customer store and install kit.",
    });
  }
  return out;
}

export const DEFAULT_COMMERCE_POLICY: CommercePolicy = {
  annualEnabled: true,
  defaultBillingCycle: "month",
  defaultAnnualMonths: 10,
  monthlyDurationDays: 30,
  annualDurationDays: 365,
  autoSavePackNudgeEnabled: true,
  enterpriseMinBranches: 2,
  categoryDiscountPct: { individual: 0, business: 0, enterprise: 0 },
  allowPersonalBusinessPreview: true,
  showTierComparisonMatrix: true,
  allowBatchStartAllTrials: true,
  maxConcurrentTrialsPerOrg: null,
  earlyRenewalWindowDays: 7,
  stackEarlyRenewalDays: true,
  renewalSweepDays: 14,
  urgentWarningDays: 3,
  erpHybridPurchaseEnabled: true,
  gstEnabled: true,
  gstRatePct: 18,
  gstPricingMode: "inclusive",
  sacCode: "998314",
  sellerGstin: null,
  proformaQuoteEnabled: true,
  proformaValidityDays: 7,
  proformaFooterNote:
    "Computer-generated proforma estimate. Licenses activate automatically on payment confirmation.",
  promosEnabled: true,
  showFeaturedPromoChips: true,
  maxFeaturedPromoChips: 4,
  defaultMaxPerOrg: 1,
  allowPromoOnPacks: true,
  allowPromoOnAnnual: true,
  maxCombinedDiscountPct: 50,
  nearLimitThresholdPct: 80,
  showHomeSubscriptionStrip: true,
  defaultCheckoutCycleFromNudge: "year",
};

export type UpiPayInfo = {
  enabled: boolean;
  vpa: string;
  payeeName: string;
  amountInr: number;
  intent: string | null;
};

export type PendingUpiClaim = {
  id: number;
  status: "pending" | "rejected" | "approved" | string;
  utr: string;
  amountInr: number;
  billingCycle?: BillingCycle;
  toolIds?: string[];
  createdAt: string;
  reviewNote: string | null;
  /** Pack/bundle id when claim was a pack checkout (`pack:<id>`). */
  bundleId?: string | null;
  erpDeploymentMode?: "saas" | "onprem" | "both" | null;
  erpModesByTool?: Record<string, "saas" | "onprem" | "both">;
  suiteApplied?: boolean;
  promoCode?: string | null;
};

export type PayGatewayOption = {
  id: number;
  provider: string;
  displayName: string;
  mode: string;
  methods?: string[];
};

export type SubscriptionInfo = {
  /** IMS / BOS edition holdings (also attached to the matching catalog rows as `erp`). */
  erpEditions?: Array<ErpEditions & { toolId: string }>;
  businessProfileId: number;
  planId: string;
  planName?: string;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  paymentProvider: string | null;
  recordLimit: number | null;
  accessMode: AccessMode;
  isUnlimited: boolean;
  isPro: boolean;
  provider: string;
  userCategory?: UserCategory;
  hasGstin?: boolean;
  gstin?: string | null;
  branchCount?: number;
  plans: SubscriptionPlan[];
  catalog?: ToolCatalogSku[];
  packs?: ProductPack[];
  licenses?: ToolLicense[];
  licensedToolIds?: string[];
  billingItems?: BillingItem[];
  mrrInr?: number;
  usageSummary?: WorkspaceUsageSummary;
  usageByTool?: Record<string, ToolUsageTelemetry>;
  upi?: UpiPayInfo;
  /** Only pending / rejected — never approved (approved clears the review banner). */
  pendingClaim?: PendingUpiClaim | null;
  /** Latest claim regardless of status (debug / status strip). */
  latestClaim?: PendingUpiClaim | null;
  gateways?: PayGatewayOption[];
  commercePolicy?: CommercePolicy;
  onpremPricing?: OnPremPricing | null;
  serverTime?: string;
};

export type CheckoutResult = {
  sessionId: string;
  checkoutUrl: string | null;
  activated: boolean;
  subscription?: SubscriptionInfo;
  message?: string;
};

export type UpiClaimResult = {
  claim: { id: number; status: string; utr: string; billingCycle?: BillingCycle };
  message: string;
};

export type BillingHistoryEntry = {
  id: string;
  kind: "upi_claim" | "gateway_txn";
  reference: string;
  status: string;
  amountInr: number;
  billingCycle: BillingCycle;
  provider: string;
  toolIds: string[];
  toolNames: string[];
  payerName: string | null;
  payerEmail: string | null;
  occurredAt: string;
  reviewNote: string | null;
};

export type BillingHistoryPayload = {
  entries: BillingHistoryEntry[];
  account: {
    businessName: string | null;
    gstin: string | null;
    hasGstin: boolean;
    userCategory: UserCategory;
  };
};
