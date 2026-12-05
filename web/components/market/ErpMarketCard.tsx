"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ToolIconMark } from "@/components/common/ToolIconMark";
import { OpenToolButton } from "@/components/market/OpenToolButton";
import { getToolDefinition } from "@/config/tools.config";
import {
  erpDeploymentCopy,
  erpEditionLabel,
  erpModeForOption,
  erpOptions,
  erpProductFromToolId,
  erpScenario,
  type ErpDeploymentMode,
  type ErpOptionId,
} from "@/lib/erp-deployment";
import { formatInr, resolveClientSkuPrice } from "@/lib/subscription-store-helpers";
import type { BillingCycle, OnPremPricing, ToolCatalogSku } from "@/lib/types/subscription";

type Props = {
  sku: ToolCatalogSku;
  cycle: BillingCycle;
  inCart: boolean;
  billingAllowed: boolean;
  businessLocked: boolean;
  /** Last deployment choice (remembered across the session). */
  erpMode: ErpDeploymentMode;
  /** Admin list prices for On-Premise (null when hidden from store). */
  onpremPricing?: OnPremPricing | null;
  trialBusy: boolean;
  unlockBusy: boolean;
  onTrial: () => void;
  /** Add to / remove from the cart with the chosen deployment mode. */
  onToggleCart: (mode: ErpDeploymentMode) => void;
  onUnlockOnPrem: () => void;
};

function EditionRow({ title, held, label }: { title: string; held: boolean; label: string }) {
  return (
    <li className={`tm-edition${held ? " is-held" : ""}`}>
      <span className="tm-edition-dot" aria-hidden />
      <strong>{title}</strong>
      <span>{label}</span>
    </li>
  );
}

/**
 * IMS / BOS can be licensed as Cloud SaaS, On-Premise or both, and an organization may hold either one already.
 * This card shows each edition on its own and always offers whichever is still missing — in every state.
 */
