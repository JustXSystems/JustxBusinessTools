"use client";

import { useState } from "react";
import {
  defaultQuoteTaxonomy,
  engagementsForCategory,
  isCustomQuoteTaxonomy,
  normalizeQuoteTaxonomy,
  type QuoteTaxonomy,
} from "@/lib/ims/quote-taxonomy";
import { CATEGORY_ENGAGEMENTS } from "@/lib/quotation-v1/catalog";
import type { CategoryKey } from "@/lib/quotation-v1/types";

type Props = {
  value: QuoteTaxonomy | null | undefined;
  disabled?: boolean;
  onChange: (next: QuoteTaxonomy) => void;
  /** Compact note for IMS Settings vs Profile. */
  hint?: string;
};

export function countCustomQuoteTaxonomy(value: QuoteTaxonomy | null | undefined): number {
  return isCustomQuoteTaxonomy(value) ? 1 : 0;
}

/** Shared Category + For editor (Profile + IMS Settings). Keys stay fixed for quote numbering. */
export function QuoteTaxonomyEditor({ value, disabled, onChange, hint }: Props) {
  const taxonomy = normalizeQuoteTaxonomy(value);
  const [taxCat, setTaxCat] = useState<CategoryKey>("solar");

  const patch = (next: QuoteTaxonomy) => {
    if (disabled) return;
    onChange(normalizeQuoteTaxonomy(next));
  };

  return (
    <div className="quote-taxonomy-editor" style={{ display: "grid", gap: 12 }}>
      <p className="section-note" style={{ margin: 0 }}>
        {hint ??
          "Shared with Quotation V1, IMS Quotations, Enquiries, and CRM Service. Keys stay fixed for quote numbering; rename labels or disable unused options."}
      </p>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <b style={{ fontSize: 13.5 }}>Categories</b>
        {!disabled ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => patch(defaultQuoteTaxonomy())}
          >
            Reset defaults
          </button>
        ) : null}
      </div>

      <div style={{ display: "grid", gap: 8 }}>
        {taxonomy.categories.map((c) => (
          <div
            key={c.key}
            style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}
          >
            <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={c.enabled}
                disabled={disabled}
                aria-label={`Enable ${c.key}`}
                onChange={(e) =>
                  patch({
                    ...taxonomy,
                    categories: taxonomy.categories.map((x) =>
                      x.key === c.key ? { ...x, enabled: e.target.checked } : x,
                    ),
                  })
                }
              />
              <span className="sr-only">Enable {c.key}</span>
            </label>
            <input
              className="input"
              value={c.label}
              disabled={disabled || !c.enabled}
              style={{ maxWidth: 180 }}
              aria-label={`${c.key} label`}
              onChange={(e) =>
                patch({
                  ...taxonomy,
                  categories: taxonomy.categories.map((x) =>
                    x.key === c.key ? { ...x, label: e.target.value.slice(0, 40) } : x,
                  ),
                })
              }
            />
            <span className="mono" style={{ fontSize: 12, opacity: 0.7 }}>
              {c.key} · {c.code}
            </span>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <b style={{ fontSize: 13 }}>For options under Category</b>
        <select
          aria-label="Category for For matrix"
          value={taxCat}
          disabled={disabled}
          onChange={(e) => setTaxCat(e.target.value as CategoryKey)}
          style={{ maxWidth: 200 }}
        >
          {taxonomy.categories.map((c) => (
            <option key={c.key} value={c.key} disabled={!c.enabled}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {(CATEGORY_ENGAGEMENTS[taxCat] ?? []).map((eng) => {
          const checked = engagementsForCategory(taxonomy, taxCat).includes(eng);
          const engMeta = taxonomy.engagements.find((e) => e.key === eng);
          return (
            <label key={eng} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled || !(engMeta?.enabled ?? true)}
                aria-label={`${eng} for ${taxCat}`}
                onChange={(e) => {
                  const current = new Set(taxonomy.byCategory[taxCat] ?? []);
                  if (e.target.checked) current.add(eng);
                  else current.delete(eng);
                  const next = (CATEGORY_ENGAGEMENTS[taxCat] ?? []).filter((x) => current.has(x));
                  patch({
                    ...taxonomy,
                    byCategory: { ...taxonomy.byCategory, [taxCat]: next.length ? next : [eng] },
                  });
                }}
              />
              <span style={{ fontSize: 13 }}>{engMeta?.label ?? eng}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
