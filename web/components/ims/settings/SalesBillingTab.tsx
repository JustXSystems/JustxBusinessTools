"use client";

import { Field, FormGrid, Input, Select, Textarea } from "@/components/bos";
import { methodLabel, PAY_METHODS, POS_PAY_METHODS } from "@/lib/ims/finance";
import { gstRatesFor, inr } from "@/lib/ims/format";
import { hydrateModuleConfigs, type CreditLimitAction, type ImsSalesConfig } from "@/lib/ims/module-configs";
import { MethodPicker, NumberListInput, SectionCard, ToggleRow, type TabProps } from "./parts";
import { QuoteTaxonomySettingsCard } from "./QuoteTaxonomySettingsCard";
import { QuotationSettingsCard } from "./QuotationSettingsCard";

export function SalesBillingTab({ draft, set, errors, readOnly }: TabProps) {
  const mc = hydrateModuleConfigs(draft.moduleConfigs);
  const sales = mc.sales;
  const patchSales = (next: Partial<ImsSalesConfig>) =>
    set("moduleConfigs", { ...mc, sales: { ...sales, ...next } });

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      <QuoteTaxonomySettingsCard draft={draft} set={set} errors={errors} readOnly={readOnly} />

      <SectionCard
        title="Sales governance, approvals & credit limits"
        desc="Control invoice approval thresholds, customer credit-limit enforcement, staff discount caps, and default terms printed on invoices and sales orders."
      >
        <FormGrid>
          <Field
            label="Invoice approval limit (₹)"
            error={errors.invoiceApprovalLimit}
            hint={
              draft.invoiceApprovalLimit > 0
                ? `Tax invoices / retainers of ${inr(draft.invoiceApprovalLimit)} or more queue for Approvals on Save & issue`
                : "0 — issue immediately (no invoice approval)"
            }
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                step={500}
                inputMode="decimal"
                value={draft.invoiceApprovalLimit}
                onChange={(e) => set("invoiceApprovalLimit", Number(e.target.value))}
              />
            )}
          </Field>

          <Field
            label="Customer credit limit policy"
            hint="Applied when issuing tax invoices or debit notes to a customer with a credit limit set"
          >
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={sales.creditLimitAction}
                onChange={(e) => patchSales({ creditLimitAction: e.target.value as CreditLimitAction })}
              >
                <option value="warn">Warn in UI (allow issuing)</option>
                <option value="block">Block issuing on server when exceeded</option>
                <option value="off">Off (ignore credit limits)</option>
              </Select>
            )}
          </Field>

          <Field
            label="Max line discount % (non-approvers)"
            error={errors.maxDiscountPct}
            hint={
              sales.maxDiscountPct < 100
                ? `Staff without Approvals permission cannot discount above ${sales.maxDiscountPct}%`
                : "100 — no discount cap"
            }
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={sales.maxDiscountPct}
                onChange={(e) => patchSales({ maxDiscountPct: Number(e.target.value) })}
              />
            )}
          </Field>

          <Field label="Default GST rate" hint="Pre-filled on new items and blank lines">
            {({ id, describedBy }) => (
              <Select id={id} aria-describedby={describedBy} value={draft.defaultGstRate} onChange={(e) => set("defaultGstRate", Number(e.target.value))}>
                {gstRatesFor(draft, [draft.defaultGstRate]).map((r) => (
                  <option key={r} value={r}>
                    {r}%
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field
            label="Default sales invoice & SO terms"
            full
            hint="Printed at the foot of new Sales Invoices and Sales Orders. Leave blank to fall back to general/PO terms."
          >
            {({ id, describedBy }) => (
              <Textarea
                id={id}
                aria-describedby={describedBy}
                rows={4}
                maxLength={4000}
                value={sales.invoiceTerms}
                placeholder="e.g. Goods once sold will not be taken back. Subject to local jurisdiction."
                onChange={(e) => patchSales({ invoiceTerms: e.target.value })}
              />
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard
        title="Sales, POS & payment defaults"
        desc="Pre-fills for the invoice editor, counter (POS), recurring profiles, payment dialogs and installment plans. Existing documents are never changed."
      >
        <FormGrid>
          <Field label="Payment term chips (days)" error={errors.paymentTermPresets} hint="Quick-pick buttons on invoices; 0 shows as “On receipt”. Up to 12, each 0–365.">
            {({ id, describedBy, invalid }) => (
              <NumberListInput id={id} describedBy={describedBy} invalid={invalid} readOnly={readOnly} values={draft.paymentTermPresets ?? []} onChange={(v) => set("paymentTermPresets", v)} placeholder="0, 7, 15, 30, 45, 60" />
            )}
          </Field>
          <Field label="GST rate options (%)" error={errors.gstRateOptions} hint="Offered in line editors, items, categories and the default GST list. Up to 20 rates.">
            {({ id, describedBy, invalid }) => (
              <NumberListInput id={id} describedBy={describedBy} invalid={invalid} readOnly={readOnly} values={draft.gstRateOptions ?? []} onChange={(v) => set("gstRateOptions", v)} placeholder="0, 5, 12, 18, 28" />
            )}
          </Field>
          <Field label="Default retention %" error={errors.defaultRetentionPct} hint="Pre-filled on new invoices (0 = none)">
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} type="number" min={0} max={100} step="0.01" value={draft.defaultRetentionPct ?? 0} onChange={(e) => set("defaultRetentionPct", Number(e.target.value))} />
            )}
          </Field>
          <Field label="Default payment method" error={errors.defaultPayMethod} hint="Pre-selected when recording receipts and expenses">
            {({ id, describedBy, invalid }) => (
              <Select id={id} aria-describedby={describedBy} aria-invalid={invalid} value={draft.defaultPayMethod} onChange={(e) => set("defaultPayMethod", e.target.value)}>
                {(draft.payMethods ?? []).map((m) => (
                  <option key={m} value={m}>
                    {methodLabel(m)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="POS default walk-in customer" hint="Used on counter bills when no customer name is entered">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                maxLength={120}
                value={sales.posDefaultCustomer}
                placeholder="Walk-in Customer"
                onChange={(e) => patchSales({ posDefaultCustomer: e.target.value })}
              />
            )}
          </Field>
          <Field label="Payment methods" full error={errors.payMethods} hint="Methods offered in payment dialogs. At least one stays on.">
            {() => (
              <MethodPicker
                label="Payment methods"
                readOnly={readOnly}
                options={PAY_METHODS.map((m) => ({ value: m, label: methodLabel(m) }))}
                values={draft.payMethods ?? []}
                onChange={(next) => {
                  set("payMethods", next);
                  if (!next.includes(draft.defaultPayMethod)) set("defaultPayMethod", next.includes("cash") ? "cash" : (next[0] ?? "cash"));
                }}
              />
            )}
          </Field>
          <Field label="Counter (POS) methods" full error={errors.posPayMethods} hint="Cash, UPI and card are the only methods the counter supports.">
            {() => (
              <MethodPicker
                label="Counter methods"
                readOnly={readOnly}
                options={POS_PAY_METHODS.map((m) => ({ value: m, label: methodLabel(m) }))}
                values={draft.posPayMethods ?? []}
                onChange={(next) => set("posPayMethods", next)}
              />
            )}
          </Field>
          <Field label="Default installments" error={errors.defaultInstallmentCount} hint="Pre-filled in the payment-plan form (1–60, not above the maximum)">
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} type="number" min={1} max={60} value={draft.defaultInstallmentCount ?? 3} onChange={(e) => set("defaultInstallmentCount", Number(e.target.value))} />
            )}
          </Field>
          <Field label="Months between installments" error={errors.installmentEveryMonths} hint="Gap used when a plan is split automatically (1–12)">
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} type="number" min={1} max={12} value={draft.installmentEveryMonths ?? 1} onChange={(e) => set("installmentEveryMonths", Number(e.target.value))} />
            )}
          </Field>
          <Field label="Max installments per plan" error={errors.maxInstallments} hint="Ceiling enforced by the server (1–60)">
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} type="number" min={1} max={60} value={draft.maxInstallments ?? 60} onChange={(e) => set("maxInstallments", Number(e.target.value))} />
            )}
          </Field>
        </FormGrid>
        <ToggleRow
          label="Round new invoices to the nearest rupee"
          desc="Default for the “Round total” switch on new invoices"
          checked={draft.defaultRoundToRupee ?? true}
          disabled={readOnly}
          onChange={(v) => set("defaultRoundToRupee", v)}
        />
        <ToggleRow
          label="Round counter (POS) bills to the nearest rupee"
          desc="Applies to every counter sale"
          checked={draft.posRoundToRupee ?? true}
          disabled={readOnly}
          onChange={(v) => set("posRoundToRupee", v)}
        />
        <ToggleRow
          label="Auto-issue new recurring invoice profiles"
          desc="Default for the Auto-issue switch when creating recurring schedules"
          checked={sales.recurringAutoIssue}
          disabled={readOnly}
          onChange={(v) => patchSales({ recurringAutoIssue: v })}
        />
      </SectionCard>

      <QuotationSettingsCard draft={draft} set={set} errors={errors} readOnly={readOnly} />
    </fieldset>
  );
}
