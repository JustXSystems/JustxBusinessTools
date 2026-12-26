import type { QuotationEmailTemplateId } from "@/lib/quotation-email-templates";
import {
  corporateMessageFromLegacyParts,
  DEFAULT_CORPORATE_EMAIL_CLOSING,
  DEFAULT_CORPORATE_EMAIL_INTRO,
  DEFAULT_CORPORATE_EMAIL_MESSAGE,
  DEFAULT_QUOTATION_EMAIL_TEMPLATE,
  normalizeQuotationEmailTemplateId,
} from "@/lib/quotation-email-templates";
import {
  DEFAULT_CLOCK_DISPLAY_FORMAT,
  DEFAULT_CLOCK_DISPLAY_VISIBLE,
  normalizeClockDisplaySettings,
  type ClockDisplaySettings,
} from "@/lib/clock-display";
import {
  DEFAULT_FLASH_ERROR_SECONDS,
  DEFAULT_FLASH_OK_SECONDS,
  normalizeFlashDisplaySettings,
  type FlashDisplaySettings,
} from "@/lib/flash-display";
import { DEFAULT_PAGE_WIDTH_PCT, type PageLayoutSettings } from "@/lib/page-layout";
import { DEFAULT_NAV_LAUNCHER_STYLE, type NavLauncherSettings } from "@/lib/nav-launcher";
import {
  DEFAULT_HOME_HERO_CARD_SETTINGS,
  type HomeHeroCardSettings,
} from "@/lib/home-hero-card";
import { DEFAULT_DOCUMENT_FOOTER, type DocumentFooterSettings } from "@/lib/document-footer";
import type { QuoteTaxonomy } from "@/lib/ims/quote-taxonomy";
import type { QuoteNumberingSettings } from "@jbt/shared";
import {
  DEFAULT_LETTERHEAD_LOGO_MODE,
  type LetterheadLogoMode,
} from "@/lib/letterhead-logo";

export type { LetterheadLogoMode };

export type BusinessProfileSendSettings = {
  whatsappNumbers: Array<{ id: string; label: string; phone: string }>;
  /** WhatsApp chat text template (supports {{placeholders}}). */
  whatsappMessage: string;
  email: {
    to: string;
    cc: string;
    subject: string;
    message: string;
    /**
     * Outbound email format for all tools (Send Via → Email).
     * `corporate` = HTML + text; `plain` = text-only.
     */
    templateId: QuotationEmailTemplateId;
    /**
     * Corporate HTML message template ({{placeholders}} + optional
     * {{quoteSummaryBlock}}, {{lineItemsBlock}}, {{quoteLinkBlock}}).
     */
    corporateMessage: string;
    /** @deprecated Migrated into corporateMessage — kept for stored JSON compat. */
    intro: string;
    /** @deprecated Migrated into corporateMessage — kept for stored JSON compat. */
    closing: string;
    /**
     * Reply-To for webhook delivery. Blank = company sales/email.
     * Plain addresses only (comma-separated ok).
     */
    replyTo: string;
  };
  googleDrive: {
    folderId: string;
    folderLabel: string;
  };
  /**
   * Daily email to the quotation's Prepared By user when Follow-up date = today.
   * Sent by the server scheduler via the profile Email webhook (Path A).
   */
  followUpReminder: {
    enabled: boolean;
    /** CC every active Owner-role user. */
    ccOwners: boolean;
    /** Extra CC addresses (comma-separated). */
    cc: string;
    subject: string;
    message: string;
  };
};

export const FOLLOW_UP_REMINDER_PLACEHOLDERS: Array<{ key: string; description: string }> = [
  { key: "preparedBy", description: "Prepared By on the quotation" },
  { key: "quoteNo", description: "Quotation number" },
  { key: "followUpDate", description: "Follow-up date (today)" },
  { key: "customerName", description: "Customer name" },
  { key: "customerCompany", description: "Customer company" },
  { key: "customerPhone", description: "Customer phone" },
  { key: "customerEmail", description: "Customer email" },
  { key: "typeLabel", description: "Category · engagement" },
  { key: "date", description: "Quotation date" },
  { key: "validTill", description: "Valid till" },
  { key: "grandTotal", description: "Grand total" },
  { key: "status", description: "Quotation status" },
  { key: "companyName", description: "Business name" },
  { key: "companyPhone", description: "Company phone" },
  { key: "companyEmail", description: "Company email" },
  { key: "quotationLink", description: "Link to the Quotation tool" },
];