export function ErpMarketCard({
  sku,
  cycle,
  inCart,
  billingAllowed,
  businessLocked,
  erpMode,
  onpremPricing = null,
  trialBusy,
  unlockBusy,
  onTrial,
  onToggleCart,
  onUnlockOnPrem,
}: Props) {
  const scenario = erpScenario(sku.erp);
  const options = erpOptions(scenario);
  const cloudPrice = resolveClientSkuPrice(sku, cycle);
  const product = erpProductFromToolId(sku.toolId);
  const onpremSku = product && onpremPricing ? onpremPricing[product] : null;
  const onpremUnit =
    onpremSku && onpremSku.available
      ? cycle === "year"
        ? onpremSku.yearlyInr
        : onpremSku.monthlyInr
      : null;
  const icon = getToolDefinition(sku.toolId)?.icon ?? "🧩";
  const ownerOnly = !billingAllowed;
  const saasHeld = Boolean(sku.erp?.saas.held);
  const onpremHeld = Boolean(sku.erp?.onprem.held);

  // For a first purchase the owner picks the edition; remember the last choice as the default.
  const buyOptions = options.filter((o) => erpModeForOption(o.id) !== null);
  const [choice, setChoice] = useState<ErpOptionId>(
    erpMode === "saas" ? "buy_saas" : erpMode === "onprem" ? "buy_onprem" : "buy_both",
  );
  useEffect(() => {
    const next: ErpOptionId =
      erpMode === "saas" ? "buy_saas" : erpMode === "onprem" ? "buy_onprem" : "buy_both";
    if (buyOptions.some((o) => o.id === next)) setChoice(next);
  }, [erpMode, scenario]); // eslint-disable-line react-hooks/exhaustive-deps -- buyOptions derived from scenario
  const chosen = buyOptions.find((o) => o.id === choice) ?? buyOptions[0];
  const chosenMode = chosen ? erpModeForOption(chosen.id) : null;

  const needsOnPremPrice = chosenMode === "onprem" || chosenMode === "both";
  const displayPriceInr =
    chosenMode === "onprem" && onpremUnit != null
      ? onpremUnit
      : chosenMode === "both" && onpremUnit != null
        ? cloudPrice.priceInr + onpremUnit
        : cloudPrice.priceInr;
  const periodSuffix = cloudPrice.periodSuffix;
  // Zero list price, unpublished SKU, or prices hidden from the public store → sales quote.
  const priceIsQuote = needsOnPremPrice && (onpremUnit == null || onpremUnit === 0);

  // Suite deal note when IMS+BOS On-Prem list prices beat separate SKUs for this cycle.
  const suiteUnit =
    onpremPricing?.suite?.available
      ? cycle === "year"
        ? onpremPricing.suite.yearlyInr
        : onpremPricing.suite.monthlyInr
      : null;
  const imsUnit =
    onpremPricing?.ims?.available
      ? cycle === "year"
        ? onpremPricing.ims.yearlyInr
        : onpremPricing.ims.monthlyInr
      : null;
  const bosUnit =
    onpremPricing?.bos?.available
      ? cycle === "year"
        ? onpremPricing.bos.yearlyInr
        : onpremPricing.bos.monthlyInr
      : null;
  const suiteDeal =
    chosenMode === "onprem" &&
    !priceIsQuote &&
    suiteUnit != null &&
    suiteUnit > 0 &&
    imsUnit != null &&
    imsUnit > 0 &&
    bosUnit != null &&
    bosUnit > 0 &&
    suiteUnit < imsUnit + bosUnit
      ? {
          suiteInr: suiteUnit,
          savingsInr: imsUnit + bosUnit - suiteUnit,
        }
      : null;

  const purchasable = scenario === "none" || scenario === "onprem_only";
  const canTrial = scenario === "none" && sku.trialEligible && chosenMode !== "onprem";

  function addToCart() {
    const mode = scenario === "onprem_only" ? "both" : chosenMode;
    if (mode) onToggleCart(mode);
  }

  const badge =
    scenario === "both"
      ? { text: "Cloud + On-Premise", tone: "ok" }
      : scenario === "saas_only"
        ? { text: "Cloud SaaS", tone: "ok" }
        : scenario === "onprem_only"
          ? { text: "On-Premise", tone: "ok" }
          : sku.trialEligible
            ? { text: `${sku.trialDays ?? 14}-day trial`, tone: "trial" }
            : null;

  return (
    <article className={`tm-card tm-erp is-${scenario}${inCart ? " is-cart" : ""}${businessLocked ? " is-locked" : ""}`}>
      <header className="tm-card-head">
        <span className="tm-card-icon" aria-hidden>
          <ToolIconMark toolId={sku.toolId} fallback={icon} size={34} />
        </span>
        <div className="tm-card-title">
          <strong>{sku.name}</strong>
          <span>{sku.category || "General"} · Cloud SaaS or On-Premise</span>
        </div>
        {businessLocked ? (
          <span className="tm-badge is-muted">Business</span>
        ) : badge ? (
          <span className={`tm-badge is-${badge.tone}`}>{badge.text}</span>
        ) : null}
      </header>

      {sku.tagline ? <p className="tm-card-tagline">{sku.tagline}</p> : null}

      <ul className="tm-editions" aria-label="Editions">
        <EditionRow title="Cloud SaaS" held={saasHeld} label={erpEditionLabel(sku.erp?.saas ?? { held: false, until: null })} />
        <EditionRow title="On-Premise" held={onpremHeld} label={erpEditionLabel(sku.erp?.onprem ?? { held: false, until: null })} />
      </ul>

      {businessLocked ? (
        <div className="tm-card-actions">
          <Link href="/profile" className="btn btn-secondary btn-sm">
            Add GSTIN to unlock
          </Link>
        </div>
      ) : (
        <>
          {scenario === "none" && buyOptions.length > 0 ? (
            <div className="tm-modes" role="radiogroup" aria-label="Choose how to run it">
              {buyOptions.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={choice === o.id}
                  className={choice === o.id ? "is-active" : ""}
                  title={o.hint}
                  onClick={() => setChoice(o.id)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          ) : null}

          <div className={`tm-card-price${priceIsQuote ? " is-quote" : ""}`}>
            {purchasable ? (
              <>
                <strong>
                  {priceIsQuote ? (
                    "Custom quote"
                  ) : (
                    <>
                      {formatInr(displayPriceInr)}
                      <small>{periodSuffix}</small>
                    </>
                  )}
                </strong>
                <span>
                  {scenario === "onprem_only"
                    ? options[0]?.hint
                    : chosenMode === "onprem"
                      ? "On-Premise list price from your Justxsystems plan"
                      : chosenMode === "both"
                        ? "Cloud seat + On-Premise list price"
                        : chosenMode
                          ? erpDeploymentCopy(chosenMode).blurb
                          : null}
                </span>
                {chosenMode === "both" && onpremUnit != null && !priceIsQuote ? (
                  <div className="tm-price-break" aria-label="Price breakdown">
                    <span>Cloud {formatInr(cloudPrice.priceInr)}</span>
                    <span>On-Prem {formatInr(onpremUnit)}</span>
                  </div>
                ) : null}
                {chosenMode === "onprem" && onpremSku && !priceIsQuote ? (
                  <div className="tm-price-break" aria-label="Included capacity">
                    <span>{onpremSku.includedUsers} seats</span>
                    <span>
                      {onpremSku.includedBranches} branch{onpremSku.includedBranches === 1 ? "" : "es"}
                    </span>
                  </div>
                ) : null}
                {suiteDeal ? (
                  <p className="tm-suite-deal">
                    Suite deal · {formatInr(suiteDeal.suiteInr)}
                    {periodSuffix} for IMS+BOS (save {formatInr(suiteDeal.savingsInr)})
                  </p>
                ) : null}
                {priceIsQuote ? (
                  <div className="tm-price-break">
                    <span>Enterprise sales</span>
                    <span>Not self-serve</span>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <strong>
                  {saasHeld && sku.usage?.isTrial
                    ? "₹0 during trial"
                    : `${formatInr(cloudPrice.priceInr)}${cloudPrice.periodSuffix}`}
                </strong>
                <span>
                  {scenario === "saas_only"
                    ? options[0]?.hint
                    : "Both editions are active. Renew from My Tools."}
                </span>
              </>
            )}
          </div>

          <footer className="tm-card-actions">
            {purchasable ? (
              <>
                {canTrial ? (
                  <button type="button" className="btn btn-primary btn-sm" disabled={trialBusy || ownerOnly} onClick={onTrial}>
                    {ownerOnly ? "Owner/Admin only" : trialBusy ? "Starting…" : `Try free for ${sku.trialDays} days`}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={inCart ? "btn btn-destructive btn-sm" : canTrial ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm"}
                  disabled={ownerOnly && !inCart}
                  onClick={addToCart}
                >
                  {ownerOnly && !inCart
                    ? "Owner/Admin only"
                    : inCart
                      ? "Remove from cart"
                      : scenario === "onprem_only"
                        ? "Add Cloud SaaS"
                        : `Add ${chosen?.label ?? ""} to cart`}
                </button>
              </>
            ) : null}

            {scenario === "saas_only" ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={unlockBusy || ownerOnly || Boolean(sku.usage?.isTrial)}
                onClick={onUnlockOnPrem}
              >
                {ownerOnly
                  ? "Owner/Admin only"
                  : unlockBusy
                    ? "Unlocking…"
                    : sku.usage?.isTrial
                      ? "Unlock On-Premise after converting trial"
                      : "Unlock On-Premise (included)"}
              </button>
            ) : null}

            {saasHeld ? <OpenToolButton toolId={sku.toolId} className="btn btn-secondary btn-sm" /> : null}

            {onpremHeld ? (
              <Link href="/install-kit" className="btn btn-secondary btn-sm">
                Install kit
              </Link>
            ) : null}

            {sku.canConvertOrRenew && saasHeld ? (
              <button
                type="button"
                className={inCart ? "btn btn-destructive btn-sm" : "btn btn-ghost btn-sm"}
                disabled={ownerOnly && !inCart}
                onClick={() => onToggleCart(onpremHeld ? "both" : "saas")}
              >
                {inCart ? "Remove from cart" : sku.usage?.isTrial ? "Convert to paid" : "Renew"}
              </button>
            ) : null}
          </footer>
        </>
      )}
    </article>
  );
}
