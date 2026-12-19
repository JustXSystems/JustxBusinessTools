import itemTemplatesJson from "./item-templates.json";
import { buildTerms, CATEGORY_ENGAGEMENTS, isOtherEngagement, type ProfileQuoteTerms } from "./catalog";
import { newApprovalToken, todayISO, uid } from "./compute";
import { DEFAULT_COUNTRY, DEFAULT_STATE, normalizeCountryName } from "./geo";
import type {
  BuiltinCategoryKey,
  BuiltinEngagementKey,
  CategoryKey,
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

/** Live preview / PDF item columns; legacy quotes without the field keep columns visible. */
export function showGstColumnsOf(q: Pick<QuotationV1, "showGstColumns">): boolean {
  return q.showGstColumns !== false;
}

const DEFAULT_DOCUMENT_DISCOUNT = { mode: "percent" as const, value: 0 };

/** Backfill fields added after v1 (city, country, followUpDate, gstNote, showGstColumns, engagementCustomLabel) on older saved docs. */
export function normalizeQuotation(q: QuotationV1): QuotationV1 {
  const discMode = q.documentDiscount?.mode === "fixed" ? "fixed" : "percent";
  return {
    ...q,
    followUpDate: q.followUpDate ?? "",
    gstNote: q.gstNote ?? DEFAULT_GST_NOTE,
    showGstColumns: q.showGstColumns !== false,
    documentDiscount: {
      mode: discMode,
      value: q.documentDiscount?.value ?? DEFAULT_DOCUMENT_DISCOUNT.value,
    },
    roundOffMode: q.roundOffMode === "off" || q.roundOffMode === "manual" ? q.roundOffMode : "nearest",
    roundOffManual: q.roundOffManual ?? 0,
    engagementCustomLabel: q.engagementCustomLabel ?? "",
    typeDisplayLabel: q.typeDisplayLabel?.trim() || undefined,
    customer: {
      ...blankCustomer(),
      ...(q.customer ?? {}),
      code: q.customer?.code ?? "",
      city: q.customer?.city ?? "",
      country: normalizeCountryName(q.customer?.country ?? DEFAULT_COUNTRY),
      state: q.customer?.state ?? DEFAULT_STATE,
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
    showGstColumns: true,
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
  if (!q.customer.name?.trim()) missing.push("Customer Name");
  if (!q.customer.phone?.trim()) missing.push("Customer Phone");
  return missing;
}

export function snapshotOf(q: QuotationV1): string {
  const { updatedAt: _u, history: _h, companySnapshot: _c, ...rest } = q;
  return JSON.stringify(rest);
}