export const DEFAULT_FOLLOW_UP_REMINDER_SUBJECT =
  "Follow-up due today: Quotation {{quoteNo}} — {{customerName}}";

export const DEFAULT_FOLLOW_UP_REMINDER_MESSAGE = `Hi {{preparedBy}},

This is a reminder that the quotation below is due for follow-up today ({{followUpDate}}).

* Quotation No.: {{quoteNo}}
* Customer: {{customerName}}
* Customer Phone: {{customerPhone}}
* Customer Email: {{customerEmail}}
* Type: {{typeLabel}}
* Quotation Date: {{date}}
* Valid Till: {{validTill}}
* Grand Total: ₹{{grandTotal}}
* Status: {{status}}

Open Quotation tool: {{quotationLink}}

This is an automated reminder from {{companyName}}.`;

/** Legacy closing lines right after Regards — upgraded while keeping any following extras. */
const LEGACY_SIG_NAME = /^\{\{\s*companyName\s*\}\}$/;
const LEGACY_SIG_PHONE = /^\{\{\s*companyPhone\s*\}\}$/;
const NEW_SIG_USER = /^\{\{\s*LoggedinUserName\s*\}\}$/;
const NEW_SIG_COMPANY = /^\{\{\s*companyName\s*\}\}$/;
const NEW_SIG_USER_PHONE = /^\{\{\s*LogginUserPhonenumber\s*\}\}$/;
/** Accidental one-line merge from an earlier upgrade. */
const CORRUPT_USER_PHONE = /^\{\{\s*LogginUserPhonenumber\s*\}\}\s*,\s*\{\{\s*companyPhone\s*\}\}$/;

export const DEFAULT_SEND_SIGNATURE = `Regards,
{{LoggedinUserName}}
{{companyName}}
{{LogginUserPhonenumber}}`;

const DEFAULT_SIGNATURE_LINES = [
  "{{LoggedinUserName}}",
  "{{companyName}}",
  "{{LogginUserPhonenumber}}",
];

/**
 * Upgrade only the first three signature lines after Regards / Warm regards.
 * Any extra lines below the phone line are left unchanged.
 */
export function upgradeSendTemplateSignature(template: string): string {
  const eol = template.includes("\r\n") ? "\r\n" : "\n";
  const lines = template.split(/\r?\n/);
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    if (!/^(Warm\s+)?Regards,\s*$/i.test(lines[i].trim())) continue;

    const a = (lines[i + 1] ?? "").trim();
    const b = (lines[i + 2] ?? "").trim();
    const c = (lines[i + 3] ?? "").trim();

    // Already on the new 3-line shape.
    if (NEW_SIG_USER.test(a) && NEW_SIG_COMPANY.test(b) && NEW_SIG_USER_PHONE.test(c)) {
      continue;
    }

    // Fix corrupt "{{LogginUserPhonenumber}}, {{companyPhone}}" on one line.
    if (NEW_SIG_USER.test(a) && NEW_SIG_COMPANY.test(b) && CORRUPT_USER_PHONE.test(c)) {
      lines[i + 3] = "{{LogginUserPhonenumber}}";
      changed = true;
      continue;
    }

    // Legacy: Regards + companyName + companyPhone (+ optional extras after).
    if (LEGACY_SIG_NAME.test(a) && LEGACY_SIG_PHONE.test(b)) {
      lines.splice(i + 1, 2, ...DEFAULT_SIGNATURE_LINES);
      changed = true;
      i += 3;
      continue;
    }
  }

  return changed ? lines.join(eol) : template;
}

