import { pool } from "../../db.js";

const KEY = "onprem_pricing";

export type OnPremSkuKey = "ims" | "bos" | "suite";

export type OnPremSkuPricing = {
  monthlyInr: number;
  yearlyInr: number;
  includedUsers: number;
  includedBranches: number;
  available: boolean;
};

export type OnPremPricing = {
  /** List prices for each On-Premise SKU (editable in Admin → Subscriptions). */
  ims: OnPremSkuPricing;
  bos: OnPremSkuPricing;
  suite: OnPremSkuPricing;

  /** Optional ongoing support retainer. */
  supportMonthlyInr: number;
  supportYearlyInr: number;
  supportAvailable: boolean;
  supportLabel: string;
  supportDescription: string;

  /** One-time professional services (install, migration, SSO, training). */
  servicesInstallInr: number;
  servicesMigrationInr: number;
  servicesSsoInr: number;
  servicesTrainingInr: number;
  servicesAvailable: boolean;

  /** When false, customer-facing surfaces hide the price cards (admin still edits them). */
  showOnPublicStore: boolean;
  notes: string;
};

export const DEFAULT_ONPREM_PRICING: OnPremPricing = {
  ims: {
    monthlyInr: 5_000,
    yearlyInr: 50_000,
    includedUsers: 15,
    includedBranches: 1,
    available: true,
  },
  bos: {
    monthlyInr: 5_000,
    yearlyInr: 50_000,
    includedUsers: 15,
    includedBranches: 1,
    available: true,
  },
  suite: {
    monthlyInr: 8_000,
    yearlyInr: 80_000,
    includedUsers: 25,
    includedBranches: 3,
    available: true,
  },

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

function clampMoney(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(10_000_000, Math.round(n)));
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function boolVal(raw: unknown, fallback: boolean): boolean {
  return typeof raw === "boolean" ? raw : fallback;
}

function skuOf(raw: unknown, fallback: OnPremSkuPricing): OnPremSkuPricing {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    monthlyInr: clampMoney(src.monthlyInr, fallback.monthlyInr),
    yearlyInr: clampMoney(src.yearlyInr, fallback.yearlyInr),
    includedUsers: clampInt(src.includedUsers, 1, 10_000, fallback.includedUsers),
    includedBranches: clampInt(src.includedBranches, 1, 500, fallback.includedBranches),
    available: boolVal(src.available, fallback.available),
  };
}

function cloneDefaults(): OnPremPricing {
  const d = DEFAULT_ONPREM_PRICING;
  return {
    ...d,
    ims: { ...d.ims },
    bos: { ...d.bos },
    suite: { ...d.suite },
  };
}

/** Pure normalizer — merges any partial / stored JSON with safe clamped defaults. */
export function normalizeOnPremPricing(raw: unknown): OnPremPricing {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = {};
    }
  }
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = {};
    }
  }
  const src =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const d = DEFAULT_ONPREM_PRICING;
  return {
    ims: skuOf(src.ims, d.ims),
    bos: skuOf(src.bos, d.bos),
    suite: skuOf(src.suite, d.suite),
    supportMonthlyInr: clampMoney(src.supportMonthlyInr, d.supportMonthlyInr),
    supportYearlyInr: clampMoney(src.supportYearlyInr, d.supportYearlyInr),
    supportAvailable: boolVal(src.supportAvailable, d.supportAvailable),
    supportLabel: String(src.supportLabel ?? d.supportLabel).trim().slice(0, 80) || d.supportLabel,
    supportDescription:
      String(src.supportDescription ?? d.supportDescription).trim().slice(0, 280) || d.supportDescription,
    servicesInstallInr: clampMoney(src.servicesInstallInr, d.servicesInstallInr),
    servicesMigrationInr: clampMoney(src.servicesMigrationInr, d.servicesMigrationInr),
    servicesSsoInr: clampMoney(src.servicesSsoInr, d.servicesSsoInr),
    servicesTrainingInr: clampMoney(src.servicesTrainingInr, d.servicesTrainingInr),
    servicesAvailable: boolVal(src.servicesAvailable, d.servicesAvailable),
    showOnPublicStore: boolVal(src.showOnPublicStore, d.showOnPublicStore),
    notes: String(src.notes ?? d.notes).trim().slice(0, 400),
  };
}

