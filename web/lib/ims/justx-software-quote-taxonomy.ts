/**
 * JustX software-services Quotation Category / For catalog (GSTIN 29AAXFJ3720F1Z1).
 */
import {
  JUSTX_SOFTWARE_CATEGORIES,
  JUSTX_SOFTWARE_ENGAGEMENTS,
  JUSTX_SOFTWARE_GSTIN,
  isJustxSoftwareGstin,
} from "@jbt/shared";
import {
  BUILTIN_CATEGORY_KEYS,
  BUILTIN_ENGAGEMENT_KEYS,
  defaultQuoteTaxonomy,
  normalizeQuoteTaxonomy,
  type QuoteTaxonomy,
} from "./quote-taxonomy";

export { JUSTX_SOFTWARE_GSTIN, isJustxSoftwareGstin };

const JUSTX_ENG_KEYS = new Set(JUSTX_SOFTWARE_ENGAGEMENTS.map((e) => e.key));
const JUSTX_CAT_KEYS = new Set(JUSTX_SOFTWARE_CATEGORIES.map((c) => c.key));

/** Full software-services taxonomy: solar builtins hidden; all For options under every category. */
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
    ...BUILTIN_CATEGORY_KEYS.filter((k) => !JUSTX_CAT_KEYS.has(k)).map((key) => {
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
    ...BUILTIN_ENGAGEMENT_KEYS.filter((k) => !JUSTX_ENG_KEYS.has(k)).map((key) => {
      const base = def.engagements.find((e) => e.key === key)!;
      return { key, label: base.label, code: base.code, enabled: false };
    }),
  ];

  const byCategory: Record<string, string[]> = {};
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

/**
 * For JustX GSTIN: seed the software catalog when Website is not already an enabled
 * category (stock solar defaults or older customs). Once Website exists, Business
 * Profile edits are preserved.
 */
export function ensureGstinQuoteTaxonomy(
  gstin: string | null | undefined,
  raw: unknown,
): QuoteTaxonomy {
  const tax = normalizeQuoteTaxonomy(raw);
  if (!isJustxSoftwareGstin(gstin)) return tax;
  if (tax.categories.some((c) => c.key === "website" && c.enabled)) return tax;
  return justxSoftwareQuoteTaxonomy();
}
