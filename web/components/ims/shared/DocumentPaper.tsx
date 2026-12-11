"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { publicAssetUrl } from "@/lib/base-path";
import { resolveLetterheadLogo } from "@/lib/letterhead-logo";
import { moneyFmt, qtyText, rupeesInWords, type ImsLine, type ImsTotals } from "@/lib/ims/format";

export type PaperParty = {
  label: string;
  name: string;
  gstin?: string | null;
  address?: string | null;
  state?: string | null;
  phone?: string | null;
  email?: string | null;
  /** Customer/tenant logo (business profile). Shown like Quotation sheets. */
  logoUrl?: string | null;
  logoLargeUrl?: string | null;
  letterheadLogoMode?: "mark" | "large";
};

/**
 * Company mark + name for printable papers (matches Quotation `qgv1-qs-logo` placement).
 */
export function PaperBrandHead({
  name,
  logoUrl,
  logoLargeUrl,
  letterheadLogoMode,
  detail,
}: {
  name: string;
  logoUrl?: string | null;
  logoLargeUrl?: string | null;
  letterheadLogoMode?: "mark" | "large";
  detail?: string | null;
}) {
  const letterhead = resolveLetterheadLogo({
    logo: logoUrl,
    logoLarge: logoLargeUrl,
    letterheadLogoMode,
  });
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => {
    setFailedSrc(null);
  }, [letterhead.imageUrl]);
  const raw = letterhead.imageUrl?.trim() || "";
  const src = raw && raw !== failedSrc ? publicAssetUrl(raw) : "";
  return (
    <div>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- tenant logo from /api/files or data URL
        <img
          className={letterhead.isWordmark ? "ims-paper-logo is-wordmark" : "ims-paper-logo"}
          src={src}
          alt=""
          onError={() => setFailedSrc(raw)}
        />
      ) : null}
      {letterhead.showName || !src ? (
        <div className="bos-inv-paper-brand">{name || "Your business"}</div>
      ) : null}
      {detail ? <div className="ims-paper-seller">{detail}</div> : null}
    </div>
  );
}

/** Collapse multi-line / noisy address text to one printable phrase. */
export function flattenPaperAddress(address?: string | null): string {
  return String(address ?? "")
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(", ");
}

export function sellerDetail(p: Pick<PaperParty, "address" | "state" | "gstin" | "phone" | "email">): string {
  const addr = flattenPaperAddress(p.address);
  return [addr || null, p.state, p.gstin ? `GSTIN ${p.gstin}` : null, p.phone, p.email].filter(Boolean).join("\n");
}

/** Single-line seller contact for compact BOM / proposal headers. */
export function sellerDetailInline(p: Pick<PaperParty, "address" | "state" | "gstin" | "phone" | "email">): string {
  const addr = flattenPaperAddress(p.address);
  return [addr || null, p.state, p.gstin ? `GSTIN ${p.gstin}` : null, p.phone, p.email].filter(Boolean).join(" · ");
}

/**
 * Compact seller block for BOM paper — max two lines:
 * 1) address · state  2) GSTIN · phone · email
 */
export function sellerDetailCompact(p: Pick<PaperParty, "address" | "state" | "gstin" | "phone" | "email">): string {
  const addr = flattenPaperAddress(p.address);
  const line1 = [addr || null, p.state?.trim() || null].filter(Boolean).join(", ");
  const line2 = [p.gstin ? `GSTIN ${p.gstin}` : null, p.phone, p.email].filter(Boolean).join(" · ");
  return [line1 || null, line2 || null].filter(Boolean).join("\n");
}

/**
 * Printable GST document (purchase order, tax invoice, bill, credit note) on the kit's
 * `.bos-inv-paper`, so `usePrint()` prints exactly this sheet.
 */
