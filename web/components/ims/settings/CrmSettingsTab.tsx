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
  | "showRevenueCommand"
>;

const CRM_SCREENS: ReadonlyArray<{ key: ScreenKey; label: string; icon: string; blurb: string; nav?: string }> = [
  { key: "showActionDesk", label: "Action Desk", icon: "⚡", blurb: "Daily WA / call / SLA queue", nav: "actionDesk" },
  { key: "showAccounts", label: "Accounts", icon: "🏢", blurb: "Customer companies & tiers", nav: "accounts" },
  { key: "showContacts", label: "Contacts", icon: "👤", blurb: "Buying committee people", nav: "contacts" },
  { key: "showEnquiries", label: "Enquiries", icon: "📥", blurb: "Omnichannel leads → Won", nav: "enquiries" },
  { key: "showOpportunities", label: "Opportunities", icon: "🎯", blurb: "Dealer deal stages", nav: "opportunities" },
  { key: "showQuotations", label: "Quotations", icon: "📄", blurb: "Proposals → Sales Order / Bill of Materials", nav: "quotations" },
  { key: "showCustomer360", label: "Customer 360", icon: "🔭", blurb: "Party + ERP document flow", nav: "customer360" },
  { key: "showService", label: "Service", icon: "🛠️", blurb: "Customer tickets + SLA", nav: "crmService" },
  { key: "showAutomation", label: "Automation", icon: "⚙️", blurb: "Explainable rules engine", nav: "crmAutomation" },
  { key: "showRevenueCommand", label: "Revenue Command", icon: "◈", blurb: "Forecast, radar, quotas, collections", nav: "crmRevenueCommand" },
];

const HIGH_VALUE_PRESETS = [50_000, 100_000, 250_000, 500_000, 1_000_000] as const;
const HOT_AMOUNT_PRESETS = [50_000, 100_000, 250_000, 500_000] as const;
const HOT_PROB_PRESETS = [40, 60, 75, 90] as const;
const AT_RISK_PRESETS = [15, 30, 45, 60] as const;
const SLA_PRESETS = [4, 8, 24, 48, 72] as const;
const STALE_PRESETS = [7, 14, 21, 30] as const;
const SILENT_PRESETS = [30, 45, 60, 90] as const;
const HORIZON_PRESETS = [3, 6, 9, 12] as const;
const DISCOUNT_GATE_PRESETS = [0, 5, 10, 15] as const;
const CREDIT_GATE_PRESETS = [0, 100_000, 500_000, 1_000_000] as const;

const clampNum = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));

/** Hour-of-day label (24h → "9 AM"). */
function hourLabel(h: number) {
  const hh = ((Math.floor(h) % 24) + 24) % 24;
  const suffix = hh < 12 ? "AM" : "PM";
  return `${hh % 12 === 0 ? 12 : hh % 12} ${suffix}`;
}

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

