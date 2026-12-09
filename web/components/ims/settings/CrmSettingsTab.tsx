"use client";

import { Badge, Button, Field, FormGrid, Input } from "@/components/bos";
import { hydrateModuleConfigs, type ImsCrmModuleConfig } from "@/lib/ims/module-configs";
import { useIms } from "../core";
import "../crm/crm.css";
import { SectionCard, ToggleRow, type TabProps } from "./parts";

type ScreenKey = keyof Pick<
  ImsCrmModuleConfig,
  | "showActionDesk"
  | "showAccounts"
  | "showContacts"
  | "showEnquiries"
  | "showOpportunities"
  | "showQuotations"
  | "showCustomer360"
  | "showService"
  | "showAutomation"
>;

const CRM_SCREENS: ReadonlyArray<{ key: ScreenKey; label: string; icon: string; blurb: string; nav?: string }> = [
  { key: "showActionDesk", label: "Action Desk", icon: "⚡", blurb: "Daily WA / call / SLA queue", nav: "actionDesk" },
  { key: "showAccounts", label: "Accounts", icon: "🏢", blurb: "Customer companies & tiers", nav: "accounts" },
  { key: "showContacts", label: "Contacts", icon: "👤", blurb: "Buying committee people", nav: "contacts" },
  { key: "showEnquiries", label: "Enquiries", icon: "📥", blurb: "Omnichannel leads → Won", nav: "enquiries" },
  { key: "showOpportunities", label: "Opportunities", icon: "🎯", blurb: "Dealer deal stages", nav: "opportunities" },
  { key: "showQuotations", label: "Quotations", icon: "📄", blurb: "Proposals → SO / BOM", nav: "quotations" },
  { key: "showCustomer360", label: "Customer 360", icon: "🔭", blurb: "Party + ERP document flow", nav: "customer360" },
  { key: "showService", label: "Service", icon: "🛠️", blurb: "Customer tickets + SLA", nav: "crmService" },
  { key: "showAutomation", label: "Automation", icon: "⚙️", blurb: "Explainable rules engine", nav: "crmAutomation" },
];

const HIGH_VALUE_PRESETS = [50_000, 100_000, 250_000, 500_000, 1_000_000] as const;
const HOT_AMOUNT_PRESETS = [50_000, 100_000, 250_000, 500_000] as const;
const HOT_PROB_PRESETS = [40, 60, 75, 90] as const;
const AT_RISK_PRESETS = [15, 30, 45, 60] as const;
const SLA_PRESETS = [4, 8, 24, 48, 72] as const;

const DEALER_ESSENTIALS: Partial<ImsCrmModuleConfig> = {
  showActionDesk: true,
  showAccounts: true,
  showContacts: true,
  showEnquiries: true,
  showOpportunities: true,
  showQuotations: true,
  showCustomer360: true,
  showService: true,
  showAutomation: false,
};

function inr(n: number) {
  return `₹${n.toLocaleString("en-IN")}`;
}

function PresetChips({
  values,
  current,
  format = String,
  onPick,
  disabled,
  label,
}: {
  values: ReadonlyArray<number>;
  current: number;
  format?: (n: number) => string;
  onPick: (n: number) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div className="ims-crm-set-presets" role="group" aria-label={label}>
      {values.map((v) => (
        <button
          key={v}
          type="button"
          className={`ims-crm-set-chip${current === v ? " is-active" : ""}`}
          disabled={disabled}
          onClick={() => onPick(v)}
        >
          {format(v)}
        </button>
      ))}
    </div>
  );
}

