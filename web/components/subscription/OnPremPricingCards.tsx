"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { apiUrl } from "@/lib/api-base";
import type { OnPremPricing, OnPremSkuPricing } from "@/lib/types/subscription";

function inr(n: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

const SKUS: ReadonlyArray<{
  key: "ims" | "bos" | "suite";
  title: string;
  blurb: string;
  mark: string;
}> = [
  { key: "ims", title: "IMS On-Premise", blurb: "Dealer / inventory ERP on your servers", mark: "IMS" },
  { key: "bos", title: "BOS On-Premise", blurb: "Business ops suite on your servers", mark: "BOS" },
  { key: "suite", title: "IMS + BOS Suite", blurb: "Both products, one appliance", mark: "SUITE" },
];

function isQuote(sku: OnPremSkuPricing): boolean {
  return sku.monthlyInr === 0 && sku.yearlyInr === 0;
}

type Props = {
  /** Prefer the authenticated subscription payload when available. Pass `null` when store is hidden. */
  pricing?: OnPremPricing | null;
  className?: string;
  compact?: boolean;
  /** When set, wraps cards in a section that disappears entirely if there is nothing to show. */
  heading?: string;
  subheading?: string;
};

export function OnPremPricingCards({ pricing: pricingProp, className, compact, heading, subheading }: Props) {
  const [pricing, setPricing] = useState<OnPremPricing | null>(pricingProp === undefined ? null : pricingProp);
  const [loaded, setLoaded] = useState(pricingProp !== undefined);

  useEffect(() => {
    if (pricingProp !== undefined) {
      setPricing(pricingProp);
      setLoaded(true);
      return;
    }
    let alive = true;
    fetch(apiUrl("/api/config/onprem-pricing"), { credentials: "include" })
      .then((r) => (r.ok ? (r.json() as Promise<{ pricing: OnPremPricing | null }>) : null))
      .then((d) => {
        if (!alive) return;
        setPricing(d?.pricing ?? null);
        setLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setPricing(null);
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [pricingProp]);

  const skus = useMemo(() => (pricing ? SKUS.filter((s) => pricing[s.key].available) : []), [pricing]);
  const fromMo = useMemo(() => {
    if (!pricing || skus.length === 0) return null;
    const vals = skus.map((s) => pricing[s.key].monthlyInr).filter((n) => n > 0);
    return vals.length ? Math.min(...vals) : null;
  }, [pricing, skus]);

  if (!loaded) {
    return heading ? (
      <div className={`opp-shell ${className ?? ""}`.trim()} aria-busy="true">
        <div className="opp-hero">
          <div className="opp-hero-inner">
            <div>
              <p className="opp-kicker">Self-hosted ERP</p>
              <h2 className="opp-hero-title">Loading On-Premise prices…</h2>
            </div>
          </div>
        </div>
      </div>
    ) : null;
  }

  if (!pricing) return null;

  const showExtras = (pricing.supportAvailable || pricing.servicesAvailable) && !compact;
  if (skus.length === 0 && !showExtras && !pricing.notes) return null;

  const body = (
    <div className="opp-shell">
      {heading ? (
        <header className="opp-hero">
          <div className="opp-hero-inner">
            <div>
              <p className="opp-kicker">Self-hosted ERP</p>
              <h2 className="opp-hero-title">{heading}</h2>
              {subheading ? <p className="opp-hero-sub">{subheading}</p> : null}
            </div>
            <div className="opp-kpi-row" aria-hidden={fromMo == null}>
              {fromMo != null ? (
                <div className="opp-kpi">
                  <strong>{inr(fromMo)}</strong>
                  <span>From / mo</span>
                </div>
              ) : (
                <div className="opp-kpi">
                  <strong>Quote</strong>
                  <span>Enterprise</span>
                </div>
              )}
              <div className="opp-kpi">
                <strong>{skus.length || "—"}</strong>
                <span>Editions</span>
              </div>
              {pricing.supportAvailable ? (
                <div className="opp-kpi">
                  <strong>24×7</strong>
                  <span>Support add-on</span>
                </div>
              ) : null}
            </div>
          </div>
        </header>
      ) : null}

      {skus.length > 0 ? (
        <div className={`opp-grid${compact ? " is-compact" : ""}`}>
          {skus.map(({ key, title, blurb, mark }) => {
            const sku = pricing[key];
            const save = Math.max(0, sku.monthlyInr * 12 - sku.yearlyInr);
            const quote = isQuote(sku);
            return (
              <article key={key} className={`opp-card${key === "suite" ? " is-suite" : ""}`}>
                <div className="opp-card-top">
                  <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                    <span className="opp-card-mark" aria-hidden>
                      {mark.slice(0, 4)}
                    </span>
                    <div>
                      <h3>{title}</h3>
                      <p className="opp-card-blurb">{blurb}</p>
                    </div>
                  </div>
                  {quote ? (
                    <span className="opp-pill is-quote">Quote</span>
                  ) : save > 0 ? (
                    <span className="opp-pill is-save">Save {inr(save)}</span>
                  ) : key === "suite" ? (
                    <span className="opp-pill">Bundle</span>
                  ) : null}
                </div>

                <div className="opp-price">
                  {quote ? (
                    <strong>Custom quote</strong>
                  ) : (
                    <>
                      <strong>
                        {inr(sku.monthlyInr)}
                        <small>/mo</small>
                      </strong>
                      <em>
                        or {sku.yearlyInr === 0 ? "custom yearly" : inr(sku.yearlyInr)}
                        {sku.yearlyInr > 0 ? "/yr" : ""}
                      </em>
                    </>
                  )}
                </div>

                <div className="opp-meta">
                  <span className="opp-chip">{sku.includedUsers} seats</span>
                  <span className="opp-chip">
                    {sku.includedBranches} branch{sku.includedBranches === 1 ? "" : "es"}
                  </span>
                  {quote ? <span className="opp-chip">Contact sales</span> : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      {showExtras ? (
        <div className="opp-extras">
          {pricing.supportAvailable ? (
            <div>
              <strong>{pricing.supportLabel}</strong>
              {pricing.supportMonthlyInr === 0 && pricing.supportYearlyInr === 0
                ? ": Custom quote"
                : `: ${inr(pricing.supportMonthlyInr)}/mo or ${inr(pricing.supportYearlyInr)}/yr`}
              {pricing.supportDescription ? ` — ${pricing.supportDescription}` : ""}
            </div>
          ) : null}
          {pricing.servicesAvailable ? (
            <div>
              <strong>Professional services</strong> (one-time): Install{" "}
              {pricing.servicesInstallInr ? inr(pricing.servicesInstallInr) : "quote"} · Migration{" "}
              {pricing.servicesMigrationInr ? inr(pricing.servicesMigrationInr) : "quote"} · SSO{" "}
              {pricing.servicesSsoInr ? inr(pricing.servicesSsoInr) : "quote"} · Training{" "}
              {pricing.servicesTrainingInr ? inr(pricing.servicesTrainingInr) : "quote"}
            </div>
          ) : null}
        </div>
      ) : null}

      {pricing.notes ? <p className="opp-notes">{pricing.notes}</p> : null}
    </div>
  );

  if (!heading) {
    return (
      <div className={className} data-testid="onprem-pricing-cards">
        {body}
      </div>
    );
  }

  return (
    <section className={className} aria-label={heading} data-testid="onprem-pricing-section">
      {body}
    </section>
  );
}

/** Prefetch helper used by authenticated pages that already call /api/subscription. */
export async function fetchOnPremPricing(): Promise<OnPremPricing | null> {
  try {
    const sub = await api<{ onpremPricing?: OnPremPricing | null }>("/subscription");
    if ("onpremPricing" in sub) return sub.onpremPricing ?? null;
  } catch {
    /* fall through */
  }
  try {
    const res = await fetch(apiUrl("/api/config/onprem-pricing"), { credentials: "include" });
    if (!res.ok) return null;
    const data = (await res.json()) as { pricing: OnPremPricing | null };
    return data.pricing ?? null;
  } catch {
    return null;
  }
}
