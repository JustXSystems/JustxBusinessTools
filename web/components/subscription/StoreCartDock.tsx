"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { annualSavingsFromMonths } from "@/lib/annual-savings";
import { SALES_QUOTE_MAILTO, salesQuoteMailto } from "@/lib/sales-contact";
import type { BillingCycle, PackRecommendation } from "@/lib/types/subscription";
import { formatInr } from "@/lib/subscription-store-helpers";

const DEFAULT_ANNUAL = annualSavingsFromMonths();

export type StoreCartLine = {
  id: string;
  name: string;
  priceLabel: string;
};

type FeaturedPromo = { code: string; label?: string };

type Props = {
  itemCount: number;
  totalLabel: string;
  billingCycle?: BillingCycle;
  onBillingCycleChange?: (cycle: BillingCycle) => void;
  /** When false, Yearly stays visible but disabled with an explanation. */
  annualEnabled?: boolean;
  /** From commercePolicy.defaultAnnualMonths via annualSavingsFromMonths */
  annualSaveLabel?: string;
  /** From commercePolicy.defaultAnnualMonths via annualSavingsFromMonths */
  annualFreeMonthsLabel?: string;
  packLabel?: string | null;
  savingsLabel?: string | null;
  annualSavingsLabel?: string | null;
  categoryDiscountLabel?: string | null;
  suiteSavingsLabel?: string | null;
  gstLabel?: string | null;
  coverageLabel?: string | null;
  recommendedPack?: PackRecommendation | null;
  onApplyRecommendedPack?: (packId: string) => void;
  lines: StoreCartLine[];
  quoteError?: string;
  quoting?: boolean;
  onRetryQuote?: () => void;
  promoCode?: string | null;
  onClearPromo?: () => void;
  featuredPromos?: FeaturedPromo[];
  onApplyPromo?: (code: string) => void;
  canCheckout: boolean;
  /** On-Prem custom-quote cart — hide pay CTA and show sales guidance. */
  quoteRequiredMessage?: string | null;
  /** Pending UPI claim — disable checkout CTA and explain verification. */
  pendingCheckoutMessage?: string | null;
  emptyHint?: string;
  onDownloadProforma?: () => void;
  onRemove?: (id: string) => void;
  onClear?: () => void;
};

/**
 * Fixed top-right futuristic commerce cart — collapsed summary + expandable panel
 * with live Monthly/Yearly switcher and Auto-Save pack recommendations.
 */
