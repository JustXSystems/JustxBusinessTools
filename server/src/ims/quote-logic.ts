/**
 * Pure business logic for IMS Quotations — 100% calculation, numbering, terms,
 * and settings parity with Quotation Generator V1, plus IMS-native helpers.
 */

import {
  JUSTX_SOFTWARE_CATEGORIES,
  JUSTX_SOFTWARE_ENGAGEMENTS,
  formatQuoteMonthStamp,
  isJustxSoftwareGstin,
  type QuoteDateSeparator,
} from "@jbt/shared";
import { round2 } from "./logic.js";

export const QUOTE_CATEGORIES = ["solar", "ups", "battery", "inverter", "other"] as const;
/** Built-in category keys (seed defaults). Tenant catalogs may add custom slug keys. */
export type BuiltinQuoteCategory = (typeof QUOTE_CATEGORIES)[number];
/** Category key stored on quotes / taxonomy — built-in or custom slug (max 24). */
export type QuoteCategory = string;

export const QUOTE_ENGAGEMENTS = ["epc", "amc", "srv", "setup", "sale", "pm", "stin", "gsr", "misc"] as const;
export type BuiltinQuoteEngagement = (typeof QUOTE_ENGAGEMENTS)[number];
export type QuoteEngagement = string;

const TAXONOMY_KEY_RE = /^[a-z][a-z0-9_]{0,23}$/;

export function isValidTaxonomyKey(raw: unknown): boolean {
  return TAXONOMY_KEY_RE.test(String(raw ?? "").trim().toLowerCase());
}

export function isBuiltinQuoteCategory(key: string): key is BuiltinQuoteCategory {
  return (QUOTE_CATEGORIES as readonly string[]).includes(key);
}

export function isBuiltinQuoteEngagement(key: string): key is BuiltinQuoteEngagement {
  return (QUOTE_ENGAGEMENTS as readonly string[]).includes(key);
}