export const DEFAULT_WHATSAPP_MESSAGE = `Hi {{customerName}},

Please find our quotation details:

• Quotation No.: {{quoteNo}}
• Type: {{typeLabel}}
• Date: {{date}}
• Valid Till: {{validTill}}
• Grand Total: ₹{{grandTotal}} ({{grandTotalWords}})

I am attaching the PDF quotation. Please review and confirm.

${DEFAULT_SEND_SIGNATURE}`;

export const DEFAULT_SEND_SETTINGS: BusinessProfileSendSettings = {
  whatsappNumbers: [],
  whatsappMessage: DEFAULT_WHATSAPP_MESSAGE,
  email: {
    to: "",
    cc: "",
    subject: "{{companyName}} — Quotation {{quoteNo}}",
    templateId: DEFAULT_QUOTATION_EMAIL_TEMPLATE,
    corporateMessage: DEFAULT_CORPORATE_EMAIL_MESSAGE,
    intro: DEFAULT_CORPORATE_EMAIL_INTRO,
    closing: DEFAULT_CORPORATE_EMAIL_CLOSING,
    replyTo: "",
    message: `Dear {{customerName}},

Please find our quotation details below:

* Quotation No.: {{quoteNo}}
* Type: {{typeLabel}}
* Date: {{date}}
* Valid Till: {{validTill}}
* Grand Total: ₹{{grandTotal}} ({{grandTotalWords}})

We look forward to your confirmation.

${DEFAULT_SEND_SIGNATURE}`,
  },
  googleDrive: {
    folderId: "",
    folderLabel: "",
  },
  followUpReminder: {
    enabled: false,
    ccOwners: true,
    cc: "",
    subject: DEFAULT_FOLLOW_UP_REMINDER_SUBJECT,
    message: DEFAULT_FOLLOW_UP_REMINDER_MESSAGE,
  },
};