export function StoreCartDock({
  itemCount,
  totalLabel,
  billingCycle = "month",
  onBillingCycleChange,
  annualEnabled = true,
  annualSaveLabel = DEFAULT_ANNUAL.saveLabel,
  annualFreeMonthsLabel = DEFAULT_ANNUAL.freeMonthsLabel,
  packLabel,
  savingsLabel,
  annualSavingsLabel,
  categoryDiscountLabel = null,
  suiteSavingsLabel = null,
  gstLabel = null,
  coverageLabel,
  recommendedPack,
  onApplyRecommendedPack,
  lines,
  quoteError,
  quoting = false,
  onRetryQuote,
  promoCode = null,
  onClearPromo,
  featuredPromos,
  onApplyPromo,
  canCheckout,
  quoteRequiredMessage = null,
  pendingCheckoutMessage = null,
  emptyHint = "Select tools or a pack to build your subscription.",
  onDownloadProforma,
  onRemove,
  onClear,
}: Props) {
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const prevCount = useRef(itemCount);

  useEffect(() => {
    if (itemCount > prevCount.current) setOpen(true);
    if (itemCount === 0) setOpen(false);
    prevCount.current = itemCount;
  }, [itemCount]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cycleSuffix = billingCycle === "year" ? "/yr" : "/mo";
  const showCycleSuffix = !quoteRequiredMessage && totalLabel !== "Pricing…" && totalLabel !== "—";
  const [salesMailto, setSalesMailto] = useState(SALES_QUOTE_MAILTO);
  useEffect(() => {
    setSalesMailto(salesQuoteMailto());
  }, []);

  const appliedPromo = promoCode?.trim() || null;
  const featured = featuredPromos?.filter((p) => p.code?.trim()) ?? [];

  function renderPrimaryCta() {
    if (quoteRequiredMessage) {
      return (
        <a className="btn btn-primary" href={salesMailto}>
          Request sales quote
        </a>
      );
    }
    if (pendingCheckoutMessage) {
      return (
        <Link
          className="btn btn-primary"
          href="/subscription/checkout"
          onClick={() => setOpen(false)}
        >
          View pending checkout
        </Link>
      );
    }
    if (quoting) {
      return (
        <button type="button" className="btn btn-primary" disabled aria-busy="true">
          Updating price…
        </button>
      );
    }
    if (quoteError && onRetryQuote) {
      return (
        <button type="button" className="btn btn-primary" onClick={() => onRetryQuote()}>
          Retry pricing
        </button>
      );
    }
    if (canCheckout) {
      return (
        <Link
          className="btn btn-primary"
          href="/subscription/checkout"
          onClick={() => setOpen(false)}
        >
          Proceed to checkout
        </Link>
      );
    }
    return (
      <button type="button" className="btn btn-primary" disabled>
        Proceed to checkout
      </button>
    );
  }

  return (
    <div
      ref={rootRef}
      className={`store-cart-dock${open ? " is-open" : ""}${itemCount > 0 ? " has-items" : ""}`}
    >
      <button
        type="button"
        className="store-cart-fab"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="store-cart-fab-icon" aria-hidden>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
              d="M6 6h15l-1.5 9h-12L6 6Zm0 0L5 3H2"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="9" cy="20" r="1.2" fill="currentColor" />
            <circle cx="18" cy="20" r="1.2" fill="currentColor" />
          </svg>
        </span>
        <span className="store-cart-fab-copy">
          <strong>Cart</strong>
          <em>
            {itemCount === 0
              ? "Empty"
              : quoteRequiredMessage
                ? `${itemCount} item${itemCount === 1 ? "" : "s"} · Custom quote`
                : `${itemCount} item${itemCount === 1 ? "" : "s"} · ${totalLabel}${showCycleSuffix ? cycleSuffix : ""}`}
          </em>
        </span>
        {itemCount > 0 ? <span className="store-cart-fab-badge">{itemCount}</span> : null}
      </button>

      <div
        id={panelId}
        className="store-cart-panel"
        role="region"
        aria-label="Subscription cart"
        hidden={!open}
      >
        <div className="store-cart-panel-head">
          <div>
            <p className="store-cart-panel-kicker">Order summary</p>
            <h2>Cart</h2>
          </div>
          <button
            type="button"
            className="store-cart-panel-close"
            aria-label="Close cart"
            onClick={() => setOpen(false)}
          >
            ×
          </button>
        </div>

        {onBillingCycleChange ? (
          <div className="store-cart-cycle-switch" role="group" aria-label="Cart billing cycle">
            <button
              type="button"
              className={billingCycle === "month" ? "is-active" : ""}
              onClick={() => onBillingCycleChange("month")}
            >
              Monthly
            </button>
            <button
              type="button"
              className={billingCycle === "year" ? "is-active" : ""}
              disabled={!annualEnabled}
              title={
                annualEnabled
                  ? `Annual billing saves about ${annualFreeMonthsLabel}`
                  : "Annual billing is disabled"
              }
              onClick={() => annualEnabled && onBillingCycleChange("year")}
            >
              Yearly <span>{annualSaveLabel}</span>
            </button>
          </div>
        ) : null}

        {packLabel ? <p className="store-cart-pack">{packLabel} pricing</p> : null}

        {itemCount === 0 ? (
          <p className="muted store-cart-empty">{emptyHint}</p>
        ) : (
          <ul className="billing-line-items store-cart-lines">
            {lines.map((line) => (
              <li key={line.id}>
                <span>{line.name}</span>
                <span className="store-cart-line-meta">
                  <strong>{line.priceLabel}</strong>
                  {onRemove ? (
                    <button
                      type="button"
                      className="store-cart-line-remove"
                      onClick={() => onRemove(line.id)}
                    >
                      Remove
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}

        {recommendedPack && onApplyRecommendedPack ? (
          <div className="store-cart-autosave">
            <p className="store-cart-autosave-kicker">Auto-Save Pack Detected</p>
            <p className="store-cart-autosave-copy">
              {recommendedPack.reason === "cheaper"
                ? `Switch to ${recommendedPack.packName} and save ${formatInr(recommendedPack.savingsInr)}${cycleSuffix}`
                : `Upgrade to ${recommendedPack.packName} for ${formatInr(recommendedPack.packPriceInr)}${cycleSuffix} (+${recommendedPack.extraToolCount} bonus tool${recommendedPack.extraToolCount === 1 ? "" : "s"})`}
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onApplyRecommendedPack(recommendedPack.packId)}
            >
              Switch to {recommendedPack.packName}
            </button>
          </div>
        ) : null}

        {appliedPromo || (featured.length > 0 && onApplyPromo) ? (
          <div className="co-promo-chips" aria-label="Promo codes">
            {appliedPromo ? (
              <button
                type="button"
                className="co-promo-chip is-applied"
                onClick={() => onClearPromo?.()}
                title={onClearPromo ? "Clear promo" : undefined}
              >
                <strong>{appliedPromo}</strong>
                <span>{onClearPromo ? "Clear" : "Applied"}</span>
              </button>
            ) : null}
            {!appliedPromo && onApplyPromo
              ? featured.map((offer) => (
                  <button
                    key={offer.code}
                    type="button"
                    className="co-promo-chip"
                    onClick={() => onApplyPromo(offer.code)}
                  >
                    <strong>{offer.code}</strong>
                    <span>{offer.label || "Apply"}</span>
                  </button>
                ))
              : null}
          </div>
        ) : null}

        {savingsLabel ? <p className="store-cart-savings">{savingsLabel}</p> : null}
        {annualSavingsLabel ? <p className="store-cart-savings">{annualSavingsLabel}</p> : null}
        {categoryDiscountLabel ? <p className="store-cart-savings">{categoryDiscountLabel}</p> : null}
        {suiteSavingsLabel ? <p className="store-cart-savings">{suiteSavingsLabel}</p> : null}
        {gstLabel ? <p className="store-cart-savings">{gstLabel}</p> : null}

        <div className="store-cart-total">
          <div>
            <span>{quoteRequiredMessage ? "List total" : "Due now"}</span>
            {coverageLabel ? <em className="store-cart-coverage">{coverageLabel}</em> : null}
          </div>
          <strong>
            {quoteRequiredMessage ? "Custom quote" : totalLabel}
            {showCycleSuffix ? <small>{cycleSuffix}</small> : null}
          </strong>
        </div>

        {quoteRequiredMessage ? (
          <p className="store-cart-quote-note" role="status">
            {quoteRequiredMessage}
          </p>
        ) : null}

        {pendingCheckoutMessage ? (
          <p className="store-cart-quote-note" role="status">
            {pendingCheckoutMessage}
          </p>
        ) : null}

        {quoteError ? <p className="field-error">{quoteError}</p> : null}

        <div className="store-cart-panel-actions">
          {renderPrimaryCta()}
          {canCheckout &&
          !quoting &&
          !quoteError &&
          !quoteRequiredMessage &&
          !pendingCheckoutMessage &&
          onDownloadProforma ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onDownloadProforma()}
            >
              Proforma quote PDF
            </button>
          ) : null}
          {itemCount > 0 && onClear && !pendingCheckoutMessage ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
              Clear cart
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
