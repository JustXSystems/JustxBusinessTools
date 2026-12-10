"use client";

import { useMemo, useState } from "react";
import {
  defaultQuoteTaxonomy,
  engagementsForCategory,
  isCustomQuoteTaxonomy,
  normalizeQuoteTaxonomy,
  type QuoteTaxonomy,
} from "@/lib/ims/quote-taxonomy";
import type { CategoryKey, EngagementKey } from "@/lib/quotation-v1/types";
import "./quote-taxonomy-editor.css";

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

function sanitizeCode(raw: string, fallback: string): string {
  const next = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
  return next || fallback;
}

/** Shared Category + For manager (Profile + IMS Settings). */
export function QuoteTaxonomyEditor({ value, disabled, onChange, hint }: Props) {
  const taxonomy = normalizeQuoteTaxonomy(value);
  const [taxCat, setTaxCat] = useState<CategoryKey>("solar");
  const activeCat = taxonomy.categories.some((c) => c.key === taxCat)
    ? taxCat
    : (taxonomy.categories.find((c) => c.enabled)?.key ?? "solar");

  const linked = useMemo(
    () => engagementsForCategory(taxonomy, activeCat),
    [taxonomy, activeCat],
  );
  const linkedSet = useMemo(() => new Set(linked), [linked]);
  const addable = taxonomy.engagements.filter((e) => e.enabled && !linkedSet.has(e.key));

  const patch = (next: QuoteTaxonomy) => {
    if (disabled) return;
    onChange(normalizeQuoteTaxonomy(next));
  };

  const setCategoryEnabled = (key: CategoryKey, enabled: boolean) => {
    patch({
      ...taxonomy,
      categories: taxonomy.categories.map((c) => (c.key === key ? { ...c, enabled } : c)),
    });
  };

  const setEngagementEnabled = (key: EngagementKey, enabled: boolean) => {
    patch({
      ...taxonomy,
      engagements: taxonomy.engagements.map((e) => (e.key === key ? { ...e, enabled } : e)),
    });
  };

  const addFor = (eng: EngagementKey) => {
    const current = taxonomy.byCategory[activeCat] ?? [];
    if (current.includes(eng)) return;
    patch({
      ...taxonomy,
      byCategory: { ...taxonomy.byCategory, [activeCat]: [...current, eng] },
    });
  };

  const removeFor = (eng: EngagementKey) => {
    const current = taxonomy.byCategory[activeCat] ?? [];
    const next = current.filter((e) => e !== eng);
    patch({
      ...taxonomy,
      byCategory: {
        ...taxonomy.byCategory,
        [activeCat]: next.length ? next : current.slice(0, 1),
      },
    });
  };

  const setCatLabelOverride = (eng: EngagementKey, label: string) => {
    const row = { ...(taxonomy.labelOverrides[activeCat] ?? {}) };
    if (!label.trim()) delete row[eng];
    else row[eng] = label.trim().slice(0, 60);
    patch({
      ...taxonomy,
      labelOverrides: { ...taxonomy.labelOverrides, [activeCat]: row },
    });
  };

  return (
    <div className="quote-taxonomy-editor">
      <p className="qte-note">
        {hint ??
          "Shared with Quotation V1, IMS Quotations, Enquiries, and CRM Service. Show/hide options, rename labels, edit codes, and add or remove For under each Category."}
      </p>

      <div className="qte-head">
        <span />
        {!disabled ? (
          <button type="button" className="qte-btn is-ghost" onClick={() => patch(defaultQuoteTaxonomy())}>
            Reset all defaults
          </button>
        ) : null}
      </div>

      <section style={{ display: "grid", gap: 10 }}>
        <div>
          <div className="qte-title">Categories</div>
          <div className="qte-sub">Show / hide in pickers · update label · update quote-number code</div>
        </div>
        {taxonomy.categories.map((c) => (
          <div key={c.key} className="qte-row">
            <button
              type="button"
              className={`qte-btn ${c.enabled ? "is-on" : ""}`}
              disabled={disabled}
              aria-pressed={c.enabled}
              onClick={() => setCategoryEnabled(c.key, !c.enabled)}
            >
              {c.enabled ? "Shown" : "Hidden"}
            </button>
            <input
              className="qte-input"
              value={c.label}
              disabled={disabled || !c.enabled}
              aria-label={`${c.key} label`}
              placeholder="Label"
              onChange={(e) =>
                patch({
                  ...taxonomy,
                  categories: taxonomy.categories.map((x) =>
                    x.key === c.key ? { ...x, label: e.target.value.slice(0, 40) } : x,
                  ),
                })
              }
            />
            <input
              className="qte-input mono"
              value={c.code}
              disabled={disabled || !c.enabled}
              aria-label={`${c.key} code`}
              placeholder="CODE"
              onChange={(e) =>
                patch({
                  ...taxonomy,
                  categories: taxonomy.categories.map((x) =>
                    x.key === c.key ? { ...x, code: sanitizeCode(e.target.value, x.code) } : x,
                  ),
                })
              }
            />
            <span className="qte-key">{c.key}</span>
          </div>
        ))}
      </section>

      <section style={{ display: "grid", gap: 10 }}>
        <div>
          <div className="qte-title">For (Engagement) master list</div>
          <div className="qte-sub">Show / hide globally · update label · update code</div>
        </div>
        {taxonomy.engagements.map((e) => (
          <div key={e.key} className="qte-row">
            <button
              type="button"
              className={`qte-btn ${e.enabled ? "is-on" : ""}`}
              disabled={disabled}
              aria-pressed={e.enabled}
              onClick={() => setEngagementEnabled(e.key, !e.enabled)}
            >
              {e.enabled ? "Shown" : "Hidden"}
            </button>
            <input
              className="qte-input"
              value={e.label}
              disabled={disabled || !e.enabled}
              aria-label={`${e.key} label`}
              placeholder="Label"
              onChange={(ev) =>
                patch({
                  ...taxonomy,
                  engagements: taxonomy.engagements.map((x) =>
                    x.key === e.key ? { ...x, label: ev.target.value.slice(0, 60) } : x,
                  ),
                })
              }
            />
            <input
              className="qte-input mono"
              value={e.code}
              disabled={disabled || !e.enabled}
              aria-label={`${e.key} code`}
              placeholder="CODE"
              onChange={(ev) =>
                patch({
                  ...taxonomy,
                  engagements: taxonomy.engagements.map((x) =>
                    x.key === e.key ? { ...x, code: sanitizeCode(ev.target.value, x.code) } : x,
                  ),
                })
              }
            />
            <span className="qte-key">{e.key}</span>
          </div>
        ))}
      </section>

      <section style={{ display: "grid", gap: 10 }}>
        <div className="qte-head">
          <div>
            <div className="qte-title">For options under a Category</div>
            <div className="qte-sub">Add or remove which For appear when this Category is selected</div>
          </div>
          <select
            className="qte-select"
            aria-label="Category for For matrix"
            value={activeCat}
            disabled={disabled}
            onChange={(e) => setTaxCat(e.target.value as CategoryKey)}
            style={{ maxWidth: 220 }}
          >
            {taxonomy.categories.map((c) => (
              <option key={c.key} value={c.key} disabled={!c.enabled}>
                {c.label}
                {!c.enabled ? " (hidden)" : ""}
              </option>
            ))}
          </select>
        </div>

        {linked.map((eng) => {
          const meta = taxonomy.engagements.find((e) => e.key === eng);
          const override = taxonomy.labelOverrides[activeCat]?.[eng] ?? "";
          return (
            <div key={eng} className="qte-matrix-row">
              <span style={{ fontSize: 13 }}>
                {meta?.label ?? eng} <span className="qte-key">{eng}</span>
              </span>
              <input
                className="qte-input"
                value={override}
                disabled={disabled}
                placeholder={`Label under ${activeCat} (optional)`}
                aria-label={`Override label for ${eng} under ${activeCat}`}
                onChange={(e) => setCatLabelOverride(eng, e.target.value)}
              />
              <button
                type="button"
                className="qte-btn"
                disabled={disabled || linked.length <= 1}
                onClick={() => removeFor(eng)}
              >
                Remove
              </button>
            </div>
          );
        })}

        {!disabled && addable.length ? (
          <div className="qte-add-row">
            <span className="qte-add-label">Add For:</span>
            {addable.map((e) => (
              <button key={e.key} type="button" className="qte-btn" onClick={() => addFor(e.key)}>
                + {e.label}
              </button>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}
