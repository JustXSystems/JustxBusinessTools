"use client";

import { useEffect, useMemo, useState } from "react";
import {
  addTaxonomyCategory,
  addTaxonomyEngagement,
  defaultQuoteTaxonomy,
  engagementsForCategory,
  isBuiltinCategory,
  isBuiltinEngagement,
  isCustomQuoteTaxonomy,
  normalizeQuoteTaxonomy,
  removeTaxonomyCategory,
  removeTaxonomyEngagement,
  sanitizeTaxonomyCode,
  type QuoteTaxonomy,
} from "@/lib/ims/quote-taxonomy";
import type { CategoryKey, EngagementKey } from "@/lib/quotation-v1/types";
import "./quote-taxonomy-editor.css";

type Props = {
  value: QuoteTaxonomy | null | undefined;
  disabled?: boolean;
  onChange: (next: QuoteTaxonomy) => void;
  hint?: string;
};

export function countCustomQuoteTaxonomy(value: QuoteTaxonomy | null | undefined): number {
  return isCustomQuoteTaxonomy(value) ? 1 : 0;
}

type DraftCreate = { label: string; code: string };

/** Catalog manager for Category + For — shared by Profile and IMS Settings. */
export function QuoteTaxonomyEditor({ value, disabled, onChange, hint }: Props) {
  const taxonomy = normalizeQuoteTaxonomy(value);
  const [activeCat, setActiveCat] = useState<CategoryKey>(
    () => taxonomy.categories.find((c) => c.enabled)?.key ?? "solar",
  );
  const [addingCat, setAddingCat] = useState(false);
  const [addingEng, setAddingEng] = useState(false);
  const [catDraft, setCatDraft] = useState<DraftCreate>({ label: "", code: "" });
  const [engDraft, setEngDraft] = useState<DraftCreate>({ label: "", code: "" });
  const [matrixPick, setMatrixPick] = useState("");

  // Prefer an enabled category so For chips match a visible Category tab after async load.
  const selectedCat =
    taxonomy.categories.find((c) => c.key === activeCat && c.enabled)?.key ??
    taxonomy.categories.find((c) => c.enabled)?.key ??
    taxonomy.categories[0]?.key ??
    "solar";

  useEffect(() => {
    if (activeCat !== selectedCat) setActiveCat(selectedCat);
  }, [activeCat, selectedCat]);

  const linked = useMemo(
    () => engagementsForCategory(taxonomy, selectedCat),
    [taxonomy, selectedCat],
  );
  const linkedSet = useMemo(() => new Set(linked), [linked]);
  const addable = taxonomy.engagements.filter((e) => e.enabled && !linkedSet.has(e.key));

  const shownCats = taxonomy.categories.filter((c) => c.enabled).length;
  const shownEng = taxonomy.engagements.filter((e) => e.enabled).length;
  const customCount =
    taxonomy.categories.filter((c) => !isBuiltinCategory(c.key)).length +
    taxonomy.engagements.filter((e) => !isBuiltinEngagement(e.key)).length;

  const patch = (next: QuoteTaxonomy) => {
    if (disabled) return;
    onChange(normalizeQuoteTaxonomy(next));
  };

  const commitCategory = () => {
    const label = catDraft.label.trim();
    if (!label) return;
    const next = addTaxonomyCategory(taxonomy, label, catDraft.code.trim() || undefined);
    const created = next.categories.find((c) => !taxonomy.categories.some((x) => x.key === c.key));
    patch(next);
    setCatDraft({ label: "", code: "" });
    setAddingCat(false);
    if (created) setActiveCat(created.key);
  };

  const commitEngagement = () => {
    const label = engDraft.label.trim();
    if (!label) return;
    patch(addTaxonomyEngagement(taxonomy, label, engDraft.code.trim() || undefined));
    setEngDraft({ label: "", code: "" });
    setAddingEng(false);
  };

  const linkFor = (eng: EngagementKey) => {
    if (!eng || linkedSet.has(eng)) return;
    patch({
      ...taxonomy,
      byCategory: {
        ...taxonomy.byCategory,
        [selectedCat]: [...(taxonomy.byCategory[selectedCat] ?? []), eng],
      },
    });
    setMatrixPick("");
  };

  const unlinkFor = (eng: EngagementKey) => {
    const current = taxonomy.byCategory[selectedCat] ?? [];
    const next = current.filter((e) => e !== eng);
    patch({
      ...taxonomy,
      byCategory: {
        ...taxonomy.byCategory,
        [selectedCat]: next.length ? next : current.slice(0, 1),
      },
    });
  };

  return (
    <div className="qte">
      <div className="qte-hero">
        <div className="qte-hero-inner">
          <div>
            <div className="qte-kicker">Shared catalog</div>
            <h3>Categories &amp; For types</h3>
            <p>
              {hint ??
                "Add, update, hide, show, or remove options used by Quotation, Inventory Management System Quotations, Enquiries, and Customer Relationship Management Service."}
            </p>
          </div>
          <div className="qte-stats" aria-label="Catalog summary">
            <div className="qte-stat">
              <b>{shownCats}</b>
              <span>Shown cats</span>
            </div>
            <div className="qte-stat">
              <b>{shownEng}</b>
              <span>Shown For</span>
            </div>
            <div className="qte-stat">
              <b>{customCount}</b>
              <span>Custom</span>
            </div>
          </div>
        </div>
      </div>

      <section className="qte-panel">
        <div className="qte-panel-head">
          <div>
            <h4>Categories</h4>
            <p className="qte-sub">Product lines on the quotation Type picker</p>
          </div>
          {!disabled ? (
            <button
              type="button"
              className="qte-btn is-primary"
              onClick={() => {
                setAddingCat(true);
                setCatDraft({ label: "", code: "" });
              }}
            >
              + Add category
            </button>
          ) : null}
        </div>
        <div className="qte-list">
          {taxonomy.categories.map((c) => (
            <div key={c.key} className={`qte-row ${c.enabled ? "" : "is-hidden"}`}>
              <div className="qte-row-main">
                <input
                  value={c.label}
                  disabled={disabled || !c.enabled}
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
                <div className="qte-row-meta">
                  {c.key}
                  {isBuiltinCategory(c.key) ? " · built-in" : " · custom"}
                </div>
              </div>
              <input
                className="qte-code"
                value={c.code}
                disabled={disabled || !c.enabled}
                aria-label={`${c.key} code`}
                onChange={(e) =>
                  patch({
                    ...taxonomy,
                    categories: taxonomy.categories.map((x) =>
                      x.key === c.key
                        ? { ...x, code: sanitizeTaxonomyCode(e.target.value, x.code) }
                        : x,
                    ),
                  })
                }
              />
              <div className="qte-actions">
                <button
                  type="button"
                  className={`qte-btn ${c.enabled ? "is-shown" : "is-hidden-state"}`}
                  disabled={disabled}
                  onClick={() =>
                    patch({
                      ...taxonomy,
                      categories: taxonomy.categories.map((x) =>
                        x.key === c.key ? { ...x, enabled: !x.enabled } : x,
                      ),
                    })
                  }
                >
                  {c.enabled ? "Shown" : "Hidden"}
                </button>
                <button
                  type="button"
                  className="qte-btn is-danger"
                  disabled={disabled}
                  title={
                    isBuiltinCategory(c.key)
                      ? "Built-in categories are hidden instead of deleted"
                      : "Remove custom category"
                  }
                  onClick={() => {
                    const next = removeTaxonomyCategory(taxonomy, c.key);
                    patch(next);
                    if (selectedCat === c.key) {
                      setActiveCat(next.categories.find((x) => x.enabled)?.key ?? "solar");
                    }
                  }}
                >
                  {isBuiltinCategory(c.key) ? "Hide" : "Remove"}
                </button>
              </div>
            </div>
          ))}
        </div>
        {addingCat && !disabled ? (
          <div className="qte-create">
            <input
              autoFocus
              placeholder="New category label (e.g. EV Charger)"
              value={catDraft.label}
              onChange={(e) =>
                setCatDraft((d) => ({
                  label: e.target.value,
                  code: d.code || sanitizeTaxonomyCode(e.target.value, ""),
                }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") commitCategory();
                if (e.key === "Escape") setAddingCat(false);
              }}
            />
            <input
              className="qte-code"
              placeholder="CODE"
              value={catDraft.code}
              onChange={(e) => setCatDraft((d) => ({ ...d, code: e.target.value.toUpperCase() }))}
            />
            <div className="qte-actions">
              <button type="button" className="qte-btn is-ghost" onClick={() => setAddingCat(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="qte-btn is-primary"
                disabled={!catDraft.label.trim()}
                onClick={commitCategory}
              >
                Add
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="qte-panel">
        <div className="qte-panel-head">
          <div>
            <h4>For types</h4>
            <p className="qte-sub">Engagements (Installation, AMC, Sale…) available to link</p>
          </div>
          {!disabled ? (
            <button
              type="button"
              className="qte-btn is-primary"
              onClick={() => {
                setAddingEng(true);
                setEngDraft({ label: "", code: "" });
              }}
            >
              + Add For type
            </button>
          ) : null}
        </div>
        <div className="qte-list">
          {taxonomy.engagements.map((e) => (
            <div key={e.key} className={`qte-row ${e.enabled ? "" : "is-hidden"}`}>
              <div className="qte-row-main">
                <input
                  value={e.label}
                  disabled={disabled || !e.enabled}
                  aria-label={`${e.key} label`}
                  onChange={(ev) =>
                    patch({
                      ...taxonomy,
                      engagements: taxonomy.engagements.map((x) =>
                        x.key === e.key ? { ...x, label: ev.target.value.slice(0, 60) } : x,
                      ),
                    })
                  }
                />
                <div className="qte-row-meta">
                  {e.key}
                  {isBuiltinEngagement(e.key) ? " · built-in" : " · custom"}
                </div>
              </div>
              <input
                className="qte-code"
                value={e.code}
                disabled={disabled || !e.enabled}
                aria-label={`${e.key} code`}
                onChange={(ev) =>
                  patch({
                    ...taxonomy,
                    engagements: taxonomy.engagements.map((x) =>
                      x.key === e.key
                        ? { ...x, code: sanitizeTaxonomyCode(ev.target.value, x.code) }
                        : x,
                    ),
                  })
                }
              />
              <div className="qte-actions">
                <button
                  type="button"
                  className={`qte-btn ${e.enabled ? "is-shown" : "is-hidden-state"}`}
                  disabled={disabled}
                  onClick={() =>
                    patch({
                      ...taxonomy,
                      engagements: taxonomy.engagements.map((x) =>
                        x.key === e.key ? { ...x, enabled: !x.enabled } : x,
                      ),
                    })
                  }
                >
                  {e.enabled ? "Shown" : "Hidden"}
                </button>
                <button
                  type="button"
                  className="qte-btn is-danger"
                  disabled={disabled}
                  onClick={() => patch(removeTaxonomyEngagement(taxonomy, e.key))}
                >
                  {isBuiltinEngagement(e.key) ? "Hide" : "Remove"}
                </button>
              </div>
            </div>
          ))}
        </div>
        {addingEng && !disabled ? (
          <div className="qte-create">
            <input
              autoFocus
              placeholder="New For label (e.g. Warranty Extension)"
              value={engDraft.label}
              onChange={(e) =>
                setEngDraft((d) => ({
                  label: e.target.value,
                  code: d.code || sanitizeTaxonomyCode(e.target.value, ""),
                }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") commitEngagement();
                if (e.key === "Escape") setAddingEng(false);
              }}
            />
            <input
              className="qte-code"
              placeholder="CODE"
              value={engDraft.code}
              onChange={(e) => setEngDraft((d) => ({ ...d, code: e.target.value.toUpperCase() }))}
            />
            <div className="qte-actions">
              <button type="button" className="qte-btn is-ghost" onClick={() => setAddingEng(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="qte-btn is-primary"
                disabled={!engDraft.label.trim()}
                onClick={commitEngagement}
              >
                Add
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="qte-panel">
        <div className="qte-panel-head">
          <div>
            <h4>Link For under a Category</h4>
            <p className="qte-sub">Choose a category, then add or remove the For chips customers see</p>
          </div>
        </div>
        <div className="qte-matrix-tabs" role="tablist" aria-label="Categories for linking">
          {taxonomy.categories.map((c) => (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={selectedCat === c.key}
              className={`qte-tab ${selectedCat === c.key ? "is-active" : ""}`}
              disabled={!c.enabled && selectedCat !== c.key}
              onClick={() => {
                setActiveCat(c.key);
                setMatrixPick("");
              }}
            >
              {c.label}
              {!c.enabled ? " · hidden" : ""}
            </button>
          ))}
        </div>
        <div className="qte-chips">
          {linked.length ? (
            linked.map((eng) => {
              const meta = taxonomy.engagements.find((e) => e.key === eng);
              return (
                <div key={eng} className="qte-chip">
                  <b>{meta?.label ?? eng}</b>
                  <span className="qte-chip-code">{meta?.code ?? eng}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${meta?.label ?? eng}`}
                    disabled={disabled || linked.length <= 1}
                    onClick={() => unlinkFor(eng)}
                  >
                    ×
                  </button>
                </div>
              );
            })
          ) : (
            <div className="qte-empty">No For linked yet — add one below.</div>
          )}
        </div>
        {!disabled ? (
          <div className="qte-add-bar">
            <select
              aria-label="Add For to category"
              value={matrixPick}
              onChange={(e) => setMatrixPick(e.target.value)}
            >
              <option value="">Select For to add…</option>
              {addable.map((e) => (
                <option key={e.key} value={e.key}>
                  {e.label} ({e.code})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="qte-btn is-primary"
              disabled={!matrixPick}
              onClick={() => linkFor(matrixPick)}
            >
              + Add For
            </button>
            {!addable.length ? (
              <span>All shown For types are already linked — add a new For type above.</span>
            ) : null}
          </div>
        ) : null}
      </section>

      {!disabled ? (
        <div className="qte-foot">
          <button
            type="button"
            className="qte-btn is-ghost"
            onClick={() => {
              patch(defaultQuoteTaxonomy());
              setActiveCat("solar");
              setAddingCat(false);
              setAddingEng(false);
            }}
          >
            Reset all defaults
          </button>
        </div>
      ) : null}
    </div>
  );
}
