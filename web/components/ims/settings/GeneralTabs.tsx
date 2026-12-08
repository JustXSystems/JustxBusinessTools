"use client";

import { Field, FormGrid, Input, Select, Textarea } from "@/components/bos";
import type { ImsSettingsMeta } from "@/lib/ims/api";
import { bomPackFromBusinessType } from "@/lib/ims/bom-paper";
import {
  DOC_REQUIRED_FIELD_LABELS,
  DOC_REQUIRED_FIELD_SPEC,
  DOC_REQUIRED_TYPES,
  normalizeDocRequiredFields,
  type DocRequiredType,
} from "@/lib/ims/doc-required-fields";
import { DEFAULT_IMS_ENQUIRY_SETTINGS } from "@/lib/ims/enquiries";
import { commonCurrenciesFor } from "@/lib/ims/finance";
import { DEFAULT_IMS_QUOTE_SETTINGS } from "@/lib/ims/quotations";
import { GST_STATES, MONTHS, PREFIX_FIELDS, PREFIX_GROUPS, docNoSample, docSeriesCode, fiscalYearLabel, gstinPlace, quoteNoSample } from "@/lib/ims/settings";
import { useIms } from "../core";
import { CodeListInput, SectionCard, ToggleRow, type TabProps } from "./parts";

export const EXCISE_TYPES = new Set(["liquor_retail", "bar_pub"]);

