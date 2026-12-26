/**
 * Per-Business-Profile quotation numbering.
 * Default `legacy` keeps the current V1 shape so live profiles stay unchanged:
 *   PREFIX-CAT/ENG-YYYY/MM-0001   e.g. ZIG-UPS/RPR-2026/12-0045
 * Opt-in `structured`:
 *   CCC-PP-LLL-CAT-YYYY/MM-0001   e.g. ZIG-QT-CLI-UPS-2026/12-0001
 */

export type QuoteNumberingFormat = "legacy" | "structured";

export type QuoteNumberingSettings = {
  /** `legacy` = current PREFIX-CAT/ENG format; `structured` = company-product-client-category. */
  format: QuoteNumberingFormat;
  /** 3-character owner company code. Blank = derive from business name. */
  companyCode: string;
  /** 2- or 3-character document/product code (QT, INV, PO, SO, …). */
  productCode: string;
};

export const DEFAULT_QUOTE_NUMBERING: QuoteNumberingSettings = {
  format: "legacy",
  companyCode: "",
  productCode: "QT",
};

const STRUCTURED_RE =
  /^[A-Z0-9]{3}-[A-Z0-9]{2,3}-[A-Z0-9]{3}-[A-Z0-9]{3}-\d{4}\/\d{2}-\d{1,6}(?:-R\d+)?$/;

function alnum(raw: unknown): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
}

/** 3-character code; shorter values pad with X, empty uses fallback. */
export function quoteNoCode3(raw: unknown, fallback: string): string {
  const fb = (alnum(fallback).slice(0, 3) || "XXX").padEnd(3, "X");
  const cleaned = alnum(raw).slice(0, 3);
  return (cleaned || fb).padEnd(3, "X");
}

/** 2- or 3-character product / document code. */
export function quoteNoProductCode(raw: unknown, fallback = "QT"): string {
  const cleaned = alnum(raw).slice(0, 3);
  if (cleaned.length >= 2) return cleaned;
  const fb = alnum(fallback).slice(0, 3);
  return fb.length >= 2 ? fb : "QT";
}

export function companyCodeFromBusinessName(name: unknown): string {
  return quoteNoCode3(name, "QT");
}

export function normalizeQuoteNumbering(
  raw: unknown,
  businessName?: unknown,
): QuoteNumberingSettings {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const format: QuoteNumberingFormat = obj.format === "structured" ? "structured" : "legacy";
  const companyCodeRaw = alnum(obj.companyCode).slice(0, 3);
  const productCode = quoteNoProductCode(obj.productCode, "QT");
  return {
    format,
    companyCode: companyCodeRaw,
    productCode,
  };
}

export function resolveQuoteCompanyCode(
  settings: QuoteNumberingSettings,
  businessName?: unknown,
): string {
  return quoteNoCode3(settings.companyCode, companyCodeFromBusinessName(businessName));
}

export function structuredClientCode(opts: {
  code?: string | null;
  name?: string | null;
  company?: string | null;
}): string {
  const raw =
    String(opts.code ?? "").trim() ||
    String(opts.name ?? "").trim() ||
    String(opts.company ?? "").trim();
  return quoteNoCode3(raw, "CLI");
}

export function structuredCategoryCode(raw: unknown, fallback = "OTH"): string {
  return quoteNoCode3(raw, fallback);
}

export function isStructuredQuoteNo(quoteNo: string | null | undefined): boolean {
  return STRUCTURED_RE.test(String(quoteNo ?? "").trim().toUpperCase());
}

/** Trailing monthly sequence from a quotation number, ignoring an optional `-R2` revision suffix. */
export function quoteNoTrailingSeq(quoteNo: string | null | undefined): number {
  const m = String(quoteNo ?? "")
    .trim()
    .match(/-(\d{1,6})(?:-R\d+)?$/i);
  return m ? Number(m[1]) || 0 : 0;
}

/** Highest structured monthly sequence already used by this Business Profile. */
export function maxStructuredQuoteSeq(quoteNos: Iterable<string | null | undefined>): number {
  let maxSeq = 0;
  for (const quoteNo of quoteNos) {
    if (isStructuredQuoteNo(quoteNo)) {
      maxSeq = Math.max(maxSeq, quoteNoTrailingSeq(quoteNo));
    }
  }
  return maxSeq;
}

export function formatStructuredQuoteNo(input: {
  companyCode: string;
  productCode: string;
  clientCode: string;
  categoryCode: string;
  dateIso: string;
  seq: number;
}): string {
  const d = /^\d{4}-\d{2}/.test(input.dateIso) ? input.dateIso : new Date().toISOString().slice(0, 10);
  const yyyy = d.slice(0, 4);
  const mm = d.slice(5, 7);
  const seqStr = String(Math.max(1, Math.trunc(input.seq))).padStart(4, "0");
  return `${quoteNoCode3(input.companyCode, "QT")}-${quoteNoProductCode(input.productCode, "QT")}-${quoteNoCode3(input.clientCode, "CLI")}-${structuredCategoryCode(input.categoryCode, "OTH")}-${yyyy}/${mm}-${seqStr}`;
}

/** Preview helper used by Business Profile and unsaved quotation drafts. */
export function previewStructuredQuoteNo(input: {
  settings: QuoteNumberingSettings;
  businessName?: string | null;
  client?: { code?: string | null; name?: string | null; company?: string | null };
  categoryCode?: string | null;
  dateIso?: string | null;
  seq?: number;
}): string {
  return formatStructuredQuoteNo({
    companyCode: resolveQuoteCompanyCode(input.settings, input.businessName),
    productCode: input.settings.productCode,
    clientCode: structuredClientCode(input.client ?? {}),
    categoryCode: structuredCategoryCode(input.categoryCode, "OTH"),
    dateIso: input.dateIso || new Date().toISOString().slice(0, 10),
    seq: input.seq ?? 1,
  });
}
