import itemTemplatesJson from "./item-templates.json";
import { buildTerms, CATEGORY_ENGAGEMENTS, isOtherEngagement, type ProfileQuoteTerms } from "./catalog";
import { hasCommonDiscount, hasEnteredDocumentGst, newApprovalToken, todayISO, uid } from "./compute";
import { DEFAULT_COUNTRY, DEFAULT_STATE, normalizeCountryName } from "./geo";
import type {
  BuiltinCategoryKey,
  BuiltinEngagementKey,
  CategoryKey,
  DocumentDiscount,
  EngagementKey,
  QuotationV1,
  QuoteCustomer,
  QuoteItem,
} from "./types";

type TemplateItem = {
  desc: string;
  hsn?: string;
  unit?: string;
  qty: number;
  rate: number;
  gst: number;
};

const ITEM_TEMPLATES = itemTemplatesJson as Record<
  BuiltinCategoryKey,
  Partial<Record<BuiltinEngagementKey, TemplateItem[]>>
>;

export function blankCustomer(): QuoteCustomer {
  return {
    name: "",
    company: "",
    code: "",
    address: "",
    city: "",
    state: DEFAULT_STATE,
    country: DEFAULT_COUNTRY,
    gstin: "",
    phone: "",
    email: "",
  };
}

export const DEFAULT_BUYBACK_LABEL = "Less Of old buyback";

export const DEFAULT_GST_NOTE =
  "Note: GST/CGST/SGST/IGST, as applicable, shall be charged extra as per prevailing Government regulations.\nAll pricing are in Indian currency only.";

export function buybackLabelOf(q: Pick<QuotationV1, "buybackLabel">): string {
  return q.buybackLabel?.trim() || DEFAULT_BUYBACK_LABEL;
}

/** Sheet/PDF text; legacy quotes without the field keep the default; blank hides the note. */
export function gstNoteOf(q: Pick<QuotationV1, "gstNote">): string {
  if (q.gstNote === undefined || q.gstNote === null) return DEFAULT_GST_NOTE;
  return q.gstNote;
}

/** Live preview / PDF GST / tax note beside totals; legacy quotes without the field keep the note visible. */
export function showGstNoteOf(q: Pick<QuotationV1, "showGstNote">): boolean {
  return q.showGstNote !== false;
}

/** Live preview / PDF line GST columns; hidden when document CGST/SGST/IGST is entered. */
export function showGstColumnsOf(
  q: Pick<QuotationV1, "showGstColumns"> & Partial<Pick<QuotationV1, "gstOverride">>,
): boolean {
  if (hasEnteredDocumentGst(q)) return false;
  return q.showGstColumns !== false;
}

/** Totals block: line GST, or document CGST/SGST/IGST after those rates are entered. */
export function showGstTotalsOf(
  q: Pick<QuotationV1, "showGstColumns"> & Partial<Pick<QuotationV1, "gstOverride">>,
): boolean {
  return showGstColumnsOf(q) || hasEnteredDocumentGst(q);
}

/** Apply a GST override and lock Show GST off while CGST/SGST/IGST is entered. */
export function withGstOverride(q: QuotationV1, gstOverride: QuotationV1["gstOverride"]): QuotationV1 {
  const next = { ...q, gstOverride };
  if (hasEnteredDocumentGst(next)) return { ...next, showGstColumns: false };
  if (hasEnteredDocumentGst(q)) return { ...next, showGstColumns: true };
  return next;
}

/** Live preview / PDF Discount; legacy quotes without the field keep Discount visible. */
export function showDiscountColumnsOf(
  q: Pick<QuotationV1, "showDiscountColumns"> &
    Partial<Pick<QuotationV1, "documentDiscount">>,
): boolean {
  if (hasCommonDiscount(q)) return false;
  return q.showDiscountColumns !== false;
}

