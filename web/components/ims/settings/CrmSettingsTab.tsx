"use client";

import { Field, FormGrid, Input } from "@/components/bos";
import { hydrateModuleConfigs, type ImsCrmModuleConfig } from "@/lib/ims/module-configs";
import { SectionCard, ToggleRow, type TabProps } from "./parts";

export function CrmSettingsTab({ draft, set, errors, readOnly }: TabProps) {
  const mc = hydrateModuleConfigs(draft.moduleConfigs);
  const crm = mc.crm;
  const patch = (next: Partial<ImsCrmModuleConfig>) => set("moduleConfigs", { ...mc, crm: { ...crm, ...next } });

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      <SectionCard
        title="CRM suite"
        desc="Dealer relationship layer over ERP — WhatsApp Action Desk, accounts, deals and service. Turn the suite or individual screens on/off without removing permissions."
      >
        <ToggleRow
          label="Enable CRM suite"
          desc="Master switch. When off, CRM nav modules are hidden (except screens you keep on below)."
          checked={crm.enabled}
          onChange={(v) => patch({ enabled: v })}
          disabled={readOnly}
        />
        <div className="ims-set-subgrid" style={{ marginTop: 12 }}>
          <ToggleRow label="Action Desk" checked={crm.showActionDesk} onChange={(v) => patch({ showActionDesk: v })} disabled={readOnly || !crm.enabled} />
          <ToggleRow label="Accounts" checked={crm.showAccounts} onChange={(v) => patch({ showAccounts: v })} disabled={readOnly || !crm.enabled} />
          <ToggleRow label="Contacts" checked={crm.showContacts} onChange={(v) => patch({ showContacts: v })} disabled={readOnly || !crm.enabled} />
          <ToggleRow label="Enquiries" checked={crm.showEnquiries} onChange={(v) => patch({ showEnquiries: v })} disabled={readOnly || !crm.enabled} />
          <ToggleRow
            label="Opportunities"
            checked={crm.showOpportunities}
            onChange={(v) => patch({ showOpportunities: v })}
            disabled={readOnly || !crm.enabled}
          />
          <ToggleRow label="Quotations" checked={crm.showQuotations} onChange={(v) => patch({ showQuotations: v })} disabled={readOnly || !crm.enabled} />
          <ToggleRow
            label="Customer 360"
            checked={crm.showCustomer360}
            onChange={(v) => patch({ showCustomer360: v })}
            disabled={readOnly || !crm.enabled}
          />
          <ToggleRow label="Service" checked={crm.showService} onChange={(v) => patch({ showService: v })} disabled={readOnly || !crm.enabled} />
          <ToggleRow label="Automation" checked={crm.showAutomation} onChange={(v) => patch({ showAutomation: v })} disabled={readOnly || !crm.enabled} />
        </div>
      </SectionCard>

      <SectionCard title="Mark Won gates" desc="Explainable deal hygiene — not opaque scoring. Applies to Opportunities and Enquiry → Won Deal.">
        <ToggleRow
          label="Require primary contact on high-value wins"
          desc={`Deals ≥ ₹${crm.highValueWonContactInr.toLocaleString("en-IN")} need a CRM contact before Mark Won.`}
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
            )}
          </Field>
          <Field label="Hot deal probability ≥ (%)" error={errors.crmHotProb} hint="Also marks verbal_commit as hot">
            {({ id, describedBy, invalid }) => (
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
            )}
          </Field>
          <Field label="CRM service ticket SLA (hours)" error={errors.crmServiceSla} hint="Default SLA due time for new customer service tickets">
            {({ id, describedBy, invalid }) => (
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
            )}
          </Field>
        </FormGrid>
      </SectionCard>
    </fieldset>
  );
}

export default CrmSettingsTab;
