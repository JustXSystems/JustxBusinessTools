"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { apiUrl } from "@/lib/api-base";
import type { OnPremPricing, OnPremSkuPricing } from "@/lib/types/subscription";

function inr(n: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

function priceLabel(sku: OnPremSkuPricing): { primary: ReactNode; secondary: ReactNode } {
  const freeOrQuote = sku.monthlyInr === 0 && sku.yearlyInr === 0;
  if (freeOrQuote) {
    return {
      primary: <strong style={{ fontSize: 16 }}>Custom quote</strong>,
      secondary: <span style={{ fontSize: 12, opacity: 0.7 }}>Contact sales for pricing</span>,
    };
  }
  return {
    primary: (
      <span>
        <strong style={{ fontSize: 18 }}>{inr(sku.monthlyInr)}</strong>
        <span style={{ fontSize: 12, opacity: 0.7 }}>/mo</span>
      </span>
    ),
    secondary: (
      <span style={{ fontSize: 13 }}>
        or <strong>{sku.yearlyInr === 0 ? "custom yearly" : inr(sku.yearlyInr)}</strong>
        {sku.yearlyInr > 0 ? <span style={{ opacity: 0.7 }}>/yr</span> : null}
      </span>
    ),
  };
}

const SKUS: ReadonlyArray<{ key: "ims" | "bos" | "suite"; title: string; blurb: string }> = [
  { key: "ims", title: "IMS On-Premise", blurb: "Dealer / inventory ERP on your servers" },
  { key: "bos", title: "BOS On-Premise", blurb: "Business ops suite on your servers" },
  { key: "suite", title: "IMS + BOS Suite", blurb: "Both products, one appliance" },
];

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

  if (!loaded) {
    return heading ? (
      <div className={className} aria-busy="true" style={{ opacity: 0.6, fontSize: 13 }}>
        Loading On-Premise prices…
      </div>
    ) : null;
  }

  if (!pricing) return null;

  const skus = SKUS.filter((s) => pricing[s.key].available);
  const showExtras = (pricing.supportAvailable || pricing.servicesAvailable) && !compact;
  if (skus.length === 0 && !showExtras && !pricing.notes) return null;

  const body = (
    <div style={{ display: "grid", gap: compact ? 10 : 14 }}>
      {skus.length > 0 ? (
        <div
          style={{
            display: "grid",
            gap: 10,
            gridTemplateColumns: compact ? "1fr" : "repeat(auto-fit, minmax(200px, 1fr))",
          }}
        >
          {skus.map(({ key, title, blurb }) => {
            const sku = pricing[key];
            const save = Math.max(0, sku.monthlyInr * 12 - sku.yearlyInr);
            const labels = priceLabel(sku);
            return (
              <div
                key={key}
                style={{
                  border: "1px solid color-mix(in srgb, var(--bos-blue, #5B8DEF) 35%, transparent)",
                  borderRadius: 14,
                  padding: compact ? "12px 14px" : "14px 16px",
                  background: "color-mix(in srgb, var(--bos-blue, #5B8DEF) 8%, transparent)",
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
                <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>{blurb}</div>
                <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: "6px 14px", alignItems: "baseline" }}>
                  {labels.primary}
                  {labels.secondary}
                </div>
                <div style={{ marginTop: 6, fontSize: 11, opacity: 0.7 }}>
                  {sku.includedUsers} seats · {sku.includedBranches} branch{sku.includedBranches === 1 ? "" : "es"}
                  {save > 0 ? ` · save ${inr(save)} yearly` : ""}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {showExtras ? (
        <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
          {pricing.supportAvailable ? (
            <div>
              <strong>{pricing.supportLabel}</strong>
              {pricing.supportMonthlyInr === 0 && pricing.supportYearlyInr === 0
                ? ": Custom quote"
                : `: ${inr(pricing.supportMonthlyInr)}/mo or ${inr(pricing.supportYearlyInr)}/yr`}
              {pricing.supportDescription ? (
                <span style={{ opacity: 0.7 }}> — {pricing.supportDescription}</span>
              ) : null}
            </div>
          ) : null}
          {pricing.servicesAvailable ? (
            <div style={{ opacity: 0.85 }}>
              Services (one-time): Install {pricing.servicesInstallInr ? inr(pricing.servicesInstallInr) : "quote"} ·
              Migration {pricing.servicesMigrationInr ? inr(pricing.servicesMigrationInr) : "quote"} · SSO{" "}
              {pricing.servicesSsoInr ? inr(pricing.servicesSsoInr) : "quote"} · Training{" "}
              {pricing.servicesTrainingInr ? inr(pricing.servicesTrainingInr) : "quote"}
            </div>
          ) : null}
        </div>
      ) : null}

      {pricing.notes ? (
        <p style={{ margin: 0, fontSize: 12, opacity: 0.65 }}>{pricing.notes}</p>
      ) : null}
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
      <div style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: "1.25rem" }}>{heading}</h2>
        {subheading ? (
          <p style={{ margin: "4px 0 0", fontSize: 13, opacity: 0.75 }}>{subheading}</p>
        ) : null}
      </div>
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