/** Slug a label into a unique taxonomy key. */
export function slugTaxonomyKey(label: string, used: Set<string>, fallbackPrefix = "item"): string {
  let base = String(label ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
  if (!base || !/^[a-z]/.test(base)) base = `${fallbackPrefix}_${base || "x"}`.slice(0, 20);
  if (!isValidTaxonomyKey(base)) base = `${fallbackPrefix}_x`;
  if (!used.has(base)) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base.slice(0, 20)}_${i}`.slice(0, 24);
    if (!used.has(candidate) && isValidTaxonomyKey(candidate)) return candidate;
  }
  return `${fallbackPrefix}_${Date.now().toString(36)}`.slice(0, 24);
}

export function sanitizeTaxonomyCode(raw: unknown, fallback: string): string {
  const next = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
  return next || fallback;
}

export const QUOTE_STATUSES = ["draft", "submitted", "sent", "approved", "rejected", "cancelled"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_NUMBERING_MODES = ["v1_category", "ims_fy"] as const;
export type QuoteNumberingMode = (typeof QUOTE_NUMBERING_MODES)[number];

export const QUOTE_CATEGORY_META: Record<BuiltinQuoteCategory, { label: string; code: string }> = {
  solar: { label: "Solar", code: "SOL" },
  ups: { label: "UPS", code: "UPS" },
  battery: { label: "Battery", code: "BAT" },
  inverter: { label: "Inverter", code: "INV" },
  other: { label: "Other", code: "OTH" },
};

export const QUOTE_ENGAGEMENT_META: Record<BuiltinQuoteEngagement, { label: string; code: string }> = {
  epc: { label: "Installation (EPC)", code: "EPC" },
  amc: { label: "AMC", code: "AMC" },
  srv: { label: "Repair", code: "RPR" },
  setup: { label: "Setup", code: "STP" },
  sale: { label: "Sale", code: "SEL" },
  pm: { label: "Preventive Maintenance", code: "PM" },
  stin: { label: "Site Inspection", code: "STIN" },
  gsr: { label: "General Service", code: "GSR" },
  misc: { label: "Other", code: "OTH" },
};

const CATEGORY_ENGAGEMENT_OVERRIDES: Partial<
  Record<BuiltinQuoteCategory, Partial<Record<BuiltinQuoteEngagement, { label: string; code: string }>>>
> = {
  solar: {
    epc: { label: "Installation", code: "INST" },
    amc: { label: "Annual Maintenance -AMC", code: "AMC" },
    srv: { label: "Repair Works", code: "RPW" },
  },
  ups: {
    setup: { label: "Installation", code: "INST" },
    amc: { label: "Annual Maintenance -AMC", code: "AMC" },
    srv: { label: "Repair Works", code: "RPW" },
    sale: { label: "Sales", code: "SEL" },
  },
  inverter: {
    setup: { label: "Installation", code: "INST" },
    srv: { label: "Repair Works", code: "RPW" },
    sale: { label: "Sales", code: "SEL" },
  },
  battery: { sale: { label: "Sales", code: "SEL" } },
  other: {
    sale: { label: "Sales", code: "SEL" },
    srv: { label: "Repair Works", code: "RPR" },
  },
};

export function quoteEngMeta(category: QuoteCategory, engagement: QuoteEngagement) {
  const engKey = isBuiltinQuoteEngagement(engagement) ? engagement : "misc";
  const catKey = isBuiltinQuoteCategory(category) ? category : "other";
  const base = QUOTE_ENGAGEMENT_META[engKey];
  const override = CATEGORY_ENGAGEMENT_OVERRIDES[catKey]?.[engKey];
  return override ? { ...base, ...override } : base;
}

/** Default Category → For matrix (V1 / dealer-native). */
export const DEFAULT_CATEGORY_ENGAGEMENTS: Record<BuiltinQuoteCategory, BuiltinQuoteEngagement[]> = {
  solar: ["epc", "amc", "srv", "pm"],
  ups: ["setup", "amc", "srv", "sale", "pm", "stin"],
  battery: ["sale", "pm"],
  inverter: ["setup", "srv", "sale"],
  other: ["sale", "stin", "srv", "misc", "gsr"],
};

export type QuoteTaxonomyCategory = {
  key: QuoteCategory;
  label: string;
  code: string;
  enabled: boolean;
};

export type QuoteTaxonomyEngagement = {
  key: QuoteEngagement;
  label: string;
  code: string;
  enabled: boolean;
};

export type QuoteTaxonomy = {
  categories: QuoteTaxonomyCategory[];
  engagements: QuoteTaxonomyEngagement[];
  byCategory: Record<string, QuoteEngagement[]>;
  /** Per Category/For display label overrides (composer “For” labels). */
  labelOverrides: Record<string, Record<string, string>>;
};

function defaultLabelOverrides(): QuoteTaxonomy["labelOverrides"] {
  const out: QuoteTaxonomy["labelOverrides"] = {};
  for (const cat of QUOTE_CATEGORIES) {
    const row = CATEGORY_ENGAGEMENT_OVERRIDES[cat];
    if (!row) continue;
    const labels: Record<string, string> = {};
    for (const [eng, meta] of Object.entries(row)) {
      if (meta?.label) labels[eng] = meta.label;
    }
    out[cat] = labels;
  }
  return out;
}

export function defaultQuoteTaxonomy(): QuoteTaxonomy {
  return {
    categories: QUOTE_CATEGORIES.map((key) => ({
      key,
      label: QUOTE_CATEGORY_META[key].label,
      code: QUOTE_CATEGORY_META[key].code,
      enabled: true,
    })),
    engagements: QUOTE_ENGAGEMENTS.map((key) => ({
      key,
      label: QUOTE_ENGAGEMENT_META[key].label,
      code: QUOTE_ENGAGEMENT_META[key].code,
      enabled: true,
    })),
    byCategory: {
      solar: [...DEFAULT_CATEGORY_ENGAGEMENTS.solar],
      ups: [...DEFAULT_CATEGORY_ENGAGEMENTS.ups],
      battery: [...DEFAULT_CATEGORY_ENGAGEMENTS.battery],
      inverter: [...DEFAULT_CATEGORY_ENGAGEMENTS.inverter],
      other: [...DEFAULT_CATEGORY_ENGAGEMENTS.other],
    },
    labelOverrides: defaultLabelOverrides(),
  };
}

function clipTaxLabel(v: unknown, max: number, fallback: string): string {
  const s = String(v ?? "").trim().slice(0, max);
  return s || fallback;
}

function parseTaxonomyKey(raw: unknown): string | null {
  const s = String(raw ?? "").trim().toLowerCase();
  return isValidTaxonomyKey(s) ? s : null;
}

export function normalizeQuoteTaxonomy(raw: unknown): QuoteTaxonomy {
  const base = defaultQuoteTaxonomy();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;

  const catByKey = new Map(base.categories.map((c) => [c.key, { ...c }]));
  const inputCatOrder: string[] = [];
  if (Array.isArray(obj.categories)) {
    for (const row of obj.categories) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const key = parseTaxonomyKey(r.key);
      if (!key) continue;
      const prev = catByKey.get(key);
      const fallbackLabel = prev?.label || key.replace(/_/g, " ");
      const fallbackCode = prev?.code || key.slice(0, 3).toUpperCase() || "CAT";
      if (!inputCatOrder.includes(key)) inputCatOrder.push(key);
      catByKey.set(key, {
        key,
        label: clipTaxLabel(r.label, 40, fallbackLabel),
        code: sanitizeTaxonomyCode(r.code, fallbackCode),
        enabled: typeof r.enabled === "boolean" ? r.enabled : (prev?.enabled ?? true),
      });
    }
  }
  const categories: QuoteTaxonomy["categories"] = [];
  const seenCat = new Set<string>();
  const pushCat = (key: string) => {
    const row = catByKey.get(key);
    if (!row || seenCat.has(key)) return;
    seenCat.add(key);
    categories.push(row);
  };
  if (inputCatOrder.length) {
    for (const key of inputCatOrder) pushCat(key);
    for (const key of QUOTE_CATEGORIES) pushCat(key);
    for (const key of catByKey.keys()) pushCat(key);
  } else {
    for (const key of QUOTE_CATEGORIES) pushCat(key);
    for (const key of catByKey.keys()) pushCat(key);
  }
  if (!categories.some((c) => c.enabled)) categories[0]!.enabled = true;

  const engByKey = new Map(base.engagements.map((e) => [e.key, { ...e }]));
  const inputEngOrder: string[] = [];
  if (Array.isArray(obj.engagements)) {
    for (const row of obj.engagements) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const key = parseTaxonomyKey(r.key);
      if (!key) continue;
      const prev = engByKey.get(key);
      const fallbackLabel = prev?.label || key.replace(/_/g, " ");
      const fallbackCode = prev?.code || key.slice(0, 3).toUpperCase() || "FOR";
      if (!inputEngOrder.includes(key)) inputEngOrder.push(key);
      engByKey.set(key, {
        key,
        label: clipTaxLabel(r.label, 60, fallbackLabel),
        code: sanitizeTaxonomyCode(r.code, fallbackCode),
        enabled: typeof r.enabled === "boolean" ? r.enabled : (prev?.enabled ?? true),
      });
    }
  }
  const engagements: QuoteTaxonomy["engagements"] = [];
  const seenEng = new Set<string>();
  const pushEng = (key: string) => {
    const row = engByKey.get(key);
    if (!row || seenEng.has(key)) return;
    seenEng.add(key);
    engagements.push(row);
  };
  if (inputEngOrder.length) {
    for (const key of inputEngOrder) pushEng(key);
    for (const key of QUOTE_ENGAGEMENTS) pushEng(key);
    for (const key of engByKey.keys()) pushEng(key);
  } else {
    for (const key of QUOTE_ENGAGEMENTS) pushEng(key);
    for (const key of engByKey.keys()) pushEng(key);
  }
  if (!engagements.some((e) => e.enabled)) engagements[0]!.enabled = true;

  const knownEng = new Set(engagements.map((e) => e.key));
  const byCategory: Record<string, QuoteEngagement[]> = { ...base.byCategory };
  const rawBy =
    obj.byCategory && typeof obj.byCategory === "object" && !Array.isArray(obj.byCategory)
      ? (obj.byCategory as Record<string, unknown>)
      : {};
  for (const cat of categories) {
    const list = rawBy[cat.key];
    if (!Array.isArray(list)) {
      if (!byCategory[cat.key]) byCategory[cat.key] = ["sale"];
      continue;
    }
    const next = list
      .map((x) => parseTaxonomyKey(x))
      .filter((e): e is string => e != null && knownEng.has(e))
      .filter((e, i, arr) => arr.indexOf(e) === i);
    byCategory[cat.key] = next.length
      ? next
      : isBuiltinQuoteCategory(cat.key)
        ? [...DEFAULT_CATEGORY_ENGAGEMENTS[cat.key]]
        : ["sale"];
  }

  const labelOverrides: QuoteTaxonomy["labelOverrides"] = { ...base.labelOverrides };
  const rawOverrides =
    obj.labelOverrides && typeof obj.labelOverrides === "object" && !Array.isArray(obj.labelOverrides)
      ? (obj.labelOverrides as Record<string, unknown>)
      : {};
  for (const cat of categories) {
    const row = rawOverrides[cat.key];
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const out: Record<string, string> = { ...(labelOverrides[cat.key] ?? {}) };
    for (const [engKey, label] of Object.entries(row as Record<string, unknown>)) {
      if (!knownEng.has(engKey)) continue;
      if (typeof label !== "string" || !label.trim()) {
        delete out[engKey];
        continue;
      }
      out[engKey] = label.trim().slice(0, 60);
    }
    labelOverrides[cat.key] = out;
  }

  return { categories, engagements, byCategory, labelOverrides };
}

const JUSTX_ENG_KEYS = new Set(JUSTX_SOFTWARE_ENGAGEMENTS.map((e) => e.key));
const JUSTX_CAT_KEYS = new Set(JUSTX_SOFTWARE_CATEGORIES.map((c) => c.key));

/** Software-services catalog for JustX GSTIN 29AAXFJ3720F1Z1. */
export function justxSoftwareQuoteTaxonomy(): QuoteTaxonomy {
  const def = defaultQuoteTaxonomy();
  const engKeys = JUSTX_SOFTWARE_ENGAGEMENTS.map((e) => e.key);
  const categories = [
    ...JUSTX_SOFTWARE_CATEGORIES.map((c) => ({
      key: c.key,
      label: c.label,
      code: c.code,
      enabled: true,
    })),
    ...QUOTE_CATEGORIES.filter((k) => !JUSTX_CAT_KEYS.has(k)).map((key) => {
      const base = def.categories.find((c) => c.key === key)!;
      return { key, label: base.label, code: base.code, enabled: false };
    }),
  ];
  const engagements = [
    ...JUSTX_SOFTWARE_ENGAGEMENTS.map((e) => ({
      key: e.key,
      label: e.label,
      code: e.code,
      enabled: true,
    })),
    ...QUOTE_ENGAGEMENTS.filter((k) => !JUSTX_ENG_KEYS.has(k)).map((key) => {
      const base = def.engagements.find((e) => e.key === key)!;
      return { key, label: base.label, code: base.code, enabled: false };
    }),
  ];
  const byCategory: Record<string, QuoteEngagement[]> = {};
  for (const cat of categories) {
    byCategory[cat.key] = cat.enabled ? [...engKeys] : ["sale"];
  }
  return normalizeQuoteTaxonomy({
    categories,
    engagements,
    byCategory,
    labelOverrides: {},
  });
}

/** Seed JustX software Category/For lists when that GSTIN still lacks Website. */
export function ensureGstinQuoteTaxonomy(gstin: string | null | undefined, raw: unknown): QuoteTaxonomy {
  const tax = normalizeQuoteTaxonomy(raw);
  if (!isJustxSoftwareGstin(gstin)) return tax;
  if (tax.categories.some((c) => c.key === "website" && c.enabled)) return tax;
  return justxSoftwareQuoteTaxonomy();
}

/** Enabled categories for pickers. */
export function enabledQuoteCategories(tax: QuoteTaxonomy): QuoteTaxonomyCategory[] {
  return tax.categories.filter((c) => c.enabled);
}

/** Enabled For options under a category (intersection of matrix + enabled engagements). */
export function engagementsForCategory(tax: QuoteTaxonomy, category: QuoteCategory): QuoteEngagement[] {
  const cat = normalizeQuoteCategory(category, tax);
  const enabledEng = new Set(tax.engagements.filter((e) => e.enabled).map((e) => e.key));
  const fallback = isBuiltinQuoteCategory(cat) ? DEFAULT_CATEGORY_ENGAGEMENTS[cat] : (["sale"] as QuoteEngagement[]);
  const list = (tax.byCategory[cat] ?? fallback).filter((e) => enabledEng.has(e));
  if (list.length) return list;
  const fb = fallback.filter((e) => enabledEng.has(e));
  return fb.length ? fb : ["sale"];
}

export function taxonomyEngMeta(
  tax: QuoteTaxonomy,
  category: QuoteCategory,
  engagement: QuoteEngagement,
): { label: string; code: string } {
  const cat = normalizeQuoteCategory(category, tax);
  const eng = normalizeQuoteEngagement(engagement, tax);
  const base =
    tax.engagements.find((e) => e.key === eng) ??
    (isBuiltinQuoteEngagement(eng) ? QUOTE_ENGAGEMENT_META[eng] : { label: eng, code: eng.slice(0, 3).toUpperCase() });
  const overrideLabel = tax.labelOverrides[cat]?.[eng];
  const builtIn =
    isBuiltinQuoteCategory(cat) && isBuiltinQuoteEngagement(eng)
      ? CATEGORY_ENGAGEMENT_OVERRIDES[cat]?.[eng]
      : undefined;
  return {
    label: overrideLabel || builtIn?.label || base.label,
    code: base.code || builtIn?.code || (isBuiltinQuoteEngagement(eng) ? QUOTE_ENGAGEMENT_META[eng].code : eng.slice(0, 3).toUpperCase()),
  };
}

/** Built-in For key `misc` ("Other"), custom key `other`, or a resolved label that starts with "Other". */
export function isOtherEngagement(engagement: QuoteEngagement | string, resolvedLabel?: string): boolean {
  const key = String(engagement ?? "")
    .trim()
    .toLowerCase();
  if (key === "misc" || key === "other") return true;
  return /^other\b/i.test(String(resolvedLabel ?? "").trim());
}

export function taxonomyTypeLabel(
  tax: QuoteTaxonomy,
  category: QuoteCategory,
  engagement: QuoteEngagement,
  categoryCustomLabel?: string,
  engagementCustomLabel?: string,
): string {
  const cat = normalizeQuoteCategory(category, tax);
  const eng = normalizeQuoteEngagement(engagement, tax);
  const catMeta =
    tax.categories.find((c) => c.key === cat) ??
    (isBuiltinQuoteCategory(cat) ? QUOTE_CATEGORY_META[cat] : { label: cat, code: cat.slice(0, 3).toUpperCase() });
  const engResolved = taxonomyEngMeta(tax, cat, eng);
  const catLabel = cat === "other" && categoryCustomLabel?.trim() ? categoryCustomLabel.trim() : catMeta.label;
  const engLabel =
    isOtherEngagement(eng, engResolved.label) && engagementCustomLabel?.trim()
      ? engagementCustomLabel.trim()
      : engResolved.label;
  return `${catLabel} — ${engLabel}`;
}

export type QuoteLineInput = {
  id?: string;
  itemId?: string | null;
  sku?: string | null;
  desc: string;
  hsn?: string | null;
  unit?: string | null;
  qty: number | string;
  rate: number | string;
  gst: number | string;
  discount?: number | string;
};

export type QuoteExtraCharge = {
  label: string;
  amount: number | string;
  gst: number | string;
};

export type QuoteGstOverride = {
  mode: "auto" | "manual";
  cgst: number | string | null;
  sgst: number | string | null;
  igst: number | string | null;
};

export type QuoteDocumentDiscount = {
  mode: "percent" | "fixed";
  value: number | string;
};

export type QuoteRoundOffMode = "off" | "nearest" | "manual";

export type QuoteComputedTotals = {
  subtotal: number;
  subtotalGst: number;
  totalGst: number;
  oldBuybackLess: number;
  discountTotal: number;
  lineDiscountTotal: number;
  documentDiscountAmount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  totalTax: number;
  grand: number;
  roundOff: number;
  interState: boolean;
  isManual: boolean;
  exBase: number;
  exGstRate: number;
  exGstAmt: number;
  exTotal: number;
};

function resolveDocumentDiscountAmount(
  discount: QuoteDocumentDiscount | null | undefined,
  baseAfterLineDiscounts: number,
): number {
  if (!discount) return 0;
  const base = Math.max(0, Number.isFinite(baseAfterLineDiscounts) ? baseAfterLineDiscounts : 0);
  const raw = Number(discount.value);
  if (!Number.isFinite(raw) || raw <= 0 || base <= 0) return 0;
  if (discount.mode === "fixed") return Math.min(base, raw);
  const pct = Math.min(100, Math.max(0, raw));
  return (base * pct) / 100;
}

/**
 * Exact 1:1 parity with `web/lib/quotation-v1/compute.ts`.
 * Negative line amounts are treated as old-buyback / trade-in deductions (excluded from GST).
 */
export function computeQuoteTotals(input: {
  items: ReadonlyArray<QuoteLineInput>;
  extraCharge?: QuoteExtraCharge | null;
  gstOverride?: QuoteGstOverride | null;
  documentDiscount?: QuoteDocumentDiscount | null;
  roundOffMode?: QuoteRoundOffMode | null;
  roundOffManual?: number | string | null;
  customerState?: string | null;
  companyState?: string | null;
}): QuoteComputedTotals {
  const cState = String(input.customerState ?? "").trim();
  const bState = String(input.companyState ?? "").trim();
  const interState = Boolean(cState && bState && cState !== bState);

  let subtotal = 0;
  let oldBuybackLess = 0;
  let subtotalGst = 0;
  let lineDiscountTotal = 0;
  let itemsTaxable = 0;
  const gstBuckets: Record<number, number> = {};

  for (const it of input.items ?? []) {
    const gross = (Number(it.qty) || 0) * (Number(it.rate) || 0);
    if (gross < 0) {
      oldBuybackLess += gross;
      continue;
    }
    const commonRaw = input.documentDiscount?.value;
    const commonDisc = commonRaw == null || commonRaw === "" ? 0 : Number(commonRaw);
    const lineDiscPct =
      Number.isFinite(commonDisc) && commonDisc > 0
        ? 0
        : Math.min(100, Math.max(0, Number(it.discount) || 0));
    const disc = gross * (lineDiscPct / 100);
    const net = gross - disc;
    subtotal += gross;
    lineDiscountTotal += disc;
    itemsTaxable += net;
    const rate = Number(it.gst) || 0;
    gstBuckets[rate] = (gstBuckets[rate] || 0) + net;
    const lineGst = (net * rate) / 100;
    if (lineGst > 0) subtotalGst += lineGst;
  }

  const exBase = Number(input.extraCharge?.amount) || 0;
  const exGstRate = Number(input.extraCharge?.gst) || 0;
  const exGstAmt = (exBase * exGstRate) / 100;
  const exTotal = exBase + exGstAmt;
  if (exBase > 0) subtotal += exBase;
  if (exGstAmt > 0) subtotalGst += exGstAmt;

  const preDocBase = itemsTaxable + (exBase > 0 ? exBase : 0);
  const documentDiscountAmount = resolveDocumentDiscountAmount(input.documentDiscount, preDocBase);
  const discountTotal = lineDiscountTotal + documentDiscountAmount;
  const scale =
    preDocBase > 0 && documentDiscountAmount > 0
      ? Math.max(0, (preDocBase - documentDiscountAmount) / preDocBase)
      : 1;
  if (scale < 1) subtotalGst *= scale;
  const taxable = Math.max(0, preDocBase - documentDiscountAmount);

  let autoCgst = 0;
  let autoSgst = 0;
  let autoIgst = 0;
  for (const [rate, amt] of Object.entries(gstBuckets)) {
    const scaled = amt * scale;
    const r = Number(rate) / 100;
    if (interState) autoIgst += scaled * r;
    else {
      autoCgst += (scaled * r) / 2;
      autoSgst += (scaled * r) / 2;
    }
  }

  const autoDenom = itemsTaxable > 0 ? itemsTaxable * (scale < 1 ? scale : 1) : 0;
  const autoCgstRate = autoDenom > 0 ? (autoCgst / autoDenom) * 100 : 0;
  const autoSgstRate = autoDenom > 0 ? (autoSgst / autoDenom) * 100 : 0;
  const autoIgstRate = autoDenom > 0 ? (autoIgst / autoDenom) * 100 : 0;

  const manual = input.gstOverride?.mode === "manual";
  let cgstRate: number;
  let sgstRate: number;
  let igstRate: number;
  let cgst: number;
  let sgst: number;
  let igst: number;

  if (manual && input.gstOverride) {
    cgstRate = input.gstOverride.cgst != null ? Number(input.gstOverride.cgst) || 0 : autoCgstRate;
    sgstRate = input.gstOverride.sgst != null ? Number(input.gstOverride.sgst) || 0 : autoSgstRate;
    igstRate = input.gstOverride.igst != null ? Number(input.gstOverride.igst) || 0 : autoIgstRate;
    if (interState) {
      igst = (taxable * igstRate) / 100;
      cgst = 0;
      sgst = 0;
    } else {
      cgst = (taxable * cgstRate) / 100;
      sgst = (taxable * sgstRate) / 100;
      igst = 0;
    }
  } else {
    cgstRate = autoCgstRate;
    sgstRate = autoSgstRate;
    igstRate = autoIgstRate;
    cgst = autoCgst;
    sgst = autoSgst;
    igst = autoIgst;
  }

  const totalTax = cgst + sgst + igst;
  const documentGstEntered =
    Boolean(manual && input.gstOverride) &&
    [input.gstOverride?.cgst, input.gstOverride?.sgst, input.gstOverride?.igst].some((v) => {
      if (v == null || v === "") return false;
      const n = Number(v);
      return Number.isFinite(n) && n > 0;
    });
  const totalGst = documentGstEntered ? totalTax : subtotalGst + totalTax;
  const grandRaw = taxable + totalGst - Math.abs(oldBuybackLess);
  const roundMode: QuoteRoundOffMode =
    input.roundOffMode === "off" || input.roundOffMode === "manual" ? input.roundOffMode : "nearest";
  let grand: number;
  let roundOff: number;
  if (roundMode === "off") {
    grand = Math.round(grandRaw * 100) / 100;
    roundOff = grand - grandRaw;
  } else if (roundMode === "manual") {
    roundOff = Number(input.roundOffManual) || 0;
    grand = Math.round((grandRaw + roundOff) * 100) / 100;
  } else {
    grand = Math.round(grandRaw);
    roundOff = grand - grandRaw;
  }

  return {
    subtotal,
    subtotalGst,
    totalGst,
    oldBuybackLess,
    discountTotal,
    lineDiscountTotal,
    documentDiscountAmount,
    taxable,
    cgst,
    sgst,
    igst,
    cgstRate,
    sgstRate,
    igstRate,
    totalTax,
    grand,
    roundOff,
    interState,
    isManual: manual,
    exBase,
    exGstRate,
    exGstAmt,
    exTotal,
  };
}

/** Format V1-style quote number: `${PREFIX}-${CATCODE}/${ENGCODE}-${YYYY}/${MM}-${0001}` */
export function clientQuoteNoSegment(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 8);
  return cleaned || "CLIENT";
}

export function formatV1QuoteNo(input: {
  prefix: string;
  category: QuoteCategory;
  engagement: QuoteEngagement;
  dateIso: string;
  seq: number;
  /** Optional client code/name segment inserted after prefix. */
  clientSegment?: string | null;
  /** Year/Month join. Default `/` keeps `YYYY/MM`. */
  dateSeparator?: QuoteDateSeparator;
}): string {
  const p =
    (input.prefix || "QT")
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "")
      .replace(/-{2,}/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 12) || "QT";
  const client = input.clientSegment ? clientQuoteNoSegment(input.clientSegment) : "";
  const catCode = (
    isBuiltinQuoteCategory(input.category)
      ? QUOTE_CATEGORY_META[input.category].code
      : input.category.slice(0, 3).toUpperCase() || "OTH"
  ).slice(0, 6);
  const engCode = quoteEngMeta(input.category, input.engagement).code.slice(0, 6);
  const seqStr = String(Math.max(1, Math.trunc(input.seq))).padStart(4, "0");
  const mid = client ? `${client}-${catCode}/${engCode}` : `${catCode}/${engCode}`;
  const stamp = formatQuoteMonthStamp(input.dateIso, input.dateSeparator);
  return `${p}-${mid}-${stamp}-${seqStr}`;
}

/** Parse trailing numeric sequence from a V1 quote number (e.g. `...-0042` -> 42). */
export function parseQuoteTrailingSeq(quoteNo: string | null | undefined): number {
  const m = String(quoteNo ?? "").trim().match(/-(\d{1,6})(?:-R\d+)?$/);
  return m ? Number(m[1]) || 0 : 0;
}

/* ---------- IMS Quotation Settings (stored in ims_settings.quote_settings_json) ---------- */

export type ImsQuoteSettings = {
  /** Prefix used in quote numbers (e.g. `QT` or 3-letter company code). Blank = auto from company name. */
  quotePrefix: string;
  /** `v1_category` = PREFIX-CAT/ENG-YYYY/MM-0001 (V1 parity); `ims_fy` = PREFIX/26-27/0001. */
  numberingMode: QuoteNumberingMode;
  /** Insert client code/name into V1-format quotation numbers. */
  includeClientInQuoteNo: boolean;
  /** Prefer party/client code or sanitized customer name for the client segment. */
  clientQuoteNoSource: "code" | "name";
  /** Quotation paper typography (On-Prem tool settings / SaaS quote settings). */
  documentFontFamily: string;
  documentFontSize: number;
  documentFontWeight: number;
  /** Default validity window in days from quotation date. */
  defaultValidityDays: number;
  /** Letterhead extras (V1 Company Profile parity). */
  tagline: string;
  landline: string;
  website: string;
  place: string;
  salesEmail: string;
  managerEmail: string;
  /** Default sheet display options. */
  defaultShowGstColumns: boolean;
  defaultShowGstNote: boolean;
  defaultShowDiscountColumns: boolean;
  defaultGstNote: string;
  defaultBuybackLabel: string;
  /** Custom Terms & Notes per engagement ("For"). Blank/missing falls back to V1 BASE_TERMS. */
  termsByEngagement: Partial<Record<QuoteEngagement, string>>;
  /** Optional default email template id (matches QuotationEmailTemplateId). */
  defaultEmailTemplateId: string;
  /** Days after quote date to auto-fill follow-up date (0 = leave blank). */
  autoFollowUpDays: number;
  /** Shared Category + For taxonomy (Quotations, Enquiries, CRM Service). */
  taxonomy: QuoteTaxonomy;
};

export const DEFAULT_IMS_QUOTE_SETTINGS: ImsQuoteSettings = {
  quotePrefix: "",
  numberingMode: "v1_category",
  includeClientInQuoteNo: false,
  clientQuoteNoSource: "code",
  documentFontFamily: "",
  documentFontSize: 12,
  documentFontWeight: 400,
  defaultValidityDays: 15,
  tagline: "Quotations · Service · Sales",
  landline: "",
  website: "",
  place: "Bengaluru",
  salesEmail: "",
  managerEmail: "",
  defaultShowGstColumns: true,
  defaultShowGstNote: true,
  defaultShowDiscountColumns: true,
  defaultGstNote: "",
  defaultBuybackLabel: "",
  termsByEngagement: {},
  defaultEmailTemplateId: "classic",
  autoFollowUpDays: 3,
  taxonomy: defaultQuoteTaxonomy(),
};

const clip = (v: unknown, max: number): string => String(v ?? "").trim().slice(0, max);

export function normalizeImsQuoteSettings(raw: unknown): ImsQuoteSettings {
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>;
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  const modeRaw = String(obj.numberingMode ?? "").trim();
  const numberingMode: QuoteNumberingMode = (QUOTE_NUMBERING_MODES as readonly string[]).includes(modeRaw)
    ? (modeRaw as QuoteNumberingMode)
    : DEFAULT_IMS_QUOTE_SETTINGS.numberingMode;

  const daysRaw = Number(obj.defaultValidityDays);
  const defaultValidityDays = Number.isFinite(daysRaw)
    ? Math.max(0, Math.min(365, Math.trunc(daysRaw)))
    : DEFAULT_IMS_QUOTE_SETTINGS.defaultValidityDays;

  const rawTerms =
    obj.termsByEngagement && typeof obj.termsByEngagement === "object" && !Array.isArray(obj.termsByEngagement)
      ? (obj.termsByEngagement as Record<string, unknown>)
      : {};
  const termsByEngagement: Partial<Record<QuoteEngagement, string>> = {};
  for (const key of QUOTE_ENGAGEMENTS) {
    if (typeof rawTerms[key] === "string" && rawTerms[key].trim()) {
      termsByEngagement[key] = rawTerms[key].trim().slice(0, 6000);
    }
  }

  return {
    quotePrefix: clip(obj.quotePrefix, 8).toUpperCase().replace(/[^A-Z0-9]/g, ""),
    numberingMode,
    includeClientInQuoteNo: obj.includeClientInQuoteNo === true,
    clientQuoteNoSource: obj.clientQuoteNoSource === "name" ? "name" : "code",
    documentFontFamily: clip(obj.documentFontFamily, 120),
    documentFontSize: (() => {
      const n = Number(obj.documentFontSize);
      return Number.isFinite(n) ? Math.max(10, Math.min(14, Math.round(n))) : DEFAULT_IMS_QUOTE_SETTINGS.documentFontSize;
    })(),
    documentFontWeight: (() => {
      const n = Number(obj.documentFontWeight);
      return [400, 500, 600, 700].includes(n) ? n : DEFAULT_IMS_QUOTE_SETTINGS.documentFontWeight;
    })(),
    defaultValidityDays,
    tagline: clip(obj.tagline, 160) || DEFAULT_IMS_QUOTE_SETTINGS.tagline,
    landline: clip(obj.landline, 40),
    website: clip(obj.website, 160),
    place: clip(obj.place, 80) || DEFAULT_IMS_QUOTE_SETTINGS.place,
    salesEmail: clip(obj.salesEmail, 180),
    managerEmail: clip(obj.managerEmail, 180),
    defaultShowGstColumns:
      typeof obj.defaultShowGstColumns === "boolean"
        ? obj.defaultShowGstColumns
        : DEFAULT_IMS_QUOTE_SETTINGS.defaultShowGstColumns,
    defaultShowGstNote:
      typeof obj.defaultShowGstNote === "boolean"
        ? obj.defaultShowGstNote
        : DEFAULT_IMS_QUOTE_SETTINGS.defaultShowGstNote,
    defaultShowDiscountColumns:
      typeof obj.defaultShowDiscountColumns === "boolean"
        ? obj.defaultShowDiscountColumns
        : DEFAULT_IMS_QUOTE_SETTINGS.defaultShowDiscountColumns,
    defaultGstNote: clip(obj.defaultGstNote, 300),
    defaultBuybackLabel: clip(obj.defaultBuybackLabel, 120),
    termsByEngagement,
    defaultEmailTemplateId: clip(obj.defaultEmailTemplateId, 40) || DEFAULT_IMS_QUOTE_SETTINGS.defaultEmailTemplateId,
    autoFollowUpDays: (() => {
      const f = Number(obj.autoFollowUpDays);
      return Number.isFinite(f) ? Math.max(0, Math.min(365, Math.trunc(f))) : DEFAULT_IMS_QUOTE_SETTINGS.autoFollowUpDays;
    })(),
    taxonomy: normalizeQuoteTaxonomy(obj.taxonomy),
  };
}

export function normalizeQuoteCategory(v: unknown, tax?: QuoteTaxonomy | null): QuoteCategory {
  const s = String(v ?? "").trim().toLowerCase();
  if (isBuiltinQuoteCategory(s)) return s;
  if (tax?.categories.some((c) => c.key === s)) return s;
  if (isValidTaxonomyKey(s)) return s;
  return "other";
}

export function normalizeQuoteEngagement(v: unknown, tax?: QuoteTaxonomy | null): QuoteEngagement {
  const s = String(v ?? "").trim().toLowerCase();
  if (isBuiltinQuoteEngagement(s)) return s;
  if (tax?.engagements.some((e) => e.key === s)) return s;
  if (isValidTaxonomyKey(s)) return s;
  return "sale";
}

export function normalizeQuoteStatus(v: unknown): QuoteStatus {
  const s = String(v ?? "").trim().toLowerCase();
  return (QUOTE_STATUSES as readonly string[]).includes(s) ? (s as QuoteStatus) : "draft";
}

/* ---------- Billing milestones (quote → SO progress invoicing) ---------- */

export type BillingMilestone = {
  seq: number;
  label: string;
  /** Prefer pct when set (0–100). */
  pct: number | null;
  /** Fixed amount alternative when pct is null. */
  amount: number | null;
};

/** Normalize / validate quote or SO billing milestones. Σ pct must be ≤ 100. */
export function normalizeBillingMilestones(raw: unknown): BillingMilestone[] {
  if (!Array.isArray(raw) || !raw.length) return [];
  const out: BillingMilestone[] = [];
  let pctSum = 0;
  for (let i = 0; i < Math.min(raw.length, 24); i++) {
    const row = raw[i] as Record<string, unknown>;
    const label = String(row?.label ?? "").trim().slice(0, 120) || `Milestone ${i + 1}`;
    const pctRaw = row?.pct;
    const amountRaw = row?.amount;
    let pct: number | null = null;
    let amount: number | null = null;
    if (pctRaw != null && pctRaw !== "") {
      pct = round2(Math.max(0, Math.min(100, Number(pctRaw) || 0)));
      if (pct <= 0) pct = null;
    }
    if (pct == null && amountRaw != null && amountRaw !== "") {
      amount = round2(Math.max(0, Number(amountRaw) || 0));
      if (amount <= 0) amount = null;
    }
    if (pct == null && amount == null) continue;
    if (pct != null) pctSum = round2(pctSum + pct);
    out.push({
      seq: Number.isFinite(Number(row?.seq)) ? Math.max(1, Math.trunc(Number(row.seq))) : i + 1,
      label,
      pct,
      amount,
    });
  }
  if (pctSum > 100.01) {
    throw new Error(`Billing milestones add up to ${pctSum}% — keep the total at 100% or less`);
  }
  return out.map((m, idx) => ({ ...m, seq: idx + 1 }));
}

export function milestonesFromJson(raw: unknown): BillingMilestone[] {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return normalizeBillingMilestones(parsed);
  } catch {
    return [];
  }
}

/** Remaining progress % that can still be billed on an SO (0–100). */
export function remainingProgressCap(billedPct: number, milestones: BillingMilestone[]): number {
  const billed = Math.max(0, Math.min(100, Number(billedPct) || 0));
  const planned = milestones.reduce((s, m) => s + (m.pct ?? 0), 0);
  const ceiling = planned > 0 ? Math.min(100, planned) : 100;
  return round2(Math.max(0, ceiling - billed));
}

/**
 * Attribute a fixed-amount milestone into progress % of the order grand total.
 * Caps at remaining progress so amount bills don't silently overshoot 100%.
 */
export function amountMilestoneProgressPct(
  amount: number,
  orderGrandTotal: number,
  remainingPct: number,
): number {
  const amt = Math.max(0, Number(amount) || 0);
  const total = Math.max(0, Number(orderGrandTotal) || 0);
  if (amt <= 0 || total <= 0) return 0;
  const raw = round2((amt / total) * 100);
  return round2(Math.max(0, Math.min(remainingPct, raw)));
}

/** Pick a milestone by seq, or null. */
export function milestoneBySeq(milestones: BillingMilestone[], seq: number | null | undefined): BillingMilestone | null {
  if (seq == null) return null;
  return milestones.find((m) => m.seq === Number(seq)) ?? null;
}

/** Scale SO line qtys by progress pct (e.g. 25 → 0.25 of each remaining qty). */
export function scaleQtysByProgressPct<T extends { qty: number }>(lines: T[], pct: number): T[] {
  const factor = Math.max(0, Math.min(100, pct)) / 100;
  if (factor <= 0) return [];
  return lines
    .map((l) => ({ ...l, qty: round2(l.qty * factor) }))
    .filter((l) => l.qty > 0);
}

/** Parse billed milestone sequence numbers from SO JSON. */
export function billedMilestoneSeqsFromJson(raw: unknown): number[] {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const out: number[] = [];
    for (const v of parsed) {
      const n = Math.trunc(Number(v));
      if (Number.isFinite(n) && n >= 1 && !out.includes(n)) out.push(n);
    }
    return out;
  } catch {
    return [];
  }
}

/** Reject re-billing a milestone that was already invoiced. */
export function assertMilestoneNotBilled(billedSeqs: ReadonlyArray<number>, seq: number | null | undefined): void {
  if (seq == null) return;
  if (billedSeqs.includes(Number(seq))) {
    throw new Error(`Milestone ${seq} was already billed on this sales order`);
  }
}
