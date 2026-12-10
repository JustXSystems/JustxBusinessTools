/**
 * Shared Category + For (Engagement) taxonomy for Quotations, Enquiries, CRM Service.
 * Mirrors server quote-logic defaults; tenant overrides live on quoteSettings.taxonomy.
 */
import {
  CATEGORIES,
  CATEGORY_ENGAGEMENT_OVERRIDES,
  CATEGORY_ENGAGEMENTS,
  ENGAGEMENTS,
  engMeta,
  typeLabel as catalogTypeLabel,
} from "@/lib/quotation-v1/catalog";
import type { CategoryKey, EngagementKey } from "@/lib/quotation-v1/types";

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
  byCategory: Record<CategoryKey, EngagementKey[]>;
  labelOverrides: Partial<Record<CategoryKey, Partial<Record<EngagementKey, string>>>>;
};

const CATEGORY_KEYS = Object.keys(CATEGORIES) as CategoryKey[];
const ENGAGEMENT_KEYS = Object.keys(ENGAGEMENTS) as EngagementKey[];

function defaultLabelOverrides(): QuoteTaxonomy["labelOverrides"] {
  const out: QuoteTaxonomy["labelOverrides"] = {};
  for (const cat of CATEGORY_KEYS) {
    const row = CATEGORY_ENGAGEMENT_OVERRIDES[cat];
    if (!row) continue;
    const labels: Partial<Record<EngagementKey, string>> = {};
    for (const [eng, meta] of Object.entries(row)) {
      if (meta?.label) labels[eng as EngagementKey] = meta.label;
    }
    out[cat] = labels;
  }
  return out;
}

