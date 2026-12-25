"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { PlaneOwnershipIndicator } from "@/components/common/PlaneOwnershipIndicator";
import { ToolIconMark } from "@/components/common/ToolIconMark";
import { MarketCartButton } from "@/components/market/MarketCartButton";
import { OpenToolButton } from "@/components/market/OpenToolButton";
import { getToolDefinition } from "@/config/tools.config";
import { type ErpDeploymentMode } from "@/lib/erp-deployment";
import { marketCardBlurb, type MarketCardState } from "@/lib/market-helpers";
import { describeToolUsage, formatInr, resolveClientSkuPrice } from "@/lib/subscription-store-helpers";
import {
  hasMissingPlane,
  planeBuyOptions,
  planeCartButtonLabel,
  planeChoiceFromMode,
  planeHolds,
  planeModeForOption,
  planeScenarioForSku,
  toolDeploymentCapability,
  toolOffersPlaneUi,
  type PlaneOptionId,
} from "@/lib/tool-planes";
import type { BillingCycle, ToolCatalogSku } from "@/lib/types/subscription";

type Props = {
  sku: ToolCatalogSku;
  state: MarketCardState;
  cycle: BillingCycle;
  inCart: boolean;
  billingAllowed: boolean;
  erpMode: ErpDeploymentMode;
  trialBusy: boolean;
  freeBusy: boolean;
  onAddFree: () => void;
  onRemoveFree: () => void;
  onTrial: () => void;
  /** Plain toggle (SaaS-only SKUs) or plane-aware toggle. */
  onToggleCart: (mode?: ErpDeploymentMode) => void;
};

function badgeFor(sku: ToolCatalogSku, state: MarketCardState): { text: string; tone: string } | null {
  const u = sku.usage;
  const holds = planeHolds(sku);
  switch (state) {
    case "locked":
      return { text: "Business", tone: "muted" };
    case "free_added":
      return { text: "Added", tone: "ok" };
    case "free_available":
      return { text: "Free", tone: "free" };
    case "paid_licensed":
    case "paid_renewable":
      if (u?.isTrial) return { text: `Trial · ${u.daysLeft ?? 0}d left`, tone: "trial" };
      if (u?.status === "expiring_soon") return { text: `Renew in ${u.daysLeft ?? 0}d`, tone: "warn" };
      if (holds.saas.held && holds.onprem.held) return { text: "Hybrid", tone: "ok" };
      if (holds.onprem.held && !holds.saas.held) return { text: "On-Premise", tone: "ok" };
      if (holds.saas.held) return { text: "Cloud SaaS", tone: "ok" };
      return { text: "Licensed", tone: "ok" };
    default:
      return sku.trialEligible ? { text: `${sku.trialDays ?? 14}-day trial`, tone: "trial" } : null;
  }
}

