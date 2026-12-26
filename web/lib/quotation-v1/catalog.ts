import type {
  BuiltinCategoryKey,
  BuiltinEngagementKey,
  CategoryKey,
  CompanyProfileV1,
  EngagementKey,
} from "./types";
import { formatLetterheadAddress, normalizeQuoteNumbering } from "@jbt/shared";
import { normalizeDocumentAccentColor, normalizeDocumentTextTone } from "@/lib/document-accent";
import { DEFAULT_DOCUMENT_FOOTER, normalizeDocumentFooter } from "@/lib/document-footer";
import { normalizeLetterheadLogoMode } from "@/lib/letterhead-logo";
import { normalizeShowGstinOnQuotation } from "@/lib/show-gstin-on-quotation";
import {
  DEFAULT_SEND_SETTINGS,
  DEFAULT_WHATSAPP_MESSAGE,
  fillSendTemplate,
  normalizeSendSettings,
} from "@/lib/types/business-profile";

export {
  DEFAULT_SEND_SETTINGS,
  DEFAULT_WHATSAPP_MESSAGE,
  fillSendTemplate,
  normalizeSendSettings,
};

export const CATEGORIES: Record<BuiltinCategoryKey, { label: string; code: string }> = {
  solar: { label: "Solar", code: "SOL" },
  ups: { label: "UPS", code: "UPS" },
  battery: { label: "Battery", code: "BAT" },
  inverter: { label: "Inverter", code: "INV" },
  other: { label: "Other", code: "OTH" },
};

export const ENGAGEMENTS: Record<BuiltinEngagementKey, { label: string; code: string }> = {
  epc: { label: "Installation (EPC)", code: "EPC" },
  amc: { label: "AMC", code: "AMC" },
  srv: { label: "Repair", code: "RPR" },
  setup: { label: "Setup", code: "STP" },
  sale: { label: "Sale", code: "SEL" },
  pm: { label: "Preventive Maintenance", code: "PM" },
  stin: { label: "Site Inspection", code: "STIN" },
  gsr: { label: "General Service", code: "GSR" },
  misc: { label: "Other", code: "OTH" },
};

export const CATEGORY_ENGAGEMENTS: Record<BuiltinCategoryKey, BuiltinEngagementKey[]> = {
  solar: ["epc", "amc", "srv", "pm"],
  ups: ["setup", "amc", "srv", "sale", "pm", "stin"],
  battery: ["sale", "pm"],
  inverter: ["setup", "srv", "sale"],
  other: ["sale", "stin", "srv", "misc", "gsr"],
};

export const CATEGORY_ENGAGEMENT_OVERRIDES: Partial<
  Record<BuiltinCategoryKey, Partial<Record<BuiltinEngagementKey, { label: string; code: string }>>>
> = {
  solar: {
    epc: { label: "Installation", code: "INST" },
    amc: { label: "Annual Maintenance -AMC", code: "AMC" },
    srv: { label: "Repair Works", code: "RPW" },
  },
  ups: {
    setup: { label: "Installation", code: "INST" },
    amc: { label: "Annual Maintenance -AMC", code: "AMC" },
    srv: { label: "Repair Works", code: "RPW" },
    sale: { label: "Sales", code: "SEL" },
  },
  inverter: {
    setup: { label: "Installation", code: "INST" },
    srv: { label: "Repair Works", code: "RPW" },
    sale: { label: "Sales", code: "SEL" },
  },
  battery: {
    sale: { label: "Sales", code: "SEL" },
  },
  other: {
    sale: { label: "Sales", code: "SEL" },
    srv: { label: "Repair Works", code: "RPR" },
  },
};

export function engMeta(category: CategoryKey, engKey: EngagementKey) {
  const base =
    engKey in ENGAGEMENTS
      ? ENGAGEMENTS[engKey as BuiltinEngagementKey]
      : { label: engKey, code: engKey.slice(0, 3).toUpperCase() };
  const override =
    category in CATEGORIES
      ? CATEGORY_ENGAGEMENT_OVERRIDES[category as BuiltinCategoryKey]?.[engKey as BuiltinEngagementKey]
      : undefined;
  return override ? { ...base, ...override } : base;
}

/**
 * Built-in For key `misc` ("Other"), custom key `other`, or a resolved label that starts with "Other".
 */
export function isOtherEngagement(engagement: EngagementKey | string, resolvedLabel?: string): boolean {
  const key = String(engagement ?? "")
    .trim()
    .toLowerCase();
  if (key === "misc" || key === "other") return true;
  return /^other\b/i.test(String(resolvedLabel ?? "").trim());
}