/** Bounded number field (clamps on input) with optional preset chips. */
function NumField({
  label,
  hint,
  error,
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled,
  presets,
  format,
}: {
  label: string;
  hint?: string;
  error?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
  disabled?: boolean;
  presets?: ReadonlyArray<number>;
  format?: (n: number) => string;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <>
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            type="number"
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(clampNum(Number(e.target.value), min, max))}
          />
          {presets ? (
            <PresetChips label={`${label} presets`} values={presets} current={value} format={format} disabled={disabled} onPick={onChange} />
          ) : null}
        </>
      )}
    </Field>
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
            <Badge tone={suiteLive ? "blue" : "neutral"}>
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
            <Button size="sm" variant="secondary" onClick={() => navigate("crmRevenueCommand")} disabled={!crm.enabled || !crm.showRevenueCommand}>
              Revenue Command ↗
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

      <SectionCard
        title="Digest cron"
        desc="Scheduled owner digest — the worker pushes each owner's morning summary to their in-app inbox."
      >
        <ToggleRow
          label="Run digest on a schedule"
          desc="Requires “Owner digest push” above to be on."
          checked={crm.digestCronEnabled}
          onChange={(v) => patch({ digestCronEnabled: v })}
          disabled={readOnly}
        />
        <FormGrid>
          <NumField
            label="Send from hour (0–23)"
            hint={`Digests go out from ${hourLabel(crm.digestCronHourLocal)} local time, once per day`}
            error={errors.crmDigestHour}
            value={crm.digestCronHourLocal}
            min={0}
            max={23}
            disabled={readOnly || !crm.digestCronEnabled}
            presets={[7, 8, 9, 10]}
            format={hourLabel}
            onChange={(n) => patch({ digestCronHourLocal: n })}
          />
        </FormGrid>
      </SectionCard>

      <SectionCard title="Account merge" desc="What happens to documents when two customer accounts are merged.">
        <ToggleRow
          label="Re-home documents on merge"
          desc="Move enquiries, opportunities, quotations, tickets, contracts and field tasks from the merged account to the kept one."
          checked={crm.mergeRehomeDocs}
          onChange={(v) => patch({ mergeRehomeDocs: v })}
          disabled={readOnly}
        />
      </SectionCard>

      <SectionCard
        title="Deal intelligence"
        desc="Explainable 0–100 health score per open deal. Weights are relative — they are re-normalised to 100 when scoring."
      >
        <ToggleRow
          label="Deal health scoring"
          desc="Shows a health band and factor breakdown on each opportunity."
          checked={crm.dealIntelligenceEnabled}
          onChange={(v) => patch({ dealIntelligenceEnabled: v })}
          disabled={readOnly}
        />
        <FormGrid>
          <NumField
            label="Activity freshness"
            error={errors.crmWeightActivity}
            value={crm.dealScoreWeightActivity}
            min={0}
            max={100}
            disabled={readOnly || !crm.dealIntelligenceEnabled}
            onChange={(n) => patch({ dealScoreWeightActivity: n })}
          />
          <NumField
            label="Stage age"
            error={errors.crmWeightStageAge}
            value={crm.dealScoreWeightStageAge}
            min={0}
            max={100}
            disabled={readOnly || !crm.dealIntelligenceEnabled}
            onChange={(n) => patch({ dealScoreWeightStageAge: n })}
          />
          <NumField
            label="Buying committee"
            error={errors.crmWeightCommittee}
            value={crm.dealScoreWeightCommittee}
            min={0}
            max={100}
            disabled={readOnly || !crm.dealIntelligenceEnabled}
            onChange={(n) => patch({ dealScoreWeightCommittee: n })}
          />
          <NumField
            label="AR health"
            error={errors.crmWeightArHealth}
            value={crm.dealScoreWeightArHealth}
            min={0}
            max={100}
            disabled={readOnly || !crm.dealIntelligenceEnabled}
            onChange={(n) => patch({ dealScoreWeightArHealth: n })}
          />
          <NumField
            label="Amount fit"
            error={errors.crmWeightAmount}
            value={crm.dealScoreWeightAmount}
            min={0}
            max={100}
            disabled={readOnly || !crm.dealIntelligenceEnabled}
            onChange={(n) => patch({ dealScoreWeightAmount: n })}
          />
          <Field label="Weight total" hint="Any total works; 100 keeps the numbers literal">
            {({ id }) => (
              <div id={id} className="ims-strong">
                {crm.dealScoreWeightActivity +
                  crm.dealScoreWeightStageAge +
                  crm.dealScoreWeightCommittee +
                  crm.dealScoreWeightArHealth +
                  crm.dealScoreWeightAmount}
              </div>
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard title="Forecast" desc="Weighted pipeline by expected close month on Revenue Command.">
        <ToggleRow
          label="Pipeline forecast"
          desc="Weighted (amount × probability) and best-case totals per month."
          checked={crm.forecastEnabled}
          onChange={(v) => patch({ forecastEnabled: v })}
          disabled={readOnly}
        />
        <FormGrid>
          <NumField
            label="Horizon (months)"
            error={errors.crmForecastMonths}
            value={crm.forecastHorizonMonths}
            min={1}
            max={12}
            disabled={readOnly || !crm.forecastEnabled}
            presets={HORIZON_PRESETS}
            format={(n) => `${n}m`}
            onChange={(n) => patch({ forecastHorizonMonths: n })}
          />
        </FormGrid>
      </SectionCard>

      <SectionCard title="Cadences" desc="Multi-step WhatsApp / call / email follow-up sequences for deals and enquiries.">
        <ToggleRow
          label="WhatsApp cadences"
          desc="Create sequences and enrol opportunities or enquiries."
          checked={crm.cadencesEnabled}
          onChange={(v) => patch({ cadencesEnabled: v })}
          disabled={readOnly}
        />
        <FormGrid>
          <NumField
            label="Quiet hours start (0–23)"
            hint={`No sends from ${hourLabel(crm.cadenceQuietHourStart)}`}
            error={errors.crmQuietStart}
            value={crm.cadenceQuietHourStart}
            min={0}
            max={23}
            disabled={readOnly || !crm.cadencesEnabled}
            presets={[20, 21, 22]}
            format={hourLabel}
            onChange={(n) => patch({ cadenceQuietHourStart: n })}
          />
          <NumField
            label="Quiet hours end (0–23)"
            hint={`Sends resume at ${hourLabel(crm.cadenceQuietHourEnd)}`}
            error={errors.crmQuietEnd}
            value={crm.cadenceQuietHourEnd}
            min={0}
            max={23}
            disabled={readOnly || !crm.cadencesEnabled}
            presets={[7, 8, 9]}
            format={hourLabel}
            onChange={(n) => patch({ cadenceQuietHourEnd: n })}
          />
        </FormGrid>
      </SectionCard>

      <SectionCard title="Service loop" desc="Connect customer tickets to field work, installed base and stock.">
        <ToggleRow
          label="Ticket → field dispatch"
          desc="Adds “Dispatch field” on open service tickets to create a linked field task."
          checked={crm.ticketToFieldEnabled}
          onChange={(v) => patch({ ticketToFieldEnabled: v })}
          disabled={readOnly}
        />
        <ToggleRow
          label="Installed base & AMC contracts"
          desc="Contracts panel on Customer 360 with renewal tracking."
          checked={crm.installedBaseEnabled}
          onChange={(v) => patch({ installedBaseEnabled: v })}
          disabled={readOnly}
        />
        <ToggleRow
          label="Parts → stock hint"
          desc="Show stock availability hints for spares needed on a ticket."
          checked={crm.partsToStockHintEnabled}
          onChange={(v) => patch({ partsToStockHintEnabled: v })}
          disabled={readOnly}
        />
      </SectionCard>

      <SectionCard title="Enterprise" desc="Process controls and analytics for larger sales teams.">
        <ToggleRow
          label="Custom fields"
          desc="Allow tenant-defined fields on CRM records."
          checked={crm.customFieldsEnabled}
          onChange={(v) => patch({ customFieldsEnabled: v })}
          disabled={readOnly}
        />
        <ToggleRow
          label="Stage playbooks"
          desc="Per-stage checklists on opportunities."
          checked={crm.playbooksEnabled}
          onChange={(v) => patch({ playbooksEnabled: v })}
          disabled={readOnly}
        />
        <ToggleRow
          label="Enforce playbook checklist"
          desc="Required checklist items must be done before a deal moves forward."
          checked={crm.playbookEnforceChecklist}
          onChange={(v) => patch({ playbookEnforceChecklist: v })}
          disabled={readOnly || !crm.playbooksEnabled}
        />
        <ToggleRow
          label="Owner quotas"
          desc="Monthly amount / deal targets with attainment on Revenue Command."
          checked={crm.quotasEnabled}
          onChange={(v) => patch({ quotasEnabled: v })}
          disabled={readOnly}
        />
        <ToggleRow
          label="Lead source analytics"
          desc="Enquiry value and count by source."
          checked={crm.sourceAnalyticsEnabled}
          onChange={(v) => patch({ sourceAnalyticsEnabled: v })}
          disabled={readOnly}
        />
        <ToggleRow
          label="Lost-reason analytics"
          desc="Why deals are lost — shown on Action Desk and Revenue Command."
          checked={crm.lostReasonAnalyticsEnabled}
          onChange={(v) => patch({ lostReasonAnalyticsEnabled: v })}
          disabled={readOnly}
        />
      </SectionCard>

      <SectionCard title="At-risk radar" desc="Flags stale deals and customers who have gone quiet.">
        <ToggleRow
          label="At-risk radar"
          desc="Slipped close dates, stale activity, low health, and silent accounts with no pipeline."
          checked={crm.atRiskRadarEnabled}
          onChange={(v) => patch({ atRiskRadarEnabled: v })}
          disabled={readOnly}
        />
        <FormGrid>
          <NumField
            label="Stale deal after (days)"
            hint="No logged activity on an open deal"
            error={errors.crmStaleDays}
            value={crm.staleDealDays}
            min={1}
            max={365}
            disabled={readOnly || !crm.atRiskRadarEnabled}
            presets={STALE_PRESETS}
            format={(n) => `${n}d`}
            onChange={(n) => patch({ staleDealDays: n })}
          />
          <NumField
            label="Silent account after (days)"
            hint="No touch and no open pipeline"
            error={errors.crmSilentDays}
            value={crm.silentAccountDays}
            min={1}
            max={365}
            disabled={readOnly || !crm.atRiskRadarEnabled}
            presets={SILENT_PRESETS}
            format={(n) => `${n}d`}
            onChange={(n) => patch({ silentAccountDays: n })}
          />
        </FormGrid>
      </SectionCard>

      <SectionCard title="Approvals" desc="Quote and deal approval gates. Set 0 to switch a gate off.">
        <FormGrid>
          <NumField
            label="Discount needs approval above (%)"
            error={errors.crmDiscountPct}
            value={crm.discountApprovalPct}
            min={0}
            max={100}
            step={0.5}
            disabled={readOnly}
            presets={DISCOUNT_GATE_PRESETS}
            format={(n) => (n === 0 ? "Off" : `${n}%`)}
            onChange={(n) => patch({ discountApprovalPct: n })}
          />
          <NumField
            label="Credit exposure needs approval above (₹)"
            error={errors.crmCreditInr}
            value={crm.creditApprovalInr}
            min={0}
            max={1_000_000_000_000}
            step={10_000}
            disabled={readOnly}
            presets={CREDIT_GATE_PRESETS}
            format={(n) => (n === 0 ? "Off" : inr(n))}
            onChange={(n) => patch({ creditApprovalInr: n })}
          />
        </FormGrid>
      </SectionCard>

      <SectionCard title="Customer portal" desc="Share-by-link status pages for customers.">
        <ToggleRow
          label="Portal lite"
          desc="Generate expiring links so a customer can check status without logging in."
          checked={crm.portalLiteEnabled}
          onChange={(v) => patch({ portalLiteEnabled: v })}
          disabled={readOnly}
        />
      </SectionCard>
    </fieldset>
  );
}

export default CrmSettingsTab;
