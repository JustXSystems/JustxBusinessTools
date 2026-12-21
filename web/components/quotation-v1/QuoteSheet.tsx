"use client";

import type { CompanyProfileV1, QuotationV1 } from "@/lib/quotation-v1";
import {
  buybackLabelOf,
  fmtDate,
  gstNoteOf,
  hasCommonDiscount,
  money,
  normalizeQuotation,
  numToWordsIndian,
  printedQuoteTotals,
  showDiscountColumnsOf,
  showGstColumnsOf,
  showGstTotalsOf,
  typeLabel,
} from "@/lib/quotation-v1";
import { docVisibleCustomFields, type CustomFieldDef } from "@/lib/ims/custom-fields";
import { documentAccentCssVars } from "@/lib/document-accent";
import { resolveLetterheadLogo } from "@/lib/letterhead-logo";
import { publicAssetUrl } from "@/lib/base-path";
import type { CSSProperties } from "react";
import { QuoteSheetFooter } from "./QuoteSheetFooter";

type Props = {
  quote: QuotationV1;
  company: CompanyProfileV1;
  showBreakMarkers?: boolean;
  /** IMS custom-field defs; when provided, showOnDoc values print in the meta block. */
  customFieldDefs?: ReadonlyArray<CustomFieldDef>;
};