export function skuPrice(
  pricing: OnPremPricing,
  product: OnPremSkuKey,
  cycle: "month" | "year",
): number {
  const sku = pricing[product];
  return cycle === "year" ? sku.yearlyInr : sku.monthlyInr;
}

/** Yearly saving vs paying monthly for 12 months (0 when yearly is not cheaper). */
export function yearlySavingInr(sku: OnPremSkuPricing): number {
  return Math.max(0, sku.monthlyInr * 12 - sku.yearlyInr);
}

export type OnPremPricingWarning = {
  code:
    | "YEARLY_COSTLIER"
    | "SUITE_NOT_DISCOUNTED"
    | "ZERO_PRICE"
    | "HIDDEN_FROM_STORE"
    | "NO_LISTED_SKU"
    | "SUPPORT_WITHOUT_SKU";
  severity: "info" | "warn";
  message: string;
};

/** Soft checks for the admin editor — never blocks save, surfaces pricing mistakes. */
export function analyzeOnPremPricing(pricing: OnPremPricing): OnPremPricingWarning[] {
  const out: OnPremPricingWarning[] = [];
  const skus: Array<{ key: OnPremSkuKey; label: string }> = [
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
        message: `${label} yearly (₹${sku.yearlyInr.toLocaleString("en-IN")}) is higher than 12× monthly — buyers will never pick yearly.`,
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
        message: `Suite monthly (₹${pricing.suite.monthlyInr.toLocaleString("en-IN")}) is not cheaper than IMS+BOS (₹${comboMo.toLocaleString("en-IN")}). Bundle usually needs a discount.`,
      });
    }
    if (pricing.suite.yearlyInr >= comboYr && comboYr > 0) {
      out.push({
        code: "SUITE_NOT_DISCOUNTED",
        severity: "warn",
        message: `Suite yearly (₹${pricing.suite.yearlyInr.toLocaleString("en-IN")}) is not cheaper than IMS+BOS (₹${comboYr.toLocaleString("en-IN")}).`,
      });
    }
  }
  const listed = skus.filter((s) => pricing[s.key].available).length;
  if (listed === 0) {
    out.push({
      code: "NO_LISTED_SKU",
      severity: "warn",
      message: "No IMS / BOS / Suite SKU is marked available — customers will only see support/services if those are on.",
    });
  }
  if (!pricing.showOnPublicStore) {
    out.push({
      code: "HIDDEN_FROM_STORE",
      severity: "info",
      message: "Prices are hidden from the customer store and install kit. Admins can still edit and issue licenses.",
    });
  }
  if (listed === 0 && (pricing.supportAvailable || pricing.servicesAvailable)) {
    out.push({
      code: "SUPPORT_WITHOUT_SKU",
      severity: "info",
      message: "Support/services are offered without a listed product SKU — unusual, but allowed for quote-led sales.",
    });
  }
  return out;
}

