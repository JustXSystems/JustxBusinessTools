"use client";

import { useMemo } from "react";
import { BillingHistoryPanel } from "@/components/subscription/BillingHistoryPanel";
import { BillingDisclose } from "@/components/subscription/BillingDisclose";
import { CatalogPlansPanel } from "@/components/subscription/CatalogPlansPanel";
import { CategoryTierComparison } from "@/components/subscription/CategoryTierComparison";
import { ErpInstallKitCard } from "@/components/subscription/ErpInstallKitCard";
import { OnPremLicensesPanel } from "@/components/subscription/OnPremLicensesPanel";
import { OnPremPricingCards } from "@/components/subscription/OnPremPricingCards";
import { DrPlaybookPanel } from "@/components/migration/DrPlaybookPanel";
import { TenantMigrationWizard } from "@/components/migration/TenantMigrationWizard";
import { ToolMigrationPanel } from "@/components/migration/ToolMigrationPanel";
import {
  BILLING_SECTIONS,
  parseBillingSection,
  resolveBillingNextStep,
  type BillingSection,
} from "@/lib/billing-section";
import { erpDeploymentCopy, isErpSaasToolId, type ErpDeploymentMode } from "@/lib/erp-deployment";
import type { BillingCycle, CommercePolicy, SubscriptionPlan, ToolCatalogSku, UserCategory } from "@/lib/types/subscription";

type Props = {
  section: BillingSection;
  onSection: (next: BillingSection) => void;
  onBrowseDiscover: () => void;
  onOpenCheckout: () => void;
  catalog: ToolCatalogSku[];
  plans: SubscriptionPlan[];
  policy: CommercePolicy;
  erpMode: ErpDeploymentMode;
  onErpMode: (mode: ErpDeploymentMode) => void;
  billingCycle: BillingCycle;
  onSelectCycle: (cycle: BillingCycle) => void;
  billingAllowed: boolean;
  hasPendingPayment: boolean;
  hasPaymentHistoryHint: boolean;
  serverTime?: string;
  onpremPricing: Parameters<typeof OnPremPricingCards>[0]["pricing"];
  currentAccessMode?: "limited" | "unlimited";
  userCategory: UserCategory;
  branchCount: number;
  annualMonths: number;
};