export function QuoteSheet({ quote: raw, company: c, showBreakMarkers, customFieldDefs }: Props) {
  const q = normalizeQuotation(raw);
  const t = printedQuoteTotals(q, c);
  const showGstCols = showGstColumnsOf(q);
  const showGstTotals = showGstTotalsOf(q);
  const showDiscCols = showDiscountColumnsOf(q);
  const preDocBase = t.taxable + t.documentDiscountAmount;
  const hideDiscScale =
    !showDiscCols && preDocBase > 0 && t.documentDiscountAmount > 0
      ? Math.max(0, t.taxable / preDocBase)
      : 1;
  const printedSubtotal = showDiscCols ? t.subtotal : t.taxable;
  const printedDiscount = t.discountTotal;
  const letterhead = resolveLetterheadLogo({
    logo: c.logo,
    logoLarge: c.logoLarge,
    letterheadLogoMode: c.letterheadLogoMode,
  });
  const docCustom = docVisibleCustomFields(customFieldDefs ?? [], q.customFields);
  const gstNoteLines = showGstTotals
    ? gstNoteOf(q)
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
  const accentStyle = {
    ...documentAccentCssVars(c.documentAccentColor),
    ...(c.documentFontFamily ? { ["--q-font-family" as string]: c.documentFontFamily } : null),
    ...(c.documentFontSize ? { ["--q-font-size" as string]: `${c.documentFontSize}px` } : null),
    ...(c.documentFontWeight ? { ["--q-font-weight" as string]: String(c.documentFontWeight) } : null),
  } as CSSProperties;
  const hasBank =
    Boolean(c.bankName?.trim()) ||
    Boolean(c.bankAccount?.trim()) ||
    Boolean(c.bankIfsc?.trim()) ||
    Boolean(c.bankUpi?.trim());
  return (
    <div
      id="quote-sheet"
      className="qgv1-sheet"
      data-show-breaks={showBreakMarkers ? "1" : "0"}
      data-text-tone={c.documentTextTone === "dark" ? "dark" : "standard"}
      style={accentStyle}
    >
      {q.status === "approved" ? (
        <div className="qgv1-stamp">
          APPROVED
          <small>
            {q.approvedBy ? `${q.approvedBy} · ` : ""}
            {q.approvedAt
              ? new Date(q.approvedAt).toLocaleString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: true,
                })
              : fmtDate(q.date)}
          </small>
        </div>
      ) : null}
      {q.status === "rejected" ? (
        <div className="qgv1-stamp rejected">
          REJECTED
          <small>
            {q.rejectedBy ? `${q.rejectedBy} · ` : ""}
            {q.rejectedAt
              ? new Date(q.rejectedAt).toLocaleString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: true,
                })
              : fmtDate(q.date)}
          </small>
        </div>
      ) : null}

      <div className="qgv1-qs-head">
        <div className="qgv1-qs-brand">
          {letterhead.imageUrl ? (
            <img
              className={letterhead.isWordmark ? "qgv1-qs-logo is-wordmark" : "qgv1-qs-logo"}
              src={publicAssetUrl(letterhead.imageUrl)}
              alt=""
            />
          ) : null}
          {letterhead.showName ? <div className="name">{c.name}</div> : null}
          {c.tagline ? <div className="tagline">{c.tagline}</div> : null}
          <div className="line">
            {(c.address || "").split("\n").map((l, i) => (
              <span key={i}>
                {l}
                <br />
              </span>
            ))}
            {c.phone ? (
              <>
                Mobile: {c.phone}
                <br />
              </>
            ) : null}
            {(q.sellerGstin || c.gstin) ? (
              <>
                GSTIN: <b>{q.sellerGstin || c.gstin}</b>
              </>
            ) : null}
            {q.seriesCode ? (
              <>
                <br />
                Series: <b>{q.seriesCode}</b>
              </>
            ) : null}
          </div>
        </div>
        <div className="qgv1-qs-meta">
          <div className="title">QUOTATION</div>
          <div>
            <b>{typeLabel(q)}</b>
          </div>
          <div>Date: {fmtDate(q.date)}</div>
          <div>Valid Till: {fmtDate(q.validTill)}</div>
          {q.followUpDate ? <div>Follow-up: {fmtDate(q.followUpDate)}</div> : null}
          <div>
            Q No: <b className="mono">{q.quoteNo || "(unsaved)"}</b>
          </div>
          <div>Prepared by : {q.preparedBy || "_______________"}</div>
          {docCustom.map((cf) => (
            <div key={cf.key}>
              {cf.label}: <b>{cf.value}</b>
            </div>
          ))}
        </div>
      </div>

      <div className="qgv1-qs-parties">
        <div className="qgv1-qs-party">
          <h4>Customer Details</h4>
          <div className="nm">{q.customer.name || "—"}</div>
          <div className="ln">
            {q.customer.company ? (
              <>
                {q.customer.company}
                <br />
              </>
            ) : null}
            {q.customer.code ? (
              <>
                Code: {q.customer.code}
                <br />
              </>
            ) : null}
            {q.customer.address}
            <br />
            {[q.customer.city, q.customer.state, q.customer.country]
              .filter((x) => String(x ?? "").trim())
              .join(", ") ||
              (q.customer.state ? `State: ${q.customer.state}` : null)}
            {q.customer.gstin ? (
              <>
                <br />
                GSTIN: {q.customer.gstin}
              </>
            ) : null}
          </div>
        </div>
        <div className="qgv1-qs-party">
          <h4>Customer Contact</h4>
          <div className="ln">
            Phone: {q.customer.phone || "—"}
            <br />
            Email: {q.customer.email || "—"}
            {showGstTotals ? (
              <>
                <br />
                Tax treatment: {t.interState ? "Inter-state (IGST)" : "Intra-state (CGST+SGST)"}
              </>
            ) : null}
          </div>
        </div>
      </div>

      <table className="qgv1-qs-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Description</th>
            <th>Qty</th>
            <th>Unit Price</th>
            {showDiscCols ? <th>Disc %</th> : null}
            {showGstCols ? <th>GST%</th> : null}
            <th>Base Total</th>
            {showGstCols ? <th>GST Amount</th> : null}
            <th>Total Amount</th>
          </tr>
        </thead>
        <tbody>
          {q.items.map((it, i) => {
            const rate = Number(it.rate) || 0;
            const discPct = hasCommonDiscount(q)
              ? 0
              : Math.min(100, Math.max(0, Number(it.discount) || 0));
            const gross = (Number(it.qty) || 0) * rate;
            const buyback = gross < 0;
            const lineDisc = buyback ? 0 : gross * (discPct / 100);
            const afterLine = gross - lineDisc;
            const lineScale = buyback ? 1 : hideDiscScale;
            const base = afterLine * lineScale;
            const gstAmt = buyback ? 0 : (base * (Number(it.gst) || 0)) / 100;
            const printedRate = showDiscCols || buyback ? rate : rate * (1 - discPct / 100) * hideDiscScale;
            return (
              <tr key={it.id}>
                <td>{i + 1}</td>
                <td>{it.desc}</td>
                <td>{it.qty}</td>
                <td>₹{money(printedRate)}</td>
                {showDiscCols ? <td>{discPct}%</td> : null}
                {showGstCols ? <td>{it.gst}%</td> : null}
                <td>₹{money(base)}</td>
                {showGstCols ? <td>₹{money(gstAmt)}</td> : null}
                <td>₹{money(showGstCols ? base + gstAmt : base)}</td>
              </tr>
            );
          })}
          {Number(q.extraCharge.amount) ? (
            <tr>
              <td>{q.items.length + 1}</td>
              <td>{q.extraCharge.label}</td>
              <td>1</td>
              <td>₹{money(t.exBase * hideDiscScale)}</td>
              {showDiscCols ? <td>0%</td> : null}
              {showGstCols ? <td>{q.extraCharge.gst}%</td> : null}
              <td>₹{money(t.exBase * hideDiscScale)}</td>
              {showGstCols ? <td>₹{money(t.exGstAmt * hideDiscScale)}</td> : null}
              <td>
                ₹{money(
                  showGstCols
                    ? t.exBase * hideDiscScale + t.exGstAmt * hideDiscScale
                    : t.exBase * hideDiscScale,
                )}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      <div className="qgv1-qs-totals-wrap">
        {gstNoteLines.length ? (
          <div className="qgv1-qs-gst-note">
            <ul>
              {gstNoteLines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="qgv1-qs-gst-note is-empty" aria-hidden="true" />
        )}
        <table className="qgv1-qs-totals">
          <tbody>
            <tr>
              <td>Subtotal</td>
              <td className="amt">₹{money(printedSubtotal)}</td>
            </tr>
            {showDiscCols && printedDiscount > 0 ? (
              <tr>
                <td>
                  Discount
                  {q.documentDiscount?.mode === "percent" && t.documentDiscountAmount > 0
                    ? ` (${Number(q.documentDiscount.value) || 0}%)`
                    : ""}
                </td>
                <td className="amt">−₹{money(printedDiscount)}</td>
              </tr>
            ) : null}
            <tr>
              <td>{showGstTotals ? "Taxable Value" : "Total"}</td>
              <td className="amt">₹{money(t.taxable)}</td>
            </tr>
            {showGstTotals ? (
              <>
                {showGstCols ? (
                  <tr>
                    <td>Subtotal GST</td>
                    <td className="amt">₹{money(t.subtotalGst)}</td>
                  </tr>
                ) : null}
                {t.interState ? (
                  <tr>
                    <td>IGST ({t.igstRate.toFixed(2)}%)</td>
                    <td className="amt">₹{money(t.igst)}</td>
                  </tr>
                ) : (
                  <>
                    <tr>
                      <td>CGST ({t.cgstRate.toFixed(2)}%)</td>
                      <td className="amt">₹{money(t.cgst)}</td>
                    </tr>
                    <tr>
                      <td>SGST ({t.sgstRate.toFixed(2)}%)</td>
                      <td className="amt">₹{money(t.sgst)}</td>
                    </tr>
                  </>
                )}
                <tr>
                  <td>Total GST</td>
                  <td className="amt">₹{money(t.totalGst)}</td>
                </tr>
              </>
            ) : null}
            {t.oldBuybackLess ? (
              <tr>
                <td>{buybackLabelOf(q)}</td>
                <td className="amt">₹{money(t.oldBuybackLess)}</td>
              </tr>
            ) : null}
            <tr>
              <td>Round Off</td>
              <td className="amt">₹{money(t.roundOff)}</td>
            </tr>
            <tr className="grand">
              <td>Grand Total</td>
              <td className="amt">₹{money(t.grand)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="qgv1-qs-words">Amount in words: {numToWordsIndian(t.grand)}</div>
      <div className="qgv1-sun-rule" />
      <div className="qgv1-qs-notes">
        <b>Terms &amp; Conditions</b>
        <br />
        {q.notes.split("\n").map((l, i) => (
          <span key={i}>
            {l}
            <br />
          </span>
        ))}
      </div>
      {hasBank ? (
        <div className="qgv1-qs-bank-details">
          <b>Bank details</b>
          <div className="ln">
            {c.bankName ? (
              <>
                Bank: {c.bankName}
                {c.bankBranch ? ` (${c.bankBranch})` : ""}
                <br />
              </>
            ) : null}
            {c.bankAccount ? (
              <>
                A/C: {c.bankAccount}
                <br />
              </>
            ) : null}
            {c.bankIfsc ? (
              <>
                IFSC: {c.bankIfsc}
                <br />
              </>
            ) : null}
            {c.bankUpi ? <>UPI: {c.bankUpi}</> : null}
          </div>
        </div>
      ) : null}
      {c.authorizedSignatureUrl ? (
        <div className="qgv1-qs-signature">
          <img src={publicAssetUrl(c.authorizedSignatureUrl)} alt="Authorized signature" />
          <div className="ln">Authorized signatory</div>
        </div>
      ) : null}
      <QuoteSheetFooter
        company={c}
        date={q.date}
        sender={{ name: q.preparedBy, phone: q.preparedByPhone, email: q.preparedByEmail }}
      />
      <div className="qgv1-qs-foot">
        {c.name} · {c.website} · This is a system-generated quotation.
      </div>
    </div>
  );
}
