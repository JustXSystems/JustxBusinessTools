"use client";

import { Button, Field, FormGrid, Input, Select, Textarea } from "@/components/bos";
import type {
  BomIndustryPackId,
  BomPaperDensity,
  BomPaperTemplateId,
  BomPaperTone,
  BomScheduleColumnId,
} from "@/lib/ims/api";
import {
  BOM_COLUMN_LABEL,
  BOM_CONFIGURABLE_COLUMNS,
  BOM_INDUSTRY_PACK_META,
  BOM_PAPER_DENSITIES,
  BOM_PAPER_PURPOSE_META,
  BOM_PAPER_TONES,
  BOM_REQUIRED_COLUMNS,
  bomIndustryPackMeta,
  bomPaperPurposeMeta,
  normalizeBomIndustryPack,
  normalizeBomPaperDensity,
  normalizeBomPaperPurpose,
  normalizeBomPaperTone,
  normalizeBomScheduleColumns,
  sampleBomPaperModel,
  scheduleColumnsFor,
  withCommercialSample,
  type BomScheduleColumn,
} from "@/lib/ims/bom-paper";
import {
  BOM_QUOTATION_STATUSES,
  BOM_QUOTATION_STATUS_LABEL,
  normalizeBomQuotationStatuses,
} from "@/lib/ims/bom-quotation-status";
import { gstRatesFor } from "@/lib/ims/format";
import { hydrateModuleConfigs, type BomConvertMode, type ImsBomConfig } from "@/lib/ims/module-configs";
import "../bom/bom.css";
import { BomPaper } from "../bom/BomPaper";
import { useIms } from "../core";
import { SectionCard, ToggleRow, type TabProps } from "./parts";

