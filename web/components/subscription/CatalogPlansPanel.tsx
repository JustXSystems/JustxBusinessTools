"use client";

import Link from "next/link";
import { formatInr } from "@/lib/subscription-store-helpers";
import type { AccessMode, BillingCycle, SubscriptionPlan } from "@/lib/types/subscription";

type Props = {
  plans: SubscriptionPlan[];
  currentAccessMode?: AccessMode;
  billingCycle?: BillingCycle;
};

/**
 * Freemium + All Tools Pack from admin-editable subscription_plans
 * (not the Personal/Business/Enterprise workspace category matrix).
 */
export function CatalogPlansPanel({ plans, currentAccessMode, billingCycle = "month" }: Props) {
  const visible = plans.filter((p) => p.available !== false);
  if (visible.length === 0) return null;

  return (
    <section className="tm-catalog-plans" aria-label="Subscription plans">
      <div className="tm-catalog-plans-head">
        <p className="card-label">Catalog plans</p>
        <h2>Freemium vs All Tools Pack</h2>
        <p className="muted">Prices and features come from Admin → Subscriptions (live catalog plans).</p>
      </div>
      <div className="tm-catalog-plans-grid">
        {visible.map((plan) => {
          const unlimited = plan.accessMode === "unlimited" || plan.id === "pro";
          const isCurrent =
            currentAccessMode != null &&
            (unlimited
              ? currentAccessMode === "unlimited"
              : currentAccessMode === "limited");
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
              </header>
              <div className="tm-catalog-plan-price">
                <strong>
                  {unlimited && plan.priceInr > 0
                    ? formatInr(plan.priceInr)
                    : plan.priceInr > 0
                      ? formatInr(plan.priceInr)
                      : "₹0"}
                </strong>
                <span>
                  {unlimited
                    ? `list ${cycleLabel}`
                    : plan.recordLimit != null
                      ? `${plan.recordLimit} records / tool freemium cap`
                      : "Freemium record cap"}
                </span>
              </div>
              {(plan.trialDays ?? 0) > 0 ? (
                <p className="tm-card-note">{plan.trialDays}-day trial when assigned by admin</p>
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
                    View All Tools Pack
                  </Link>
                ) : (
                  <Link href="/subscription?tab=discover" className="btn btn-secondary btn-sm">
                    Browse tools
                  </Link>
                )}
              </footer>
            </article>
          );
        })}
      </div>
    </section>
  );
}