export function BusinessTab({ draft, set, errors, readOnly, meta }: TabProps & { meta: ImsSettingsMeta }) {
  const { session } = useIms();
  const place = gstinPlace(draft.gstin);
  const exciseForced = EXCISE_TYPES.has(draft.businessType);

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      <SectionCard title="Business profile" desc="Printed on purchase orders, invoices and bills, and used to decide CGST + SGST versus IGST.">
        <FormGrid>
          <Field label="Business name" error={errors.businessName}>
            {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} value={draft.businessName} maxLength={200} onChange={(e) => set("businessName", e.target.value)} />}
          </Field>
          <Field label="Business type" hint={exciseForced ? "Excise tracking is always on for this type." : undefined}>
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={draft.businessType}
                onChange={(e) => {
                  const next = e.target.value;
                  set("businessType", next);
                  if (EXCISE_TYPES.has(next)) set("exciseEnabled", true);
                  // Suggest industry pack from business type when still on general default.
                  if (!draft.bomIndustryPack || draft.bomIndustryPack === "general") {
                    set("bomIndustryPack", bomPackFromBusinessType(next));
                  }
                }}
              >
                {meta.businessTypes.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="GSTIN" error={errors.gstin} hint={place ? `Registered in ${place.state} (${place.stateCode})` : "15 characters, e.g. 29ABCDE1234F1Z5"}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                className="ims-mono"
                value={draft.gstin ?? ""}
                maxLength={15}
                placeholder="Unregistered"
                onChange={(e) => {
                  const v = e.target.value.toUpperCase().replace(/\s/g, "");
                  set("gstin", v || null);
                  const p = gstinPlace(v);
                  if (p) {
                    set("state", p.state);
                    set("stateCode", p.stateCode);
                  }
                }}
              />
            )}
          </Field>
          <Field
            label="Document series code"
            error={errors.seriesCode}
            hint="Optional 2–8 letter/digit code for Multi-GSTIN branches with similar names (e.g. MUM01). Printed as the company segment on invoices and quotes."
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                className="ims-mono"
                value={draft.seriesCode ?? ""}
                maxLength={8}
                placeholder="Auto from business name"
                onChange={(e) => {
                  const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
                  set("seriesCode", v || null);
                }}
              />
            )}
          </Field>
          <Field label="State" hint={place ? "Taken from the GSTIN" : "Place of supply for intra/inter-state GST"}>
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={GST_STATES.find((s) => s.code === draft.stateCode)?.code ?? ""}
                disabled={Boolean(place)}
                onChange={(e) => {
                  const s = GST_STATES.find((x) => x.code === e.target.value);
                  set("state", s?.name ?? null);
                  set("stateCode", s?.code ?? null);
                }}
              >
                <option value="">Select state…</option>
                {GST_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Address" full>
            {({ id, describedBy }) => <Textarea id={id} aria-describedby={describedBy} rows={3} maxLength={500} value={draft.address ?? ""} onChange={(e) => set("address", e.target.value || null)} />}
          </Field>
          <Field label="Phone" error={errors.phone}>
            {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} type="tel" inputMode="tel" maxLength={40} value={draft.phone ?? ""} onChange={(e) => set("phone", e.target.value || null)} />}
          </Field>
          <Field label="Email" error={errors.email}>
            {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} type="email" maxLength={180} value={draft.email ?? ""} onChange={(e) => set("email", e.target.value || null)} />}
          </Field>
          <Field
            label="Base currency"
            error={errors.baseCurrency}
            hint="Invoices and bills in another currency lock an FX rate against this base. Each document also stores its base-currency total."
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                className="ims-mono"
                list="ims-base-currency-options"
                maxLength={3}
                placeholder="INR"
                value={draft.baseCurrency ?? "INR"}
                onChange={(e) => set("baseCurrency", e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
              />
            )}
          </Field>
          <datalist id="ims-base-currency-options">
            {commonCurrenciesFor(draft).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Field label="Common currencies" error={errors.commonCurrencies} hint="Suggested in the base-currency box and the invoice / bill currency pickers. Up to 12 three-letter codes, e.g. INR, USD, EUR.">
            {({ id, describedBy, invalid }) => (
              <CodeListInput id={id} describedBy={describedBy} invalid={invalid} readOnly={readOnly} values={draft.commonCurrencies ?? []} onChange={(v) => set("commonCurrencies", v)} placeholder="INR, USD, EUR, AED, GBP" />
            )}
          </Field>
          <Field label="UPI ID (VPA)" hint="Printed as a payment QR on issued tax invoices when a balance is due.">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="ims-mono"
                maxLength={80}
                placeholder="business@upi"
                value={draft.bankUpi ?? ""}
                onChange={(e) => set("bankUpi", e.target.value.trim() || null)}
              />
            )}
          </Field>
          <Field label="Bank account name">
            {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} maxLength={120} value={draft.bankAccountName ?? ""} onChange={(e) => set("bankAccountName", e.target.value || null)} />}
          </Field>
          <Field label="Account number">
            {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} className="ims-mono" maxLength={40} value={draft.bankAccountNo ?? ""} onChange={(e) => set("bankAccountNo", e.target.value || null)} />}
          </Field>
          <Field label="IFSC">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="ims-mono"
                maxLength={20}
                value={draft.bankIfsc ?? ""}
                onChange={(e) => set("bankIfsc", e.target.value.toUpperCase() || null)}
              />
            )}
          </Field>
          <Field label="Bank name">
            {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} maxLength={120} value={draft.bankName ?? ""} onChange={(e) => set("bankName", e.target.value || null)} />}
          </Field>
          <ToggleRow
            label="MSME registered"
            desc="Shows UDYAM / MSME declaration on tax invoice paper"
            checked={draft.msmeRegistered}
            onChange={(v) => set("msmeRegistered", v)}
          />
          <Field label="UDYAM registration no." hint={draft.msmeRegistered ? "Printed next to MSME declaration" : "Enable MSME registered to print"}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="ims-mono"
                maxLength={32}
                disabled={!draft.msmeRegistered}
                placeholder="UDYAM-XX-00-0000000"
                value={draft.msmeUdyam ?? ""}
                onChange={(e) => set("msmeUdyam", e.target.value.trim().toUpperCase() || null)}
              />
            )}
          </Field>
          <Field label="Financial year starts in" hint={`Current year: FY ${fiscalYearLabel(session.today, draft.fiscalYearStart)}`}>
            {({ id, describedBy }) => (
              <Select id={id} aria-describedby={describedBy} value={draft.fiscalYearStart} onChange={(e) => set("fiscalYearStart", Number(e.target.value))}>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard title="Excise" desc="Tracks bottle volumes and excise categories on items for liquor retail and bars.">
        <ToggleRow
          label="Enable excise tracking"
          desc={exciseForced ? "Required for liquor retail and bar / pub businesses." : "Adds volume (ml) and excise category to items and reports."}
          checked={draft.exciseEnabled || exciseForced}
          disabled={readOnly || exciseForced}
          onChange={(v) => set("exciseEnabled", v)}
        />
      </SectionCard>
    </fieldset>
  );
}

