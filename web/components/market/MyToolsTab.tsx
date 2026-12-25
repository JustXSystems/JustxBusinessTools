"use client";

import Link from "next/link";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { CollectionViewSurface, MARKET_VIEW_FIELDS, MYTOOLS_DETAILS_COLUMNS } from "@/components/common/CollectionViewSurface";
import { PlaneOwnershipIndicator } from "@/components/common/PlaneOwnershipIndicator";
import { ToolIconMark } from "@/components/common/ToolIconMark";
import { OpenToolButton } from "@/components/market/OpenToolButton";
import { getToolDefinition } from "@/config/tools.config";
import { erpEditionLabel, erpHybridAddSaasCopy } from "@/lib/erp-deployment";
import type { MyToolGroups } from "@/lib/market-helpers";
import { describeToolUsage, formatInr } from "@/lib/subscription-store-helpers";
import { planeHolds, planeScenario, toolOffersPlaneUi } from "@/lib/tool-planes";
import type { BillingItem, ToolCatalogSku } from "@/lib/types/subscription";

type Props = {
  groups: MyToolGroups;
  billingItems: BillingItem[];
  billingAllowed: boolean;
  busyToolId: string | null;
  canCancelAll: boolean;
  cancellingAll: boolean;
  onRenew: (sku: ToolCatalogSku) => void;
  onCancel: (sku: ToolCatalogSku) => void;
  onRemoveFree: (sku: ToolCatalogSku) => void;
  onCancelAll: () => void;
  onBrowse: () => void;
  /** IMS / BOS: unlock On-Premise (included with Cloud SaaS), or add Cloud SaaS to an On-Premise-only org. */
  onUnlockOnPrem: (sku: ToolCatalogSku) => void;
  onAddCloud: (sku: ToolCatalogSku) => void;
  /** Open Billing & deployment (On-Premise licences, install kit). */
  onManageOnPrem: () => void;
  unlockBusyId: string | null;
};

function statusOf(sku: ToolCatalogSku): { text: string; tone: string } {
  const u = sku.usage;
  if (u?.isTrial) return { text: `Trial · ${u.daysLeft ?? 0}d left`, tone: "trial" };
  if (u?.status === "expiring_soon") return { text: `Renew in ${u.daysLeft ?? 0}d`, tone: "warn" };
  if (u?.status === "at_limit") return { text: "Limit reached", tone: "danger" };
  if (u?.status === "near_limit") return { text: "Near limit", tone: "warn" };
  if (sku.includedFree) return { text: "Free", tone: "free" };
  return { text: "Active", tone: "ok" };
}