export function ToolMarketCard({
  sku,
  state,
  cycle,
  inCart,
  billingAllowed,
  erpMode,
  trialBusy,
  freeBusy,
  onAddFree,
  onRemoveFree,
  onTrial,
  onToggleCart,
}: Props) {
  const price = resolveClientSkuPrice(sku, cycle);
  const badge = badgeFor(sku, state);
  const usage = describeToolUsage(sku.usage);
  const showUsage = usage && (usage.urgent || sku.usage?.isTrial || state === "paid_licensed");
  const icon = getToolDefinition(sku.toolId)?.icon ?? "🧩";
  const owned = state === "free_added" || state === "paid_licensed" || state === "paid_renewable";
  const ownerOnly = !billingAllowed;
  const planeUi = toolOffersPlaneUi(sku);
  const scenario = planeScenarioForSku(sku);
  const capability = toolDeploymentCapability(sku);
  const buyOptions = planeBuyOptions(scenario, capability);
  const primaryBuy = buyOptions.filter((o) => o.id !== "buy_both");
  const hybridOpt = buyOptions.find((o) => o.id === "buy_both");
  const [hybridOpen, setHybridOpen] = useState(false);
  const showHybrid = Boolean(hybridOpt && (hybridOpen || erpMode === "both"));
  const visibleBuy =
    hybridOpt && !showHybrid ? primaryBuy : buyOptions.length ? buyOptions : primaryBuy;
  const [choice, setChoice] = useState<PlaneOptionId>(() => planeChoiceFromMode(erpMode, visibleBuy));
  const lastErpMode = useRef(erpMode);
  useEffect(() => {
    const modeChanged = lastErpMode.current !== erpMode;
    lastErpMode.current = erpMode;
    setChoice((current) => {
      if (!modeChanged && visibleBuy.some((o) => o.id === current)) return current;
      return planeChoiceFromMode(erpMode, visibleBuy);
    });
  }, [erpMode, scenario, showHybrid]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = visibleBuy.find((o) => o.id === choice) ?? visibleBuy[0];
  const chosenMode = chosen ? planeModeForOption(chosen.id) : null;
  const missingPlane = hasMissingPlane(sku);
  const holds = planeHolds(sku);
  const canTrial = state === "paid_available" && sku.trialEligible && chosenMode !== "onprem";
  const showPlanePicker = planeUi && (scenario === "none" || missingPlane);
  const blurb = marketCardBlurb(sku);
  function addToCart() {
    if (planeUi && chosenMode) onToggleCart(chosenMode);
    else onToggleCart();
  }

  const details = useIsDetailsView();
  const priceLabel = sku.includedFree
    ? "Free"
    : owned && !missingPlane
      ? sku.usage?.isTrial
        ? "₹0 during trial"
        : `${formatInr(price.priceInr)}${price.periodSuffix}`
      : `${formatInr(price.priceInr)}${price.periodSuffix}`;

  const planeBar =
    showPlanePicker && visibleBuy.length > 0 ? (
      <div className="tm-card-modebar">
        <div className="tm-modes" role="radiogroup" aria-label="Choose how to run it">
          {visibleBuy.map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={choice === o.id}
              className={`${choice === o.id ? "is-active" : ""}${o.advanced ? " is-advanced" : ""}`}
              title={o.hint}
              onClick={() => setChoice(o.id)}
            >
              {o.label}
              {o.advanced ? <em> advanced</em> : null}
            </button>
          ))}
        </div>
        {hybridOpt && !showHybrid && scenario === "none" ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm tm-hybrid-disclose"
            onClick={() => {
              setHybridOpen(true);
              setChoice("buy_both");
            }}
          >
            Need both?
          </button>
        ) : null}
      </div>
    ) : null;

  const actions = (
      <footer className="tm-card-actions">
        {state === "locked" ? (
          <Link href="/profile" className="btn btn-secondary btn-sm">
            Add GSTIN to unlock
          </Link>
        ) : null}

        {state === "free_available" ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={freeBusy || ownerOnly} onClick={onAddFree}>
            {ownerOnly ? "Owner/Admin only" : freeBusy ? "Adding…" : "Add free"}
          </button>
        ) : null}

        {state === "free_added" ? (
          <>
            <OpenToolButton toolId={sku.toolId} className="btn btn-primary btn-sm" />
            {billingAllowed ? (
              <button type="button" className="btn btn-ghost btn-sm" disabled={freeBusy} onClick={onRemoveFree}>
                {freeBusy ? "Removing…" : "Remove"}
              </button>
            ) : null}
          </>
        ) : null}

        {(state === "paid_available" || (missingPlane && owned)) && !sku.includedFree ? (
          <>
            {canTrial ? (
              <button type="button" className="btn btn-primary btn-sm" disabled={trialBusy || ownerOnly} onClick={onTrial}>
                {ownerOnly ? "Owner/Admin only" : trialBusy ? "Starting…" : `Try free for ${sku.trialDays} days`}
              </button>
            ) : null}
            {ownerOnly && !inCart ? (
              <span className="muted">Owner/Admin only</span>
            ) : (
              <MarketCartButton
                inCart={inCart}
                tone={canTrial ? "secondary" : "primary"}
                label={
                  inCart
                    ? "Remove from cart"
                    : planeUi && chosen
                      ? planeCartButtonLabel(chosen)
                      : "Add to cart"
                }
                onClick={addToCart}
              />
            )}
          </>
        ) : null}

        {state === "paid_licensed" && !missingPlane ? (
          <>
            <OpenToolButton toolId={sku.toolId} className="btn btn-primary btn-sm" />
            {holds.onprem.held ? (
              <Link href="/install-kit" className="btn btn-secondary btn-sm">
                Self-host kit
              </Link>
            ) : null}
          </>
        ) : null}

        {state === "paid_renewable" ? (
          <>
            {ownerOnly && !inCart ? (
              <span className="muted">Owner/Admin only</span>
            ) : (
              <MarketCartButton
                inCart={inCart}
                label={
                  inCart
                    ? "Remove from cart"
                    : sku.usage?.isTrial
                      ? `Convert · ${formatInr(price.priceInr)}${price.periodSuffix}`
                      : `Renew · ${formatInr(price.priceInr)}${price.periodSuffix}`
                }
                onClick={() => onToggleCart(holds.onprem.held ? "saas" : undefined)}
              />
            )}
            <OpenToolButton toolId={sku.toolId} />
          </>
        ) : null}
      </footer>
  );

  if (details) {
    return (
      <tr className={`is-${state}${inCart ? " is-cart" : ""}`}>
        <td>
          <span className="cv-namecell">
            <span className="tm-card-icon" aria-hidden>
              <ToolIconMark toolId={sku.toolId} fallback={icon} size={22} />
            </span>
            <strong>{sku.name}</strong>
          </span>
        </td>
        <td className="cv-cell-muted">{sku.category || "General"}</td>
        <td>{badge ? <span className={`tm-badge is-${badge.tone}`}>{badge.text}</span> : "—"}</td>
        <td className="is-num">{priceLabel}</td>
        <td>
          {planeBar}
          {actions}
        </td>
      </tr>
    );
  }

  return (
    <article className={`tm-card is-${state}${inCart ? " is-cart" : ""}${sku.featured ? " is-featured" : ""}`}>
      <header className="tm-card-head">
        <span className="tm-card-icon" aria-hidden>
          <ToolIconMark toolId={sku.toolId} fallback={icon} size={34} />
        </span>
        <div className="tm-card-title">
          <strong>{sku.name}</strong>
          <span>{sku.category || "General"}</span>
        </div>
        {badge ? <span className={`tm-badge is-${badge.tone}`}>{badge.text}</span> : null}
      </header>
      {owned ? (
        <div className="tm-card-planes">
          <PlaneOwnershipIndicator ownership={holds} variant="chips" hideWhenEmpty />
        </div>
      ) : null}

      {blurb ? <p className="tm-card-tagline">{blurb}</p> : null}
      {!sku.includedFree &&
      !owned &&
      sku.accessPolicy !== "hard_lock" &&
      sku.unlicensedRecordLimit != null &&
      sku.unlicensedRecordLimit > 0 ? (
        <p className="tm-card-note">
          Freemium: up to {sku.unlicensedRecordLimit} records before a paid licence
        </p>
      ) : null}

      {planeBar}

      <div className="tm-card-price">
        {sku.includedFree ? (
          <>
            <strong>Free</strong>
            <span>No payment needed</span>
          </>
        ) : owned && !missingPlane ? (
          <>
            <strong>
              {sku.usage?.isTrial
                ? "₹0 during trial"
                : `${formatInr(price.priceInr)}${price.periodSuffix}`}
            </strong>
            {sku.usage?.periodEnd ? <span>until {sku.usage.periodEnd.slice(0, 10)}</span> : null}
          </>
        ) : (
          <>
            <strong>
              {formatInr(price.priceInr)}
              <small>{price.periodSuffix}</small>
            </strong>
            {chosenMode ? (
              <span>
                {chosenMode === "onprem"
                  ? "Self-hosted with the Installation Kit"
                  : chosenMode === "both"
                    ? "Cloud workspace plus On-Premise kit"
                    : "Cloud workspace, no server to install"}
              </span>
            ) : cycle === "month" && price.annualSavingsPct > 0 ? (
              <span>
                or {formatInr(price.annualPriceInr)}/yr · save {price.annualSavingsPct}%
              </span>
            ) : cycle === "year" && price.annualSavingsPct > 0 ? (
              <span className="tm-save">Saves {price.annualSavingsPct}% vs monthly</span>
            ) : null}
          </>
        )}
      </div>

      {showUsage ? (
        <div className={`tm-usage is-${usage.tone}`}>
          <span>{usage.label}</span>
          {usage.pct != null && sku.usage?.limit ? (
            <i aria-hidden>
              <b style={{ width: `${Math.min(100, usage.pct)}%` }} />
            </i>
          ) : null}
        </div>
      ) : null}

      {actions}
    </article>
  );
}