export function DocumentsTab({ draft, set, errors, readOnly }: TabProps) {
  const { session } = useIms();
  const today = session.today;
  const seriesForSamples = docSeriesCode(draft);
  const quoteCfg = { ...DEFAULT_IMS_QUOTE_SETTINGS, ...(draft.quoteSettings ?? {}) };
  const enquiryCfg = { ...DEFAULT_IMS_ENQUIRY_SETTINGS, ...(draft.enquirySettings ?? {}) };
  const patchQuote = (next: Partial<typeof quoteCfg>) => set("quoteSettings", { ...quoteCfg, ...next });
  const patchEnquiry = (next: Partial<typeof enquiryCfg>) => set("enquirySettings", { ...enquiryCfg, ...next });
  const requiredFields = normalizeDocRequiredFields(draft.docRequiredFields, Boolean(draft.bomRequireQuotationRef));
  const toggleRequiredField = (docType: DocRequiredType, field: string) => {
    const cur = requiredFields[docType] as readonly string[];
    const nextList = cur.includes(field) ? cur.filter((f) => f !== field) : [...cur, field];
    set(
      "docRequiredFields",
      normalizeDocRequiredFields({ ...requiredFields, [docType]: nextList }),
    );
  };

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      <SectionCard title="Document numbering" desc="Every numbered IMS module in one place. Standard format: CompanyCode-DOCTYPE-YYYY/MM-XXXX (sequence restarts each calendar month). Quotations also support V1 Category/For numbering.">
        <div className="ims-prefix-groups">
          <div>
            <h4 className="ims-prefix-group-title">Enquiries &amp; Quotations</h4>
            <div className="ims-prefix-grid">
              <div className="ims-prefix">
                <Field label="Enquiries" hint={errors.enquiryPrefix ? undefined : "Omnichannel customer leads & enquiries"} error={errors.enquiryPrefix}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      size="sm"
                      className="ims-mono"
                      maxLength={8}
                      placeholder="ENQ"
                      value={enquiryCfg.enquiryPrefix}
                      onChange={(e) => patchEnquiry({ enquiryPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
                    />
                  )}
                </Field>
                <div className="ims-prefix-sample" aria-live="polite">
                  Next: <b>{docNoSample(enquiryCfg.enquiryPrefix || "ENQ", today, seriesForSamples)}</b>
                </div>
              </div>
              <div className="ims-prefix">
                <Field
                  label="Quotations"
                  hint={errors.quotePrefix ? undefined : "Blank = auto company code (e.g. ZIG-QT)"}
                  error={errors.quotePrefix}
                >
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      size="sm"
                      className="ims-mono"
                      maxLength={8}
                      placeholder="Auto (e.g. QT)"
                      value={quoteCfg.quotePrefix}
                      onChange={(e) => patchQuote({ quotePrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
                    />
                  )}
                </Field>
                <div className="ims-prefix-sample" aria-live="polite">
                  Next: <b>{quoteNoSample(quoteCfg.quotePrefix, quoteCfg.numberingMode, today, seriesForSamples)}</b>
                </div>
              </div>
              <div className="ims-prefix">
                <Field label="Quotation numbering format" hint="Synced with Sales & Billing → Quotations">
                  {({ id, describedBy }) => (
                    <Select
                      id={id}
                      aria-describedby={describedBy}
                      size="sm"
                      value={quoteCfg.numberingMode}
                      onChange={(e) => patchQuote({ numberingMode: e.target.value as typeof quoteCfg.numberingMode })}
                    >
                      <option value="v1_category">V1 Category / For</option>
                      <option value="ims_fy">IMS Standard</option>
                    </Select>
                  )}
                </Field>
                <div className="ims-prefix-sample" aria-live="polite">
                  Mode: <b>{quoteCfg.numberingMode === "ims_fy" ? "Company-PREFIX-YYYY/MM-XXXX" : "PREFIX-CAT/ENG-YYYY/MM-XXXX"}</b>
                </div>
              </div>
            </div>
          </div>

          {PREFIX_GROUPS.map((group) => (
            <div key={group.id}>
              <h4 className="ims-prefix-group-title">{group.title}</h4>
              <div className="ims-prefix-grid">
                {PREFIX_FIELDS.filter((f) => f.group === group.id).map((f) => (
                  <div key={f.key} className="ims-prefix">
                    <Field label={f.label} hint={errors[f.key] ? undefined : f.hint} error={errors[f.key]}>
                      {({ id, describedBy, invalid }) => (
                        <Input
                          id={id}
                          aria-describedby={describedBy}
                          aria-invalid={invalid}
                          size="sm"
                          className="ims-mono"
                          maxLength={12}
                          value={draft[f.key]}
                          onChange={(e) => set(f.key, e.target.value.toUpperCase().replace(/\s/g, ""))}
                        />
                      )}
                    </Field>
                    <div className="ims-prefix-sample" aria-live="polite">
                      Next: <b>{docNoSample(draft[f.key], today, seriesForSamples)}</b>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard
        title="Required fields before finalising"
        desc="Drafts can always be saved incomplete. Selected fields below are enforced at each document’s final step (BOM confirm, DC approve, Return record, PO submit/send, Supplier Bill record/approve, Invoice issue, Sales Order confirm, Quotation submit/send/approve)."
      >
        {DOC_REQUIRED_TYPES.map((docType) => {
          const spec = DOC_REQUIRED_FIELD_SPEC[docType];
          const picked = requiredFields[docType] as readonly string[];
          return (
            <div key={docType} className="ims-bom-col-config" aria-label={`${spec.label} required fields`}>
              <div className="ims-bom-col-config-head">
                <div>
                  <div className="ims-bom-col-config-title">{spec.label}</div>
                  <div className="ims-bom-col-config-desc">Enforced on {spec.stage}</div>
                </div>
              </div>
              <div className="ims-bom-col-chips" role="group" aria-label={`${spec.label} required fields`}>
                {spec.fields.map((field) => {
                  const on = picked.includes(field);
                  return (
                    <button
                      key={field}
                      type="button"
                      className={`ims-bom-col-chip${on ? " is-on" : ""}`}
                      aria-pressed={on}
                      disabled={readOnly}
                      onClick={() => toggleRequiredField(docType, field)}
                    >
                      {DOC_REQUIRED_FIELD_LABELS[field] ?? field}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </SectionCard>

      <SectionCard title="Print & attachments" desc="Batch printing and file upload limits used across Sales, Bills and Audit. Invoice paper uses the Classic template with your Business Profile accent colour.">
        <FormGrid>
          <Field
            label="Invoice paper density"
            hint="Compact tightens padding for multi-page print packs. Accent colour comes from Business Profile → Brand."
          >
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                size="sm"
                value={draft.invoicePaperDensity === "compact" ? "compact" : "comfort"}
                onChange={(e) => set("invoicePaperDensity", e.target.value as "compact" | "comfort")}
              >
                <option value="comfort">Comfort (Classic)</option>
                <option value="compact">Compact (Classic)</option>
              </Select>
            )}
          </Field>
          <Field
            label="Print pack max"
            error={errors.printPackMax}
            hint={`Sales “Print pack” includes at most this many selected invoices (currently ${draft.printPackMax ?? 25})`}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={1}
                max={200}
                value={draft.printPackMax ?? 25}
                onChange={(e) => set("printPackMax", Number(e.target.value))}
              />
            )}
          </Field>
          <Field
            label="Attachment max size (MB)"
            error={errors.attachmentMaxBytes}
            hint="Invoice, bill and audit uploads. Larger files should be linked by URL instead."
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0.25}
                max={20}
                step={0.25}
                value={Number((((draft.attachmentMaxBytes ?? 2 * 1024 * 1024) / (1024 * 1024)) * 100).toFixed(0)) / 100}
                onChange={(e) => set("attachmentMaxBytes", Math.round(Number(e.target.value) * 1024 * 1024))}
              />
            )}
          </Field>
        </FormGrid>
      </SectionCard>
    </fieldset>
  );
}
