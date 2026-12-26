import type { BusinessProfileSendSettings } from "@/lib/types/business-profile";
import type { DocumentFooterSettings } from "@/lib/document-footer";
import type { QuoteNumberingSettings } from "@jbt/shared";

/** Built-in or tenant-custom taxonomy key (slug, max 24). */
export type CategoryKey = string;
/** Built-in or tenant-custom For/engagement key (slug, max 24). */
export type EngagementKey = string;

export type BuiltinCategoryKey = "solar" | "ups" | "battery" | "inverter" | "other";
export type BuiltinEngagementKey =
  | "epc"
  | "amc"
  | "srv"
  | "setup"
  | "sale"
  | "pm"
  | "stin"
  | "gsr"
  | "misc";

export type QuoteStatus = "draft" | "submitted" | "sent" | "approved" | "rejected";

export type QuoteItem = {
  id: string;
  desc: string;
  hsn?: string;
  unit?: string;
  qty: number | string;
  rate: number | string;
  gst: number | string;
  discount?: number | string;
};

export type QuoteCustomer = {
  name: string;
  company: string;
  /** Short client / party code used in quotation numbers (optional). */
  code: string;
  address: string;
  /** City / locality; list UI falls back to state when blank. */
  city: string;
  state: string;
  /** ISO country display name (defaults to India). */
  country: string;
  gstin: string;
  phone: string;
  email: string;
};

export type ExtraCharge = {
  label: string;
  amount: number | string;
  gst: number | string;
};

export type GstOverride = {
  mode: "auto" | "manual";
  cgst: number | string | null;
  sgst: number | string | null;
  igst: number | string | null;
};

/** Document-level discount applied after line discounts, before GST. */
export type DocumentDiscount = {
  mode: "percent" | "fixed";
  value: number | string;
};

/** How grand total is rounded to a whole rupee (or left in paise). */
export type RoundOffMode = "off" | "nearest" | "manual";

export type HistoryEvent = { ts: string; event: string };

export type QuotationV1 = {
  id: string;
  category: CategoryKey;
  engagement: EngagementKey;
  categoryCustomLabel: string;
  /** Free-text details when For is Other (`misc` / custom Other). */
  engagementCustomLabel: string;
  /**
   * Frozen "Category — For" line for preview/PDF when taxonomy is unavailable
   * (public approve link, older clients). Prefer live taxonomy labels when editing.
   */
  typeDisplayLabel?: string;
  status: QuoteStatus;
  quoteNo: string | null;
  date: string;
  validTill: string;
  /** Optional CRM follow-up date (separate from Valid Till). */
  followUpDate: string;
  preparedBy: string;
  /** Sender contact printed by the Business Profile footer template; seeded from the logged-in user. */
  preparedByPhone?: string;
  preparedByEmail?: string;
  /** Set by the server on first save; only this user may change the signature afterwards. */
  createdByUserId?: number;
  /** Shared Party Registry id (IMS Suppliers & Customers / BOS). */
  partyId?: string;
  customer: QuoteCustomer;
  items: QuoteItem[];
  extraCharge: ExtraCharge;
  /** Totals row label for negative line amounts; blank falls back to the default. */
  buybackLabel?: string;
  notes: string;
  /**
   * Progress-billing milestones copied onto the sales order on convert.
   * Prefer `pct` (0–100); use `amount` for fixed milestone invoices.
   */
  billingMilestones?: Array<{
    seq?: number;
    label: string;
    pct?: number | null;
    amount?: number | null;
  }>;
  /** Typed custom-field values keyed by Settings → custom field defs (entity=quotation). */
  customFields?: Record<string, string | number | boolean | null>;
  /** Seller GSTIN frozen on the quotation (Multi-GSTIN). */
  sellerGstin?: string | null;
  /** Document series code frozen on the quotation. */
  seriesCode?: string | null;
  /**
   * Short tax / currency note printed beside the totals on the quote sheet.
   * Undefined on older docs falls back to the built-in default; blank hides the note.
   */
  gstNote?: string;
  /**
   * When false, omit the GST / tax note beside totals on the live preview / PDF.
   * The stored note text is kept so it can be shown again later.
   * Undefined on older docs defaults to true (note shown when GST totals are shown).
   */
  showGstNote?: boolean;
  /**
   * When false, omit all GST on the live preview / PDF sheet: GST% and GST Amount
   * columns, CGST/SGST/IGST, Total GST, tax-treatment line, and the GST note.
   * Undefined on older docs defaults to true (GST shown).
   */
  showGstColumns?: boolean;
  /**
   * When false, omit Discount on the live preview / PDF sheet: Disc % column
   * and the document Discount totals row. Printed unit prices and Subtotal stay
   * net of the hidden discount so payable amounts still add up.
   * Undefined on older docs defaults to true.
   */
  showDiscountColumns?: boolean;
  /** Header discount (% of post-line taxable or fixed ₹); applied before GST. */
  documentDiscount?: DocumentDiscount;
  /**
   * Round-off behaviour. Undefined on older docs = nearest rupee (legacy).
   * `manual` uses {@link roundOffManual}.
   */
  roundOffMode?: RoundOffMode;
  /** Signed ₹ adjustment when {@link roundOffMode} is `manual`. */
  roundOffManual?: number | string;
  gstOverride: GstOverride;
  createdAt: string;
  updatedAt?: string;
  history: HistoryEvent[];
  approvalToken: string;
  financeSent: boolean;
  approvedAt?: string;
  approvedBy?: string;
  rejectedAt?: string;
  rejectedBy?: string;
  /** Letterhead frozen at save/send — used on public approve / PDF history. */
  companySnapshot?: CompanyProfileV1;
};