export function typeLabel(q: {
  category: CategoryKey;
  engagement: EngagementKey;
  categoryCustomLabel?: string;
  engagementCustomLabel?: string;
  /** Frozen taxonomy label (custom Category/For display names). */
  typeDisplayLabel?: string;
}) {
  if (q.typeDisplayLabel?.trim()) return q.typeDisplayLabel.trim();
  const catLabel =
    q.category === "other" && q.categoryCustomLabel
      ? q.categoryCustomLabel
      : q.category in CATEGORIES
        ? CATEGORIES[q.category as BuiltinCategoryKey].label
        : q.categoryCustomLabel?.trim() || q.category;
  const baseEng = engMeta(q.category, q.engagement).label;
  const engLabel =
    isOtherEngagement(q.engagement, baseEng) && q.engagementCustomLabel?.trim()
      ? q.engagementCustomLabel.trim()
      : baseEng;
  return `${catLabel} — ${engLabel}`;
}

export const WARRANTY_TEXT: Record<BuiltinCategoryKey, string> = {
  solar:
    "Panels carry a 25-year performance warranty (as per manufacturer); Inverter warranty as per OEM (typically 5-8 years).",
  ups: "UPS system carries manufacturer warranty (typically 1-2 years); batteries carry a separate OEM warranty (typically 2-3 years).",
  battery:
    "Battery bank carries manufacturer warranty as per OEM (typically 3-5 years depending on chemistry and usage).",
  inverter:
    "Inverter carries manufacturer warranty as per OEM (typically 2-5 years); batteries carry a separate OEM warranty (typically 2-3 years).",
  other: "Warranty, if any, is as per the respective OEM / manufacturer terms.",
};

export const BASE_TERMS: Record<BuiltinEngagementKey, string> = {
  epc: `1. Prices are valid for 15 days from the date of this quotation.
2. 40% advance on order confirmation, 40% on material delivery, 20% on commissioning.
3. Delivery & installation within 15-20 working days of advance receipt, subject to site readiness.
4. {WARRANTY}
5. Civil work, additional wiring beyond scope, and any statutory liaison charges (if any) are billed extra.
6. GST as applicable will be charged as per prevailing government rates on the date of invoicing.
7. This quotation is subject to Bengaluru jurisdiction.`,
  amc: `1. AMC is valid for 12 months from the date of activation, renewable annually.
2. Visit schedule as agreed; unscheduled visits beyond AMC scope are chargeable separately.
3. Spare parts, if required, are billed extra unless explicitly included above.
4. Payment due in full at the start of the AMC period unless otherwise agreed.
5. GST as applicable will be charged as per prevailing government rates.
6. This quotation is subject to Bengaluru jurisdiction.`,
  srv: `1. This is a one-time, on-call service quotation and does not constitute an AMC.
2. Site visit charges are payable even if the customer decides not to proceed with the repair.
3. Spare parts are subject to availability; lead time will be communicated separately.
4. Payment due on completion of service, prior to closing the service call.
5. GST as applicable will be charged as per prevailing government rates.
6. This quotation is subject to Bengaluru jurisdiction.`,
  setup: `1. Prices are valid for 15 days from the date of this quotation.
2. 40% advance on order confirmation, 40% on material delivery, 20% on commissioning.
3. Delivery & installation within 7-15 working days of advance receipt, subject to site readiness.
4. {WARRANTY}
5. Additional wiring beyond scope, and any statutory liaison charges (if any) are billed extra.
6. GST as applicable will be charged as per prevailing government rates on the date of invoicing.
7. This quotation is subject to Bengaluru jurisdiction.`,
  sale: `1. Prices are valid for 15 days from the date of this quotation.
2. 100% payment due on or before delivery, unless otherwise agreed in writing.
3. This is a supply-only quotation; installation, wiring, and commissioning are not included unless separately specified.
4. {WARRANTY}
5. Goods once sold are non-returnable except for manufacturing defects covered under OEM warranty.
6. GST as applicable will be charged as per prevailing government rates on the date of invoicing.
7. This quotation is subject to Bengaluru jurisdiction.`,
  pm: `1. This is a one-time Preventive Maintenance service and does not constitute an AMC.
2. Visit is scheduled by mutual appointment; rescheduling due to site unavailability may incur revisit charges.
3. Any faults or parts requiring replacement identified during the visit are quoted and billed separately.
4. Payment due on completion of the visit.
5. GST as applicable will be charged as per prevailing government rates.
6. This quotation is subject to Bengaluru jurisdiction.`,
  stin: `1. This is a one-time site inspection/assessment visit and does not include any repair, installation, or maintenance work.
2. Findings and recommendations are shared as an inspection report; any follow-up work will be quoted separately.
3. Inspection charges are payable regardless of whether the customer proceeds with follow-up work.
4. Payment due on completion of the visit.
5. GST as applicable will be charged as per prevailing government rates.
6. This quotation is subject to Bengaluru jurisdiction.`,
  gsr: `1. This is a one-time general service quotation for the scope described above.
2. Any additional work or parts identified during the service are quoted and billed separately.
3. Service charges are payable regardless of whether further work is undertaken.
4. Payment due on completion of the service.
5. GST as applicable will be charged as per prevailing government rates.
6. This quotation is subject to Bengaluru jurisdiction.`,
  misc: `1. Prices and scope are as mutually agreed for this custom item/service.
2. Payment terms: as agreed with the customer, unless specified above.
3. {WARRANTY}
4. GST as applicable will be charged as per prevailing government rates on the date of invoicing.
5. This quotation is subject to Bengaluru jurisdiction.`,
};