export function BomSettingsTab({ draft, set, errors, readOnly }: TabProps) {
  const { session } = useIms();
  const mc = hydrateModuleConfigs(draft.moduleConfigs);
  const bomCfg = mc.bom;
  const patchBom = (next: Partial<ImsBomConfig>) =>
    set("moduleConfigs", { ...mc, bom: { ...bomCfg, ...next } });

  const purpose = normalizeBomPaperPurpose(draft.bomPaperTemplate);
  const pack = normalizeBomIndustryPack(draft.bomIndustryPack);
  const tone = normalizeBomPaperTone(draft.bomPaperTone);
  const density = normalizeBomPaperDensity(draft.bomPaperDensity);
  const hideMargin = Boolean(draft.bomHideMargin);
  const selectedQuoteStatuses = normalizeBomQuotationStatuses(draft.bomQuotationStatuses);
  const purposeMeta = bomPaperPurposeMeta(purpose);
  const packMeta = bomIndustryPackMeta(pack);
  const packDefaultCols = scheduleColumnsFor(purpose, pack);
  const selectedCols = normalizeBomScheduleColumns(
    draft.bomScheduleColumns?.length ? draft.bomScheduleColumns : packDefaultCols,
    packDefaultCols,
  );
  const usingPackDefaults = !draft.bomScheduleColumns?.length;
  const toggleColumn = (col: BomScheduleColumn) => {
    if ((BOM_REQUIRED_COLUMNS as readonly string[]).includes(col)) return;
    const next = new Set(selectedCols);
    if (next.has(col)) next.delete(col);
    else next.add(col);
    set("bomScheduleColumns", normalizeBomScheduleColumns([...next], packDefaultCols) as BomScheduleColumnId[]);
  };
  const sample = sampleBomPaperModel(draft.businessName || session.brand?.name || "Your business", pack);
  const previewModel = {
    ...withCommercialSample(sample),
    template: purpose,
    industryPack: pack,
    tone,
    density,
    hideMargin,
    customerState: sample.customerState || draft.state || null,
    scheduleColumns: selectedCols,
  };

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      <SectionCard
        title="BOM commercial defaults"
        desc="Default margin, tax, validity, invoice conversion mode, and proposal terms applied to new standalone BOMs (package templates still override margin & tax)."
      >
        <FormGrid>
          <Field label="Default margin %" error={errors.bomDefaultMarginPct} hint="Applied to new BOMs without a package template (0–100)">
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={bomCfg.defaultMarginPct}
                onChange={(e) => patchBom({ defaultMarginPct: Number(e.target.value) })}
              />
            )}
          </Field>

          <Field label="Default BOM tax %" hint="Blank inherits the business default GST rate">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={bomCfg.defaultTaxPct == null ? "" : String(bomCfg.defaultTaxPct)}
                onChange={(e) => patchBom({ defaultTaxPct: e.target.value === "" ? null : Number(e.target.value) })}
              >
                <option value="">Inherit business default ({draft.defaultGstRate}%)</option>
                {gstRatesFor(draft, bomCfg.defaultTaxPct == null ? [] : [bomCfg.defaultTaxPct]).map((r) => (
                  <option key={r} value={String(r)}>
                    {r}%
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label="Default validity (days)" error={errors.bomDefaultValidityDays} hint="Auto-fills Valid Until on new BOMs (0 = leave blank)">
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                max={365}
                value={bomCfg.defaultValidityDays}
                onChange={(e) => patchBom({ defaultValidityDays: Math.max(0, Math.min(365, Math.trunc(Number(e.target.value) || 0))) })}
              />
            )}
          </Field>

          <Field label="Default invoice conversion mode" hint="Pre-selected when converting a confirmed BOM to a Sales Invoice">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={bomCfg.defaultConvertMode}
                onChange={(e) => patchBom({ defaultConvertMode: e.target.value as BomConvertMode })}
              >
                <option value="lump_sum">Lump sum (single turnkey line)</option>
                <option value="explode_lines">Explode lines (itemised schedule)</option>
              </Select>
            )}
          </Field>

          <Field label="Default payment terms" full>
            {({ id }) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={1000}
                value={bomCfg.defaultPaymentTerms}
                placeholder="e.g. 50% advance on order, 40% on delivery, 10% on commissioning"
                onChange={(e) => patchBom({ defaultPaymentTerms: e.target.value })}
              />
            )}
          </Field>

          <Field label="Default delivery terms" full>
            {({ id }) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={1000}
                value={bomCfg.defaultDeliveryTerms}
                placeholder="e.g. 2–3 weeks from PO & advance receipt"
                onChange={(e) => patchBom({ defaultDeliveryTerms: e.target.value })}
              />
            )}
          </Field>

          <Field label="Default warranty terms" full>
            {({ id }) => (
              <Textarea
                id={id}
                rows={2}
                maxLength={1000}
                value={bomCfg.defaultWarrantyTerms}
                placeholder="e.g. 12 months standard manufacturer warranty"
                onChange={(e) => patchBom({ defaultWarrantyTerms: e.target.value })}
              />
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard
        title="BOM document purpose & governance"
        desc="Five document jobs for preview and print/PDF — pick purpose, industry pack, and tone. Legacy skins migrate automatically."
      >
        <div className="ims-bom-tpl-mini-grid" role="radiogroup" aria-label="BOM document purpose">
          {BOM_PAPER_PURPOSE_META.map((t) => {
            const selected = purpose === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={selected}
                title={`${t.label} — ${t.tagline}`}
                className={`ims-bom-tpl-mini${selected ? " is-selected" : ""}`}
                disabled={readOnly}
                onClick={() => set("bomPaperTemplate", t.id as BomPaperTemplateId)}
              >
                <span className={`ims-bom-tpl-swatch ims-bom-tpl-swatch--${t.id}`} aria-hidden>
                  <span className="ims-bom-tpl-swatch-rail" />
                  <span className="ims-bom-tpl-swatch-block is-a" />
                  <span className="ims-bom-tpl-swatch-block is-b" />
                  <span className="ims-bom-tpl-swatch-lines" />
                </span>
                <span className="ims-bom-tpl-mini-label">{t.short}</span>
              </button>
            );
          })}
        </div>

        <div className="ims-bom-tpl-inspect" aria-live="polite">
          <div className="ims-bom-tpl-inspect-main">
            <div className="ims-bom-tpl-inspect-title">
              <strong>{purposeMeta.label}</strong>
              <span className="ims-bom-tpl-era">{packMeta.short}</span>
            </div>
            <p>{purposeMeta.tagline}</p>
            <div className="ims-bom-tpl-audience">{purposeMeta.audience}</div>
          </div>
          <ul className="ims-bom-tpl-inspect-feats">
            {purposeMeta.features.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>

        <FormGrid>
          <Field label="Industry pack" hint={packMeta.tagline}>
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={pack}
                onChange={(e) => {
                  set("bomIndustryPack", e.target.value as BomIndustryPackId);
                  set("bomScheduleColumns", null);
                }}
              >
                {BOM_INDUSTRY_PACK_META.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Tone" hint="Visual voice of the paper">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={tone}
                onChange={(e) => set("bomPaperTone", e.target.value as BomPaperTone)}
              >
                {BOM_PAPER_TONES.map((t) => (
                  <option key={t} value={t}>
                    {t[0]!.toUpperCase() + t.slice(1)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Density" hint="Table padding for print">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={density}
                onChange={(e) => set("bomPaperDensity", e.target.value as BomPaperDensity)}
              >
                {BOM_PAPER_DENSITIES.map((d) => (
                  <option key={d} value={d}>
                    {d[0]!.toUpperCase() + d.slice(1)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </FormGrid>

        <ToggleRow
          label="Hide margin on customer PDF"
          desc="Fold margin into supply total — internal cost stays in the builder"
          checked={hideMargin}
          onChange={(v) => set("bomHideMargin", v)}
          disabled={readOnly}
        />

        <ToggleRow
          label="Confirm needs Approvals"
          desc="Only owners and roles with Approvals can confirm a BOM — staff can still draft and edit"
          checked={Boolean(draft.bomConfirmNeedsApproval)}
          onChange={(v) => set("bomConfirmNeedsApproval", v)}
          disabled={readOnly}
        />

        <div className="ims-bom-col-config" aria-label="Quotation statuses for BOM">
          <div className="ims-bom-col-config-head">
            <div>
              <div className="ims-bom-col-config-title">Quotation statuses for BOM</div>
              <div className="ims-bom-col-config-desc">
                Quotes in the selected statuses are suggested when you link a BOM to a quotation. At least one stays selected.
              </div>
            </div>
          </div>
          <div className="ims-bom-col-chips" role="group" aria-label="Quotation statuses">
            {BOM_QUOTATION_STATUSES.map((status) => {
              const on = selectedQuoteStatuses.includes(status);
              const locked = on && selectedQuoteStatuses.length === 1;
              return (
                <button
                  key={status}
                  type="button"
                  className={`ims-bom-col-chip${on ? " is-on" : ""}${locked ? " is-locked" : ""}`}
                  aria-pressed={on}
                  disabled={readOnly || locked}
                  title={locked ? "At least one status must stay selected" : BOM_QUOTATION_STATUS_LABEL[status]}
                  onClick={() => {
                    const next = on ? selectedQuoteStatuses.filter((s) => s !== status) : [...selectedQuoteStatuses, status];
                    set("bomQuotationStatuses", normalizeBomQuotationStatuses(next));
                  }}
                >
                  {BOM_QUOTATION_STATUS_LABEL[status]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ims-bom-col-config" aria-label="Schedule columns">
          <div className="ims-bom-col-config-head">
            <div>
              <div className="ims-bom-col-config-title">Schedule columns</div>
              <div className="ims-bom-col-config-desc">
                Choose which columns appear on preview and PDF. Item and Qty stay on. Field purpose hides rate/amount automatically.
              </div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={readOnly || usingPackDefaults}
              onClick={() => set("bomScheduleColumns", null)}
            >
              Reset to pack
            </Button>
          </div>
          <div className="ims-bom-col-chips" role="group">
            {BOM_CONFIGURABLE_COLUMNS.map((col) => {
              const on = selectedCols.includes(col);
              const locked = (BOM_REQUIRED_COLUMNS as readonly string[]).includes(col);
              return (
                <button
                  key={col}
                  type="button"
                  className={`ims-bom-col-chip${on ? " is-on" : ""}${locked ? " is-locked" : ""}`}
                  aria-pressed={on}
                  disabled={readOnly || locked}
                  title={locked ? "Required on every schedule" : BOM_COLUMN_LABEL[col]}
                  onClick={() => toggleColumn(col)}
                >
                  {BOM_COLUMN_LABEL[col]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ims-bom-tpl-preview" aria-label="BOM template preview">
          <div className="ims-bom-tpl-preview-label">
            Live preview · {purposeMeta.label} · {packMeta.label}
          </div>
          <div className="ims-bom-tpl-preview-frame">
            <BomPaper model={previewModel} />
          </div>
        </div>
      </SectionCard>
    </fieldset>
  );
}
