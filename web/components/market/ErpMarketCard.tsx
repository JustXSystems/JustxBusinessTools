"use client";

import { useEffect, useRef, useState } from "react";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { FitButton, FitLink, FitNote } from "@/components/common/FitButton";
import { PlaneOwnershipIndicator } from "@/components/common/PlaneOwnershipIndicator";
import { ToolIconMark } from "@/components/common/ToolIconMark";
import { MarketCartButton } from "@/components/market/MarketCartButton";
import { OpenToolButton } from "@/components/market/OpenToolButton";
import { PlanePicker } from "@/components/market/PlanePicker";
import { getToolDefinition } from "@/config/tools.config";
import {
  erpBuyChoiceFromMode,
  erpHybridAddSaasCopy,
  erpModeForOption,
  erpOptions,
  erpProductFromToolId,
  erpSafeCloudCartMode,
  erpScenario,
  type ErpDeploymentMode,
  type ErpOptionId,
} from "@/lib/erp-deployment";
import { marketCardBlurb } from "@/lib/market-helpers";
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
  /** When false, Hybrid is not offered. Default true with progressive disclosure. */
  hybridEnabled?: boolean;
};

function editionHoldLabel(hold: { held: boolean; until: string | null }): string {
  if (!hold.held) return "Not added";
  return hold.until ? hold.until.slice(0, 10) : "Active";
}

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
 * IMS / BOS: Cloud SaaS, On-Premise, or hybrid. Single edition is the normal path;
 * hybrid stays available as an advanced / additive option.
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
  hybridEnabled = true,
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
  const hybridCopy = erpHybridAddSaasCopy();
  const blurb = marketCardBlurb(sku);

  const buyOptions = options.filter((o) => erpModeForOption(o.id) !== null);
  const hybridOption = buyOptions.find((o) => o.id === "buy_both");
  const primaryBuyOptions = buyOptions.filter((o) => o.id !== "buy_both");
  const [hybridOpen, setHybridOpen] = useState(false);
  const showHybrid = Boolean(hybridEnabled && hybridOption && (hybridOpen || erpMode === "both"));
  const visibleBuyOptions =
    hybridEnabled && hybridOption
      ? showHybrid
        ? [...primaryBuyOptions, hybridOption]
        : primaryBuyOptions
      : primaryBuyOptions;
  const [choice, setChoice] = useState<ErpOptionId>(erpBuyChoiceFromMode(erpMode));
  const lastErpMode = useRef(erpMode);
  useEffect(() => {
    const modeChanged = lastErpMode.current !== erpMode;
    lastErpMode.current = erpMode;
    setChoice((current) => {
      if (!modeChanged && visibleBuyOptions.some((o) => o.id === current)) return current;
      const next = erpBuyChoiceFromMode(erpMode);
      if (visibleBuyOptions.some((o) => o.id === next)) return next;
      return visibleBuyOptions[0]?.id ?? current;
    });
  }, [erpMode, scenario, showHybrid, hybridEnabled]); // eslint-disable-line react-hooks/exhaustive-deps -- options derived from scenario
  const chosen = visibleBuyOptions.find((o) => o.id === choice) ?? visibleBuyOptions[0];
  const chosenMode = chosen ? erpModeForOption(chosen.id) : null;

  const needsOnPremPrice = chosenMode === "onprem" || chosenMode === "both";
  // On-Prem already held → Cloud add-on is priced as SaaS seat only (do not re-bill appliance).
  const displayPriceInr =
    scenario === "onprem_only"
      ? cloudPrice.priceInr
      : chosenMode === "onprem" && onpremUnit != null
        ? onpremUnit
        : chosenMode === "both" && onpremUnit != null
          ? cloudPrice.priceInr + onpremUnit
          : cloudPrice.priceInr;
  const periodSuffix = cloudPrice.periodSuffix;
  const priceIsQuote =
    scenario !== "onprem_only" && needsOnPremPrice && (onpremUnit == null || onpremUnit === 0);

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
    const mode = scenario === "onprem_only" ? "saas" : chosenMode;
    if (mode) onToggleCart(mode);
  }

  const badge =
    scenario === "both"
      ? { text: "Hybrid active", tone: "ok" }
      : scenario === "saas_only"
        ? { text: "Cloud SaaS", tone: "ok" }
        : scenario === "onprem_only"
          ? { text: "On-Premise", tone: "ok" }
          : sku.trialEligible
            ? { text: `${sku.trialDays ?? 14}-day trial`, tone: "trial" }
            : null;

  const details = useIsDetailsView();
  const priceLabel = businessLocked
    ? "—"
    : purchasable
      ? priceIsQuote
        ? "Custom quote"
        : `${formatInr(displayPriceInr)}${periodSuffix}`
      : saasHeld && sku.usage?.isTrial
        ? "₹0 during trial"
        : `${formatInr(cloudPrice.priceInr)}${cloudPrice.periodSuffix}`;
  const statusLabel = businessLocked
    ? "Business"
    : scenario === "both"
      ? "Hybrid active"
      : scenario === "saas_only"
        ? "Cloud SaaS"
        : scenario === "onprem_only"
          ? "On-Premise"
          : sku.trialEligible
            ? `${sku.trialDays ?? 14}-day trial`
            : "—";

  const planeBar =
    scenario === "none" && visibleBuyOptions.length > 0 ? (
      <PlanePicker
        options={visibleBuyOptions}
        value={choice}
        onChange={(id) => setChoice(id as ErpOptionId)}
        showHybridAsk={Boolean(hybridEnabled && hybridOption && !showHybrid)}
        onAskHybrid={() => {
          setHybridOpen(true);
          setChoice("buy_both");
        }}
      />
    ) : null;

  if (details) {
    return (
      <tr className={`tm-erp is-${scenario}${inCart ? " is-cart" : ""}`}>
        <td>
          <span className="cv-namecell">
            <span className="tm-card-icon" aria-hidden>
              <ToolIconMark toolId={sku.toolId} fallback={icon} size={22} />
            </span>
            <strong>{sku.name}</strong>
          </span>
        </td>
        <td className="cv-cell-muted">{sku.category || "General"}</td>
        <td>{statusLabel !== "—" ? <span className={`tm-badge is-${businessLocked ? "muted" : badge?.tone ?? "ok"}`}>{statusLabel}</span> : "—"}</td>
        <td className="is-num">{priceLabel}</td>
        <td>
          {businessLocked ? (
            <FitLink href="/profile" label="Add GSTIN to unlock" className="btn btn-secondary btn-sm" />
          ) : (
            <div className="fit-stack">
              {planeBar}
              <footer className="tm-card-actions">
                {scenario === "onprem_only" ? (
                  <>
                    <FitLink href="/install-kit" label="Install kit" className="btn btn-primary btn-sm" />
                    <FitLink href="/subscription?tab=billing" label="Manage On-Premise" className="btn btn-secondary btn-sm" />
                    {ownerOnly && !inCart ? (
                      <FitNote label="Owner/Admin only" className="muted" />
                    ) : (
                      <MarketCartButton
                        inCart={inCart}
                        tone="secondary"
                        label={inCart ? "Remove from cart" : hybridCopy.cta}
                        onClick={addToCart}
                      />
                    )}
                  </>
                ) : null}
                {scenario === "none" && purchasable ? (
                  <>
                    {canTrial ? (
                      <FitButton
                        label={ownerOnly ? "Owner/Admin only" : trialBusy ? "Starting…" : `Try free for ${sku.trialDays} days`}
                        className="btn btn-primary btn-sm"
                        disabled={trialBusy || ownerOnly}
                        onClick={onTrial}
                      />
                    ) : null}
                    {ownerOnly && !inCart ? (
                      <FitNote label="Owner/Admin only" className="muted" />
                    ) : (
                      <MarketCartButton
                        inCart={inCart}
                        tone={canTrial ? "secondary" : "primary"}
                        label={
                          inCart
                            ? "Remove from cart"
                            : chosen?.label
                              ? `Add ${chosen.label} to cart`
                              : "Add to cart"
                        }
                        onClick={addToCart}
                      />
                    )}
                  </>
                ) : null}
                {scenario === "saas_only" ? (
                  <FitButton
                    label={
                      ownerOnly
                        ? "Owner/Admin only"
                        : unlockBusy
                          ? "Unlocking…"
                          : sku.usage?.isTrial
                            ? "Unlock On-Premise after converting trial"
                            : "Unlock On-Premise (included)"
                    }
                    className="btn btn-primary btn-sm"
                    disabled={unlockBusy || ownerOnly || Boolean(sku.usage?.isTrial)}
                    onClick={onUnlockOnPrem}
                  />
                ) : null}
                {saasHeld ? <OpenToolButton toolId={sku.toolId} className="btn btn-secondary btn-sm" /> : null}
                {onpremHeld && scenario !== "onprem_only" ? (
                  <FitLink href="/install-kit" label="Install kit" className="btn btn-secondary btn-sm" />
                ) : null}
                {sku.canConvertOrRenew && saasHeld ? (
                  ownerOnly && !inCart ? (
                    <FitNote label="Owner/Admin only" className="muted" />
                  ) : (
                    <MarketCartButton
                      inCart={inCart}
                      tone="secondary"
                      label={inCart ? "Remove from cart" : sku.usage?.isTrial ? "Convert to paid" : "Renew"}
                      onClick={() => onToggleCart(erpSafeCloudCartMode(sku.erp))}
                    />
                  )
                ) : null}
              </footer>
            </div>
          )}
        </td>
      </tr>
    );
  }

  return (
    <article className={`tm-card tm-erp is-${scenario}${inCart ? " is-cart" : ""}${businessLocked ? " is-locked" : ""}`}>
      <header className="tm-card-head">
        <span className="tm-card-icon" aria-hidden>
          <ToolIconMark toolId={sku.toolId} fallback={icon} size={34} />
        </span>
        <div className="tm-card-title">
          <strong>{sku.name}</strong>
          <span>{sku.category || "General"}</span>
        </div>
        {businessLocked ? (
          <span className="tm-badge is-muted">Business</span>
        ) : badge ? (
          <span className={`tm-badge is-${badge.tone}`}>{badge.text}</span>
        ) : null}
      </header>
      {!businessLocked && (saasHeld || onpremHeld) ? (
        <div className="tm-card-planes">
          <PlaneOwnershipIndicator
            ownership={{ saas: sku.erp?.saas ?? { held: false, until: null }, onprem: sku.erp?.onprem ?? { held: false, until: null } }}
            variant="chips"
            hideWhenEmpty
          />
        </div>
      ) : null}

      {blurb ? <p className="tm-card-tagline">{blurb}</p> : null}

      <ul className="tm-editions is-compact" aria-label="Editions">
        <EditionRow title="SaaS" held={saasHeld} label={editionHoldLabel(sku.erp?.saas ?? { held: false, until: null })} />
        <EditionRow title="On-Prem" held={onpremHeld} label={editionHoldLabel(sku.erp?.onprem ?? { held: false, until: null })} />
      </ul>

      {businessLocked ? (
        <div className="tm-card-actions">
          <FitLink href="/profile" label="Add GSTIN to unlock" className="btn btn-secondary btn-sm" />
        </div>
      ) : (
        <>
          {planeBar}

          {scenario === "onprem_only" ? (
            <p className="tm-hybrid-note" role="note">
              <strong>{hybridCopy.title}</strong> {hybridCopy.blurb}
            </p>
          ) : null}

          <div className={`tm-card-price${priceIsQuote ? " is-quote" : ""}`}>
            {purchasable ? (
              <>
                <strong>
                  {priceIsQuote ? (
                    "Custom quote"
                  ) : scenario === "onprem_only" ? (
                    <>
                      {formatInr(displayPriceInr)}
                      <small>{periodSuffix}</small>
                    </>
                  ) : (
                    <>
                      {formatInr(displayPriceInr)}
                      <small>{periodSuffix}</small>
                    </>
                  )}
                </strong>
                <span>
                  {scenario === "onprem_only"
                    ? "Cloud seat only — your On-Premise licence is unchanged"
                    : chosenMode === "onprem"
                      ? "On-Premise list price from your Justxsystems plan"
                      : chosenMode === "both"
                        ? "First-time hybrid: Cloud seat + On-Premise list"
                        : chosenMode
                          ? "Cloud workspace, no server to install"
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
            {scenario === "onprem_only" ? (
              <>
                <FitLink href="/install-kit" label="Install kit" className="btn btn-primary btn-sm" />
                <FitLink href="/subscription?tab=billing" label="Manage On-Premise" className="btn btn-secondary btn-sm" />
                {ownerOnly && !inCart ? (
                  <FitNote label="Owner/Admin only" className="muted" />
                ) : (
                  <MarketCartButton
                    inCart={inCart}
                    tone="secondary"
                    label={inCart ? "Remove from cart" : hybridCopy.cta}
                    onClick={addToCart}
                  />
                )}
              </>
            ) : null}

            {scenario === "none" && purchasable ? (
              <>
                {canTrial ? (
                  <FitButton
                    label={ownerOnly ? "Owner/Admin only" : trialBusy ? "Starting…" : `Try free for ${sku.trialDays} days`}
                    className="btn btn-primary btn-sm"
                    disabled={trialBusy || ownerOnly}
                    onClick={onTrial}
                  />
                ) : null}
                {ownerOnly && !inCart ? (
                  <FitNote label="Owner/Admin only" className="muted" />
                ) : (
                  <MarketCartButton
                    inCart={inCart}
                    tone={canTrial ? "secondary" : "primary"}
                    label={
                      inCart
                        ? "Remove from cart"
                        : chosen?.label
                          ? `Add ${chosen.label} to cart`
                          : "Add to cart"
                    }
                    onClick={addToCart}
                  />
                )}
              </>
            ) : null}

            {scenario === "saas_only" ? (
              <FitButton
                label={
                  ownerOnly
                    ? "Owner/Admin only"
                    : unlockBusy
                      ? "Unlocking…"
                      : sku.usage?.isTrial
                        ? "Unlock On-Premise after converting trial"
                        : "Unlock On-Premise (included)"
                }
                className="btn btn-primary btn-sm"
                disabled={unlockBusy || ownerOnly || Boolean(sku.usage?.isTrial)}
                onClick={onUnlockOnPrem}
              />
            ) : null}

            {saasHeld ? <OpenToolButton toolId={sku.toolId} className="btn btn-secondary btn-sm" /> : null}

            {onpremHeld && scenario !== "onprem_only" ? (
              <FitLink href="/install-kit" label="Install kit" className="btn btn-secondary btn-sm" />
            ) : null}

            {sku.canConvertOrRenew && saasHeld ? (
              ownerOnly && !inCart ? (
                <FitNote label="Owner/Admin only" className="muted" />
              ) : (
                <MarketCartButton
                  inCart={inCart}
                  tone="secondary"
                  label={inCart ? "Remove from cart" : sku.usage?.isTrial ? "Convert to paid" : "Renew"}
                  onClick={() => onToggleCart(erpSafeCloudCartMode(sku.erp))}
                />
              )
            ) : null}
          </footer>
        </>
      )}
    </article>
  );
}