export type BusinessProfile = {
  id: number;
  /** Compact company mark (nav / icon / letterhead fallback). */
  logo: string | null;
  /** Optional wordmark (logo + company name) for document letterheads. */
  logoLarge: string | null;
  /**
   * Admin/owner switch for Live Preview / PDF letterheads:
   * `large` prefers logoLarge when set; `mark` always uses logo.
   */
  letterheadLogoMode: LetterheadLogoMode;
  businessName: string;
  addressLine1: string | null;
  addressLine2: string | null;
  gstin: string | null;
  pan: string | null;
  state: string | null;
  stateCode: string | null;
  /** PIN / ZIP for letterhead Address line 2 (Live Preview / PDF). */
  pincode: string | null;
  phone: string | null;
  email: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccount: string | null;
  bankIfsc: string | null;
  bankUpi: string | null;
  terms: string | null;
  /**
   * Quotation V1 terms & notes per "For" (engagement key such as `amc`, `sale`).
   * A missing key uses the built-in terms for that "For". Owner / Admin edit.
   */
  quoteTerms: Partial<Record<string, string>>;
  /**
   * Shared Category + For taxonomy (also edited in IMS Settings → Quotations).
   * Same DB column drives Quotation V1, IMS Quotes, Enquiries, CRM Service.
   */
  quoteTaxonomy: QuoteTaxonomy;
  /**
   * Per-profile quotation numbering. Default `legacy` keeps the current
   * PREFIX-CAT/ENG-YYYY/MM-0001 shape. `structured` uses
   * COMPANY-PRODUCT-CLIENT-CATEGORY-YYYY/MM-0001. `dateSeparator` can be `/`, `-`, or blank.
   */
  quoteNumbering: QuoteNumberingSettings;
  /**
   * Accent used on tool document previews and generated PDFs
   * (quote-sheet headings, borders, table headers, site-survey report, etc.).
   * `#rrggbb`; defaults to quotation teal `#0f3d3e`.
   */
  documentAccentColor: string;
  /**
   * Secondary text on the on-screen quotation preview: `standard` keeps the soft gray,
   * `dark` renders it near-black for readability.
   */
  documentTextTone: "standard" | "dark";
  /** Quotation / PDF body font family (allowlisted CSS family name). */
  documentFontFamily: string;
  /** Quotation sheet base font size in px (10–14). */
  documentFontSize: number;
  /** Quotation sheet body font weight (400/500/600/700). */
  documentFontWeight: number;
  /** Authorized signature image URL printed on quotations. */
  authorizedSignatureUrl: string | null;
  /**
   * When false, omit GSTIN on quotation live preview and PDF
   * (letterhead and customer details). Undefined / missing defaults to show.
   */
  showGstinOnQuotation: boolean;
  /**
   * Quotation sign-off footer: template and which details of the
   * Prepared by employee (name, mobile, email) are printed.
   */
  documentFooter: DocumentFooterSettings;
  /**
   * UI theme override for this Business Profile.
   * `null` = inherit Admin (organization) active theme.
   * Otherwise a built-in preset name, or `saved:{orgThemeId}` for a saved org theme.
   */
  themePreset: string | null;
  /** Built-in presets (from GET /profile). */
  themePresets?: Array<{ name: string; tokens: Record<string, string> }>;
  /** Saved organization themes available as overrides. */
  orgThemes?: Array<{
    id: number;
    name: string;
    isActive: boolean;
    key: string;
    tokens?: Record<string, string>;
  }>;
  /** Admin-active organization theme tokens (for “Org default” preview). */
  organizationTheme?: Record<string, string> | null;
  /**
   * Footer chrome: live date/time next to Powered by.
   * Owner/Admin toggles visibility and picks a format (IST).
   */
  clockDisplay: ClockDisplaySettings;
  /**
   * How long top-right error/success banners stay visible (seconds).
   * Staff can always Close early.
   */
  flashDisplay: FlashDisplaySettings;
  /** How much of the free side margin the Home page may use (0 = standard column, 100 = full width). */
  pageLayout: PageLayoutSettings;
  /** Look of the floating nav launcher when the sidebar is minimized. */
  navLauncher: NavLauncherSettings;
  /** Operator & workspace details card shown on the right half of the Home hero. */
  homeHeroCard: HomeHeroCardSettings;
  /** Tools shown on home. null = all tools (legacy profiles). */
  homeToolIds: string[] | null;
  /** Profile-level WhatsApp / Email / Google Drive defaults for all tools. */
  sendSettings: BusinessProfileSendSettings;
  /**
   * Target folder for tool artifacts (UNC or absolute path).
   * Written by desktop sync agent / File System Access — not by the SaaS server.
   */
  downloadFolder: string | null;
  /** How company delivery handles an existing file with the same name (Drive revisions / UNC / FSA). */
  downloadFolderConflictPolicy: "rename" | "skip" | "overwrite";
  /**
   * Automatic delivery mode (cloud-first).
   * `auto` picks Google Drive → webhook → UNC agent based on what is configured.
   */
  artifactDestination: "auto" | "google_drive" | "webhook" | "unc_agent" | "none";
  /** Corporate webhook (Power Automate / n8n / SharePoint flow) for **PDF file** delivery. */
  artifactWebhookUrl: string | null;
  artifactWebhookSecretConfigured?: boolean;
  /**
   * Quotation **email** webhook (Path A) for this Business Profile / company.
   * Per-GSTIN Power Automate / n8n URL — not the same as artifactWebhookUrl.
   * Falls back to Admin → Integrations / EMAIL_WEBHOOK_URL when empty.
   */
  emailWebhookUrl: string | null;
  delivery?: {
    artifactDestination: string;
    effectiveDestination: string;
    automationReady: boolean;
    googleDrive: {
      folderId: string;
      folderLabel: string;
      serverConfigured: boolean;
      serviceAccountEmail: string | null;
    };
    webhook: { url: string | null; secretConfigured: boolean };
  } | null;
};

