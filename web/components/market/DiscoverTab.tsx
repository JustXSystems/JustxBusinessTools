"use client";

import { useEffect, useMemo, useState } from "react";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { CollectionViewSurface, MARKET_DETAILS_COLUMNS, MARKET_VIEW_FIELDS } from "@/components/common/CollectionViewSurface";
import { ErpMarketCard } from "@/components/market/ErpMarketCard";
import { ToolMarketCard } from "@/components/market/ToolMarketCard";
import { isErpSaasToolId, type ErpDeploymentMode } from "@/lib/erp-deployment";
import {
  DISCOVER_FILTERS,
  categoryCounts,
  filterDiscover,
  marketCardState,
  type DiscoverFilter,
} from "@/lib/market-helpers";
import type { CatalogScope } from "@/lib/subscription-store-helpers";
import { formatInr, resolveClientSkuPrice } from "@/lib/subscription-store-helpers";
import type {
  BillingCycle,
  OnPremPricing,
  PackRecommendation,
  ToolCatalogSku,
  UserCategory,
} from "@/lib/types/subscription";

const AUTOSAVE_DISMISS_KEY = "jbt.autosave-nudge-dismissed";

type Props = {
  catalog: ToolCatalogSku[];
  query: string;
  onQuery: (q: string) => void;
  filter: DiscoverFilter;
  onFilter: (f: DiscoverFilter) => void;
  category: string | null;
  onCategory: (c: string | null) => void;
  /** Show category headings when browsing "All categories". */
  grouped: boolean;
  userCategory: UserCategory;
  scope: CatalogScope;
  canPreviewBusiness: boolean;
  onScope: (s: CatalogScope) => void;
  cart: string[];
  cycle: BillingCycle;
  billingAllowed: boolean;
  erpMode: ErpDeploymentMode;
  onpremPricing?: OnPremPricing | null;
  trialBusy: string | null;
  freeBusy: string | null;
  allowBatchTrials: boolean;
  /** When set, caps how many concurrent free trials this org may hold (incl. active ones). */
  maxConcurrentTrialsPerOrg?: number | null;
  /** Active trial seats already held (from usageSummary.trialCount). */
  activeTrialCount?: number;
  recommendation: PackRecommendation | null;
  onApplyRecommendation: (packId: string) => void;
  onAddFree: (toolIds: string[]) => void;
  onRemoveFree: (sku: ToolCatalogSku) => void;
  onTrial: (sku: ToolCatalogSku) => void;
  onStartAllTrials: (skus: ToolCatalogSku[]) => void;
  onToggleCart: (sku: ToolCatalogSku) => void;
  /** IMS / BOS: add or remove from the cart with the chosen deployment mode. */
  onToggleErpCart: (sku: ToolCatalogSku, mode: ErpDeploymentMode) => void;
  onUnlockOnPrem: (sku: ToolCatalogSku) => void;
  unlockBusy: string | null;
  /** Commerce policy: allow Hybrid ERP purchase (progressive disclosure when true). */
  hybridEnabled?: boolean;
};

