"use client";

import { Alert, Field, FormGrid, Input, Textarea } from "@/components/bos";
import { inr } from "@/lib/ims/format";
import { hydrateModuleConfigs, type ImsInventoryConfig, type ImsPurchasingConfig } from "@/lib/ims/module-configs";
import { SectionCard, ToggleRow, type TabProps } from "./parts";

export function InventoryPurchasingTab({ draft, set, errors, readOnly }: TabProps) {
  const mc = hydrateModuleConfigs(draft.moduleConfigs);
  const inv = mc.inventory;
  const pur = mc.purchasing;
  const patchInv = (next: Partial<ImsInventoryConfig>) =>
    set("moduleConfigs", { ...mc, inventory: { ...inv, ...next } });
  const patchPur = (next: Partial<ImsPurchasingConfig>) =>
    set("moduleConfigs", { ...mc, purchasing: { ...pur, ...next } });

  const units = draft.taxonomy?.units?.length ? draft.taxonomy.units : ["pcs", "nos", "box", "kg", "mtr", "ltr", "set"];

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      <SectionCard
        title="Inventory, stock checks & serial rules"
        desc="Stock movement safeguards, default unit for new products, serialized item enforcement, and physical stock-check auto-approval."
      >
        <ToggleRow
          label="Allow negative stock"
          desc="Let stock-out and sales go below zero. Keep this off unless you bill before receiving goods."
          checked={draft.allowNegativeStock}
          disabled={readOnly}
          onChange={(v) => set("allowNegativeStock", v)}
        />
        {draft.allowNegativeStock ? (
          <Alert tone="amber" title="Negative stock is allowed">
            Reports may show negative quantities until goods are received.
          </Alert>
        ) : null}

        <ToggleRow
          label="Require scan codes / serials on Stock Out & Invoices"
          desc="For items with serial tracking enabled, block Stock Out, Supplier Returns and Tax Invoices unless exact serial numbers are selected."
          checked={inv.requireSerialsOnOut}
          disabled={readOnly}
          onChange={(v) => patchInv({ requireSerialsOnOut: v })}
        />

        <FormGrid>
          <Field
            label="Default unit for new items"
            error={errors.defaultUnit}
            hint="Pre-filled when creating a new product (matches Catalog lists → Units)"
          >
            {({ id, describedBy, invalid }) => (
              <>
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  list="ims-default-unit-options"
                  maxLength={20}
                  value={inv.defaultUnit}
                  placeholder="pcs"
                  onChange={(e) => patchInv({ defaultUnit: e.target.value })}
                />
                <datalist id="ims-default-unit-options">
                  {units.map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </>
            )}
          </Field>

          <Field
            label="Reorder fallback (× minimum)"
            error={errors.reorderFallbackFactor}
            hint="Suggested reorder target for items with no max stock or reorder qty: this many times the minimum (default 2). Used by Restock, reorder drafts and Ask AI."
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={1}
                max={20}
                step="0.25"
                value={draft.reorderFallbackFactor ?? 2}
                onChange={(e) => set("reorderFallbackFactor", Number(e.target.value))}
              />
            )}
          </Field>

          <Field
            label="Stock check auto-approve variance (₹)"
            error={errors.stockCheckAutoApproveMax}
            hint={
              inv.stockCheckAutoApproveMax > 0
                ? `Submitted counts with |variance| ≤ ${inr(inv.stockCheckAutoApproveMax)} auto-approve and post adjustments immediately`
                : "0 — every submitted stock check requires manual Approvals"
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
                value={inv.stockCheckAutoApproveMax}
                onChange={(e) => patchInv({ stockCheckAutoApproveMax: Number(e.target.value) })}
              />
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard
        title="Purchasing, payables & party defaults"
        desc="Approval limits for Purchase Orders and Supplier Bills, stale draft cleanup, goods-receipt billing, and party defaults."
      >
        <FormGrid>
          <Field
            label="PO approval limit (₹)"
            error={errors.poApprovalLimit}
            hint={draft.poApprovalLimit > 0 ? `POs of ${inr(draft.poApprovalLimit)} or more need an approver` : "0 — every submitted PO needs approval"}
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
                value={draft.poApprovalLimit}
                onChange={(e) => set("poApprovalLimit", Number(e.target.value))}
              />
            )}
          </Field>

          <Field
            label="Supplier bill approval limit (₹)"
            error={errors.billApprovalLimit}
            hint={
              pur.billApprovalLimit > 0
                ? `Manually recorded bills strictly below ${inr(pur.billApprovalLimit)} auto-approve on entry`
                : "0 — bills require Approvals unless created by an approver"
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
                value={pur.billApprovalLimit}
                onChange={(e) => patchPur({ billApprovalLimit: Number(e.target.value) })}
              />
            )}
          </Field>

          <Field
            label="Delete untouched PO drafts after (days)"
            error={errors.draftPoPurgeDays}
            hint={draft.draftPoPurgeDays > 0 ? `Drafts idle for ${draft.draftPoPurgeDays} days are removed` : "0 — keep drafts forever"}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                max={365}
                value={draft.draftPoPurgeDays}
                onChange={(e) => set("draftPoPurgeDays", Number(e.target.value))}
              />
            )}
          </Field>

          <Field label="Default payment terms (days)" error={errors.paymentTermsDays} hint="Used when a supplier or customer has no terms of its own">
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                max={365}
                value={draft.paymentTermsDays}
                onChange={(e) => set("paymentTermsDays", Number(e.target.value))}
              />
            )}
          </Field>

          <Field
            label="Default customer credit limit (₹)"
            error={errors.defaultCreditLimit}
            hint={pur.defaultCreditLimit > 0 ? `Pre-filled as ${inr(pur.defaultCreditLimit)} when adding a new customer` : "0 — leave blank for new customers"}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                step={5000}
                inputMode="decimal"
                value={pur.defaultCreditLimit}
                onChange={(e) => patchPur({ defaultCreditLimit: Number(e.target.value) })}
              />
            )}
          </Field>

          <Field label="Default PO terms & conditions" full hint="Printed at the foot of new purchase orders (and used as fallback if Sales terms are blank)">
            {({ id, describedBy }) => (
              <Textarea
                id={id}
                aria-describedby={describedBy}
                rows={4}
                maxLength={4000}
                value={draft.terms ?? ""}
                onChange={(e) => set("terms", e.target.value || null)}
              />
            )}
          </Field>
        </FormGrid>

        <ToggleRow
          label="Pre-check “Create supplier bill” on PO goods receipt"
          desc="Automatically selects creating a matching supplier bill in Accounts Payable when receiving items against a PO"
          checked={pur.poAutoCreateBill}
          disabled={readOnly}
          onChange={(v) => patchPur({ poAutoCreateBill: v })}
        />
      </SectionCard>
    </fieldset>
  );
}