export function CrmSettingsTab({ draft, set, errors, readOnly }: TabProps) {
  const { navigate } = useIms();
  const mc = hydrateModuleConfigs(draft.moduleConfigs);
  const crm = mc.crm;
  const patch = (next: Partial<ImsCrmModuleConfig>) => set("moduleConfigs", { ...mc, crm: { ...crm, ...next } });

  const screensOn = CRM_SCREENS.filter((s) => crm[s.key]).length;
  const suiteLive = crm.enabled && screensOn > 0;

  const setAllScreens = (on: boolean) => {
    const next: Partial<ImsCrmModuleConfig> = {};
    for (const s of CRM_SCREENS) next[s.key] = on;
    patch(next);
  };

  return (
    <fieldset className="ims-set-fieldset ims-crm-set" disabled={readOnly}>
      <div className={`ims-crm-set-hero${suiteLive ? " is-live" : " is-paused"}`}>
        <div className="ims-crm-set-hero-copy">
          <div className="ims-crm-set-hero-kicker">
            <span className="ims-crm-set-pulse" aria-hidden />
            CRM control plane
            <Badge tone={suiteLive ? "emerald" : "neutral"}>
              {suiteLive ? "Live" : "Paused"}
            </Badge>
          </div>
          <h2 className="ims-crm-set-hero-title">Dealer relationship layer</h2>
          <p className="ims-crm-set-hero-desc">
            WhatsApp Action Desk, accounts, deals and ERP document flow — configure the suite without touching permissions.
          </p>
          <div className="ims-crm-set-metrics" aria-label="CRM suite snapshot">
            <div className="ims-crm-set-metric">
              <span className="ims-crm-set-metric-val">
                {screensOn}/{CRM_SCREENS.length}
              </span>
              <span className="ims-crm-set-metric-lbl">Screens on</span>
            </div>
            <div className="ims-crm-set-metric">
              <span className="ims-crm-set-metric-val">{inr(crm.highValueWonContactInr)}</span>
              <span className="ims-crm-set-metric-lbl">Won gate</span>
            </div>
            <div className="ims-crm-set-metric">
              <span className="ims-crm-set-metric-val">{crm.serviceSlaHours}h</span>
              <span className="ims-crm-set-metric-lbl">Service SLA</span>
            </div>
            <div className="ims-crm-set-metric">
              <span className="ims-crm-set-metric-val">{crm.atRiskAfterOverdueDays}d</span>
              <span className="ims-crm-set-metric-lbl">AR at-risk</span>
            </div>
          </div>
        </div>
        <div className="ims-crm-set-hero-aside">
          <ToggleRow
            label="Enable CRM suite"
            desc="Master switch for CRM nav modules"
            checked={crm.enabled}
            onChange={(v) => patch({ enabled: v })}
            disabled={readOnly}
          />
          <div className="ims-crm-desk-actions">
            <Button size="sm" variant="secondary" onClick={() => navigate("crmActionDesk")} disabled={!crm.enabled || !crm.showActionDesk}>
              Action Desk ↗
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate("customer360")} disabled={!crm.enabled || !crm.showCustomer360}>
              Customer 360 ↗
            </Button>
          </div>
        </div>
      </div>

      <SectionCard
        title="Suite screens"
        desc="Tap tiles to show or hide CRM modules in the left nav. Permissions still apply — this only controls visibility."
        actions={
          <div className="ims-crm-desk-actions">
            <Button size="sm" variant="ghost" disabled={readOnly || !crm.enabled} onClick={() => setAllScreens(true)}>
              All on
            </Button>
            <Button size="sm" variant="ghost" disabled={readOnly || !crm.enabled} onClick={() => patch({ ...DEALER_ESSENTIALS })}>
              Dealer essentials
            </Button>
            <Button size="sm" variant="ghost" disabled={readOnly || !crm.enabled} onClick={() => setAllScreens(false)}>
              All off
            </Button>
          </div>
        }
      >
        <div className="ims-crm-set-mosaic" role="group" aria-label="CRM screens">
          {CRM_SCREENS.map((s) => {
            const on = Boolean(crm[s.key]);
            const locked = readOnly || !crm.enabled;
            return (
              <button
                key={s.key}
                type="button"
                className={`ims-crm-set-tile${on ? " is-on" : ""}${!crm.enabled ? " is-dim" : ""}`}
                disabled={locked}
                aria-pressed={on}
                onClick={() => patch({ [s.key]: !on })}
              >
                <span className="ims-crm-set-tile-icon" aria-hidden>
                  {s.icon}
                </span>
                <span className="ims-crm-set-tile-body">
                  <span className="ims-crm-set-tile-label">{s.label}</span>
                  <span className="ims-crm-set-tile-blurb">{s.blurb}</span>
                </span>
                <span className={`ims-crm-set-tile-dot${on ? " is-on" : ""}`} aria-hidden />
              </button>
            );
          })}
        </div>
        <div className="ims-crm-set-flow" aria-hidden={!crm.enabled}>
          {CRM_SCREENS.map((s) => (
            <span key={s.key} className={`ims-crm-set-flow-node${crm.enabled && crm[s.key] ? " is-on" : ""}`}>
              {s.label}
            </span>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Mark Won gates" desc="Explainable deal hygiene — not opaque scoring. Applies to Opportunities and Enquiry → Won Deal.">
        <div className="ims-crm-set-gates" aria-label="Mark Won gate chain">
          <div className={`ims-crm-set-gate${crm.requirePrimaryContactOnHighValue ? " is-armed" : ""}`}>
            <span className="ims-crm-set-gate-step">1</span>
            <div>
              <div className="ims-crm-set-gate-title">Primary contact</div>
              <div className="ims-crm-set-gate-desc">High-value wins need a CRM contact</div>
            </div>
          </div>
          <div className={`ims-crm-set-gate${crm.requireBuyingCommitteeOnHighValue ? " is-armed" : ""}`}>
            <span className="ims-crm-set-gate-step">2</span>
            <div>
              <div className="ims-crm-set-gate-title">Champion / economic</div>
              <div className="ims-crm-set-gate-desc">Decision-role hard gate</div>
            </div>
          </div>
          <div className="ims-crm-set-gate is-armed">
            <span className="ims-crm-set-gate-step">₹</span>
            <div>
              <div className="ims-crm-set-gate-title">{inr(crm.highValueWonContactInr)}</div>
              <div className="ims-crm-set-gate-desc">Threshold</div>
            </div>
          </div>
          <div className={`ims-crm-set-gate${crm.defaultCreateSoOnWon ? " is-armed" : ""}`}>
            <span className="ims-crm-set-gate-step">SO</span>
            <div>
              <div className="ims-crm-set-gate-title">Draft SO</div>
              <div className="ims-crm-set-gate-desc">{crm.defaultCreateSoOnWon ? "Pre-checked on win" : "Optional on win"}</div>
            </div>
          </div>
        </div>

        <ToggleRow
          label="Require primary contact on high-value wins"
          desc={`Deals ≥ ${inr(crm.highValueWonContactInr)} need a CRM contact before Mark Won.`}
          checked={crm.requirePrimaryContactOnHighValue}
          onChange={(v) => patch({ requirePrimaryContactOnHighValue: v })}
          disabled={readOnly}
        />
        <ToggleRow
          label="Require champion / economic buyer"
          desc="Hard gate: primary contact decision role must be champion or economic buyer above the threshold."
          checked={crm.requireBuyingCommitteeOnHighValue}
          onChange={(v) => patch({ requireBuyingCommitteeOnHighValue: v })}
          disabled={readOnly}
        />
        <FormGrid>
          <Field label="High-value threshold (₹)" error={errors.crmHighValue} hint="Used for contact / buying-committee Mark Won gates">
            {({ id, describedBy, invalid }) => (
              <>
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  type="number"
                  min={10000}
                  step={1000}
                  value={crm.highValueWonContactInr}
                  onChange={(e) => patch({ highValueWonContactInr: Number(e.target.value) || 100000 })}
                />
                <PresetChips
                  label="High-value presets"
                  values={HIGH_VALUE_PRESETS}
                  current={crm.highValueWonContactInr}
                  format={inr}
                  disabled={readOnly}
                  onPick={(n) => patch({ highValueWonContactInr: n })}
                />
              </>
            )}
          </Field>
          <Field label="Default draft SO on win" hint="Pre-check “Draft SO on win” in Opportunity / Enquiry Mark Won dialogs">
            {({ id }) => (
              <div id={id}>
                <ToggleRow
                  label="Create draft sales order by default"
                  checked={crm.defaultCreateSoOnWon}
                  onChange={(v) => patch({ defaultCreateSoOnWon: v })}
                  disabled={readOnly}
                />
              </div>
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard title="Action Desk & pipeline" desc="Hot-deal buckets and owner digest push behaviour.">
        <FormGrid>
          <Field label="Hot deal amount ≥ (₹)" error={errors.crmHotAmount}>
            {({ id, describedBy, invalid }) => (
              <>
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  type="number"
                  min={0}
                  step={1000}
                  value={crm.hotDealAmountInr}
                  onChange={(e) => patch({ hotDealAmountInr: Number(e.target.value) || 0 })}
                />
                <PresetChips
                  label="Hot amount presets"
                  values={HOT_AMOUNT_PRESETS}
                  current={crm.hotDealAmountInr}
                  format={inr}
                  disabled={readOnly}
                  onPick={(n) => patch({ hotDealAmountInr: n })}
                />
              </>
            )}
          </Field>
          <Field label="Hot deal probability ≥ (%)" error={errors.crmHotProb} hint="Also marks verbal_commit as hot">
            {({ id, describedBy, invalid }) => (
              <>
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  type="number"
                  min={0}
                  max={100}
                  value={crm.hotDealProbability}
                  onChange={(e) => patch({ hotDealProbability: Number(e.target.value) || 0 })}
                />
                <PresetChips
                  label="Hot probability presets"
                  values={HOT_PROB_PRESETS}
                  current={crm.hotDealProbability}
                  format={(n) => `${n}%`}
                  disabled={readOnly}
                  onPick={(n) => patch({ hotDealProbability: n })}
                />
              </>
            )}
          </Field>
        </FormGrid>
        <ToggleRow
          label="Owner digest push"
          desc="Allow Push digests from Action Desk / Automation (in-app morning desk summary)."
          checked={crm.digestPushEnabled}
          onChange={(v) => patch({ digestPushEnabled: v })}
          disabled={readOnly}
        />
      </SectionCard>

      <SectionCard title="Customer 360 & Service" desc="AR lifecycle and customer ticket SLA defaults.">
        <FormGrid>
          <Field
            label="Mark account at_risk after overdue (days)"
            error={errors.crmAtRiskDays}
            hint="Customer 360 sets lifecycle to at_risk when AR overdue days reach this (never overrides churned)"
          >
            {({ id, describedBy, invalid }) => (
              <>
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  type="number"
                  min={1}
                  max={365}
                  value={crm.atRiskAfterOverdueDays}
                  onChange={(e) => patch({ atRiskAfterOverdueDays: Number(e.target.value) || 30 })}
                />
                <PresetChips
                  label="At-risk day presets"
                  values={AT_RISK_PRESETS}
                  current={crm.atRiskAfterOverdueDays}
                  format={(n) => `${n}d`}
                  disabled={readOnly}
                  onPick={(n) => patch({ atRiskAfterOverdueDays: n })}
                />
              </>
            )}
          </Field>
          <Field label="CRM service ticket SLA (hours)" error={errors.crmServiceSla} hint="Default SLA due time for new customer service tickets">
            {({ id, describedBy, invalid }) => (
              <>
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  type="number"
                  min={1}
                  max={720}
                  value={crm.serviceSlaHours}
                  onChange={(e) => patch({ serviceSlaHours: Number(e.target.value) || 24 })}
                />
                <PresetChips
                  label="Service SLA presets"
                  values={SLA_PRESETS}
                  current={crm.serviceSlaHours}
                  format={(n) => `${n}h`}
                  disabled={readOnly}
                  onPick={(n) => patch({ serviceSlaHours: n })}
                />
              </>
            )}
          </Field>
        </FormGrid>
      </SectionCard>
    </fieldset>
  );
}

export default CrmSettingsTab;
