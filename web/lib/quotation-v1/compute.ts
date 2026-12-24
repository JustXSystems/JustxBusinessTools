import type {
  CompanyProfileV1,
  DocumentDiscount,
  GstOverride,
  QuotationV1,
  QuoteTotals,
  RoundOffMode,
} from "./types";

/** True when a GST % field has a positive rate (empty, 0, and blanks do not count). */
export function gstRateEntered(value: number | string | null | undefined): boolean {
  if (value == null || value === "") return false;
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

/** Manual CGST, SGST, or IGST was typed as a positive rate. */
export function hasEnteredDocumentGst(
  q: Pick<QuotationV1, "gstOverride"> | { gstOverride?: GstOverride | null },
): boolean {
  const o = q.gstOverride;
  if (!o || o.mode !== "manual") return false;
  return gstRateEntered(o.cgst) || gstRateEntered(o.sgst) || gstRateEntered(o.igst);
}

/** True when the common/document discount value is greater than zero. */
export function hasCommonDiscount(
  q: Pick<QuotationV1, "documentDiscount"> | { documentDiscount?: DocumentDiscount | null },
): boolean {
  const raw = q.documentDiscount?.value;
  if (raw == null || raw === "") return false;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0;
}

/** Resolve document discount ₹ from % of base or fixed amount (capped at base). */
export function resolveDocumentDiscountAmount(
  discount: DocumentDiscount | null | undefined,
  baseAfterLineDiscounts: number,
): number {
  if (!discount) return 0;
  const base = Math.max(0, Number.isFinite(baseAfterLineDiscounts) ? baseAfterLineDiscounts : 0);
  const raw = Number(discount.value);
  if (!Number.isFinite(raw) || raw <= 0 || base <= 0) return 0;
  if (discount.mode === "fixed") return Math.min(base, raw);
  const pct = Math.min(100, Math.max(0, raw));
  return (base * pct) / 100;
}

function scaleBuckets(buckets: Record<number, number>, factor: number): Record<number, number> {
  if (!(factor < 1) || factor < 0) return buckets;
  const out: Record<number, number> = {};
  for (const [rate, amt] of Object.entries(buckets)) {
    out[Number(rate)] = amt * factor;
  }
  return out;
}

export function resolveRoundOffMode(q: Pick<QuotationV1, "roundOffMode">): RoundOffMode {
  const m = q.roundOffMode;
  if (m === "off" || m === "manual" || m === "nearest") return m;
  return "nearest";
}

export function computeTotals(q: QuotationV1, company: CompanyProfileV1): QuoteTotals {
  const customerState = q.customer?.state;
  const interState = Boolean(
    customerState && company?.state && customerState !== company.state,
  );
  let subtotal = 0;
  let oldBuybackLess = 0;
  let subtotalGst = 0;
  let lineDiscountTotal = 0;
  let itemsTaxable = 0;
  const gstBuckets: Record<number, number> = {};

  for (const it of Array.isArray(q.items) ? q.items : []) {
    const gross = (Number(it.qty) || 0) * (Number(it.rate) || 0);
    if (gross < 0) {
      oldBuybackLess += gross;
      continue;
    }
    const lineDiscPct = hasCommonDiscount(q) ? 0 : Math.min(100, Math.max(0, Number(it.discount) || 0));
    const disc = gross * (lineDiscPct / 100);
    const net = gross - disc;
    subtotal += gross;
    lineDiscountTotal += disc;
    itemsTaxable += net;
    const rate = Number(it.gst) || 0;
    gstBuckets[rate] = (gstBuckets[rate] || 0) + net;
    // Line GST on the quote sheet uses net (after line discount).
    const lineGst = (net * rate) / 100;
    if (lineGst > 0) subtotalGst += lineGst;
  }

  const exBase = Number(q.extraCharge?.amount) || 0;
  const exGstRate = Number(q.extraCharge?.gst) || 0;
  const exGstAmt = (exBase * exGstRate) / 100;
  const exTotal = exBase + exGstAmt;
  if (exBase > 0) subtotal += exBase;
  if (exGstAmt > 0) subtotalGst += exGstAmt;

  // Document discount applies to post-line-discount taxable + extra charge base.
  const preDocBase = itemsTaxable + (exBase > 0 ? exBase : 0);
  const documentDiscountAmount = resolveDocumentDiscountAmount(q.documentDiscount, preDocBase);
  const discountTotal = lineDiscountTotal + documentDiscountAmount;
  const scale =
    preDocBase > 0 && documentDiscountAmount > 0
      ? Math.max(0, (preDocBase - documentDiscountAmount) / preDocBase)
      : 1;
  const scaledBuckets = scaleBuckets(gstBuckets, scale);
  // Taxable is after line discounts, extra charge base, and document discount.
  const taxable = Math.max(0, preDocBase - documentDiscountAmount);
  if (scale < 1) {
    subtotalGst *= scale;
  }

  let autoCgst = 0;
  let autoSgst = 0;
  let autoIgst = 0;
  for (const [rate, amt] of Object.entries(scaledBuckets)) {
    const r = Number(rate) / 100;
    if (interState) autoIgst += amt * r;
    else {
      autoCgst += (amt * r) / 2;
      autoSgst += (amt * r) / 2;
    }
  }

  const autoDenom = itemsTaxable > 0 ? itemsTaxable * (scale < 1 ? scale : 1) : 0;
  const autoCgstRate = autoDenom > 0 ? (autoCgst / autoDenom) * 100 : 0;
  const autoSgstRate = autoDenom > 0 ? (autoSgst / autoDenom) * 100 : 0;
  const autoIgstRate = autoDenom > 0 ? (autoIgst / autoDenom) * 100 : 0;

  const manual = q.gstOverride?.mode === "manual";
  let cgstRate: number;
  let sgstRate: number;
  let igstRate: number;
  let cgst: number;
  let sgst: number;
  let igst: number;

  if (manual) {
    cgstRate =
      q.gstOverride.cgst != null ? Number(q.gstOverride.cgst) || 0 : autoCgstRate;
    sgstRate =
      q.gstOverride.sgst != null ? Number(q.gstOverride.sgst) || 0 : autoSgstRate;
    igstRate =
      q.gstOverride.igst != null ? Number(q.gstOverride.igst) || 0 : autoIgstRate;
    if (interState) {
      igst = (taxable * igstRate) / 100;
      cgst = 0;
      sgst = 0;
    } else {
      cgst = (taxable * cgstRate) / 100;
      sgst = (taxable * sgstRate) / 100;
      igst = 0;
    }
  } else {
    cgstRate = autoCgstRate;
    sgstRate = autoSgstRate;
    igstRate = autoIgstRate;
    cgst = autoCgst;
    sgst = autoSgst;
    igst = autoIgst;
  }

  const totalTax = cgst + sgst + igst;
  // Document CGST/SGST/IGST replace line GST so tax is not counted twice.
  const totalGst = hasEnteredDocumentGst(q) ? totalTax : subtotalGst + totalTax;
  const grandRaw = taxable + totalGst - Math.abs(oldBuybackLess);
  const { grand, roundOff } = applyRoundOff(q, grandRaw);

  return {
    subtotal,
    subtotalGst,
    totalGst,
    oldBuybackLess,
    discountTotal,
    lineDiscountTotal,
    documentDiscountAmount,
    taxable,
    cgst,
    sgst,
    igst,
    cgstRate,
    sgstRate,
    igstRate,
    totalTax,
    grand,
    roundOff,
    interState,
    isManual: manual,
    exBase,
    exGstRate,
    exGstAmt,
    exTotal,
  };
}

function applyRoundOff(
  q: Pick<QuotationV1, "roundOffMode" | "roundOffManual">,
  grandRaw: number,
): { grand: number; roundOff: number } {
  const roundMode = resolveRoundOffMode(q);
  if (roundMode === "off") {
    const grand = Math.round(grandRaw * 100) / 100;
    return { grand, roundOff: grand - grandRaw };
  }
  if (roundMode === "manual") {
    const roundOff = Number(q.roundOffManual) || 0;
    return { grand: Math.round((grandRaw + roundOff) * 100) / 100, roundOff };
  }
  const grand = Math.round(grandRaw);
  return { grand, roundOff: grand - grandRaw };
}

/**
 * Totals printed on the live preview / PDF.
 * When GST is hidden, drop every GST amount and round the GST-exclusive grand.
 */
export function printedQuoteTotals(q: QuotationV1, company: CompanyProfileV1): QuoteTotals {
  const t = computeTotals(q, company);
  if (q.showGstColumns !== false && !hasEnteredDocumentGst(q)) return t;
  if (hasEnteredDocumentGst(q)) {
    // Line GST columns are hidden; keep document CGST/SGST/IGST on the sheet.
    return {
      ...t,
      subtotalGst: 0,
      totalGst: t.totalTax,
      exGstAmt: 0,
      exTotal: t.exBase,
    };
  }
  const grandRaw = t.taxable - Math.abs(t.oldBuybackLess);
  const { grand, roundOff } = applyRoundOff(q, grandRaw);
  return {
    ...t,
    subtotalGst: 0,
    totalGst: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    cgstRate: 0,
    sgstRate: 0,
    igstRate: 0,
    totalTax: 0,
    grand,
    roundOff,
    isManual: false,
    exGstAmt: 0,
    exTotal: t.exBase,
  };
}

export function money(n: number): string {
  return (Number.isFinite(n) ? n : 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function roundMoney2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export type ReverseLineCalcInput = {
  /** GST-inclusive line total (matches Quote sheet “Total Amount”). */
  inclusiveTotal: number;
  gstPercent: number;
  qty: number;
  discountPercent?: number;
};

export type ReverseLineCalcResult =
  | {
      ok: true;
      rate: number;
      gross: number;
      taxable: number;
      gstAmount: number;
      inclusiveTotal: number;
    }
  | { ok: false; error: string };

/**
 * Back-calculate unit rate from a GST-inclusive line total.
 * Accounts for line discount % the same way {@link computeTotals} does.
 */
export function reverseLineFromInclusiveTotal(input: ReverseLineCalcInput): ReverseLineCalcResult {
  const qty = Number(input.qty);
  const gst = Number(input.gstPercent);
  const total = Number(input.inclusiveTotal);
  const disc = Number(input.discountPercent) || 0;

  if (!Number.isFinite(qty) || qty === 0) {
    return { ok: false, error: "Quantity must not be zero" };
  }
  if (!Number.isFinite(total)) {
    return { ok: false, error: "Enter a valid total amount" };
  }
  if (!Number.isFinite(gst) || gst < 0) {
    return { ok: false, error: "Enter a valid GST %" };
  }
  if (!Number.isFinite(disc) || disc < 0 || disc >= 100) {
    return { ok: false, error: "Discount must be between 0 and 100%" };
  }

  const taxable = total / (1 + gst / 100);
  const gross = taxable / (1 - disc / 100);
  const rate = gross / qty;
  const gstAmount = total - taxable;

  return {
    ok: true,
    rate: roundMoney2(rate),
    gross: roundMoney2(gross),
    taxable: roundMoney2(taxable),
    gstAmount: roundMoney2(gstAmount),
    inclusiveTotal: roundMoney2(total),
  };
}

/** Current GST-inclusive line total for seeding the reverse-calc modal. */
export function lineInclusiveTotal(item: {
  qty: number | string;
  rate: number | string;
  gst: number | string;
  discount?: number | string;
}): number {
  const gross = (Number(item.qty) || 0) * (Number(item.rate) || 0);
  const disc = gross * ((Number(item.discount) || 0) / 100);
  const taxable = gross - disc;
  const gstAmt = (taxable * (Number(item.gst) || 0)) / 100;
  return roundMoney2(taxable + gstAmt);
}


export function fmtDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtDateSlash(iso: string): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function numToWordsIndian(num: number): string {
  let n = Math.round(num);
  if (n === 0) return "Indian Rupees Zero Only";
  const a = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number) => {
    if (x < 20) return a[x];
    return b[Math.floor(x / 10)] + (x % 10 ? ` ${a[x % 10]}` : "");
  };
  const three = (x: number) => {
    if (x > 99) return `${a[Math.floor(x / 100)]} Hundred${x % 100 ? ` ${two(x % 100)}` : ""}`;
    return two(x);
  };
  let str = "";
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) str += `${three(crore)} Crore `;
  if (lakh) str += `${three(lakh)} Lakh `;
  if (thousand) str += `${three(thousand)} Thousand `;
  if (n) str += three(n);
  return `Indian Rupees ${str.trim()} Only`;
}

/** Sanitize a customer/party code or name into a short quote-number segment. */
export function clientQuoteNoSegment(
  source: "code" | "name",
  opts: { code?: string | null; name?: string | null; company?: string | null },
): string {
  const raw =
    source === "code"
      ? String(opts.code ?? "").trim() || String(opts.name ?? opts.company ?? "").trim()
      : String(opts.name ?? opts.company ?? opts.code ?? "").trim();
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 8);
  return cleaned || "CLIENT";
}

export function sanitizeNumStr(raw: string): string {
  let v = String(raw).replace(/[^0-9.]/g, "");
  const firstDot = v.indexOf(".");
  if (firstDot !== -1) v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, "");
  return v;
}

/** Like sanitizeNumStr but allows a leading minus (line-item rate credits / adjustments). */
export function sanitizeSignedNumStr(raw: string): string {
  const s = String(raw);
  const neg = s.includes("-");
  let v = s.replace(/-/g, "").replace(/[^0-9.]/g, "");
  const firstDot = v.indexOf(".");
  if (firstDot !== -1) v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, "");
  if (neg) {
    if (v === "" || v === ".") return "-";
    return `-${v}`;
  }
  return v;
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Short opaque id for draft/item rows (not security-sensitive). */
export function uid(): string {
  return randomHex(8);
}

/** High-entropy public share / approval token (unguessable). */
export function newApprovalToken(): string {
  return randomHex(24);
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}