function Row({
  sku,
  item,
  props,
}: {
  sku: ToolCatalogSku;
  item: BillingItem | undefined;
  props: Props;
}) {
  const status = statusOf(sku);
  const usage = describeToolUsage(sku.usage);
  const isTrial = Boolean(sku.usage?.isTrial);
  const busy = props.busyToolId === sku.toolId;
  const icon = getToolDefinition(sku.toolId)?.icon ?? "🧩";
  const seats = item?.quantity ?? 1;
  const end = (item?.periodEnd ?? sku.usage?.periodEnd)?.slice(0, 10);
  const unit = Number(item?.unitPriceInr ?? sku.priceInr) || 0;
  const annualList =
    Number(sku.resolvedAnnualPriceInr ?? sku.annualPriceInr ?? 0) || 0;
  // Annual seats store the yearly unit price — do not always label "/mo".
  const looksAnnual = annualList > 0 && Math.abs(unit - annualList) <= 1;
  const periodSuffix = looksAnnual ? "/yr" : "/mo";

  const holds = planeHolds(sku);
  const scenario = planeScenario(holds);
  const isErp = Boolean(sku.erp);
  const showPlanes = isErp || toolOffersPlaneUi(sku) || Boolean(sku.editions);
  const saasHeld = holds.saas.held;
  const meta =
    scenario === "onprem_only"
      ? `On-Premise licence${holds.onprem.until ? ` · valid until ${holds.onprem.until.slice(0, 10)}` : ""}`
      : sku.includedFree
        ? "Free licence · no payment"
        : isTrial
          ? `No charge during trial${end ? ` · ends ${end}` : ""}`
          : `${formatInr(unit)}${periodSuffix}${seats > 1 ? ` × ${seats} seats` : ""}${end ? ` · paid until ${end}` : ""}`;
  const details = useIsDetailsView();
  const statusText = scenario === "onprem_only" ? "On-Premise" : scenario === "both" ? "Hybrid" : status.text;

  const actions = (
      <div className="tm-row-actions">
        {!isErp || saasHeld ? <OpenToolButton toolId={sku.toolId} /> : null}
        {isErp && scenario === "saas_only" && props.billingAllowed && !isTrial ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={props.unlockBusyId === sku.toolId}
            title="Included with your Cloud SaaS licence — no extra payment"
            onClick={() => props.onUnlockOnPrem(sku)}
          >
            {props.unlockBusyId === sku.toolId ? "Unlocking…" : "Unlock On-Premise"}
          </button>
        ) : null}
        {isErp && scenario === "saas_only" && props.billingAllowed && isTrial ? (
          <span className="tm-muted" title="Convert the trial to a paid Cloud SaaS licence first">
            Unlock On-Premise after converting trial
          </span>
        ) : null}
        {isErp && scenario === "onprem_only" ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={props.onManageOnPrem}>
            Install kit &amp; licences
          </button>
        ) : null}
        {isErp && scenario === "onprem_only" && props.billingAllowed ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            title={erpHybridAddSaasCopy().blurb}
            onClick={() => props.onAddCloud(sku)}
          >
            {erpHybridAddSaasCopy().cta}
          </button>
        ) : null}
        {isErp && sku.erp?.onprem.held && scenario !== "onprem_only" ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={props.onManageOnPrem}>
            Install kit &amp; licences
          </button>
        ) : null}
        {!sku.includedFree && (!isErp || saasHeld) && (isTrial || sku.canConvertOrRenew) ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => props.onRenew(sku)}>
            {isTrial ? "Convert to paid" : "Renew now"}
          </button>
        ) : null}
        {props.billingAllowed && (!isErp || saasHeld) ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            title="Affects this Business Profile only"
            onClick={() => (sku.includedFree ? props.onRemoveFree(sku) : props.onCancel(sku))}
          >
            {busy ? "Working…" : sku.includedFree ? "Remove" : isTrial ? "End trial" : "Cancel"}
          </button>
        ) : null}
      </div>
  );

  if (details) {
    return (
      <tr>
        <td>
          <span className="cv-namecell">
            <span className="tm-card-icon" aria-hidden>
              <ToolIconMark toolId={sku.toolId} fallback={icon} size={22} />
            </span>
            <strong>{sku.name}</strong>
          </span>
        </td>
        <td>
          <span className={`tm-badge is-${scenario === "onprem_only" ? "ok" : status.tone}`}>{statusText}</span>
        </td>
        <td className="cv-cell-muted">{meta}</td>
        <td>{actions}</td>
      </tr>
    );
  }

  return (
    <li className="tm-row">
      <span className="tm-card-icon" aria-hidden>
        <ToolIconMark toolId={sku.toolId} fallback={icon} size={34} />
      </span>
      <div className="tm-row-main">
        <div className="tm-row-title">
          <strong>{sku.name}</strong>
          <span className={`tm-badge is-${scenario === "onprem_only" ? "ok" : status.tone}`}>
            {scenario === "onprem_only" ? "On-Premise" : scenario === "both" ? "Hybrid" : status.text}
          </span>
          {!showPlanes ? (
            <PlaneOwnershipIndicator ownership={holds} variant="chips" hideWhenEmpty />
          ) : null}
        </div>
        {showPlanes ? (
          <ul className="tm-editions is-inline" aria-label="Editions">
            <li className={`tm-edition${holds.saas.held ? " is-held" : ""}`}>
              <span className="tm-edition-dot" aria-hidden />
              <strong>Cloud SaaS</strong>
              <span>{erpEditionLabel(holds.saas)}</span>
            </li>
            <li className={`tm-edition${holds.onprem.held ? " is-held" : ""}`}>
              <span className="tm-edition-dot" aria-hidden />
              <strong>On-Premise</strong>
              <span>{erpEditionLabel(holds.onprem)}</span>
            </li>
          </ul>
        ) : null}
        <span className="tm-row-meta">
          {meta}
          {usage && (usage.urgent || sku.usage?.recordCount) ? ` · ${usage.label}` : ""}
        </span>
        {usage?.pct != null && sku.usage?.limit ? (
          <div className={`tm-usage is-${usage.tone}`}>
            <i aria-hidden>
              <b style={{ width: `${Math.min(100, usage.pct)}%` }} />
            </i>
          </div>
        ) : null}
      </div>
      {actions}
    </li>
  );
}