export function defaultQuoteTaxonomy(): QuoteTaxonomy {
  return {
    categories: CATEGORY_KEYS.map((key) => ({
      key,
      label: CATEGORIES[key].label,
      code: CATEGORIES[key].code,
      enabled: true,
    })),
    engagements: ENGAGEMENT_KEYS.map((key) => ({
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

export function normalizeQuoteCategory(v: unknown): CategoryKey {
  const s = String(v ?? "").trim().toLowerCase();
  return (CATEGORY_KEYS as string[]).includes(s) ? (s as CategoryKey) : "other";
}

export function normalizeQuoteEngagement(v: unknown): EngagementKey {
  const s = String(v ?? "").trim().toLowerCase();
  return (ENGAGEMENT_KEYS as string[]).includes(s) ? (s as EngagementKey) : "sale";
}

export function normalizeQuoteTaxonomy(raw: unknown): QuoteTaxonomy {
  const base = defaultQuoteTaxonomy();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;

  const catByKey = new Map(base.categories.map((c) => [c.key, { ...c }]));
  if (Array.isArray(obj.categories)) {
    for (const row of obj.categories) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const key = normalizeQuoteCategory(r.key);
      const prev = catByKey.get(key)!;
      const label = String(r.label ?? "").trim().slice(0, 40) || prev.label;
      const code =
        String(r.code ?? "")
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "")
          .slice(0, 8) || prev.code;
      catByKey.set(key, {
        key,
        label,
        code,
        enabled: typeof r.enabled === "boolean" ? r.enabled : prev.enabled,
      });
    }
  }
  const categories = CATEGORY_KEYS.map((k) => catByKey.get(k)!);
  if (!categories.some((c) => c.enabled)) categories[0]!.enabled = true;

  const engByKey = new Map(base.engagements.map((e) => [e.key, { ...e }]));
  if (Array.isArray(obj.engagements)) {
    for (const row of obj.engagements) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const key = normalizeQuoteEngagement(r.key);
      const prev = engByKey.get(key)!;
      const label = String(r.label ?? "").trim().slice(0, 60) || prev.label;
      const code =
        String(r.code ?? "")
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "")
          .slice(0, 8) || prev.code;
      engByKey.set(key, {
        key,
        label,
        code,
        enabled: typeof r.enabled === "boolean" ? r.enabled : prev.enabled,
      });
    }
  }
  const engagements = ENGAGEMENT_KEYS.map((k) => engByKey.get(k)!);
  if (!engagements.some((e) => e.enabled)) engagements[0]!.enabled = true;

  const byCategory: Record<CategoryKey, EngagementKey[]> = { ...base.byCategory };
  const rawBy =
    obj.byCategory && typeof obj.byCategory === "object" && !Array.isArray(obj.byCategory)
      ? (obj.byCategory as Record<string, unknown>)
      : {};
  for (const cat of CATEGORY_KEYS) {
    const list = rawBy[cat];
    if (!Array.isArray(list)) continue;
    // Any engagement key may be linked under any category (tenant matrix is free-form).
    const next = list
      .map((x) => normalizeQuoteEngagement(x))
      .filter((e, i, arr) => (ENGAGEMENT_KEYS as string[]).includes(e) && arr.indexOf(e) === i);
    byCategory[cat] = next.length ? next : [...CATEGORY_ENGAGEMENTS[cat]];
  }

  const labelOverrides: QuoteTaxonomy["labelOverrides"] = { ...base.labelOverrides };
  const rawOverrides =
    obj.labelOverrides && typeof obj.labelOverrides === "object" && !Array.isArray(obj.labelOverrides)
      ? (obj.labelOverrides as Record<string, unknown>)
      : {};
  for (const cat of CATEGORY_KEYS) {
    const row = rawOverrides[cat];
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const out: Partial<Record<EngagementKey, string>> = { ...(labelOverrides[cat] ?? {}) };
    for (const [engKey, label] of Object.entries(row as Record<string, unknown>)) {
      if (!(ENGAGEMENT_KEYS as string[]).includes(engKey)) continue;
      if (typeof label !== "string" || !label.trim()) {
        delete out[engKey as EngagementKey];
        continue;
      }
      out[engKey as EngagementKey] = label.trim().slice(0, 60);
    }
    labelOverrides[cat] = out;
  }

  return { categories, engagements, byCategory, labelOverrides };
}

/**
 * Resolve taxonomy from quote settings (or defaults).
 * Accepts any settings-like object (including wire `ImsQuoteSettings`) — taxonomy is normalized.
 */
export function resolveQuoteTaxonomy(settings?: unknown): QuoteTaxonomy {
  if (!settings || typeof settings !== "object") return normalizeQuoteTaxonomy(undefined);
  return normalizeQuoteTaxonomy((settings as { taxonomy?: unknown }).taxonomy);
}

export function enabledQuoteCategories(tax: QuoteTaxonomy): QuoteTaxonomyCategory[] {
  return tax.categories.filter((c) => c.enabled);
}

export function engagementsForCategory(tax: QuoteTaxonomy, category: CategoryKey | string): EngagementKey[] {
  const cat = normalizeQuoteCategory(category);
  const enabledEng = new Set(tax.engagements.filter((e) => e.enabled).map((e) => e.key));
  const list = (tax.byCategory[cat] ?? CATEGORY_ENGAGEMENTS[cat]).filter((e) => enabledEng.has(e));
  if (list.length) return list;
  const fallback = CATEGORY_ENGAGEMENTS[cat].filter((e) => enabledEng.has(e));
  return fallback.length ? fallback : ["sale"];
}

export function taxonomyEngMeta(
  tax: QuoteTaxonomy,
  category: CategoryKey | string,
  engagement: EngagementKey | string,
): { label: string; code: string } {
  const cat = normalizeQuoteCategory(category);
  const eng = normalizeQuoteEngagement(engagement);
  const base = tax.engagements.find((e) => e.key === eng) ?? ENGAGEMENTS[eng];
  const overrideLabel = tax.labelOverrides[cat]?.[eng];
  const builtIn = engMeta(cat, eng);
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
): string {
  const cat = normalizeQuoteCategory(category);
  const eng = normalizeQuoteEngagement(engagement);
  const catMeta = tax.categories.find((c) => c.key === cat) ?? CATEGORIES[cat];
  if (cat === "other" && categoryCustomLabel?.trim()) {
    return `${categoryCustomLabel.trim()} — ${taxonomyEngMeta(tax, cat, eng).label}`;
  }
  // Prefer tenant category label when renamed.
  if (catMeta.label !== CATEGORIES[cat].label) {
    return `${catMeta.label} — ${taxonomyEngMeta(tax, cat, eng).label}`;
  }
  return catalogTypeLabel({ category: cat, engagement: eng, categoryCustomLabel });
}

/** True when taxonomy differs from built-in defaults (profile badge / empty omit). */
export function isCustomQuoteTaxonomy(raw: unknown): boolean {
  const tax = normalizeQuoteTaxonomy(raw);
  const def = defaultQuoteTaxonomy();
  return JSON.stringify(tax) !== JSON.stringify(def);
}