/** Built-in default terms text for a For key (custom keys fall back to misc). */
export function baseTermsOf(engagement: EngagementKey): string {
  return engagement in BASE_TERMS
    ? BASE_TERMS[engagement as BuiltinEngagementKey]
    : BASE_TERMS.misc;
}

/** Business Profile terms & notes per "For" (engagement); a missing or blank entry uses BASE_TERMS. */
export type ProfileQuoteTerms = Partial<Record<EngagementKey, string>>;

export function buildTerms(
  category: CategoryKey,
  engagement: EngagementKey,
  profileTerms?: ProfileQuoteTerms | null,
): string {
  const custom = profileTerms?.[engagement]?.trim();
  const baseTerms =
    (engagement in BASE_TERMS ? BASE_TERMS[engagement as BuiltinEngagementKey] : undefined) ||
    BASE_TERMS.misc;
  const warranty =
    (category in WARRANTY_TEXT ? WARRANTY_TEXT[category as BuiltinCategoryKey] : undefined) ||
    WARRANTY_TEXT.other;
  return (custom || baseTerms).replace("{WARRANTY}", warranty);
}

/**
 * One entry per "For" for configuring terms: the composer label(s) and the categories that offer it.
 * Labels repeat across engagements (e.g. "Installation" is EPC for Solar, Setup for UPS/Inverter).
 */
export function quoteTermsForOptions(): Array<{
  key: EngagementKey;
  label: string;
  categories: string;
}> {
  return (Object.keys(ENGAGEMENTS) as BuiltinEngagementKey[]).map((key) => {
    const cats = (Object.keys(CATEGORY_ENGAGEMENTS) as BuiltinCategoryKey[]).filter((c) =>
      CATEGORY_ENGAGEMENTS[c].includes(key),
    );
    const labels = [...new Set(cats.map((c) => engMeta(c, key).label))];
    return {
      key,
      label: labels.length ? labels.join(" / ") : ENGAGEMENTS[key].label,
      categories: cats.map((c) => CATEGORIES[c].label).join(", "),
    };
  });
}

export const INDIAN_STATES = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Chandigarh",
  "Puducherry",
];

export const DEFAULT_COMPANY: CompanyProfileV1 = {
  name: "Your Company",
  logo: null,
  logoLarge: null,
  letterheadLogoMode: "large",
  tagline: "Quotations · Service · Sales",
  address: "",
  state: "Karnataka",
  gstin: "",
  landline: "",
  phone: "",
  email: "",
  salesEmail: "",
  managerEmail: "",
  website: "",
  quotePrefix: "QT",
  place: "Bengaluru",
  includeClientInQuoteNo: false,
  clientQuoteNoSource: "code",
  quoteNumbering: { format: "legacy", companyCode: "", productCode: "QT", dateSeparator: "/" },
  documentAccentColor: "#0f3d3e",
  documentTextTone: "standard",
  documentFontFamily: "",
  documentFontSize: 12,
  documentFontWeight: 400,
  bankName: "",
  bankBranch: "",
  bankAccount: "",
  bankIfsc: "",
  bankUpi: "",
  authorizedSignatureUrl: null,
  showGstinOnQuotation: true,
  documentFooter: { ...DEFAULT_DOCUMENT_FOOTER },
};

/** Fields we pull from the operator Business Profile for letterhead branding. */
export type BusinessProfileBrandSource = {
  businessName?: string | null;
  logo?: string | null;
  logoLarge?: string | null;
  letterheadLogoMode?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  state?: string | null;
  stateCode?: string | null;
  pincode?: string | null;
  gstin?: string | null;
  phone?: string | null;
  email?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccount?: string | null;
  bankIfsc?: string | null;
  bankUpi?: string | null;
  authorizedSignatureUrl?: string | null;
  documentAccentColor?: string | null;
  documentTextTone?: string | null;
  documentFontFamily?: string | null;
  documentFontSize?: number | null;
  documentFontWeight?: number | null;
  documentFooter?: unknown;
  showGstinOnQuotation?: boolean | number | string | null;
  quoteNumbering?: unknown;
};

