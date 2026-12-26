/**
 * Per-Business-Profile quotation numbering.
 * Default `legacy` keeps the current V1 shape so live profiles stay unchanged:
 *   PREFIX-CAT/ENG-YYYY/MM-0001   e.g. ZIG-UPS/RPR-2026/12-0045
 * Opt-in `structured`:
 *   CCC-PP-LLL-CAT-YYYY/MM-0001   e.g. ZIG-QT-CLI-UPS-2026/12-0001
 * The Year/Month join defaults to `/` and can be `-` or blank (`YYYYMM`).
 */

export type QuoteNumberingFormat = "legacy" | "structured";
/** Year/Month join: `/` → YYYY/MM, `-` → YYYY-MM, `` → YYYYMM. */
export type QuoteDateSeparator = "/" | "-" | "";

export type QuoteNumberingSettings = {
  /** `legacy` = current PREFIX-CAT/ENG format; `structured` = company-product-client-category. */
  format: QuoteNumberingFormat;
  /** 3-character owner company code. Blank = derive from business name. */
  companyCode: string;
  /** 2- or 3-character document/product code (QT, INV, PO, SO, …). */
  productCode: string;
  /** Join between year and month. Default `/` keeps existing numbers unchanged. */
  dateSeparator: QuoteDateSeparator;
};

export const DEFAULT_QUOTE_DATE_SEPARATOR: QuoteDateSeparator = "/";

export const DEFAULT_QUOTE_NUMBERING: QuoteNumberingSettings = {
  format: "legacy",
  companyCode: "",
  productCode: "QT",
  dateSeparator: DEFAULT_QUOTE_DATE_SEPARATOR,
};

const DATE_STAMP_RE = String.raw`(?:\d{4}\/\d{2}|\d{4}-\d{2}|\d{4}(?:0[1-9]|1[0-2]))`;
const STRUCTURED_RE = new RegExp(
  `^[A-Z0-9]{3}-[A-Z0-9]{2,3}-[A-Z0-9]{3}-[A-Z0-9]{3}-${DATE_STAMP_RE}-\\d{1,6}(?:-R\\d+)?$`,
);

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

export function normalizeQuoteDateSeparator(raw: unknown): QuoteDateSeparator {
  if (raw === "" || raw === "none" || raw === "YYYYMM") return "";
  if (raw === "-" || raw === "hyphen" || raw === "YYYY-MM") return "-";
  return DEFAULT_QUOTE_DATE_SEPARATOR;
}

/** `2026/12`, `2026-12`, or `202612` from an ISO date. */
export function formatQuoteMonthStamp(
  dateIso: string,
  separator: QuoteDateSeparator = DEFAULT_QUOTE_DATE_SEPARATOR,
): string {
  const d = /^\d{4}-\d{2}/.test(dateIso) ? dateIso : new Date().toISOString().slice(0, 10);
  const yyyy = d.slice(0, 4);
  const mm = d.slice(5, 7);
  return `${yyyy}${normalizeQuoteDateSeparator(separator)}${mm}`;
}

