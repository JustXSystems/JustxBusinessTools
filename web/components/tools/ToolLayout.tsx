"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { ToolDefinition } from "@/config/tools.config";
import { useToast } from "@/components/common/ToastProvider";
import { ToolIconMark } from "@/components/common/ToolIconMark";
import { ToolUsageCounter, UsageLimitBanner } from "@/components/subscription/UsageLimitBanner";
import { useSubscription } from "@/hooks/useSubscription";
import { resolveClientSkuPrice } from "@/lib/subscription-store-helpers";
import { DEFAULT_COMMERCE_POLICY } from "@/lib/types/subscription";
import type { ToolUsage } from "@/lib/types/tool-record";

function inr(n: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);
}

type Props = {
  tool: ToolDefinition;
  usage: ToolUsage | null;
  atLimit: boolean;
  nearLimit: boolean;
  canCreate: boolean;
  onAdd?: () => void;
  addLabel?: string;
  headerActions?: ReactNode;
  children: ReactNode;
};

export function ToolLayout({
  tool,
  usage,
  atLimit,
  nearLimit,
  canCreate,
  onAdd,
  addLabel = "+ Add",
  headerActions,
  children,
}: Props) {
  const { subscription, isToolLicensed, openUpgrade, startTrial } = useSubscription();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const sku = subscription?.catalog?.find((s) => s.toolId === tool.id);
  const licensed = isToolLicensed(tool.id);
  const showSubscribe =
    !tool.subscriptionExempt && Boolean(sku && !sku.includedFree && sku.priceInr > 0 && !licensed);
  const trialEligible = Boolean(showSubscribe && sku?.trialEligible && (sku.trialDays ?? 0) > 0);
  const policy = subscription?.commercePolicy ?? DEFAULT_COMMERCE_POLICY;
  const nudgeCycle =
    policy.annualEnabled && policy.defaultCheckoutCycleFromNudge === "year" ? "year" : "month";
  const priced = sku ? resolveClientSkuPrice(sku, nudgeCycle) : null;
  const subscribeLabel = priced
    ? `Subscribe · ${inr(priced.priceInr)}${priced.periodSuffix}`
    : null;

  async function onTrial() {
    setBusy(true);
    try {
      await startTrial(tool.id);
      showToast(`${sku?.trialDays ?? 14}-day trial started`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not start trial");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="tool-header">
        <Link href="/" className="back-btn" aria-label="Back">
          ←
        </Link>
        <div className="tool-header-text">
          <div className="tool-header-title" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <ToolIconMark toolId={tool.id} fallback={tool.icon} size={24} sizeHint="sm" className="tool-header-icon" /> {tool.name}
          </div>
          <div className="tool-header-sub">{tool.desc}</div>
        </div>
        {!tool.subscriptionExempt ? <ToolUsageCounter usage={usage} licensed={licensed} /> : null}
        {showSubscribe && sku ? (
          trialEligible ? (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void onTrial()}
              >
                Start {sku.trialDays}-day trial
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => openUpgrade(tool.id)}
              >
                {subscribeLabel ?? `Subscribe · ${inr(sku.priceInr)}/mo`}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => openUpgrade(tool.id)}
            >
              {subscribeLabel ?? `Subscribe · ${inr(sku.priceInr)}/mo`}
            </button>
          )
        ) : null}
        {headerActions}
        {onAdd ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onAdd}
            disabled={!canCreate}
            title={!canCreate ? "Subscribe or start a trial to unlock" : undefined}
          >
            {addLabel}
          </button>
        ) : null}
      </div>

      <UsageLimitBanner usage={usage} atLimit={atLimit} nearLimit={nearLimit} />
      {children}
    </div>
  );
}