function zeroLineDiscounts(items: QuoteItem[]): QuoteItem[] {
  return items.map((item) => (Number(item.discount) ? { ...item, discount: 0 } : item));
}

/** Document discount > 0 hides Show Discount and zeros every line discount. */
export function withDocumentDiscount<
  T extends Pick<QuotationV1, "items"> &
    Partial<Pick<QuotationV1, "documentDiscount" | "showDiscountColumns">>,
>(q: T, patch: Partial<DocumentDiscount>): T {
  const documentDiscount: DocumentDiscount = {
    mode: patch.mode ?? (q.documentDiscount?.mode === "fixed" ? "fixed" : "percent"),
    value: patch.value !== undefined ? patch.value : (q.documentDiscount?.value ?? 0),
  };
  if (hasCommonDiscount({ documentDiscount })) {
    return {
      ...q,
      documentDiscount,
      showDiscountColumns: false,
      items: zeroLineDiscounts(q.items),
    };
  }
  if (hasCommonDiscount(q)) {
    return { ...q, documentDiscount, showDiscountColumns: true };
  }
  return { ...q, documentDiscount };
}

const DEFAULT_DOCUMENT_DISCOUNT = { mode: "percent" as const, value: 0 };

const DEFAULT_EXTRA_CHARGE = { label: "Transport / Miscellaneous", amount: 0, gst: 0 };
const DEFAULT_GST_OVERRIDE = { mode: "auto" as const, cgst: null, sgst: null, igst: null };

/** Backfill fields added after v1 (city, country, followUpDate, gstNote, showGstNote, showGstColumns, engagementCustomLabel) on older saved docs. */
export function normalizeQuotation(q: QuotationV1): QuotationV1 {
  const src = (q && typeof q === "object" ? q : {}) as QuotationV1;
  const discMode = src.documentDiscount?.mode === "fixed" ? "fixed" : "percent";
  const documentDiscount: DocumentDiscount = {
    mode: discMode,
    value: src.documentDiscount?.value ?? DEFAULT_DOCUMENT_DISCOUNT.value,
  };
  const commonDiscount = hasCommonDiscount({ documentDiscount });
  const rawItems = Array.isArray(src.items) ? src.items : [];
  const items = commonDiscount ? zeroLineDiscounts(rawItems) : rawItems;
  const extra =
    src.extraCharge && typeof src.extraCharge === "object"
      ? {
          label: String(src.extraCharge.label ?? DEFAULT_EXTRA_CHARGE.label),
          amount: src.extraCharge.amount ?? 0,
          gst: src.extraCharge.gst ?? 0,
        }
      : { ...DEFAULT_EXTRA_CHARGE };
  const gstOverride =
    src.gstOverride && typeof src.gstOverride === "object"
      ? {
          mode: src.gstOverride.mode === "manual" ? ("manual" as const) : ("auto" as const),
          cgst: src.gstOverride.cgst ?? null,
          sgst: src.gstOverride.sgst ?? null,
          igst: src.gstOverride.igst ?? null,
        }
      : { ...DEFAULT_GST_OVERRIDE };
  const typeLabelRaw = src.typeDisplayLabel;
  return {
    ...src,
    followUpDate: src.followUpDate ?? "",
    gstNote: src.gstNote ?? DEFAULT_GST_NOTE,
    showGstNote: src.showGstNote !== false,
    showGstColumns: hasEnteredDocumentGst({ gstOverride }) ? false : src.showGstColumns !== false,
    showDiscountColumns: commonDiscount ? false : src.showDiscountColumns !== false,
    documentDiscount,
    roundOffMode: src.roundOffMode === "off" || src.roundOffMode === "manual" ? src.roundOffMode : "nearest",
    roundOffManual: src.roundOffManual ?? 0,
    engagementCustomLabel: src.engagementCustomLabel ?? "",
    typeDisplayLabel: typeof typeLabelRaw === "string" ? typeLabelRaw.trim() || undefined : undefined,
    notes: typeof src.notes === "string" ? src.notes : "",
    items,
    extraCharge: extra,
    gstOverride,
    history: Array.isArray(src.history) ? src.history : [],
    customer: {
      ...blankCustomer(),
      ...(src.customer && typeof src.customer === "object" ? src.customer : {}),
      code: src.customer?.code ?? "",
      city: src.customer?.city ?? "",
      country: normalizeCountryName(src.customer?.country ?? DEFAULT_COUNTRY),
      state: src.customer?.state ?? DEFAULT_STATE,
    },
  };
}