export function BillingTab({
  section,
  onSection,
  onBrowseDiscover,
  onOpenCheckout,
  catalog,
  plans,
  policy,
  erpMode,
  onErpMode,
  billingCycle,
  onSelectCycle,
  billingAllowed,
  hasPendingPayment,
  hasPaymentHistoryHint,
  serverTime,
  onpremPricing,
  currentAccessMode,
  userCategory,
  branchCount,
  annualMonths,
}: Props) {
  const hasErpTools = catalog.some((s) => isErpSaasToolId(s.toolId));
  const hasOnPremLicense = catalog.some((s) => Boolean(s.erp?.onprem.held));
  const hasCloudErpLicense = catalog.some((s) => Boolean(s.erp?.saas.held));

  const next = useMemo(
    () =>
      resolveBillingNextStep({
        hasPendingPayment,
        hasPaymentHistory: hasPaymentHistoryHint,
        hasErpTools,
        hasOnPremLicense,
        hasCloudErpLicense,
        billingAllowed,
      }),
    [
      hasPendingPayment,
      hasPaymentHistoryHint,
      hasErpTools,
      hasOnPremLicense,
      hasCloudErpLicense,
      billingAllowed,
    ],
  );

  const showDeploy = hasErpTools;
  const visibleSections = BILLING_SECTIONS.filter((s) => (s.id === "deploy" ? showDeploy : true));
  const active = visibleSections.some((s) => s.id === section) ? section : "payments";

  function runNextAction() {
    if (!next.action) return;
    if (next.action.kind === "section") onSection(next.action.section);
    else if (next.action.tab === "discover") onBrowseDiscover();
    else if (next.action.tab === "checkout") onOpenCheckout();
  }

  return (
    <div className="tm-billing">
      <aside className={`tm-billing-next is-${next.tone ?? "info"}`} aria-live="polite">
        <div>
          <p className="tm-billing-next-kicker">What to do next</p>
          <strong>{next.title}</strong>
          <p>{next.body}</p>
        </div>
        {next.ctaLabel ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={runNextAction}>
            <span className="tm-cta-full">{next.ctaLabel}</span>
            <span className="tm-cta-short">{next.ctaLabel.split(" ")[0]}</span>
          </button>
        ) : null}
      </aside>

      <nav className="tm-billing-nav" role="tablist" aria-label="Billing sections">
        {visibleSections.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={active === s.id}
            className={active === s.id ? "is-active" : ""}
            onClick={() => onSection(s.id)}
          >
            <span className="tm-billing-nav-label">{s.label}</span>
            <span className="tm-billing-nav-hint">{s.hint}</span>
          </button>
        ))}
      </nav>

      <div className="tm-billing-panel" role="tabpanel">
        {active === "payments" ? (
          <section className="tm-billing-block">
            <header className="tm-billing-head">
              <p className="card-label">Payments</p>
              <h2>Invoices &amp; receipts</h2>
              <p className="tm-billing-lead">
                Review charges for this workspace and download a printable receipt after each successful payment.
              </p>
            </header>
            <BillingHistoryPanel refreshKey={serverTime} policy={policy} />
          </section>
        ) : null}

        {active === "deploy" && showDeploy ? (
          <section className="tm-billing-block">
            <header className="tm-billing-head">
              <p className="card-label">IMS &amp; BOS</p>
              <h2>Where should new ERP licenses run?</h2>
              <p className="tm-billing-lead">
                Choose the default for tools you add next. Items already in your cart keep their own edition until you
                change them on the card.
              </p>
            </header>
            <div className="tm-deploy">
              <div className="tm-deploy-copy">
                <strong>Selected: {erpDeploymentCopy(erpMode).title}</strong>
                <p>
                  {erpDeploymentCopy(erpMode).blurb}
                  {policy.erpHybridPurchaseEnabled
                    ? " Most teams pick Cloud or On-Premise first; Hybrid is only for special setups."
                    : ""}
                </p>
              </div>
              <div className="tm-cycle" role="group" aria-label="Default IMS and BOS deployment">
                {(
                  (policy.erpHybridPurchaseEnabled
                    ? ["saas", "onprem", "both"]
                    : ["saas", "onprem"]) as ErpDeploymentMode[]
                ).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={erpMode === mode ? "is-active" : ""}
                    title={
                      mode === "both"
                        ? "Advanced option for a first hybrid purchase (cloud + on-premise together). Do not use this to re-bill an on-premise license you already hold."
                        : erpDeploymentCopy(mode).blurb
                    }
                    onClick={() => onErpMode(mode)}
                  >
                    <span className="tm-cta-full">
                      {erpDeploymentCopy(mode).title}
                      {mode === "both" ? " · advanced" : ""}
                    </span>
                    <span className="tm-cta-short">
                      {mode === "saas" ? "Cloud" : mode === "onprem" ? "On-Prem" : "Hybrid"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {active === "install" ? (
          <section className="tm-billing-block">
            <header className="tm-billing-head">
              <p className="card-label">Self-hosted</p>
              <h2>On-Premise ERP</h2>
              <p className="tm-billing-lead">
                Install on your server, move data safely between Cloud and On-Premise, and manage licenses. Open only the
                step you need.
              </p>
            </header>

            <OnPremPricingCards
              pricing={onpremPricing}
              heading="On-Premise price list"
              subheading="Pick IMS, BOS, or Suite. Optional support and services are listed separately."
            />

            <BillingDisclose
              title="Install kit"
              summary="Download a signed installer or one-line command for your server OS."
              defaultOpen={hasOnPremLicense || hasCloudErpLicense}
            >
              <ErpInstallKitCard />
            </BillingDisclose>

            {billingAllowed ? (
              <>
                <BillingDisclose
                  title="Move tool data (Quotation)"
                  summary="Export an encrypted Quotation pack for On-Premise Host import — heal + per-tool rollback."
                  defaultOpen={false}
                >
                  <ToolMigrationPanel surface="saas" initialToolId="quotationv1" />
                </BillingDisclose>
                <BillingDisclose
                  title="Move ERP data"
                  summary="One-time secure transfer between Cloud and On-Premise (not live sync)."
                  defaultOpen={false}
                >
                  <TenantMigrationWizard surface="saas" compact />
                </BillingDisclose>
                <BillingDisclose
                  title="Go-live checklist"
                  summary="Prepare → move → prove → rollback — name an owner before freeze."
                  defaultOpen={false}
                >
                  <DrPlaybookPanel surface="saas" compact />
                </BillingDisclose>
              </>
            ) : (
              <p className="tm-billing-lead">
                Only Owners and Admins can run data migration or the cutover checklist. Ask one of them if you need a
                move.
              </p>
            )}

            <OnPremLicensesPanel annualDurationDays={policy.annualDurationDays} />
          </section>
        ) : null}

        {active === "plans" ? (
          <section className="tm-billing-block">
            <CatalogPlansPanel
              plans={plans}
              currentAccessMode={currentAccessMode}
              billingCycle={billingCycle}
              annualMonths={annualMonths}
            />
            {policy.showTierComparisonMatrix ? (
              <CategoryTierComparison
                currentCategory={userCategory}
                branchCount={branchCount}
                billingCycle={billingCycle}
                onSelectCycle={onSelectCycle}
                annualMonths={annualMonths}
                gstRatePct={policy.gstRatePct}
                gstPricingMode={policy.gstPricingMode}
                sacCode={policy.sacCode}
                categoryDiscountPct={policy.categoryDiscountPct}
                enterpriseMinBranches={policy.enterpriseMinBranches}
                stackEarlyRenewalDays={policy.stackEarlyRenewalDays}
                annualEnabled={policy.annualEnabled}
              />
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}

export { parseBillingSection };