/** @deprecated Prefer Business Profile sendSettings — kept for letterhead snapshot compat. */
export type QuotationSendSettings = BusinessProfileSendSettings;
export type WhatsAppNumberEntry = BusinessProfileSendSettings["whatsappNumbers"][number];
export type QuotationEmailDefaults = BusinessProfileSendSettings["email"];
export type QuotationGoogleDriveSettings = BusinessProfileSendSettings["googleDrive"];

export type CompanyProfileV1 = {
  name: string;
  /** Business Profile logo URL (compact mark / letterhead fallback). */
  logo: string | null;
  /** Optional wordmark for letterheads when mode prefers large. */
  logoLarge?: string | null;
  /** Prefer large wordmark (`large`) or always use mark (`mark`). */
  letterheadLogoMode?: "mark" | "large";
  tagline: string;
  address: string;
  state: string;
  gstin: string;
  landline: string;
  phone: string;
  email: string;
  salesEmail: string;
  managerEmail: string;
  website: string;
  quotePrefix: string;
  place: string;
  /** When true, mint quote numbers with a client code/name segment. */
  includeClientInQuoteNo?: boolean;
  /** Prefer party/client code (`code`) or sanitized client name (`name`) in quote numbers. */
  clientQuoteNoSource?: "code" | "name";
  /** Business Profile quotation numbering; missing = current legacy format. */
  quoteNumbering?: QuoteNumberingSettings;
  /** Letterhead / sheet accent from Business Profile (`#rrggbb`). */
  documentAccentColor?: string;
  /** Business Profile preview text tone; `dark` replaces soft gray text with near-black. */
  documentTextTone?: "standard" | "dark";
  /** Quotation paper font family (CSS stack name or allowlisted family). */
  documentFontFamily?: string;
  /** Base body font size in px for the quote sheet (10–14). */
  documentFontSize?: number;
  /** Body font weight (400/500/600/700). */
  documentFontWeight?: number;
  /** Bank details printed on the quotation sheet when set. */
  bankName?: string;
  bankBranch?: string;
  bankAccount?: string;
  bankIfsc?: string;
  bankUpi?: string;
  /** Authorized signature image URL for the sign-off block. */
  authorizedSignatureUrl?: string | null;
  /**
   * When false, omit GSTIN on quotation live preview / PDF.
   * Undefined on older snapshots defaults to true (GSTIN shown).
   */
  showGstinOnQuotation?: boolean;
  /** Business Profile sign-off footer template. */
  documentFooter?: DocumentFooterSettings;
};

export type QuoteTotals = {
  /** Sum of positive line amounts (qty × rate) plus extra charge base; negative lines go to {@link oldBuybackLess}. */
  subtotal: number;
  /** Sum of positive per-line GST amounts on the quote sheet (items + extra charge). */
  subtotalGst: number;
  /** Line GST + document tax, or document CGST/SGST/IGST alone when those rates are entered. */
  totalGst: number;
  /** Sum of negative line amounts (qty × rate); zero or negative. Excluded from subtotal, taxable and GST; deducted from grand. */
  oldBuybackLess: number;
  /** Line discounts + document discount. */
  discountTotal: number;
  /** Line-level discount only (before document discount). */
  lineDiscountTotal: number;
  /** Document-level discount amount applied before GST. */
  documentDiscountAmount: number;
  /**
   * Taxable base after line + document discounts (+ extra charge base).
   * Manual CGST/SGST/IGST rates apply to this.
   */
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  totalTax: number;
  /**
   * Grand after discounts, GST, buyback, and round-off.
   * Identity: taxable + totalGst + roundOff - |oldBuybackLess|
   * Taxable is after line discounts, extra charge base, and document discount.
   * Subtotal stays gross for sheet display.
   */
  grand: number;
  roundOff: number;
  interState: boolean;
  isManual: boolean;
  exBase: number;
  exGstRate: number;
  exGstAmt: number;
  exTotal: number;
};

export type QuoteNotification = {
  id: string;
  quotationId: string;
  message: string;
  read: boolean;
  createdAt: string;
};

export type QuoteHistoryRow = {
  id: string;
  quotationId: string;
  quoteNo: string | null;
  customerName: string;
  typeLabel: string;
  status: string;
  grand: number;
  savedAt: string;
  /** create | update | status:(status) — set on new saves */
  action?: string;
  preparedBy?: string;
};
