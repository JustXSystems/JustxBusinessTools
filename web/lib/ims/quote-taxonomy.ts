/**
 * Shared Category + For (Engagement) taxonomy for Quotations, Enquiries, CRM Service.
 * Built-in seeds + tenant custom keys; mirrors server quote-logic.
 */
import {
  CATEGORIES,
  CATEGORY_ENGAGEMENT_OVERRIDES,
  CATEGORY_ENGAGEMENTS,
  ENGAGEMENTS,
  engMeta,
  isOtherEngagement,
  typeLabel as catalogTypeLabel,
} from "@/lib/quotation-v1/catalog";
import type { CategoryKey, EngagementKey } from "@/lib/quotation-v1/types";

export { isOtherEngagement };

export type QuoteTaxonomyCategory = {
  key: CategoryKey;
  label: string;
  code: string;
  enabled: boolean;
};

export type QuoteTaxonomyEngagement = {
  key: EngagementKey;
  label: string;
  code: string;
  enabled: boolean;
};

export type QuoteTaxonomy = {
  categories: QuoteTaxonomyCategory[];
  engagements: QuoteTaxonomyEngagement[];
  byCategory: Record<string, EngagementKey[]>;
  labelOverrides: Record<string, Record<string, string>>;
};

export const BUILTIN_CATEGORY_KEYS = Object.keys(CATEGORIES) as Array<keyof typeof CATEGORIES>;
export const BUILTIN_ENGAGEMENT_KEYS = Object.keys(ENGAGEMENTS) as Array<keyof typeof ENGAGEMENTS>;

const TAXONOMY_KEY_RE = /^[a-z][a-z0-9_]{0,23}$/;

export function isValidTaxonomyKey(raw: unknown): boolean {
  return TAXONOMY_KEY_RE.test(String(raw ?? "").trim().toLowerCase());
}

export function isBuiltinCategory(key: string): key is keyof typeof CATEGORIES {
  return key in CATEGORIES;
}

export function isBuiltinEngagement(key: string): key is keyof typeof ENGAGEMENTS {
  return key in ENGAGEMENTS;
}

export function sanitizeTaxonomyCode(raw: unknown, fallback: string): string {
  const next = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
  return next || fallback;
}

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

function defaultLabelOverrides(): QuoteTaxonomy["labelOverrides"] {
  const out: QuoteTaxonomy["labelOverrides"] = {};
  for (const cat of BUILTIN_CATEGORY_KEYS) {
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
    categories: BUILTIN_CATEGORY_KEYS.map((key) => ({
      key,
      label: CATEGORIES[key].label,
      code: CATEGORIES[key].code,
      enabled: true,
    })),
    engagements: BUILTIN_ENGAGEMENT_KEYS.map((key) => ({
      key,
      label: ENGAGEMENTS[key].label,
      code: ENGAGEMENTS[key].code,
      enabled: true,
    })),
    byCategory: {
      solar: [...CATEGORY_ENGAGEMENTS.solar],
      ups: [...CATEGORY_ENGAGEMENTS.ups],
      battery: [...CATEGORY_ENGAGEMENTS.battery],
      inverter: [...CATEGORY_ENGAGEMENTS.inverter],
      other: [...CATEGORY_ENGAGEMENTS.other],
    },
    labelOverrides: defaultLabelOverrides(),
  };
}

function parseTaxonomyKey(raw: unknown): string | null {
  const s = String(raw ?? "").trim().toLowerCase();
  return isValidTaxonomyKey(s) ? s : null;
}

export function normalizeQuoteCategory(v: unknown, tax?: QuoteTaxonomy | null): CategoryKey {
  const s = String(v ?? "").trim().toLowerCase();
  if (isBuiltinCategory(s)) return s;
  if (tax?.categories.some((c) => c.key === s)) return s;
  if (isValidTaxonomyKey(s)) return s;
  return "other";
}