/** LIKE patterns that find a month stamp in any supported Year/Month join. */
export function quoteMonthLikePatterns(yyyy: string, mm: string): {
  slash: string;
  dash: string;
  compact: string;
} {
  return {
    slash: `%-${yyyy}/${mm}-%`,
    dash: `%-${yyyy}-${mm}-%`,
    compact: `%-${yyyy}${mm}-%`,
  };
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
    dateSeparator: normalizeQuoteDateSeparator(obj.dateSeparator),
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

/** Active quotation-number format for a Business Profile / IMS tenant. */
export type QuoteNumberFormatKind = "structured" | "legacy" | "ims_fy";

const LEGACY_V1_QUOTE_NO_RE = new RegExp(
  `-[A-Z0-9]{2,8}\\/[A-Z0-9]{2,8}-${DATE_STAMP_RE}-\\d{1,6}$`,
);
const IMS_FY_QUOTE_NO_RE = /^.+-\d{4}\/\d{2}-\d{1,6}$/;
const DATE_SEP_SLASH_RE = /-(\d{4})\/(\d{2})-\d{1,6}$/;
const DATE_SEP_DASH_RE = /-(\d{4})-(\d{2})-\d{1,6}$/;
const DATE_SEP_COMPACT_RE = /-(\d{4})(0[1-9]|1[0-2])-\d{1,6}$/;

/** Year/Month join used by a saved quotation number, or null when it has none. */
export function quoteNoDateSeparator(quoteNo: string | null | undefined): QuoteDateSeparator | null {
  const base = stripQuoteNoRevision(quoteNo).toUpperCase();
  if (DATE_SEP_SLASH_RE.test(base)) return "/";
  if (DATE_SEP_DASH_RE.test(base)) return "-";
  if (DATE_SEP_COMPACT_RE.test(base)) return "";
  return null;
}

/** Drop an IMS revision suffix (`-R2`) so format checks see the base number. */
export function stripQuoteNoRevision(quoteNo: string | null | undefined): string {
  return String(quoteNo ?? "")
    .trim()
    .replace(/-R\d+$/i, "");
}

/** Optional `-R2` suffix, including the leading hyphen. Empty when the number has none. */
export function quoteNoRevisionSuffix(quoteNo: string | null | undefined): string {
  const m = String(quoteNo ?? "")
    .trim()
    .match(/-R(\d+)$/i);
  return m ? `-R${m[1]}` : "";
}

/** V1 Category/For numbers look like `ZIG-UPS/RPR-2026/12-0045` (optional client segment). */
export function isLegacyV1QuoteNo(quoteNo: string | null | undefined): boolean {
  return LEGACY_V1_QUOTE_NO_RE.test(stripQuoteNoRevision(quoteNo).toUpperCase());
}

/** IMS Standard numbers look like `ZIG-QTN-2026/12-0001` (optional client segment). */
export function isImsFyQuoteNo(quoteNo: string | null | undefined): boolean {
  const base = stripQuoteNoRevision(quoteNo).toUpperCase();
  return IMS_FY_QUOTE_NO_RE.test(base) && !isStructuredQuoteNo(base) && !isLegacyV1QuoteNo(base);
}

/**
 * True when a saved quotation number already uses the active format.
 * Empty / unsaved numbers count as matching so Composer does not offer a convert.
 */
export function quoteNoMatchesFormat(
  quoteNo: string | null | undefined,
  kind: QuoteNumberFormatKind,
  dateSeparator?: QuoteDateSeparator,
): boolean {
  const raw = String(quoteNo ?? "").trim();
  if (!raw) return true;
  let layoutOk = false;
  if (kind === "structured") layoutOk = isStructuredQuoteNo(raw);
  else if (isStructuredQuoteNo(raw)) layoutOk = false;
  else if (kind === "legacy") layoutOk = isLegacyV1QuoteNo(raw);
  else layoutOk = isImsFyQuoteNo(raw);
  if (!layoutOk) return false;
  if (kind === "ims_fy" || dateSeparator === undefined) return true;
  return quoteNoDateSeparator(raw) === normalizeQuoteDateSeparator(dateSeparator);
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
  dateSeparator?: QuoteDateSeparator;
}): string {
  const seqStr = String(Math.max(1, Math.trunc(input.seq))).padStart(4, "0");
  const stamp = formatQuoteMonthStamp(input.dateIso, input.dateSeparator);
  return `${quoteNoCode3(input.companyCode, "QT")}-${quoteNoProductCode(input.productCode, "QT")}-${quoteNoCode3(input.clientCode, "CLI")}-${structuredCategoryCode(input.categoryCode, "OTH")}-${stamp}-${seqStr}`;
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
    dateSeparator: input.settings.dateSeparator,
  });
}