export async function getOnPremPricing(): Promise<OnPremPricing> {
  try {
    const [rows] = await pool.query(`SELECT value FROM platform_config WHERE config_key = :key`, {
      key: KEY,
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return cloneDefaults();
    return normalizeOnPremPricing((row as { value: unknown }).value);
  } catch {
    return cloneDefaults();
  }
}

export async function saveOnPremPricing(patch: Partial<OnPremPricing>): Promise<OnPremPricing> {
  const current = await getOnPremPricing();
  const merged = normalizeOnPremPricing({
    ...current,
    ...patch,
    ims: { ...current.ims, ...(patch.ims ?? {}) },
    bos: { ...current.bos, ...(patch.bos ?? {}) },
    suite: { ...current.suite, ...(patch.suite ?? {}) },
  });
  await pool.query(
    `INSERT INTO platform_config (config_key, value) VALUES (:key, CAST(:value AS JSON))
     ON DUPLICATE KEY UPDATE value = CAST(:value AS JSON)`,
    { key: KEY, value: JSON.stringify(merged) },
  );
  return merged;
}

export async function resetOnPremPricing(): Promise<OnPremPricing> {
  const fresh = normalizeOnPremPricing(DEFAULT_ONPREM_PRICING);
  await pool.query(
    `INSERT INTO platform_config (config_key, value) VALUES (:key, CAST(:value AS JSON))
     ON DUPLICATE KEY UPDATE value = CAST(:value AS JSON)`,
    { key: KEY, value: JSON.stringify(fresh) },
  );
  return fresh;
}

/** Public customer-facing payload — omits nothing sensitive; respects showOnPublicStore. */
export function publicOnPremPricing(pricing: OnPremPricing): OnPremPricing | null {
  return pricing.showOnPublicStore ? pricing : null;
}

export function erpProductForToolId(toolId: string): OnPremSkuKey | null {
  const id = toolId.toLowerCase();
  if (id === "imsdealer" || id === "ims") return "ims";
  if (id === "bos") return "bos";
  return null;
}

export type QuoteLineLike = {
  toolId: string;
  name: string;
  priceInr: number;
  monthlyPriceInr?: number;
  annualSavingsInr?: number;
};

export type ErpMode = "saas" | "onprem" | "both";

export type ApplyOnPremResult<T extends QuoteLineLike> = {
  lines: T[];
  totalInr: number;
  annualSavingsInr: number;
  applied: boolean;
  suiteApplied: boolean;
  suiteSavingsInr: number;
};

function modeForTool(
  toolId: string,
  opts: { mode?: ErpMode | null; modesByToolId?: Record<string, ErpMode | null | undefined> },
): ErpMode | null {
  const per = opts.modesByToolId?.[toolId];
  if (per === "saas" || per === "onprem" || per === "both") return per;
  const global = opts.mode ?? null;
  if (global === "saas" || global === "onprem" || global === "both") return global;
  return null;
}

/** Parse `imsdealer:onprem,bos:saas` or JSON object into a mode map. */
export function parseErpModesByTool(raw: unknown): Record<string, ErpMode> {
  const out: Record<string, ErpMode> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const mode = String(v ?? "").toLowerCase();
      if (mode === "saas" || mode === "onprem" || mode === "both") out[k] = mode;
    }
    return out;
  }
  const text = String(raw ?? "").trim();
  if (!text) return out;
  if (text.startsWith("{")) {
    try {
      return parseErpModesByTool(JSON.parse(text) as unknown);
    } catch {
      return out;
    }
  }
  for (const part of text.split(/[,;]/)) {
    const [idRaw, modeRaw] = part.split(/[:=]/);
    const id = String(idRaw ?? "").trim();
    const mode = String(modeRaw ?? "").trim().toLowerCase();
    if (!id) continue;
    if (mode === "saas" || mode === "onprem" || mode === "both") out[id] = mode;
  }
  return out;
}

export function serializeErpModesByTool(map: Record<string, ErpMode>): string {
  return Object.entries(map)
    .filter(([, m]) => m === "saas" || m === "onprem" || m === "both")
    .map(([id, m]) => `${id}:${m}`)
    .sort()
    .join(",");
}

/**
 * Apply admin On-Prem list prices to cart lines.
 * - onprem: replace cloud SKU with IMS/BOS (or Suite) list price
 * - both: cloud + On-Prem add-on
 * - saas / null: unchanged
 * Suite deal when both IMS+BOS lines are priced as pure On-Prem and Suite is cheaper.
 */