export function normalizeQuoteEngagement(v: unknown, tax?: QuoteTaxonomy | null): EngagementKey {
  const s = String(v ?? "").trim().toLowerCase();
  if (isBuiltinEngagement(s)) return s;
  if (tax?.engagements.some((e) => e.key === s)) return s;
  if (isValidTaxonomyKey(s)) return s;
  return "sale";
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
        label: String(r.label ?? "").trim().slice(0, 40) || fallbackLabel,
        code: sanitizeTaxonomyCode(r.code, fallbackCode),
        enabled: typeof r.enabled === "boolean" ? r.enabled : (prev?.enabled ?? true),
      });
    }
  }
  // Prefer the saved/custom order when provided; otherwise builtins then remaining customs.
  const categories: QuoteTaxonomyCategory[] = [];
  const seenCat = new Set<string>();
  const pushCat = (key: string) => {
    const row = catByKey.get(key);
    if (!row || seenCat.has(key)) return;
    seenCat.add(key);
    categories.push(row);
  };
  if (inputCatOrder.length) {
    for (const key of inputCatOrder) pushCat(key);
    for (const key of BUILTIN_CATEGORY_KEYS) pushCat(key);
    for (const key of catByKey.keys()) pushCat(key);
  } else {
    for (const key of BUILTIN_CATEGORY_KEYS) pushCat(key);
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
        label: String(r.label ?? "").trim().slice(0, 60) || fallbackLabel,
        code: sanitizeTaxonomyCode(r.code, fallbackCode),
        enabled: typeof r.enabled === "boolean" ? r.enabled : (prev?.enabled ?? true),
      });
    }
  }
  const engagements: QuoteTaxonomyEngagement[] = [];
  const seenEng = new Set<string>();
  const pushEng = (key: string) => {
    const row = engByKey.get(key);
    if (!row || seenEng.has(key)) return;
    seenEng.add(key);
    engagements.push(row);
  };
  if (inputEngOrder.length) {
    for (const key of inputEngOrder) pushEng(key);
    for (const key of BUILTIN_ENGAGEMENT_KEYS) pushEng(key);
    for (const key of engByKey.keys()) pushEng(key);
  } else {
    for (const key of BUILTIN_ENGAGEMENT_KEYS) pushEng(key);
    for (const key of engByKey.keys()) pushEng(key);
  }
  if (!engagements.some((e) => e.enabled)) engagements[0]!.enabled = true;

  const knownEng = new Set(engagements.map((e) => e.key));
  const byCategory: Record<string, EngagementKey[]> = { ...base.byCategory };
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
      : isBuiltinCategory(cat.key)
        ? [...CATEGORY_ENGAGEMENTS[cat.key]]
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

export function resolveQuoteTaxonomy(settings?: unknown): QuoteTaxonomy {
  if (!settings || typeof settings !== "object") return normalizeQuoteTaxonomy(undefined);
  return normalizeQuoteTaxonomy((settings as { taxonomy?: unknown }).taxonomy);
}

export function enabledQuoteCategories(tax: QuoteTaxonomy): QuoteTaxonomyCategory[] {
  return tax.categories.filter((c) => c.enabled);
}

export function engagementsForCategory(tax: QuoteTaxonomy, category: CategoryKey | string): EngagementKey[] {
  const cat = normalizeQuoteCategory(category, tax);
  const enabledEng = new Set(tax.engagements.filter((e) => e.enabled).map((e) => e.key));
  const fallback = isBuiltinCategory(cat) ? CATEGORY_ENGAGEMENTS[cat] : (["sale"] as EngagementKey[]);
  const list = (tax.byCategory[cat] ?? fallback).filter((e) => enabledEng.has(e));
  if (list.length) return list;
  const fb = fallback.filter((e) => enabledEng.has(e));
  return fb.length ? fb : ["sale"];
}

/** First enabled Category + a valid For for new drafts / empty composers. */
export function defaultQuoteType(tax: QuoteTaxonomy): {
  category: CategoryKey;
  engagement: EngagementKey;
} {
  const cats = enabledQuoteCategories(tax);
  const category = (cats[0]?.key ?? "solar") as CategoryKey;
  const engagement = (engagementsForCategory(tax, category)[0] ?? "sale") as EngagementKey;
  return { category, engagement };
}

/**
 * Keep Category/For inside the enabled catalog (hidden built-ins and unlinked Fors
 * otherwise leave the Type picker showing one category while For chips stay on another).
 */
export function coerceQuoteType(
  tax: QuoteTaxonomy,
  category: CategoryKey | string,
  engagement: EngagementKey | string,
): { category: CategoryKey; engagement: EngagementKey; changed: boolean } {
  const enabled = enabledQuoteCategories(tax);
  const catNorm = normalizeQuoteCategory(category, tax);
  const categoryOut = (
    enabled.some((c) => c.key === catNorm) ? catNorm : (enabled[0]?.key ?? catNorm)
  ) as CategoryKey;
  const allowed = engagementsForCategory(tax, categoryOut);
  const engNorm = normalizeQuoteEngagement(engagement, tax);
  const engagementOut = (
    allowed.includes(engNorm) ? engNorm : (allowed[0] ?? "sale")
  ) as EngagementKey;
  return {
    category: categoryOut,
    engagement: engagementOut,
    changed: categoryOut !== String(category ?? "").trim().toLowerCase() ||
      engagementOut !== String(engagement ?? "").trim().toLowerCase(),
  };
}