/**
 * Business Profile name, logos, phone and email always win so quotation
 * letterhead / footer stay aligned with /profile. Other letterhead fields fill
 * from the profile only when the quotation company record still has blanks.
 */
export function mergeCompanyFromBusinessProfile(
  company: CompanyProfileV1,
  profile: BusinessProfileBrandSource | null | undefined,
): CompanyProfileV1 {
  if (!profile) {
    return {
      ...DEFAULT_COMPANY,
      ...company,
      logo: company.logo ?? null,
      logoLarge: company.logoLarge ?? null,
      letterheadLogoMode: normalizeLetterheadLogoMode(company.letterheadLogoMode),
      documentAccentColor: normalizeDocumentAccentColor(
        company.documentAccentColor ?? DEFAULT_COMPANY.documentAccentColor,
      ),
      documentTextTone: normalizeDocumentTextTone(company.documentTextTone),
      documentFooter: normalizeDocumentFooter(company.documentFooter),
      showGstinOnQuotation: normalizeShowGstinOnQuotation(company.showGstinOnQuotation),
      quoteNumbering: normalizeQuoteNumbering(company.quoteNumbering, company.name),
    };
  }

  const base = {
    ...DEFAULT_COMPANY,
    ...company,
    logo: company.logo ?? null,
    logoLarge: company.logoLarge ?? null,
  };
  const addressFromProfile = formatLetterheadAddress({
    addressLine1: profile.addressLine1,
    addressLine2: profile.addressLine2,
    state: profile.state,
    pincode: profile.pincode,
  });
  const name = (profile.businessName ?? "").trim();
  const prefixFromName = name.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();

  return {
    ...base,
    name: name || base.name,
    logo: profile.logo || base.logo || null,
    logoLarge: profile.logoLarge || base.logoLarge || null,
    letterheadLogoMode: normalizeLetterheadLogoMode(
      profile.letterheadLogoMode ?? base.letterheadLogoMode,
    ),
    // Profile registered address (incl. State + pincode on line 2) wins for letterhead.
    address: addressFromProfile || base.address,
    state: base.state.trim() && base.state !== DEFAULT_COMPANY.state ? base.state : profile.state || base.state,
    gstin: base.gstin.trim() ? base.gstin : profile.gstin || base.gstin,
    phone: String(profile.phone ?? "").trim() || base.phone,
    email: String(profile.email ?? "").trim() || base.email,
    quotePrefix:
      base.quotePrefix && base.quotePrefix !== DEFAULT_COMPANY.quotePrefix
        ? base.quotePrefix
        : prefixFromName || base.quotePrefix,
    documentAccentColor: normalizeDocumentAccentColor(
      profile.documentAccentColor ?? base.documentAccentColor,
    ),
    documentTextTone: normalizeDocumentTextTone(profile.documentTextTone ?? base.documentTextTone),
    documentFontFamily:
      String(profile.documentFontFamily ?? base.documentFontFamily ?? "").trim() ||
      base.documentFontFamily,
    documentFontSize:
      Number(profile.documentFontSize ?? base.documentFontSize ?? DEFAULT_COMPANY.documentFontSize) ||
      DEFAULT_COMPANY.documentFontSize,
    documentFontWeight:
      Number(profile.documentFontWeight ?? base.documentFontWeight ?? DEFAULT_COMPANY.documentFontWeight) ||
      DEFAULT_COMPANY.documentFontWeight,
    bankName: base.bankName?.trim() ? base.bankName : profile.bankName || base.bankName || "",
    bankBranch: base.bankBranch?.trim() ? base.bankBranch : profile.bankBranch || base.bankBranch || "",
    bankAccount: base.bankAccount?.trim()
      ? base.bankAccount
      : profile.bankAccount || base.bankAccount || "",
    bankIfsc: base.bankIfsc?.trim() ? base.bankIfsc : profile.bankIfsc || base.bankIfsc || "",
    bankUpi: base.bankUpi?.trim() ? base.bankUpi : profile.bankUpi || base.bankUpi || "",
    authorizedSignatureUrl:
      base.authorizedSignatureUrl || profile.authorizedSignatureUrl || null,
    documentFooter: normalizeDocumentFooter(profile.documentFooter ?? base.documentFooter),
    showGstinOnQuotation: normalizeShowGstinOnQuotation(
      profile.showGstinOnQuotation ?? base.showGstinOnQuotation,
    ),
    quoteNumbering: normalizeQuoteNumbering(
      profile.quoteNumbering ?? base.quoteNumbering,
      name || base.name,
    ),
  };
}
