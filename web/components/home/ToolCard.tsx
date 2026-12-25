"use client";

import { useState } from "react";
import Link from "next/link";
import type { ToolDefinition } from "@/config/tools.config";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/components/common/ToastProvider";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { useSubscription } from "@/hooks/useSubscription";
import { cancelProSubscription } from "@/lib/api";
import { canManageBilling } from "@/lib/auth-access";
import { withBasePath } from "@/lib/base-path";
import { isErpSaasToolId } from "@/lib/erp-deployment";
import { describeToolUsage, formatInr, resolveClientSkuPrice } from "@/lib/subscription-store-helpers";
import { DEFAULT_COMMERCE_POLICY } from "@/lib/types/subscription";
import { openStandaloneAppWindow, resolveToolLaunch } from "@/lib/tool-launch";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { FitButton, FitLink } from "@/components/common/FitButton";
import { ToolIconMark } from "@/components/common/ToolIconMark";

export function ToolCard({ tool }: { tool: ToolDefinition }) {
  const { user } = useAuth();
  const { subscription, isToolLicensed, openUpgrade, startTrial, refresh } = useSubscription();
  const { config } = usePlatformConfig();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const sku = subscription?.catalog?.find((s) => s.toolId === tool.id);
  const displayName = sku?.name?.trim() || tool.name;
  const licensed = isToolLicensed(tool.id);
  const paidOffer = sku && !sku.includedFree && sku.priceInr > 0;
  const trialEligible = Boolean(sku?.trialEligible && (sku.trialDays ?? 0) > 0);
  const usageMeta = describeToolUsage(sku?.usage);
  const billingAllowed = canManageBilling(user);
  const canRenew = Boolean(sku?.canConvertOrRenew);
  const policy = subscription?.commercePolicy ?? DEFAULT_COMMERCE_POLICY;
  const nudgeCycle =
    policy.annualEnabled && policy.defaultCheckoutCycleFromNudge === "year" ? "year" : "month";
  const priced = sku ? resolveClientSkuPrice(sku, nudgeCycle) : null;
  const subscribeLabel = priced
    ? `Subscribe · ${formatInr(priced.priceInr)}${priced.periodSuffix || (nudgeCycle === "year" ? "/yr" : "/mo")}`
    : null;

  const catalogRow = config?.catalog?.find((c) => c.id === tool.id);
  const launch = resolveToolLaunch(tool.id, catalogRow, tool.route);

  async function onTrial() {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can start trials");
      return;
    }
    setBusy(true);
    try {
      await startTrial(tool.id);
      showToast(`${sku?.trialDays ?? 14}-day trial started for ${displayName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not start trial");
    } finally {
      setBusy(false);
    }
  }

  async function onCancel() {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can cancel licenses");
      return;
    }
    const ok = window.confirm(`Cancel ${displayName} on this Business Profile?`);
    if (!ok) return;
    setBusy(true);
    try {
      await cancelProSubscription([tool.id]);
      await refresh();
      showToast(`Cancelled ${displayName} on this Business Profile`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not cancel license");
    } finally {
      setBusy(false);
    }
  }

  function openIndependentApp(e: React.MouseEvent) {
    e.preventDefault();
    const href = withBasePath(launch.href);
    const opened = openStandaloneAppWindow(launch.href, tool.id, href);
    if (!opened) {
      window.location.assign(href);
    }
  }

  const details = useIsDetailsView();
  const statusLabel = paidOffer
    ? licensed
      ? sku?.usage?.isTrial
        ? `Trial · ${sku.usage.daysLeft ?? 0}d left`
        : sku?.usage?.status === "expiring_soon"
          ? `Renew in ${sku.usage.daysLeft ?? 0}d`
          : "Licensed"
      : trialEligible
        ? `${sku!.trialDays}-day trial`
        : "Subscribe"
    : "Free";

  if (details) {
    return (
      <tr>
        <td>
          {launch.openInNewWindow ? (
            <a href={withBasePath(launch.href)} className="cv-namecell" onClick={openIndependentApp}>
              <span className="tool-icon" aria-hidden>
                <ToolIconMark toolId={tool.id} fallback={tool.icon} size={22} className="tool-icon-img" />
              </span>
              <strong>{displayName}</strong>
            </a>
          ) : (
            <Link href={launch.href} className="cv-namecell">
              <span className="tool-icon" aria-hidden>
                <ToolIconMark toolId={tool.id} fallback={tool.icon} size={22} className="tool-icon-img" />
              </span>
              <strong>{displayName}</strong>
            </Link>
          )}
        </td>
        <td className="cv-cell-muted">{tool.category}</td>
        <td>{statusLabel}</td>
        <td>
          <div className="tool-card-cta-stack" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
            {paidOffer && licensed ? (
              <>
                <FitLink href="/subscription" label="Manage" className="tool-card-subscribe-secondary" />
                {canRenew ? (
                  <FitButton
                    label={sku?.usage?.isTrial ? "Convert" : "Renew"}
                    className="tool-card-subscribe"
                    onClick={() => openUpgrade(tool.id)}
                  />
                ) : null}
              </>
            ) : paidOffer && !licensed ? (
              <FitButton
                label={subscribeLabel ?? "Subscribe"}
                className="tool-card-subscribe"
                disabled={!billingAllowed}
                onClick={() => openUpgrade(tool.id)}
              />
            ) : (
              <FitLink href={launch.href} label="Open" className="tool-card-subscribe-secondary" />
            )}
          </div>
        </td>
      </tr>
    );
  }

  const mainClass = "tool-card-main";
  const mainBody = (
    <>
      <div className="tool-icon" aria-hidden>
        <ToolIconMark toolId={tool.id} fallback={tool.icon} size={40} className="tool-icon-img" />
      </div>
      <div className="tool-card-copy">
        <div className="tool-name">{displayName}</div>
        {sku?.tagline ? (
          <div className="tool-card-tagline">{sku.tagline}</div>
        ) : tool.desc ? (
          <div className="tool-card-tagline">{tool.desc}</div>
        ) : null}
        <div className="tool-card-meta-row">
          <span className="tool-card-category">{tool.category}</span>
          {usageMeta && (usageMeta.urgent || sku?.usage?.isTrial) ? (
            <span className={`tool-card-usage-pill is-${usageMeta.tone}`}>
              {usageMeta.label}
            </span>
          ) : null}
        </div>
      </div>
    </>
  );

  return (
    <article className={`tool-card${paidOffer && !licensed ? " tool-card-paywall" : ""}`}>
      {launch.openInNewWindow ? (
        <a
          href={withBasePath(launch.href)}
          className={mainClass}
          onClick={openIndependentApp}
          title="Opens as an independent app window"
        >
          {mainBody}
        </a>
      ) : (
        <Link href={launch.href} className={mainClass}>
          {mainBody}
        </Link>
      )}
      {paidOffer ? (
        licensed ? (
          <div className="tool-card-cta-stack">
            <div
              className={`tool-card-sku is-licensed${sku?.usage?.status === "expiring_soon" ? " is-expiring" : ""}`}
            >
              {sku?.usage?.isTrial
                ? `Trial · ${sku.usage.daysLeft ?? 0}d left`
                : sku?.usage?.status === "expiring_soon"
                  ? `Renew in ${sku.usage.daysLeft ?? 0}d`
                  : "Licensed"}
            </div>
            <div className="tool-card-cta-stack" style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <FitLink href="/subscription" label="Manage" className="tool-card-subscribe-secondary" />
              {canRenew ? (
                <FitButton
                  label={sku?.usage?.isTrial ? "Convert" : "Renew"}
                  className="tool-card-subscribe"
                  onClick={() => openUpgrade(tool.id)}
                />
              ) : null}
              {isErpSaasToolId(tool.id) ? (
                <FitLink href="/install-kit" label="On-Prem Kit" className="tool-card-subscribe-secondary" />
              ) : null}
              {billingAllowed ? (
                <FitButton
                  label="Cancel"
                  className="tool-card-subscribe-secondary"
                  disabled={busy}
                  onClick={() => void onCancel()}
                />
              ) : null}
            </div>
          </div>
        ) : trialEligible ? (
          <div className="tool-card-cta-stack">
            <FitButton
              label={`Start ${sku!.trialDays}-day trial`}
              className="tool-card-subscribe"
              disabled={busy || !billingAllowed}
              onClick={() => void onTrial()}
            />
            <FitButton
              label={subscribeLabel ?? `Subscribe · ${formatInr(sku!.priceInr)}/mo`}
              className="tool-card-subscribe-secondary"
              disabled={!billingAllowed}
              onClick={() => openUpgrade(tool.id)}
            />
          </div>
        ) : (
          <FitButton
            label={
              billingAllowed
                ? (subscribeLabel ?? `Subscribe · ${formatInr(sku!.priceInr)}/mo`)
                : "Owner/Admin to subscribe"
            }
            className="tool-card-subscribe"
            disabled={!billingAllowed}
            onClick={() => openUpgrade(tool.id)}
          />
        )
      ) : null}
    </article>
  );
}
