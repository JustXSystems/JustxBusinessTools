"use client";

import { useEffect, useMemo, useState } from "react";
import {
  companyCodeFromBusinessName,
  normalizeQuoteNumbering,
  previewStructuredQuoteNo,
  type QuoteNumberingSettings,
} from "@jbt/shared";
import "./quote-numbering-format.css";

type Props = {
  value: QuoteNumberingSettings | null | undefined;
  businessName: string;
  disabled?: boolean;
  onChange: (next: QuoteNumberingSettings) => void;
};

type FormatSegment = {
  key: string;
  label: string;
  value: string;
  editable?: "companyCode" | "productCode";
};

function monthStamp(date = new Date()) {
  return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatTitle(format: QuoteNumberingSettings["format"]) {
  return format === "structured" ? "Structured" : "Current";
}

function formatPattern(format: QuoteNumberingSettings["format"]) {
  return format === "structured"
    ? "COMPANY-PRODUCT-CLIENT-CATEGORY-YYYY/MM-0001"
    : "COMPANY-CATEGORY/FOR-YYYY/MM-0001";
}

export function QuoteNumberingFormatPanel({ value, businessName, disabled, onChange }: Props) {
  const numbering = useMemo(() => normalizeQuoteNumbering(value, businessName), [value, businessName]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(numbering);
  const [snapshot, setSnapshot] = useState(numbering);

  useEffect(() => {
    if (editing) return;
    setDraft((current) =>
      current.format === numbering.format &&
      current.companyCode === numbering.companyCode &&
      current.productCode === numbering.productCode
        ? current
        : numbering,
    );
  }, [editing, numbering]);

  const active = editing ? draft : numbering;
  const resolvedCompany = active.companyCode || companyCodeFromBusinessName(businessName);
  const productCode = active.productCode || "QT";
  const stamp = monthStamp();
  const preview =
    active.format === "structured"
      ? previewStructuredQuoteNo({
          settings: { format: "structured", companyCode: resolvedCompany, productCode },
          businessName,
          client: { code: "CLI" },
          categoryCode: "UPS",
          dateIso: new Date().toISOString().slice(0, 10),
          seq: 1,
        })
      : `${resolvedCompany}-UPS/RPR-${stamp}-0001`;

  const segments: FormatSegment[] =
    active.format === "structured"
      ? [
          { key: "company", label: "Company", value: resolvedCompany, editable: "companyCode" },
          { key: "product", label: "Product", value: productCode, editable: "productCode" },
          { key: "client", label: "Client", value: "CLI" },
          { key: "category", label: "Category", value: "UPS" },
          { key: "month", label: "Month", value: stamp },
          { key: "seq", label: "Seq", value: "0001" },
        ]
      : [
          { key: "company", label: "Company", value: resolvedCompany },
          { key: "type", label: "Category / For", value: "UPS/RPR" },
          { key: "month", label: "Month", value: stamp },
          { key: "seq", label: "Seq", value: "0001" },
        ];

  function beginEdit() {
    if (disabled) return;
    setSnapshot(numbering);
    setDraft(numbering);
    setEditing(true);
  }

  function cancelEdit() {
    setDraft(snapshot);
    onChange(snapshot);
    setEditing(false);
  }

  function finishEdit() {
    const next = normalizeQuoteNumbering(draft, businessName);
    onChange(next);
    setEditing(false);
  }

  function patch(partial: Partial<QuoteNumberingSettings>) {
    if (disabled) return;
    const next = normalizeQuoteNumbering({ ...draft, ...partial }, businessName);
    setDraft(next);
    onChange(next);
  }

  return (
    <div className={`qnf-panel${editing ? " is-editing" : ""}`}>
      <div className="qnf-hero">
        <div className="qnf-hero-copy">
          <span className="qnf-kicker">Active quotation format</span>
          <strong className="qnf-title">{formatTitle(active.format)}</strong>
          <span className="qnf-pattern mono">{formatPattern(active.format)}</span>
        </div>
        {disabled ? (
          <span className="qnf-lock">View only</span>
        ) : editing ? (
          <div className="qnf-hero-actions">
            <span className="qnf-mode is-live">Editing</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={cancelEdit}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={finishEdit}>
              Done
            </button>
          </div>
        ) : (
          <div className="qnf-hero-actions">
            <span className="qnf-mode">Viewing</span>
            <button type="button" className="btn btn-secondary btn-sm qnf-edit" onClick={beginEdit}>
              Edit
            </button>
          </div>
        )}
      </div>

      <div className="qnf-preview" aria-label={`Preview ${preview}`}>
        <div className="qnf-preview-rail">
          {segments.map((segment, index) => (
            <div key={segment.key} className="qnf-seg-wrap">
              {index > 0 ? <span className="qnf-seg-join" aria-hidden /> : null}
              <div className={`qnf-seg${editing && segment.editable ? " is-live" : ""}`}>
                <span className="qnf-seg-label">{segment.label}</span>
                {editing && segment.editable ? (
                  <input
                    className="qnf-seg-input mono"
                    aria-label={segment.editable === "companyCode" ? "Owner company code" : "Product / document code"}
                    value={segment.editable === "companyCode" ? draft.companyCode : draft.productCode}
                    maxLength={3}
                    placeholder={
                      segment.editable === "companyCode" ? companyCodeFromBusinessName(businessName) : "QT"
                    }
                    onChange={(e) =>
                      patch({
                        [segment.editable!]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3),
                      })
                    }
                  />
                ) : (
                  <span className="qnf-seg-value mono">{segment.value}</span>
                )}
              </div>
            </div>
          ))}
        </div>
        <p className="qnf-preview-line">
          Next sample <span className="mono">{preview}</span>
        </p>
      </div>

      {editing ? (
        <div className="qnf-editor" role="group" aria-label="Edit quotation format">
          <div className="qnf-choice-grid">
            {(
              [
                {
                  id: "legacy" as const,
                  name: "Current",
                  blurb: "Keeps the familiar company, category and For number.",
                  sample: `${companyCodeFromBusinessName(businessName)}-UPS/RPR-${stamp}-0001`,
                },
                {
                  id: "structured" as const,
                  name: "Structured",
                  blurb: "Adds product and client codes for a clearer document trail.",
                  sample: previewStructuredQuoteNo({
                    settings: {
                      format: "structured",
                      companyCode: draft.companyCode || companyCodeFromBusinessName(businessName),
                      productCode: draft.productCode || "QT",
                    },
                    businessName,
                    client: { code: "CLI" },
                    categoryCode: "UPS",
                    dateIso: new Date().toISOString().slice(0, 10),
                    seq: 1,
                  }),
                },
              ] as const
            ).map((choice) => {
              const selected = draft.format === choice.id;
              return (
                <button
                  key={choice.id}
                  type="button"
                  className={`qnf-choice${selected ? " is-selected" : ""}`}
                  aria-pressed={selected}
                  onClick={() => patch({ format: choice.id })}
                >
                  <span className="qnf-choice-name">{choice.name}</span>
                  <span className="qnf-choice-sample mono">{choice.sample}</span>
                  <span className="qnf-choice-blurb">{choice.blurb}</span>
                </button>
              );
            })}
          </div>

          {draft.format === "structured" ? (
            <div className="qnf-code-grid">
              <label className="field" htmlFor="quoteCompanyCode">
                <span className="label">Owner company code</span>
                <input
                  id="quoteCompanyCode"
                  value={draft.companyCode}
                  maxLength={3}
                  placeholder={companyCodeFromBusinessName(businessName)}
                  onChange={(e) =>
                    patch({ companyCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) })
                  }
                />
              </label>
              <label className="field" htmlFor="quoteProductCode">
                <span className="label">Product / document code</span>
                <input
                  id="quoteProductCode"
                  value={draft.productCode}
                  maxLength={3}
                  placeholder="QT"
                  onChange={(e) =>
                    patch({ productCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) })
                  }
                />
              </label>
            </div>
          ) : (
            <p className="section-note qnf-legacy-note">
              Current format uses the 3-character company code from this Business Profile name, then category,
              For, month and sequence.
            </p>
          )}
        </div>
      ) : null}

      <p className="section-note">
        New quotations use this format. Existing saved quotations keep their original numbers until you convert
        them in Composer to the active format. Save Business Profile to apply a format change.
      </p>
    </div>
  );
}