export function applyOnPremListPricesToLines<T extends QuoteLineLike>(
  lines: T[],
  opts: {
    mode?: ErpMode | null;
    modesByToolId?: Record<string, ErpMode | null | undefined>;
    cycle: "month" | "year";
    pricing: OnPremPricing;
  },
): ApplyOnPremResult<T> {
  const cycle = opts.cycle;
  const pricing = opts.pricing;
  const effectiveModes = new Map<string, ErpMode | null>();
  for (const line of lines) {
    effectiveModes.set(line.toolId, modeForTool(line.toolId, opts));
  }

  const anyNonSaas = [...effectiveModes.values()].some((m) => m === "onprem" || m === "both");
  if (!anyNonSaas) {
    const totalInr = lines.reduce((s, l) => s + l.priceInr, 0);
    const annualSavingsInr = lines.reduce((s, l) => s + (l.annualSavingsInr ?? 0), 0);
    return { lines, totalInr, annualSavingsInr, applied: false, suiteApplied: false, suiteSavingsInr: 0 };
  }

  const onpremProductTools = lines.filter((l) => {
    const product = erpProductForToolId(l.toolId);
    return product && effectiveModes.get(l.toolId) === "onprem";
  });
  const onpremProducts = [
    ...new Set(onpremProductTools.map((l) => erpProductForToolId(l.toolId)!)),
  ];

  let suiteUnit: number | null = null;
  let suiteSavingsInr = 0;
  if (
    onpremProducts.includes("ims") &&
    onpremProducts.includes("bos") &&
    pricing.suite.available &&
    pricing.ims.available &&
    pricing.bos.available
  ) {
    const imsP = skuPrice(pricing, "ims", cycle);
    const bosP = skuPrice(pricing, "bos", cycle);
    const suiteP = skuPrice(pricing, "suite", cycle);
    if (suiteP < imsP + bosP) {
      suiteUnit = suiteP;
      suiteSavingsInr = imsP + bosP - suiteP;
    }
  }

  let annualSavingsInr = 0;
  const next = lines.map((line) => {
    const product = erpProductForToolId(line.toolId);
    const mode = effectiveModes.get(line.toolId) ?? null;
    if (!product || !mode || mode === "saas") {
      annualSavingsInr += line.annualSavingsInr ?? 0;
      return line;
    }

    const sku = pricing[product];
    if (!sku.available && mode === "onprem") {
      return {
        ...line,
        name: `${line.name} (On-Premise — quote)`,
        priceInr: 0,
        monthlyPriceInr: 0,
        annualSavingsInr: 0,
      };
    }
    if (!sku.available && mode === "both") {
      // Cloud seat still charges; On-Prem add-on needs sales — do not block cloud checkout.
      annualSavingsInr += line.annualSavingsInr ?? 0;
      return {
        ...line,
        name: `${line.name} (Cloud; On-Premise quote)`,
      };
    }

    const listMonthly = sku.monthlyInr;
    const listYearly = sku.yearlyInr;
    let onpremUnit = cycle === "year" ? listYearly : listMonthly;
    const usingSuite = suiteUnit != null && mode === "onprem";
    if (usingSuite) {
      onpremUnit = Math.round(suiteUnit! / onpremProducts.length);
    }
    const onpremMonthly = usingSuite
      ? Math.round(skuPrice(pricing, "suite", "month") / onpremProducts.length)
      : listMonthly;
    const onpremYearly = usingSuite
      ? Math.round(skuPrice(pricing, "suite", "year") / onpremProducts.length)
      : listYearly;
    const onpremAnnualSave = Math.max(0, onpremMonthly * 12 - onpremYearly);

    if (mode === "onprem") {
      const save = cycle === "year" ? onpremAnnualSave : 0;
      annualSavingsInr += save;
      return {
        ...line,
        name: usingSuite ? `${line.name} (On-Premise Suite)` : `${line.name} (On-Premise)`,
        priceInr: onpremUnit,
        monthlyPriceInr: onpremMonthly,
        annualSavingsInr: save,
      };
    }

    const cloudUnit = line.priceInr;
    const cloudMonthly = line.monthlyPriceInr ?? cloudUnit;
    const combined = cloudUnit + onpremUnit;
    const combinedMonthly = cloudMonthly + onpremMonthly;
    const cloudSave = line.annualSavingsInr ?? 0;
    const save = cycle === "year" ? cloudSave + onpremAnnualSave : 0;
    annualSavingsInr += save;
    return {
      ...line,
      name: `${line.name} (Cloud + On-Premise)`,
      priceInr: combined,
      monthlyPriceInr: combinedMonthly,
      annualSavingsInr: save,
    };
  });

  if (suiteUnit != null) {
    const erpIdx = next
      .map((l, i) => (erpProductForToolId(l.toolId) && effectiveModes.get(l.toolId) === "onprem" ? i : -1))
      .filter((i) => i >= 0);
    const sum = erpIdx.reduce((s, i) => s + next[i]!.priceInr, 0);
    const drift = suiteUnit - sum;
    if (drift !== 0 && erpIdx.length > 0) {
      const last = erpIdx[erpIdx.length - 1]!;
      next[last] = { ...next[last]!, priceInr: next[last]!.priceInr + drift };
    }
  }

  const totalInr = next.reduce((s, l) => s + l.priceInr, 0);
  return {
    lines: next,
    totalInr,
    annualSavingsInr,
    applied: true,
    suiteApplied: suiteUnit != null,
    suiteSavingsInr,
  };
}