export function templateItems(category: CategoryKey, engagement: EngagementKey): QuoteItem[] {
  const rows =
    (category in ITEM_TEMPLATES
      ? ITEM_TEMPLATES[category as BuiltinCategoryKey]?.[engagement as BuiltinEngagementKey]
      : undefined) ?? [{ desc: "New item", qty: 1, rate: 0, gst: 0 }];
  return rows.map((t) => ({
    id: uid(),
    desc: t.desc,
    hsn: t.hsn ?? "",
    unit: t.unit ?? "Nos",
    qty: t.qty,
    rate: t.rate,
    gst: t.gst,
    discount: 0,
  }));
}

export function newQuotationDraft(
  category: CategoryKey = "solar",
  engagement?: EngagementKey,
  preparedBy = "",
  profileTerms?: ProfileQuoteTerms | null,
  /** When set (from tenant taxonomy), wins over built-in CATEGORY_ENGAGEMENTS. */
  allowedEngagements?: EngagementKey[],
): QuotationV1 {
  const allowed =
    allowedEngagements && allowedEngagements.length
      ? allowedEngagements
      : category in CATEGORY_ENGAGEMENTS
        ? [...CATEGORY_ENGAGEMENTS[category as BuiltinCategoryKey]]
        : (["sale"] as EngagementKey[]);
  const eng = engagement && allowed.includes(engagement) ? engagement : allowed[0]!;
  return {
    id: uid(),
    category,
    engagement: eng,
    categoryCustomLabel: "",
    engagementCustomLabel: "",
    status: "draft",
    quoteNo: null,
    date: todayISO(),
    validTill: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
    followUpDate: "",
    preparedBy,
    customer: blankCustomer(),
    items: templateItems(category, eng),
    extraCharge: { label: "Transport / Miscellaneous", amount: 0, gst: 0 },
    buybackLabel: DEFAULT_BUYBACK_LABEL,
    notes: buildTerms(category, eng, profileTerms),
    billingMilestones: [],
    customFields: {},
    gstNote: DEFAULT_GST_NOTE,
    showGstNote: true,
    showGstColumns: true,
    showDiscountColumns: true,
    documentDiscount: { ...DEFAULT_DOCUMENT_DISCOUNT },
    roundOffMode: "nearest",
    roundOffManual: 0,
    gstOverride: { mode: "manual", cgst: 0, sgst: 0, igst: null },
    createdAt: new Date().toISOString(),
    history: [{ ts: new Date().toISOString(), event: "Draft created" }],
    approvalToken: newApprovalToken(),
    financeSent: false,
  };
}

export function getMissingRequiredFields(q: QuotationV1): string[] {
  const missing: string[] = [];
  if (!q.category) missing.push("Category");
  if (!q.engagement) missing.push('"For" (Service Type)');
  if (isOtherEngagement(q.engagement) && !q.engagementCustomLabel?.trim()) {
    missing.push('"For" details (Other)');
  }
  if (!q.preparedBy?.trim()) missing.push("Prepared By");
  if (!q.customer?.name?.trim()) missing.push("Customer Name");
  if (!q.customer?.phone?.trim()) missing.push("Customer Phone");
  return missing;
}

export function snapshotOf(q: QuotationV1): string {
  const { updatedAt: _u, history: _h, companySnapshot: _c, ...rest } = q;
  return JSON.stringify(rest);
}
