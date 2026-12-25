"use client";

import Link from "next/link";
import { CollectionViewSurface, HOME_VIEW_FIELDS } from "@/components/common/CollectionViewSurface";
import { formatInr } from "@/lib/subscription-store-helpers";
import type { AccessMode, BillingCycle, SubscriptionPlan } from "@/lib/types/subscription";

type Props = {
  plans: SubscriptionPlan[];
  currentAccessMode?: AccessMode;
  billingCycle?: BillingCycle;
  /** commercePolicy.defaultAnnualMonths — used when yearly cycle is selected. */
  annualMonths?: number;
};

/**
 * Freemium + All Tools Pack from admin-editable subscription_plans
 * (not the Personal/Business/Enterprise workspace category matrix).
 */
export function CatalogPlansPanel({
  plans,
  currentAccessMode,
  billingCycle = "month",
  annualMonths = 10,
}: Props) {
  const visible = plans.filter((p) => p.available !== false);
  if (visible.length === 0) return null;
  const billedMonths = Math.max(1, Math.min(12, Math.round(annualMonths || 10)));

  return (
    <section className="tm-catalog-plans" aria-label="Subscription plans">
      <div className="tm-catalog-plans-head">
        <p className="card-label">Workspace plans</p>
        <h2>Start free, or unlock every tool</h2>
        <p className="muted">
          Freemium lets you try tools with a record limit. All Tools Pack removes the cap and licenses every paid tool
          for this workspace.
        </p>
      </div>
      <CollectionViewSurface screen="catalog-plans" defaultView="medium" fields={HOME_VIEW_FIELDS}>
      <div className="tm-catalog-plans-grid">
        {visible.map((plan) => {
          const unlimited = plan.accessMode === "unlimited" || plan.id === "pro";
          const isCurrent =
            currentAccessMode != null &&
            (unlimited
              ? currentAccessMode === "unlimited"
              : currentAccessMode === "limited");
          const monthly = Math.max(0, Math.round(plan.priceInr));
          const displayPrice =
            billingCycle === "year" && monthly > 0 ? Math.round(monthly * billedMonths) : monthly;
          const cycleLabel = billingCycle === "year" ? "/yr" : "/mo";
          return (
            <article
              key={plan.id}
              className={`tm-catalog-plan-card${unlimited ? " is-unlimited" : ""}${isCurrent ? " is-current" : ""}`}
            >
              <header>
                {plan.tierLabel ? <span className="tm-badge is-ok">{plan.tierLabel}</span> : null}
                {isCurrent ? <span className="tm-badge is-trial">Current</span> : null}
                <h3>{plan.name}</h3>
                {plan.tagline ? <p className="muted">{plan.tagline}</p> : null}
                {plan.description ? <p className="muted tm-catalog-plan-desc">{plan.description}</p> : null}
              </header>
              <div className="tm-catalog-plan-price">
                <strong>{displayPrice > 0 ? formatInr(displayPrice) : "₹0"}</strong>
                <span>
                  {unlimited
                    ? `Listed price ${cycleLabel}`
                    : plan.recordLimit != null
                      ? `Up to ${plan.recordLimit} records per tool on Freemium`
                      : "Limited records per tool on Freemium"}
                </span>
              </div>
              {(plan.trialDays ?? 0) > 0 ? (
                <p className="tm-card-note">{plan.trialDays}-day trial available when your admin assigns this plan</p>
              ) : null}
              {plan.features?.length ? (
                <ul>
                  {plan.features.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              ) : null}
              <footer>
                {unlimited ? (
                  <Link href="/subscription?tab=packs" className="btn btn-primary btn-sm">
                    See All Tools Pack
                  </Link>
                ) : (
                  <Link href="/subscription?tab=discover" className="btn btn-secondary btn-sm">
                    Browse free tools
                  </Link>
                )}
              </footer>
            </article>
          );
        })}
      </div>
      </CollectionViewSurface>
    </section>
  );
}