export function taxonomyEngMeta(
  tax: QuoteTaxonomy,
  category: CategoryKey | string,
  engagement: EngagementKey | string,
): { label: string; code: string } {
  const cat = normalizeQuoteCategory(category, tax);
  const eng = normalizeQuoteEngagement(engagement, tax);
  const base =
    tax.engagements.find((e) => e.key === eng) ??
    (isBuiltinEngagement(eng) ? ENGAGEMENTS[eng] : { label: eng, code: eng.slice(0, 3).toUpperCase() });
  const overrideLabel = tax.labelOverrides[cat]?.[eng];
  const builtIn =
    isBuiltinCategory(cat) && isBuiltinEngagement(eng) ? engMeta(cat, eng) : { label: "", code: "" };
  return {
    label: overrideLabel || builtIn.label || base.label,
    code: base.code || builtIn.code,
  };
}

export function taxonomyTypeLabel(
  tax: QuoteTaxonomy,
  category: CategoryKey | string,
  engagement: EngagementKey | string,
  categoryCustomLabel?: string,
  engagementCustomLabel?: string,
): string {
  const cat = normalizeQuoteCategory(category, tax);
  const eng = normalizeQuoteEngagement(engagement, tax);
  const catMeta =
    tax.categories.find((c) => c.key === cat) ??
    (isBuiltinCategory(cat) ? CATEGORIES[cat] : { label: cat, code: cat.slice(0, 3).toUpperCase() });
  const engResolved = taxonomyEngMeta(tax, cat, eng);
  const engLabel =
    isOtherEngagement(eng, engResolved.label) && engagementCustomLabel?.trim()
      ? engagementCustomLabel.trim()
      : engResolved.label;
  if (cat === "other" && categoryCustomLabel?.trim()) {
    return `${categoryCustomLabel.trim()} — ${engLabel}`;
  }
  if (isBuiltinCategory(cat) && catMeta.label === CATEGORIES[cat].label && isBuiltinEngagement(eng)) {
    return catalogTypeLabel({
      category: cat,
      engagement: eng,
      categoryCustomLabel,
      engagementCustomLabel,
    });
  }
  return `${catMeta.label} — ${engLabel}`;
}

export function isCustomQuoteTaxonomy(raw: unknown): boolean {
  const tax = normalizeQuoteTaxonomy(raw);
  const def = defaultQuoteTaxonomy();
  return JSON.stringify(tax) !== JSON.stringify(def);
}

/** Mutators used by the catalog editor. */
export function addTaxonomyCategory(tax: QuoteTaxonomy, label: string, code?: string): QuoteTaxonomy {
  const used = new Set(tax.categories.map((c) => c.key));
  const key = slugTaxonomyKey(label, used, "cat");
  const nextCode = sanitizeTaxonomyCode(code || label, key.slice(0, 3).toUpperCase());
  return normalizeQuoteTaxonomy({
    ...tax,
    categories: [...tax.categories, { key, label: label.trim().slice(0, 40) || key, code: nextCode, enabled: true }],
    byCategory: { ...tax.byCategory, [key]: ["sale"] },
  });
}

export function removeTaxonomyCategory(tax: QuoteTaxonomy, key: string): QuoteTaxonomy {
  if (isBuiltinCategory(key)) {
    return {
      ...tax,
      categories: tax.categories.map((c) => (c.key === key ? { ...c, enabled: false } : c)),
    };
  }
  const byCategory = { ...tax.byCategory };
  delete byCategory[key];
  const labelOverrides = { ...tax.labelOverrides };
  delete labelOverrides[key];
  return normalizeQuoteTaxonomy({
    ...tax,
    categories: tax.categories.filter((c) => c.key !== key),
    byCategory,
    labelOverrides,
  });
}

export function addTaxonomyEngagement(tax: QuoteTaxonomy, label: string, code?: string): QuoteTaxonomy {
  const used = new Set(tax.engagements.map((e) => e.key));
  const key = slugTaxonomyKey(label, used, "for");
  const nextCode = sanitizeTaxonomyCode(code || label, key.slice(0, 3).toUpperCase());
  return normalizeQuoteTaxonomy({
    ...tax,
    engagements: [
      ...tax.engagements,
      { key, label: label.trim().slice(0, 60) || key, code: nextCode, enabled: true },
    ],
  });
}

export function removeTaxonomyEngagement(tax: QuoteTaxonomy, key: string): QuoteTaxonomy {
  if (isBuiltinEngagement(key)) {
    return {
      ...tax,
      engagements: tax.engagements.map((e) => (e.key === key ? { ...e, enabled: false } : e)),
    };
  }
  const byCategory: Record<string, EngagementKey[]> = {};
  for (const [cat, list] of Object.entries(tax.byCategory)) {
    const next = list.filter((e) => e !== key);
    byCategory[cat] = next.length ? next : ["sale"];
  }
  const labelOverrides: QuoteTaxonomy["labelOverrides"] = {};
  for (const [cat, row] of Object.entries(tax.labelOverrides)) {
    const { [key]: _drop, ...rest } = row;
    labelOverrides[cat] = rest;
  }
  return normalizeQuoteTaxonomy({
    ...tax,
    engagements: tax.engagements.filter((e) => e.key !== key),
    byCategory,
    labelOverrides,
  });
}
