"use client";

import Link from "next/link";
import { annualSavingsFromMonths } from "@/lib/annual-savings";
import type { BillingCycle, GstPricingMode, UserCategory } from "@/lib/types/subscription";

type Props = {
  currentCategory: UserCategory;
  branchCount: number;
  billingCycle: BillingCycle;
  onSelectCycle: (cycle: BillingCycle) => void;
  /** From commercePolicy.defaultAnnualMonths — drives "Save X%" copy. */
  annualMonths?: number;
  gstRatePct?: number;
  gstPricingMode?: GstPricingMode;
  sacCode?: string;
  categoryDiscountPct?: {
    individual: number;
    business: number;
    enterprise: number;
  };
  enterpriseMinBranches?: number;
  stackEarlyRenewalDays?: boolean;
  annualEnabled?: boolean;
};

type TierTone = "cyan" | "emerald" | "violet";

type TierSpec = {
  id: UserCategory;
  tone: TierTone;
  badge: string;
  title: string;
  audience: string;
  ctaLabel: string;
  ctaHref?: string;
};

const TIERS: TierSpec[] = [
  {
    id: "individual",
    tone: "cyan",
    badge: "Personal · No GSTIN",
    title: "Solo & Freelancer",
    audience: "Individuals, creators, and personal productivity without GST overhead.",
    ctaLabel: "Personal workspace active",
  },
  {
    id: "business",
    tone: "emerald",
    badge: "Business · Single GSTIN",
    title: "SME & GST Operations",
    audience: "Registered businesses running invoicing, inventory, GST compliance, and operations.",
    ctaLabel: "Add GSTIN in Profile →",
    ctaHref: "/profile",
  },
  {
    id: "enterprise",
    tone: "violet",
    badge: "Enterprise · Multi-Branch",
    title: "Multi-Branch & Multi-GSTIN",
    audience: "Growing organizations operating across multiple branches, locations, or GSTINs.",
    ctaLabel: "Add another branch →",
    ctaHref: "/profile",
  },
];

function buildHighlights(
  tierId: UserCategory,
  opts: {
    annualEnabled: boolean;
    annualMonths: number;
    gstHighlight: string;
    categoryDiscountPct: { individual: number; business: number; enterprise: number };
    enterpriseMinBranches: number;
    stackEarlyRenewalDays: boolean;
  },
): string[] {
  const discount = opts.categoryDiscountPct[tierId] ?? 0;
  const discountLine =
    discount > 0 ? `${discount}% automatic category discount on eligible SaaS lines` : null;
  const annualLine = opts.annualEnabled
    ? `Modular pay-per-tool pricing + annual billing savings (−${annualSavingsFromMonths(opts.annualMonths).savingsPct}%)`
    : "Modular pay-per-tool monthly pricing";

  if (tierId === "individual") {
    return [
      "Personal-eligible tools & curated packs",
      "Free trials with ₹0 MRR & clean consumer estimates",
      annualLine,
      ...(discountLine ? [discountLine] : []),
      "Instant upgrade to Business anytime by adding GSTIN",
    ];
  }
  if (tierId === "business") {
    return [
      "Full business tool catalog & Auto-Save bundle packs",
      opts.gstHighlight,
      ...(opts.stackEarlyRenewalDays
        ? ["Early renewal day-stacking & promo code support"]
        : ["Early renewal window & promo code support"]),
      ...(discountLine ? [discountLine] : []),
      "Real-time per-tool quota telemetry & usage alerts",
    ];
  }
  return [
    `Shared org-level licenses across ${opts.enterpriseMinBranches}+ workspace branches`,
    "Centralized billing, proforma approvals & consolidated receipts",
    "Enterprise-targeted promo campaigns & dedicated packs",
    ...(discountLine ? [discountLine] : []),
    "Per-branch access control & consolidated usage radar",
  ];
}

export function CategoryTierComparison({
  currentCategory,
  branchCount,
  billingCycle,
  onSelectCycle,
  annualMonths = 10,
  gstRatePct = 18,
  gstPricingMode = "inclusive",
  sacCode = "998314",
  categoryDiscountPct = { individual: 0, business: 0, enterprise: 0 },
  enterpriseMinBranches = 2,
  stackEarlyRenewalDays = true,
  annualEnabled = true,
}: Props) {
  const annual = annualSavingsFromMonths(annualMonths);
  const gstHighlight = `GST ${gstRatePct}% ${gstPricingMode} Proforma Quotes & Tax Receipts (SAC ${sacCode})`;
  return (
    <section className="sub-tier-matrix card" aria-label="Workspace tier comparison">
      <div className="sub-tier-matrix-head">
        <div>
          <p className="card-label">Workspace categories</p>
          <h2>Built for every stage — Personal, Business &amp; Enterprise</h2>
          <p className="muted">
            Your workspace tier adjusts automatically from your GSTIN and branch count — no forced upgrades or hidden
            seat fees.
          </p>
        </div>
        {annualEnabled ? (
          billingCycle === "month" ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onSelectCycle("year")}
            >
              Preview yearly savings (−{annual.savingsPct}%)
            </button>
          ) : (
            <span className="sub-tier-pill is-emerald">
              Yearly active · {annual.freeMonthsLabel}
            </span>
          )
        ) : (
          <span className="sub-tier-pill is-cyan">Monthly billing only</span>
        )}
      </div>

      <div className="sub-tier-grid">
        {TIERS.map((tier) => {
          const isCurrent = tier.id === currentCategory;
          const isLower =
            (currentCategory === "business" && tier.id === "individual") ||
            (currentCategory === "enterprise" && tier.id !== "enterprise");
          const highlights = buildHighlights(tier.id, {
            annualEnabled,
            annualMonths,
            gstHighlight,
            categoryDiscountPct,
            enterpriseMinBranches,
            stackEarlyRenewalDays,
          });
          const badge =
            tier.id === "enterprise"
              ? `Enterprise · ${enterpriseMinBranches}+ branches`
              : tier.badge;

          return (
            <article
              key={tier.id}
              className={`sub-tier-card is-${tier.tone}${isCurrent ? " is-current" : ""}`}
            >
              <div className="sub-tier-card-top">
                <span className={`sub-tier-pill is-${tier.tone}`}>{badge}</span>
                {isCurrent ? <span className="sub-tier-current-tag">Current tier</span> : null}
              </div>
              <h3>{tier.title}</h3>
              <p className="muted sub-tier-audience">{tier.audience}</p>
              <ul className="sub-tier-list">
                {highlights.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <div className="sub-tier-foot">
                {isCurrent ? (
                  <span className="muted">
                    {tier.id === "enterprise"
                      ? `Active across ${Math.max(enterpriseMinBranches, branchCount)} branches`
                      : "Active on this workspace"}
                  </span>
                ) : isLower ? (
                  <span className="muted">Included in your current tier</span>
                ) : tier.ctaHref ? (
                  <Link href={tier.ctaHref} className="btn btn-secondary btn-sm">
                    {tier.ctaLabel}
                  </Link>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