export function DiscoverTab(p: Props) {
  const isIndividual = p.userCategory === "individual";
  const effectiveScope: CatalogScope = isIndividual ? p.scope : "all";
  const [autosaveDismissed, setAutosaveDismissed] = useState(false);

  useEffect(() => {
    try {
      setAutosaveDismissed(sessionStorage.getItem(AUTOSAVE_DISMISS_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);

  // Everything the person may see (scope applied), used for the category rail counts.
  const visibleCatalog = useMemo(
    () => filterDiscover(p.catalog, { query: "", filter: "all", category: null, userCategory: p.userCategory, scope: effectiveScope }),
    [p.catalog, p.userCategory, effectiveScope],
  );
  const categories = useMemo(() => categoryCounts(visibleCatalog), [visibleCatalog]);
  const results = useMemo(
    () =>
      filterDiscover(p.catalog, {
        query: p.query,
        filter: p.filter,
        category: p.category,
        userCategory: p.userCategory,
        scope: effectiveScope,
      }),
    [p.catalog, p.query, p.filter, p.category, p.userCategory, effectiveScope],
  );

  const businessLocked = (sku: ToolCatalogSku) => isIndividual && sku.personalUsage === false;
  const addableFree = results.filter((s) => s.includedFree && !s.licenseHeld && !businessLocked(s));
  const trialableAll = results.filter((s) => s.trialEligible && !businessLocked(s));
  const maxConcurrent = p.maxConcurrentTrialsPerOrg ?? null;
  const activeTrials = Math.max(0, p.activeTrialCount ?? 0);
  const remainingTrialSlots =
    maxConcurrent == null ? trialableAll.length : Math.max(0, maxConcurrent - activeTrials);
  const trialable = trialableAll.slice(0, remainingTrialSlots);
  const trialsCapped = maxConcurrent != null && trialableAll.length > remainingTrialSlots;

  const groups = useMemo(() => {
    if (!p.grouped || p.category) return [{ category: null as string | null, skus: results }];
    const order = categoryCounts(results).map((c) => c.category);
    return order.map((category) => ({ category, skus: results.filter((s) => (s.category || "General") === category) }));
  }, [results, p.grouped, p.category]);

  const rec = !autosaveDismissed ? p.recommendation : null;

  function dismissAutosave() {
    try {
      sessionStorage.setItem(AUTOSAVE_DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
    setAutosaveDismissed(true);
  }

  return (
    <div className="tm-discover">
      <aside className="tm-rail" aria-label="Categories">
        <button type="button" className={`tm-rail-item${p.category === null ? " is-active" : ""}`} onClick={() => p.onCategory(null)}>
          <span>All categories</span>
          <em>{visibleCatalog.length}</em>
        </button>
        {categories.map((c) => (
          <button
            key={c.category}
            type="button"
            className={`tm-rail-item${p.category === c.category ? " is-active" : ""}`}
            onClick={() => p.onCategory(p.category === c.category ? null : c.category)}
          >
            <span>{c.category}</span>
            <em>{c.count}</em>
          </button>
        ))}
      </aside>

      <div className="tm-discover-main">
        <div className="tm-toolbar">
          <label className="tm-search">
            <span aria-hidden>🔍</span>
            <input
              value={p.query}
              onChange={(e) => p.onQuery(e.target.value)}
              placeholder="Search tools — invoice, survey, GST…"
              aria-label="Search tools"
            />
          </label>
          <div className="tm-filters" role="group" aria-label="Filter tools">
            {DISCOVER_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={p.filter === f.id ? "is-active" : ""}
                aria-pressed={p.filter === f.id}
                onClick={() => p.onFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {isIndividual ? (
          <div className="tm-scope" role="group" aria-label="Which tools to show">
            <button type="button" className={p.scope === "personal" ? "is-active" : ""} onClick={() => p.onScope("personal")}>
              Personal tools
            </button>
            <button type="button" className={p.scope === "all" ? "is-active" : ""} onClick={() => p.onScope("all")}>
              {p.canPreviewBusiness ? "Preview business tools" : "All Live tools"}
            </button>
          </div>
        ) : null}

        {rec ? (
          <div className="tm-save-banner">
            <div>
              <strong>
                {rec.reason === "cheaper"
                  ? `Save ${formatInr(rec.savingsInr)}${rec.billingCycle === "year" ? "/yr" : "/mo"} with ${rec.packName}`
                  : `Get ${rec.extraToolCount} more tool${rec.extraToolCount === 1 ? "" : "s"} with ${rec.packName}`}
              </strong>
              <span>
                Your cart is {formatInr(rec.cartPriceInr)}
                {rec.billingCycle === "year" ? "/yr" : "/mo"}; the pack is {formatInr(rec.packPriceInr)}
                {rec.billingCycle === "year" ? "/yr" : "/mo"}.
              </span>
            </div>
            <div className="tm-save-banner-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => p.onApplyRecommendation(rec.packId)}>
                Switch to {rec.packName}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={dismissAutosave}>
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        <CollectionViewSurface screen="market-discover" defaultView="medium" fields={MARKET_VIEW_FIELDS}>
        <div className="tm-results-bar">
          <span>
            {results.length} tool{results.length === 1 ? "" : "s"}
            {p.category ? ` in ${p.category}` : ""}
          </span>
          <div>
            {addableFree.length >= 2 ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={p.freeBusy === "__all__" || !p.billingAllowed}
                onClick={() => p.onAddFree(addableFree.map((s) => s.toolId))}
              >
                {p.freeBusy === "__all__" ? "Adding…" : `Add all ${addableFree.length} free tools`}
              </button>
            ) : null}
            {p.allowBatchTrials && trialableAll.length >= 2 ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={
                  p.trialBusy === "__all__" || !p.billingAllowed || trialable.length === 0
                }
                title={
                  trialable.length === 0
                    ? `Workspace reached the maximum of ${maxConcurrent} concurrent free trial(s)`
                    : trialsCapped
                      ? `Limited to ${trialable.length} more concurrent trial(s) (cap: ${maxConcurrent})`
                      : undefined
                }
                onClick={() => p.onStartAllTrials(trialable)}
              >
                {p.trialBusy === "__all__"
                  ? "Starting…"
                  : trialable.length === 0
                    ? "Trial limit reached"
                    : trialsCapped
                      ? `Start ${trialable.length} of ${trialableAll.length} free trials`
                      : `Start ${trialable.length} free trials`}
              </button>
            ) : null}
          </div>
        </div>

        {results.length === 0 ? (
          <div className="tm-empty is-compact">
            <h3>No tools match</h3>
            <p>Try a different search, or clear the filters.</p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                p.onQuery("");
                p.onFilter("all");
                p.onCategory(null);
              }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          groups.map((g) => (
            <section key={g.category ?? "all"} className="tm-section">
              {g.category ? (
                <h3 className="tm-section-title">
                  {g.category} <em>{g.skus.length}</em>
                </h3>
              ) : null}
              <CollectionBody
                className="tm-grid"
                columns={MARKET_DETAILS_COLUMNS}
                items={g.skus}
                itemKey={(sku) => sku.toolId}
                caption={g.category ? `${g.category} tools` : "Tools"}
                sortValue={(sku, key) => {
                  if (key === "name") return sku.name;
                  if (key === "category") return sku.category || "General";
                  if (key === "status") return sku.licensed || sku.licenseHeld ? "licensed" : sku.includedFree ? "free" : "available";
                  if (key === "price") return sku.includedFree ? 0 : resolveClientSkuPrice(sku, p.cycle).priceInr;
                  return sku.name;
                }}
                renderItem={(sku) =>
                  isErpSaasToolId(sku.toolId) ? (
                    <ErpMarketCard
                      key={sku.toolId}
                      sku={sku}
                      cycle={p.cycle}
                      inCart={p.cart.includes(sku.toolId)}
                      billingAllowed={p.billingAllowed}
                      businessLocked={businessLocked(sku)}
                      erpMode={p.erpMode}
                      onpremPricing={p.onpremPricing}
                      trialBusy={p.trialBusy === sku.toolId}
                      unlockBusy={p.unlockBusy === sku.toolId}
                      onTrial={() => p.onTrial(sku)}
                      onToggleCart={(mode) => p.onToggleErpCart(sku, mode)}
                      onUnlockOnPrem={() => p.onUnlockOnPrem(sku)}
                      hybridEnabled={p.hybridEnabled !== false}
                    />
                  ) : (
                    <ToolMarketCard
                      key={sku.toolId}
                      sku={sku}
                      state={marketCardState(sku, { businessLocked: businessLocked(sku) })}
                      cycle={p.cycle}
                      inCart={p.cart.includes(sku.toolId)}
                      billingAllowed={p.billingAllowed}
                      erpMode={p.erpMode}
                      trialBusy={p.trialBusy === sku.toolId}
                      freeBusy={p.freeBusy === sku.toolId}
                      onAddFree={() => p.onAddFree([sku.toolId])}
                      onRemoveFree={() => p.onRemoveFree(sku)}
                      onTrial={() => p.onTrial(sku)}
                      onToggleCart={(mode) =>
                        mode ? p.onToggleErpCart(sku, mode) : p.onToggleCart(sku)
                      }
                    />
                  )
                }
              />
            </section>
          ))
        )}
        </CollectionViewSurface>
      </div>
    </div>
  );
}