/**
 * Self-serve block for mixed per-tool modes. Cloud-only / both with unpublished On-Prem
 * is allowed (cloud charges); pure onprem with zero/unpublished/hidden still blocks.
 */
export function onPremSelfServeBlockReasonForModes(
  toolIds: string[],
  opts: {
    mode?: ErpMode | null;
    modesByToolId?: Record<string, ErpMode | null | undefined>;
    cycle: "month" | "year";
    pricing: OnPremPricing;
  },
): string | null {
  const pricing = opts.pricing;
  const relevant = toolIds.filter((id) => {
    if (!erpProductForToolId(id)) return false;
    const m = modeForTool(id, opts);
    return m === "onprem" || m === "both";
  });
  if (relevant.length === 0) return null;

  if (relevant.some((id) => modeForTool(id, opts) === "onprem") && !pricing.showOnPublicStore) {
    return "On-Premise list prices are hidden. Contact Justxsystems sales for a custom quote.";
  }

  const pureOnprem = relevant.filter((id) => modeForTool(id, opts) === "onprem");
  const products = [
    ...new Set(pureOnprem.map((id) => erpProductForToolId(id)).filter((p): p is "ims" | "bos" => Boolean(p))),
  ];

  const useSuite =
    products.includes("ims") &&
    products.includes("bos") &&
    pricing.suite.available &&
    skuPrice(pricing, "suite", opts.cycle) <
      skuPrice(pricing, "ims", opts.cycle) + skuPrice(pricing, "bos", opts.cycle);

  if (useSuite) {
    if (skuPrice(pricing, "suite", opts.cycle) === 0) {
      return "IMS + BOS Suite On-Premise needs a custom quote. Contact Justxsystems sales.";
    }
  } else {
    for (const product of products) {
      const sku = pricing[product];
      if (!sku.available) {
        return `${product.toUpperCase()} On-Premise is not available for online purchase. Contact Justxsystems sales.`;
      }
      if (skuPrice(pricing, product, opts.cycle) === 0) {
        return `${product.toUpperCase()} On-Premise needs a custom quote. Contact Justxsystems sales.`;
      }
    }
  }

  // both + unpublished/zero: do not block (cloud still payable)
  return null;
}

/** Backward-compatible wrapper: single global mode. */
export function onPremSelfServeBlockReason(
  toolIds: string[],
  mode: "saas" | "onprem" | "both" | null | undefined,
  cycle: "month" | "year",
  pricing: OnPremPricing,
): string | null {
  return onPremSelfServeBlockReasonForModes(toolIds, { mode: mode ?? null, cycle, pricing });
}