function Section({
  title,
  hint,
  tone,
  skus,
  props,
}: {
  title: string;
  hint: string;
  tone?: string;
  skus: ToolCatalogSku[];
  props: Props;
}) {
  if (skus.length === 0) return null;
  return (
    <section className={`tm-group${tone ? ` is-${tone}` : ""}`}>
      <div className="tm-group-head">
        <h3>
          {title} <em>{skus.length}</em>
        </h3>
        <p>{hint}</p>
      </div>
      <CollectionBody
        className="tm-rows"
        as="ul"
        columns={MYTOOLS_DETAILS_COLUMNS}
        items={skus}
        itemKey={(sku) => sku.toolId}
        caption={`${title} list`}
        sortValue={(sku, key) => {
          if (key === "status") return statusOf(sku).text;
          if (key === "meta") return sku.usage?.periodEnd ?? sku.name;
          return sku.name;
        }}
        renderItem={(sku) => (
          <Row key={sku.toolId} sku={sku} item={props.billingItems.find((i) => i.toolId === sku.toolId)} props={props} />
        )}
      />
    </section>
  );
}

/** Everything the organization holds a licence for, grouped by what the owner needs to do about it. */
export function MyToolsTab(props: Props) {
  const { groups } = props;
  const total = groups.attention.length + groups.active.length + groups.free.length;

  if (total === 0) {
    return (
      <div className="tm-empty">
        <div className="tm-empty-icon" aria-hidden>
          🧰
        </div>
        <h3>Your organization doesn’t own any tools yet</h3>
        <p>Add a free tool or start a free trial — it takes one click, and it will show up here.</p>
        <button type="button" className="btn btn-primary" onClick={props.onBrowse}>
          Browse the Tool Market
        </button>
      </div>
    );
  }

  return (
    <CollectionViewSurface screen="market-mytools" defaultView="details" fields={MARKET_VIEW_FIELDS}>
    <div className="tm-mytools">
      <Section
        title="Needs attention"
        hint="Renewals due soon, trials ending, or usage limits close to reached."
        tone="alert"
        skus={groups.attention}
        props={props}
      />
      <Section title="Active tools" hint="Licensed and trial tools running on this workspace." skus={groups.active} props={props} />
      <Section title="Free tools" hint="Free licences your organization has added." skus={groups.free} props={props} />

      <div className="tm-mytools-foot">
        <p>
          Only the tools listed here can be shown on Home. Choose which ones in{" "}
          <Link href="/profile">Business Profile → My Tools</Link>.
        </p>
        {props.canCancelAll && props.billingAllowed ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={props.cancellingAll} onClick={props.onCancelAll}>
            Cancel all paid licenses on this profile
          </button>
        ) : null}
      </div>
    </div>
    </CollectionViewSurface>
  );
}
