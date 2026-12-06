"use client";

import Link from "next/link";
import { ToolIconMark } from "@/components/common/ToolIconMark";
import { OpenToolButton } from "@/components/market/OpenToolButton";
import { getToolDefinition } from "@/config/tools.config";
import { erpDeploymentCopy, erpStoreHint, isErpSaasToolId, type ErpDeploymentMode } from "@/lib/erp-deployment";
import type { MarketCardState } from "@/lib/market-helpers";
import { describeToolUsage, formatInr, resolveClientSkuPrice } from "@/lib/subscription-store-helpers";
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
  onToggleCart: () => void;
};

function badgeFor(sku: ToolCatalogSku, state: MarketCardState): { text: string; tone: string } | null {
  const u = sku.usage;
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
  const erpHint = erpStoreHint(sku, erpMode);
  const icon = getToolDefinition(sku.toolId)?.icon ?? "🧩";
  const owned = state === "free_added" || state === "paid_licensed" || state === "paid_renewable";
  const ownerOnly = !billingAllowed;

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

      {sku.tagline ? <p className="tm-card-tagline">{sku.tagline}</p> : null}
      {sku.description && sku.description !== sku.tagline ? (
        <p className="tm-card-tagline muted">{sku.description}</p>
      ) : null}
      {!sku.includedFree &&
      !owned &&
      sku.accessPolicy !== "hard_lock" &&
      sku.unlicensedRecordLimit != null &&
      sku.unlicensedRecordLimit > 0 ? (
        <p className="tm-card-note">
          Freemium: up to {sku.unlicensedRecordLimit} records before a paid licence
        </p>
      ) : null}

      <div className="tm-card-price">
        {sku.includedFree ? (
          <>
            <strong>Free</strong>
            <span>No payment needed</span>
          </>
        ) : owned ? (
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
            {cycle === "month" && price.annualSavingsPct > 0 ? (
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

      {erpHint ? (
        <p className="tm-card-note">
          <strong>{erpDeploymentCopy(erpMode).title}:</strong> {erpHint}
        </p>
      ) : null}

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

        {state === "paid_available" ? (
          <>
            {sku.trialEligible ? (
              <button type="button" className="btn btn-primary btn-sm" disabled={trialBusy || ownerOnly} onClick={onTrial}>
                {ownerOnly ? "Owner/Admin only" : trialBusy ? "Starting…" : `Try free for ${sku.trialDays} days`}
              </button>
            ) : null}
            <button
              type="button"
              className={
                inCart ? "btn btn-destructive btn-sm" : sku.trialEligible ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm"
              }
              disabled={ownerOnly && !inCart}
              onClick={onToggleCart}
            >
              {ownerOnly && !inCart
                ? "Owner/Admin only"
                : inCart
                  ? "Remove from cart"
                  : isErpSaasToolId(sku.toolId)
                    ? "Add Cloud + On-Prem"
                    : "Add to cart"}
            </button>
          </>
        ) : null}

        {state === "paid_licensed" ? (
          <>
            <OpenToolButton toolId={sku.toolId} className="btn btn-primary btn-sm" />
            {isErpSaasToolId(sku.toolId) ? (
              <Link href="/install-kit" className="btn btn-secondary btn-sm">
                Self-host kit
              </Link>
            ) : null}
          </>
        ) : null}

        {state === "paid_renewable" ? (
          <>
            <button
              type="button"
              className={inCart ? "btn btn-destructive btn-sm" : "btn btn-primary btn-sm"}
              disabled={ownerOnly && !inCart}
              onClick={onToggleCart}
            >
              {ownerOnly && !inCart
                ? "Owner/Admin only"
                : inCart
                  ? "Remove from cart"
                  : sku.usage?.isTrial
                    ? `Convert · ${formatInr(price.priceInr)}${price.periodSuffix}`
                    : `Renew · ${formatInr(price.priceInr)}${price.periodSuffix}`}
            </button>
            <OpenToolButton toolId={sku.toolId} />
          </>
        ) : null}
      </footer>
    </article>
  );
}