export const EMPTY_PROFILE: BusinessProfile = {
  id: 1,
  logo: null,
  logoLarge: null,
  letterheadLogoMode: DEFAULT_LETTERHEAD_LOGO_MODE,
  businessName: "",
  addressLine1: null,
  addressLine2: null,
  gstin: null,
  pan: null,
  state: null,
  stateCode: null,
  pincode: null,
  phone: null,
  email: null,
  bankName: null,
  bankBranch: null,
  bankAccount: null,
  bankIfsc: null,
  bankUpi: null,
  terms: null,
  quoteTerms: {},
  // Normalized on profile load/save via normalizeQuoteTaxonomy (avoids catalog↔profile cycle).
  quoteNumbering: { format: "legacy", companyCode: "", productCode: "QT", dateSeparator: "/" },
  quoteTaxonomy: {
    categories: [],
    engagements: [],
    byCategory: {
      solar: ["epc"],
      ups: ["setup"],
      battery: ["sale"],
      inverter: ["setup"],
      other: ["sale"],
    },
    labelOverrides: {},
  },
  documentAccentColor: "#0f3d3e",
  documentTextTone: "standard",
  documentFontFamily: "",
  documentFontSize: 12,
  documentFontWeight: 400,
  authorizedSignatureUrl: null,
  showGstinOnQuotation: true,
  documentFooter: { ...DEFAULT_DOCUMENT_FOOTER },
  themePreset: null,
  themePresets: [],
  orgThemes: [],
  organizationTheme: null,
  clockDisplay: {
    visible: DEFAULT_CLOCK_DISPLAY_VISIBLE,
    format: DEFAULT_CLOCK_DISPLAY_FORMAT,
  },
  flashDisplay: {
    errorSeconds: DEFAULT_FLASH_ERROR_SECONDS,
    okSeconds: DEFAULT_FLASH_OK_SECONDS,
  },
  pageLayout: { widthPct: DEFAULT_PAGE_WIDTH_PCT },
  navLauncher: { style: DEFAULT_NAV_LAUNCHER_STYLE },
  homeHeroCard: {
    visible: DEFAULT_HOME_HERO_CARD_SETTINGS.visible,
    fields: { ...DEFAULT_HOME_HERO_CARD_SETTINGS.fields },
  },
  homeToolIds: null,
  sendSettings: {
    ...DEFAULT_SEND_SETTINGS,
    whatsappMessage: DEFAULT_SEND_SETTINGS.whatsappMessage,
    email: { ...DEFAULT_SEND_SETTINGS.email },
    googleDrive: { ...DEFAULT_SEND_SETTINGS.googleDrive },
    followUpReminder: { ...DEFAULT_SEND_SETTINGS.followUpReminder },
  },
  downloadFolder: null,
  downloadFolderConflictPolicy: "overwrite",
  artifactDestination: "auto",
  artifactWebhookUrl: null,
  artifactWebhookSecretConfigured: false,
  emailWebhookUrl: null,
  delivery: null,
};

