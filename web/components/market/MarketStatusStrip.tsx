"use client";

import Link from "next/link";
import type { MarketStats } from "@/lib/market-helpers";
import { formatInr } from "@/lib/subscription-store-helpers";

type Props = {
  badge: string;
  tone: "cyan" | "emerald" | "violet";
  gstin?: string | null;
  isIndividual: boolean;
  stats: MarketStats;
  monthlySpendInr: number;
  onShowOwned: () => void;
  onShowAvailable: () => void;
};

/** One compact row that answers: what do we own, what do we pay, what needs attention, what can we add. */
export function MarketStatusStrip({
  badge,
  tone,
  gstin,
  isIndividual,
  stats,
  monthlySpendInr,
  onShowOwned,
  onShowAvailable,
}: Props) {
  const ownedParts = [
    Math.max(0, stats.paid - stats.trials) > 0 ? `${Math.max(0, stats.paid - stats.trials)} paid` : null,
    stats.trials > 0 ? `${stats.trials} on trial` : null,
    stats.freeAdded > 0 ? `${stats.freeAdded} free` : null,
  ].filter(Boolean);
  const availableParts = [
    stats.availableFree > 0 ? `${stats.availableFree} free` : null,
    stats.trialReady > 0 ? `${stats.trialReady} with a free trial` : null,
  ].filter(Boolean);

  return (
    <section className={`tm-status is-${tone}`} aria-label="Workspace summary">
      <div className="tm-status-id">
        <span className="tm-status-badge">{badge}</span>
        {gstin ? <span className="tm-status-gstin">GSTIN {gstin}</span> : null}
        {isIndividual ? (
          <Link href="/profile" className="tm-status-nudge">
            Add a GSTIN to unlock business tools →
          </Link>
        ) : null}
      </div>

      <div className="tm-stats">
        <button type="button" className="tm-stat" onClick={onShowOwned}>
          <span className="tm-stat-label">Tools you own</span>
          <strong>{stats.owned}</strong>
          <span className="tm-stat-sub">{ownedParts.length ? ownedParts.join(" · ") : "None yet — start in Discover"}</span>
        </button>

        <div className="tm-stat is-static">
          <span className="tm-stat-label">Monthly spend</span>
          <strong>{formatInr(monthlySpendInr)}</strong>
          <span className="tm-stat-sub">{monthlySpendInr > 0 ? "Active paid licenses" : "You only pay for what you license"}</span>
        </div>

        <button type="button" className={`tm-stat${stats.attention > 0 ? " is-alert" : ""}`} onClick={onShowOwned}>
          <span className="tm-stat-label">Needs attention</span>
          <strong>{stats.attention}</strong>
          <span className="tm-stat-sub">{stats.attention > 0 ? "Renewals or usage limits — review" : "Everything is in order"}</span>
        </button>

        <button type="button" className="tm-stat" onClick={onShowAvailable}>
          <span className="tm-stat-label">Available to add</span>
          <strong>{stats.available}</strong>
          <span className="tm-stat-sub">{availableParts.length ? availableParts.join(" · ") : "You have everything"}</span>
        </button>
      </div>
    </section>
  );
}