export function DocumentPaper({
  title,
  seller,
  party,
  shipTo,
  meta,
  totals,
  intraState,
  notes,
  terms,
  stamp,
  footer,
  showReceived,
  /** Own-company logo when `seller` is a counterparty (e.g. purchase bills). */
  brandLogoUrl,
  brandLogoLargeUrl,
  brandLetterheadLogoMode,
  /** Document currency; non-INR amounts print with their ISO code. */
  currencyCode,
  /** Business Profile accent for the Classic template header bar. */
  accent,
  /** Print density — compact tightens padding for multi-page packs. */
  density,
}: {
  title: string;
  seller: PaperParty;
  party: PaperParty;
  shipTo?: PaperParty | null;
  meta: ReadonlyArray<{ label: string; value: ReactNode }>;
  totals: ImsTotals;
  intraState: boolean;
  notes?: string | null;
  terms?: string | null;
  stamp?: { text: string; color: string } | null;
  footer?: ReactNode;
  showReceived?: boolean;
  brandLogoUrl?: string | null;
  brandLogoLargeUrl?: string | null;
  brandLetterheadLogoMode?: "mark" | "large";
  currencyCode?: string | null;
  accent?: string | null;
  density?: "compact" | "comfort" | null;
}) {
  const money = (n: number) => moneyFmt(n, currencyCode);
  const inrDoc = !currencyCode || currencyCode.trim().toUpperCase() === "INR";
  const lines: ImsLine[] = totals.lines;
  const logoUrl = brandLogoUrl ?? seller.logoUrl ?? null;
  const logoLargeUrl = brandLogoLargeUrl ?? seller.logoLargeUrl ?? null;
  const letterheadLogoMode = brandLetterheadLogoMode ?? seller.letterheadLogoMode;
  const accentColor = accent?.trim() || null;
  const densityClass = density === "compact" ? " bos-inv-paper--compact" : "";
  const block = (p: PaperParty) => (
    <div>
      <div className="bos-inv-paper-label">{p.label}</div>
      <div className="bos-inv-paper-value">{p.name || "—"}</div>
      <div className="ims-paper-sub">{sellerDetail(p)}</div>
    </div>
  );
  return (
    <article
      className={`bos-inv-paper${densityClass}`}
      aria-label={title}
      style={
        {
          position: "static",
          ...(accentColor ? { ["--bos-inv-accent" as string]: accentColor } : null),
        } as CSSProperties
      }
      data-template="classic"
    >
      <div className="bos-inv-paper-accent" aria-hidden="true" />
      <div className="bos-inv-paper-top">
        <PaperBrandHead
          name={seller.name}
          logoUrl={logoUrl}
          logoLargeUrl={logoLargeUrl}
          letterheadLogoMode={letterheadLogoMode}
          detail={sellerDetail(seller)}
        />
        <div style={{ textAlign: "right" }}>
          <div className="bos-inv-paper-title">{title}</div>
          {stamp ? (
            <span className="ims-paper-stamp" style={{ color: stamp.color }}>
              {stamp.text}
            </span>
          ) : null}
        </div>
      </div>

      <div className="ims-paper-meta">
        {meta.map((m) => (
          <div key={m.label}>
            <b>{m.label}</b>
            {m.value}
          </div>
        ))}
      </div>

      <div className="bos-inv-paper-meta">
        {block(party)}
        {shipTo ? block(shipTo) : <div />}
      </div>

      <table className="bos-inv-paper-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Item</th>
            <th>HSN</th>
            <th>Qty</th>
            {showReceived ? <th>Recd.</th> : null}
            <th>Rate</th>
            <th>Disc</th>
            <th>GST</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.length ? (
            lines.map((l, i) => (
              <tr key={`${l.itemId ?? l.name}-${i}`}>
                <td>{i + 1}</td>
                <td style={{ whiteSpace: "normal" }}>
                  {l.name}
                  {l.sku ? <small>{l.sku}</small> : null}
                  {l.serials?.length ? (
                    <small style={{ display: "block", fontFamily: "var(--bos-mono, monospace)", fontSize: 11 }}>
                      S/N: {l.serials.join(", ")}
                    </small>
                  ) : null}
                </td>
                <td>{l.hsn || "—"}</td>
                <td>
                  {qtyText(l.qty, l.unit)}
                  {l.freeQty && l.freeQty > 0 ? (
                    <small style={{ display: "block", opacity: 0.75 }}>+{qtyText(l.freeQty)} free</small>
                  ) : null}
                  {l.godown ? (
                    <small style={{ display: "block", opacity: 0.75 }}>{l.godown}</small>
                  ) : null}
                </td>
                {showReceived ? <td>{qtyText(l.receivedQty ?? 0)}</td> : null}
                <td>{money(l.rate)}</td>
                <td>{l.discountPct ? `${l.discountPct}%` : "—"}</td>
                <td>{l.gstRate}%</td>
                <td>{money(l.amount)}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={showReceived ? 9 : 8} className="bos-inv-paper-empty">
                No items
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="bos-inv-totals">
        <div className="bos-inv-totals-row">
          <span>Taxable value</span>
          <span>{money(totals.taxable)}</span>
        </div>
        {intraState ? (
          <>
            <div className="bos-inv-totals-row">
              <span>CGST</span>
              <span>{money(totals.cgst)}</span>
            </div>
            <div className="bos-inv-totals-row">
              <span>SGST</span>
              <span>{money(totals.sgst)}</span>
            </div>
          </>
        ) : (
          <div className="bos-inv-totals-row">
            <span>IGST</span>
            <span>{money(totals.igst)}</span>
          </div>
        )}
        {totals.roundOff ? (
          <div className="bos-inv-totals-row">
            <span>Round off</span>
            <span>{money(totals.roundOff)}</span>
          </div>
        ) : null}
        <div className="bos-inv-totals-row is-total">
          <span>Total</span>
          <span>{money(totals.grandTotal)}</span>
        </div>
      </div>
      {inrDoc ? <div className="ims-paper-words">{rupeesInWords(totals.grandTotal)}</div> : null}

      {notes ? <div className="bos-inv-notes">{notes}</div> : null}
      {terms ? (
        <div className="bos-inv-notes">
          <strong>Terms &amp; conditions</strong>
          {"\n"}
          {terms}
        </div>
      ) : null}
      {footer ? <div className="bos-inv-notes">{footer}</div> : null}
      <div className="ims-paper-sign">
        <div />
        <div>
          <div className="ims-paper-sign-line" />
          Authorised signatory · {seller.name}
        </div>
      </div>
    </article>
  );
}