export function normalizeSendSettings(
  send: Partial<BusinessProfileSendSettings> | null | undefined,
): BusinessProfileSendSettings {
  const src = send && typeof send === "object" ? send : {};
  const emailRaw =
    src.email && typeof src.email === "object"
      ? (src.email as Partial<BusinessProfileSendSettings["email"]>)
      : {};
  const driveRaw =
    src.googleDrive && typeof src.googleDrive === "object"
      ? (src.googleDrive as Partial<BusinessProfileSendSettings["googleDrive"]>)
      : {};
  const numbers = Array.isArray(src.whatsappNumbers) ? src.whatsappNumbers : [];
  const reminderRaw =
    src.followUpReminder && typeof src.followUpReminder === "object"
      ? (src.followUpReminder as Partial<BusinessProfileSendSettings["followUpReminder"]>)
      : {};
  return {
    whatsappNumbers: numbers.map((n) => ({
      id: String((n as { id?: string }).id ?? Math.random().toString(36).slice(2, 9)),
      label: String((n as { label?: string }).label ?? "").trim(),
      phone: String((n as { phone?: string }).phone ?? "").trim(),
    })),
    whatsappMessage:
      upgradeSendTemplateSignature(
        String(
          (src as { whatsappMessage?: string }).whatsappMessage ??
            DEFAULT_SEND_SETTINGS.whatsappMessage,
        ).trim() || DEFAULT_WHATSAPP_MESSAGE,
      ),
    email: {
      to: String(emailRaw.to ?? DEFAULT_SEND_SETTINGS.email.to).trim(),
      cc: String(emailRaw.cc ?? DEFAULT_SEND_SETTINGS.email.cc).trim(),
      subject: String(emailRaw.subject ?? DEFAULT_SEND_SETTINGS.email.subject),
      message: upgradeSendTemplateSignature(
        String(emailRaw.message ?? DEFAULT_SEND_SETTINGS.email.message),
      ),
      templateId: normalizeQuotationEmailTemplateId(
        emailRaw.templateId ?? DEFAULT_SEND_SETTINGS.email.templateId,
      ),
      corporateMessage: resolveCorporateEmailMessage({
        corporateMessage: String(emailRaw.corporateMessage ?? "").trim(),
        intro: String(emailRaw.intro ?? DEFAULT_SEND_SETTINGS.email.intro),
        closing: String(emailRaw.closing ?? DEFAULT_SEND_SETTINGS.email.closing),
      }),
      intro:
        String(emailRaw.intro ?? DEFAULT_SEND_SETTINGS.email.intro).trim() ||
        DEFAULT_CORPORATE_EMAIL_INTRO,
      closing:
        String(emailRaw.closing ?? DEFAULT_SEND_SETTINGS.email.closing).trim() ||
        DEFAULT_CORPORATE_EMAIL_CLOSING,
      replyTo: String(emailRaw.replyTo ?? DEFAULT_SEND_SETTINGS.email.replyTo).trim(),
    },
    googleDrive: {
      folderId: String(driveRaw.folderId ?? "").trim(),
      folderLabel: String(driveRaw.folderLabel ?? "").trim(),
    },
    followUpReminder: {
      enabled: reminderRaw.enabled === true,
      ccOwners: reminderRaw.ccOwners !== false,
      cc: String(reminderRaw.cc ?? ""),
      subject: String(reminderRaw.subject ?? DEFAULT_FOLLOW_UP_REMINDER_SUBJECT),
      message: String(reminderRaw.message ?? DEFAULT_FOLLOW_UP_REMINDER_MESSAGE),
    },
  };
}

export function fillSendTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => vars[key] ?? "");
}

/** Effective corporate message template (new field or legacy intro/closing). */
export function resolveCorporateEmailMessage(parts: {
  corporateMessage?: string;
  intro?: string;
  closing?: string;
}): string {
  const direct = String(parts.corporateMessage ?? "").trim();
  if (direct) return direct;
  return corporateMessageFromLegacyParts(
    String(parts.intro ?? DEFAULT_CORPORATE_EMAIL_INTRO),
    String(parts.closing ?? DEFAULT_CORPORATE_EMAIL_CLOSING),
  );
}

export function extractDriveFolderId(raw: string) {
  const v = raw.trim();
  const m = v.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  return v.replace(/\?.*$/, "").trim();
}

export const INDIAN_STATES: Array<[string, string]> = [
  ["Jammu and Kashmir", "01"], ["Himachal Pradesh", "02"], ["Punjab", "03"], ["Chandigarh", "04"],
  ["Uttarakhand", "05"], ["Haryana", "06"], ["Delhi", "07"], ["Rajasthan", "08"], ["Uttar Pradesh", "09"],
  ["Bihar", "10"], ["Sikkim", "11"], ["Arunachal Pradesh", "12"], ["Nagaland", "13"], ["Manipur", "14"],
  ["Mizoram", "15"], ["Tripura", "16"], ["Meghalaya", "17"], ["Assam", "18"], ["West Bengal", "19"],
  ["Jharkhand", "20"], ["Odisha", "21"], ["Chhattisgarh", "22"], ["Madhya Pradesh", "23"], ["Gujarat", "24"],
  ["Daman and Diu", "25"], ["Dadra and Nagar Haveli", "26"], ["Maharashtra", "27"], ["Andhra Pradesh", "28"],
  ["Karnataka", "29"], ["Goa", "30"], ["Lakshadweep", "31"], ["Kerala", "32"], ["Tamil Nadu", "33"],
  ["Puducherry", "34"], ["Andaman and Nicobar Islands", "35"], ["Telangana", "36"], ["Andhra Pradesh (New)", "37"],
  ["Ladakh", "38"],
];
