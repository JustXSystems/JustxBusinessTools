import { Router } from "express";
import { pool } from "../db.js";
import { logAudit } from "../lib/audit.js";
import {
  ensureHomeToolIdsColumn,
  normalizeHomeToolIdsInput,
  parseHomeToolIds,
} from "../lib/home-tools.js";
import {
  ensureArtifactDeliverySchema,
  normalizeConflictPolicy,
  validateDownloadFolderPath,
} from "../lib/artifact-delivery.js";
import {
  ensureDeliveryConfigColumns,
  loadProfileDeliveryConfig,
  publicDeliveryConfig,
  validateWebhookUrl,
  type ArtifactDestination,
} from "../lib/artifact-dispatch.js";
import { ensureEmailWebhookUrlColumn } from "../lib/email-outbox.js";
import {
  ensureSendSettingsColumn,
  mergeSendSettingsPreservingDriveSecrets,
  migrateAllProfileSendSignatures,
  normalizeProfileSendSettings,
  publicSendSettings,
  serializeProfileSendSettings,
} from "../lib/profile-send-settings.js";
import {
  ensureDocumentAccentColorColumn,
  normalizeDocumentAccentColor,
  normalizeDocumentTextTone,
} from "../lib/document-accent.js";
import {
  ensureLetterheadLogoColumns,
  normalizeLetterheadLogoMode,
} from "../lib/letterhead-logo.js";
import { ensureDocumentFooterColumn, normalizeDocumentFooter } from "../lib/document-footer.js";
import {
  ensureShowGstinOnQuotationColumn,
  normalizeShowGstinOnQuotation,
} from "../lib/show-gstin-on-quotation.js";
import {
  ensureQuoteNumberingColumn,
  normalizeQuoteNumbering,
  serializeQuoteNumbering,
} from "../lib/quote-numbering.js";
import {
  ensureDocumentTypographyColumns,
  normalizeDocumentFontFamily,
  normalizeDocumentFontSize,
  normalizeDocumentFontWeight,
} from "../lib/document-typography.js";
import {
  ensureThemePresetColumn,
  findPresetTokens,
  normalizeThemePreset,
  parseSavedThemeId,
  THEME_PRESETS,
} from "../lib/theme-presets.js";
import {
  ensureClockDisplayColumns,
  normalizeClockDisplaySettings,
  type ClockDisplaySettings,
} from "../lib/clock-display.js";
import {
  ensureFlashDisplayColumns,
  normalizeFlashDisplaySettings,
  type FlashDisplaySettings,
} from "../lib/flash-display.js";
import {
  ensurePageLayoutColumn,
  normalizePageLayoutSettings,
  type PageLayoutSettings,
} from "../lib/page-layout.js";
import {
  ensureNavLauncherColumn,
  normalizeNavLauncherSettings,
  type NavLauncherSettings,
} from "../lib/nav-launcher.js";
import {
  ensureHomeHeroCardColumn,
  normalizeHomeHeroCardSettings,
  type HomeHeroCardSettings,
} from "../lib/home-hero-card.js";
import {
  ensureProfileTaxonomySeeded,
  ensureQuoteTermsColumns,
  mirrorQuoteTaxonomyToIms,
  normalizeProfileQuoteTaxonomy,
  normalizeQuoteTerms,
  serializeQuoteTaxonomy,
  serializeQuoteTerms,
} from "../lib/profile-terms.js";
import { ensureProfilePincodeColumn } from "../lib/profile-pincode.js";
import { getActiveOrgId, getActiveProfileId, getActiveUserId } from "../lib/request-context.js";
import { gstinTakenByOther, isValidGstin, normalizeGstin } from "../lib/gstin.js";
import {
  canonicalizeStoredImageUrl,
  isStoredImageUrl,
  saveImageUpload,
  withFileAccessToken,
} from "../lib/storage.js";
import { requireBusinessProfileOwner } from "../middleware/require-business-profile-owner.js";
import { requireWriteAccess } from "../middleware/require-write.js";
import { publishNotificationAsync } from "../lib/notification-publish.js";

const router = Router();

type ProfileRow = {
  id: number;
  logo_data_url: string | null;
  logo_large_data_url?: string | null;
  letterhead_logo_mode?: string | null;
  business_name: string;
  address_line1: string | null;
  address_line2: string | null;
  gstin: string | null;
  pan: string | null;
  state: string | null;
  state_code: string | null;
  pincode?: string | null;
  phone: string | null;
  email: string | null;
  bank_name: string | null;
  bank_branch: string | null;
  bank_account: string | null;
  bank_ifsc: string | null;
  bank_upi: string | null;
  terms: string | null;
  quote_terms?: unknown;
  quote_taxonomy?: unknown;
  document_accent_color?: string | null;
  document_text_tone?: string | null;
  document_font_family?: string | null;
  document_font_size?: number | null;
  document_font_weight?: number | null;
  authorized_signature_url?: string | null;
  show_gstin_on_quotation?: number | boolean | string | null;
  quote_numbering?: unknown;
  document_footer?: unknown;
  theme_preset?: string | null;
  clock_display_visible?: number | boolean | null;
  clock_display_format?: string | null;
  flash_error_seconds?: number | null;
  flash_ok_seconds?: number | null;
  page_width_pct?: number | null;
  nav_launcher_style?: string | null;
  home_hero_card_json?: unknown;
  home_tool_ids?: unknown;
  send_settings?: unknown;
  download_folder?: string | null;
  download_folder_conflict_policy?: string | null;
  artifact_destination?: string | null;
  artifact_webhook_url?: string | null;
  artifact_webhook_secret?: string | null;
  email_webhook_url?: string | null;
};

async function loadOrgActiveThemeTokens(orgId: number): Promise<Record<string, string> | null> {
  const [themeRows] = await pool.query(
    `SELECT tokens FROM org_themes WHERE organization_id = :orgId AND is_active = 1 LIMIT 1`,
    { orgId },
  );
  const themeRow = Array.isArray(themeRows) ? themeRows[0] : null;
  if (!themeRow) return null;
  const raw = (themeRow as { tokens: string | Record<string, unknown> }).tokens;
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  return (parsed ?? null) as Record<string, string> | null;
}

async function listOrgThemeOptions(orgId: number) {
  const [rows] = await pool.query(
    `SELECT id, name, is_active, tokens FROM org_themes WHERE organization_id = :orgId ORDER BY is_active DESC, id`,
    { orgId },
  );
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const r = row as {
      id: number;
      name: string;
      is_active: number | boolean;
      tokens: string | Record<string, unknown>;
    };
    const tokensRaw = r.tokens;
    const tokens =
      typeof tokensRaw === "string"
        ? (JSON.parse(tokensRaw) as Record<string, string>)
        : ((tokensRaw ?? {}) as Record<string, string>);
    return {
      id: Number(r.id),
      name: String(r.name),
      isActive: Boolean(r.is_active),
      key: `saved:${Number(r.id)}`,
      tokens,
    };
  });
}

function toApi(
  row: ProfileRow,
  deliveryExtra?: Awaited<ReturnType<typeof publicDeliveryConfig>> | null,
  themeExtras?: {
    orgThemes?: Array<{
      id: number;
      name: string;
      isActive: boolean;
      key: string;
      tokens?: Record<string, string>;
    }>;
    organizationTheme?: Record<string, string> | null;
  },
) {
  return {
    id: row.id,
    logo: withFileAccessToken(row.logo_data_url),
    logoLarge: withFileAccessToken(row.logo_large_data_url ?? null),
    letterheadLogoMode: normalizeLetterheadLogoMode(row.letterhead_logo_mode),
    businessName: row.business_name,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    gstin: row.gstin,
    pan: row.pan,
    state: row.state,
    stateCode: row.state_code,
    pincode: row.pincode ?? null,
    phone: row.phone,
    email: row.email,
    bankName: row.bank_name,
    bankBranch: row.bank_branch,
    bankAccount: row.bank_account,
    bankIfsc: row.bank_ifsc,
    bankUpi: row.bank_upi,
    terms: row.terms,
    quoteTerms: normalizeQuoteTerms(row.quote_terms),
    quoteTaxonomy: normalizeProfileQuoteTaxonomy(row.quote_taxonomy, row.gstin),
    documentAccentColor: normalizeDocumentAccentColor(row.document_accent_color),
    documentTextTone: normalizeDocumentTextTone(row.document_text_tone),
    documentFontFamily: normalizeDocumentFontFamily(row.document_font_family),
    documentFontSize: normalizeDocumentFontSize(row.document_font_size),
    documentFontWeight: normalizeDocumentFontWeight(row.document_font_weight),
    authorizedSignatureUrl: withFileAccessToken(row.authorized_signature_url ?? null),
    showGstinOnQuotation: normalizeShowGstinOnQuotation(row.show_gstin_on_quotation),
    quoteNumbering: normalizeQuoteNumbering(row.quote_numbering, row.business_name),
    documentFooter: normalizeDocumentFooter(row.document_footer),
    themePreset: normalizeThemePreset(row.theme_preset),
    themePresets: THEME_PRESETS.map((p) => ({
      name: p.name,
      tokens: p.tokens,
    })),
    orgThemes: themeExtras?.orgThemes ?? [],
    organizationTheme: themeExtras?.organizationTheme ?? null,
    clockDisplay: normalizeClockDisplaySettings({
      visible: row.clock_display_visible,
      format: row.clock_display_format,
    }),
    flashDisplay: normalizeFlashDisplaySettings({
      errorSeconds: row.flash_error_seconds,
      okSeconds: row.flash_ok_seconds,
    }),
    pageLayout: normalizePageLayoutSettings({ widthPct: row.page_width_pct ?? undefined }),
    navLauncher: normalizeNavLauncherSettings({ style: row.nav_launcher_style }),
    homeHeroCard: normalizeHomeHeroCardSettings(row.home_hero_card_json),
    homeToolIds: parseHomeToolIds(row.home_tool_ids),
    sendSettings: publicSendSettings(row.send_settings),
    downloadFolder: row.download_folder ?? null,
    downloadFolderConflictPolicy: normalizeConflictPolicy(
      row.download_folder_conflict_policy,
    ),
    artifactDestination: (row.artifact_destination as ArtifactDestination) || "auto",
    artifactWebhookUrl: row.artifact_webhook_url ?? null,
    artifactWebhookSecretConfigured: Boolean(row.artifact_webhook_secret),
    emailWebhookUrl: row.email_webhook_url ?? null,
    delivery: deliveryExtra ?? null,
  };
}

async function ensureProfileExtras() {
  await ensureHomeToolIdsColumn();
  await ensureSendSettingsColumn();
  await migrateAllProfileSendSignatures();
  await ensureDocumentAccentColorColumn();
  await ensureLetterheadLogoColumns();
  await ensureDocumentFooterColumn();
  await ensureShowGstinOnQuotationColumn();
  await ensureQuoteNumberingColumn();
  await ensureDocumentTypographyColumns();
  await ensureThemePresetColumn();
  await ensureClockDisplayColumns();
  await ensureFlashDisplayColumns();
  await ensurePageLayoutColumn();
  await ensureNavLauncherColumn();
  await ensureHomeHeroCardColumn();
  await ensureArtifactDeliverySchema();
  await ensureDeliveryConfigColumns();
  await ensureEmailWebhookUrlColumn();
  await ensureQuoteTermsColumns();
  await ensureProfilePincodeColumn();
}

/** One-time: copy legacy quotation letterhead send config into profile if empty. */
async function maybeMigrateLegacySendSettings(profileId: number, current: unknown): Promise<unknown> {
  if (current != null && String(current).trim() !== "" && String(current) !== "null") {
    const normalized = normalizeProfileSendSettings(current);
    const hasAny =
      normalized.whatsappNumbers.some((n) => n.phone) ||
      Boolean(normalized.email.to || normalized.email.cc || normalized.googleDrive.folderId);
    if (hasAny) return current;
  }

  const [orgRows] = await pool.query(
    `SELECT organization_id FROM business_profiles WHERE id = :id LIMIT 1`,
    { id: profileId },
  );
  const org = Array.isArray(orgRows) ? (orgRows[0] as { organization_id?: number } | undefined) : undefined;
  if (!org?.organization_id) return current;

  const [cfgRows] = await pool.query(
    `SELECT value FROM platform_config WHERE config_key = :key LIMIT 1`,
    { key: `quotation_v1_company:${org.organization_id}` },
  );
  const cfgRow = Array.isArray(cfgRows) ? (cfgRows[0] as { value: unknown } | undefined) : undefined;
  if (!cfgRow) return current;
  let company: Record<string, unknown> = {};
  try {
    const raw = typeof cfgRow.value === "string" ? JSON.parse(cfgRow.value) : cfgRow.value;
    company = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  } catch {
    return current;
  }
  if (!company.send) return current;
  const migrated = serializeProfileSendSettings(company.send);
  const migratedHas =
    migrated.whatsappNumbers.length > 0 ||
    Boolean(migrated.email.to || migrated.email.cc || migrated.googleDrive.folderId);
  if (!migratedHas) return current;

  await pool.query(`UPDATE business_profiles SET send_settings = :send WHERE id = :id`, {
    id: profileId,
    send: JSON.stringify(migrated),
  });
  return migrated;
}

router.get("/", async (_req, res) => {
  await ensureProfileExtras();
  const profileId = getActiveProfileId();
  await ensureProfileTaxonomySeeded(profileId);
  const [rows] = await pool.query("SELECT * FROM business_profiles WHERE id = :id", {
    id: profileId,
  });
  const row = (Array.isArray(rows) ? rows[0] : null) as ProfileRow | null;
  if (!row) {
    res.status(404).json({ error: "Business profile not found" });
    return;
  }
  const sendRaw = await maybeMigrateLegacySendSettings(profileId, row.send_settings);
  const cfg = await loadProfileDeliveryConfig(profileId);
  const orgId = getActiveOrgId();
  const [orgThemes, organizationTheme] = await Promise.all([
    listOrgThemeOptions(orgId),
    loadOrgActiveThemeTokens(orgId),
  ]);
  res.json(
    toApi(
      { ...row, send_settings: sendRaw },
      cfg ? await publicDeliveryConfig(cfg) : null,
      { orgThemes, organizationTheme },
    ),
  );
});

router.put("/", requireWriteAccess, requireBusinessProfileOwner, async (req, res) => {
  await ensureProfileExtras();
  const profileId = getActiveProfileId();
  await ensureProfileTaxonomySeeded(profileId);
  const body = req.body ?? {};
  const businessName = String(body.businessName ?? "").trim();
  const gstinRaw = body.gstin ? normalizeGstin(body.gstin) : "";
  const gstin = gstinRaw || null;
  if (gstin && !isValidGstin(gstin)) {
    res.status(400).json({ error: "GSTIN must be 15 characters (e.g. 29ABCDE1234F1Z5)" });
    return;
  }
  if (gstin && (await gstinTakenByOther(gstin, profileId))) {
    res.status(409).json({ error: "This GSTIN is already registered to another business profile" });
    return;
  }

  const [currentRows] = await pool.query(
    `SELECT logo_data_url, logo_large_data_url, letterhead_logo_mode, send_settings
     FROM business_profiles WHERE id = :id`,
    { id: profileId },
  );
  const current = (Array.isArray(currentRows) ? currentRows[0] : null) as {
    logo_data_url: string | null;
    logo_large_data_url: string | null;
    letterhead_logo_mode: string | null;
    send_settings: unknown;
  } | null;

  let logo = current?.logo_data_url ?? null;
  if (body.logo === null) {
    logo = null;
  } else if (typeof body.logo === "string" && body.logo.trim()) {
    if (isStoredImageUrl(body.logo.trim())) {
      logo = canonicalizeStoredImageUrl(body.logo.trim());
    } else {
      logo = await saveImageUpload(String(body.logo), "logos");
    }
  }

  let logoLarge = current?.logo_large_data_url ?? null;
  if (body.logoLarge === null) {
    logoLarge = null;
  } else if (typeof body.logoLarge === "string" && body.logoLarge.trim()) {
    if (isStoredImageUrl(body.logoLarge.trim())) {
      logoLarge = canonicalizeStoredImageUrl(body.logoLarge.trim());
    } else {
      logoLarge = await saveImageUpload(String(body.logoLarge), "logos");
    }
  }

  const letterheadLogoMode =
    body.letterheadLogoMode !== undefined
      ? normalizeLetterheadLogoMode(body.letterheadLogoMode)
      : normalizeLetterheadLogoMode(current?.letterhead_logo_mode);

  const homeToolIds =
    body.homeToolIds === undefined ? undefined : normalizeHomeToolIdsInput(body.homeToolIds);

  const sendSettings =
    body.sendSettings === undefined
      ? normalizeProfileSendSettings(current?.send_settings)
      : mergeSendSettingsPreservingDriveSecrets(body.sendSettings, current?.send_settings);

  let downloadFolder: string | null | undefined = undefined;
  if (body.downloadFolder !== undefined) {
    try {
      downloadFolder = validateDownloadFolderPath(body.downloadFolder);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid Download Folder" });
      return;
    }
  }
  const conflictPolicy =
    body.downloadFolderConflictPolicy !== undefined
      ? normalizeConflictPolicy(body.downloadFolderConflictPolicy)
      : undefined;

  let artifactDestination: ArtifactDestination | undefined;
  if (body.artifactDestination !== undefined) {
    const v = String(body.artifactDestination).trim().toLowerCase();
    if (!["auto", "google_drive", "webhook", "unc_agent", "none"].includes(v)) {
      res.status(400).json({ error: "Invalid artifact destination" });
      return;
    }
    artifactDestination = v as ArtifactDestination;
  }

  let artifactWebhookUrl: string | null | undefined;
  if (body.artifactWebhookUrl !== undefined) {
    try {
      artifactWebhookUrl = validateWebhookUrl(body.artifactWebhookUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid webhook URL" });
      return;
    }
  }

  let artifactWebhookSecret: string | null | undefined;
  if (body.artifactWebhookSecret !== undefined) {
    const s = String(body.artifactWebhookSecret ?? "").trim();
    // Empty string clears; omit field to keep existing.
    artifactWebhookSecret = s ? s.slice(0, 255) : null;
  }

  let emailWebhookUrl: string | null | undefined;
  if (body.emailWebhookUrl !== undefined) {
    try {
      emailWebhookUrl = validateWebhookUrl(body.emailWebhookUrl);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Invalid email webhook URL",
      });
      return;
    }
  }

  const quoteTerms =
    body.quoteTerms === undefined ? undefined : serializeQuoteTerms(body.quoteTerms);
  const quoteTaxonomy =
    body.quoteTaxonomy === undefined ? undefined : serializeQuoteTaxonomy(body.quoteTaxonomy);

  const documentAccentColor =
    body.documentAccentColor !== undefined
      ? normalizeDocumentAccentColor(body.documentAccentColor)
      : undefined;
  const documentTextTone =
    body.documentTextTone !== undefined ? normalizeDocumentTextTone(body.documentTextTone) : undefined;
  const documentFontFamily =
    body.documentFontFamily !== undefined
      ? normalizeDocumentFontFamily(body.documentFontFamily)
      : undefined;
  const documentFontSize =
    body.documentFontSize !== undefined ? normalizeDocumentFontSize(body.documentFontSize) : undefined;
  const documentFontWeight =
    body.documentFontWeight !== undefined
      ? normalizeDocumentFontWeight(body.documentFontWeight)
      : undefined;
  const authorizedSignatureUrl =
    body.authorizedSignatureUrl !== undefined
      ? body.authorizedSignatureUrl
        ? String(body.authorizedSignatureUrl).trim().slice(0, 2000) || null
        : null
      : undefined;
  const documentFooter =
    body.documentFooter !== undefined
      ? JSON.stringify(normalizeDocumentFooter(body.documentFooter))
      : undefined;
  const showGstinOnQuotation =
    body.showGstinOnQuotation !== undefined
      ? normalizeShowGstinOnQuotation(body.showGstinOnQuotation)
        ? 1
        : 0
      : undefined;
  const quoteNumbering =
    body.quoteNumbering !== undefined
      ? serializeQuoteNumbering(body.quoteNumbering, businessName)
      : undefined;

  let themePreset: string | null | undefined;
  if (body.themePreset !== undefined) {
    const normalized = normalizeThemePreset(body.themePreset);
    if (normalized) {
      const savedId = parseSavedThemeId(normalized);
      if (savedId) {
        const [themeRows] = await pool.query(
          `SELECT id FROM org_themes WHERE id = :id AND organization_id = :orgId LIMIT 1`,
          { id: savedId, orgId: getActiveOrgId() },
        );
        if (!Array.isArray(themeRows) || !themeRows[0]) {
          res.status(400).json({ error: "Unknown organization theme for this profile" });
          return;
        }
        themePreset = `saved:${savedId}`;
      } else if (!findPresetTokens(normalized)) {
        res.status(400).json({ error: "Unknown theme preset" });
        return;
      } else {
        themePreset = normalized;
      }
    } else {
      themePreset = null;
    }
  }

  let clockDisplay: ClockDisplaySettings | undefined;
  if (body.clockDisplay !== undefined) {
    clockDisplay = normalizeClockDisplaySettings(body.clockDisplay);
  }

  let flashDisplay: FlashDisplaySettings | undefined;
  if (body.flashDisplay !== undefined) {
    flashDisplay = normalizeFlashDisplaySettings(body.flashDisplay);
  }

  let pageLayout: PageLayoutSettings | undefined;
  if (body.pageLayout !== undefined) {
    pageLayout = normalizePageLayoutSettings(body.pageLayout);
  }

  let navLauncher: NavLauncherSettings | undefined;
  if (body.navLauncher !== undefined) {
    navLauncher = normalizeNavLauncherSettings(body.navLauncher);
  }

  let homeHeroCard: HomeHeroCardSettings | undefined;
  if (body.homeHeroCard !== undefined) {
    homeHeroCard = normalizeHomeHeroCardSettings(body.homeHeroCard);
  }

  await pool.query(
    `UPDATE business_profiles SET
      logo_data_url = :logo,
      logo_large_data_url = :logoLarge,
      letterhead_logo_mode = :letterheadLogoMode,
      business_name = :businessName,
      address_line1 = :addressLine1,
      address_line2 = :addressLine2,
      gstin = :gstin,
      pan = :pan,
      state = :state,
      state_code = :stateCode,
      pincode = :pincode,
      phone = :phone,
      email = :email,
      bank_name = :bankName,
      bank_branch = :bankBranch,
      bank_account = :bankAccount,
      bank_ifsc = :bankIfsc,
      bank_upi = :bankUpi,
      terms = :terms,
      send_settings = :sendSettings
      ${quoteTerms !== undefined ? ", quote_terms = :quoteTerms, amc_terms = NULL" : ""}
      ${quoteTaxonomy !== undefined ? ", quote_taxonomy = :quoteTaxonomy" : ""}
      ${documentAccentColor !== undefined ? ", document_accent_color = :documentAccentColor" : ""}
      ${documentTextTone !== undefined ? ", document_text_tone = :documentTextTone" : ""}
      ${documentFontFamily !== undefined ? ", document_font_family = :documentFontFamily" : ""}
      ${documentFontSize !== undefined ? ", document_font_size = :documentFontSize" : ""}
      ${documentFontWeight !== undefined ? ", document_font_weight = :documentFontWeight" : ""}
      ${authorizedSignatureUrl !== undefined ? ", authorized_signature_url = :authorizedSignatureUrl" : ""}
      ${showGstinOnQuotation !== undefined ? ", show_gstin_on_quotation = :showGstinOnQuotation" : ""}
      ${quoteNumbering !== undefined ? ", quote_numbering = :quoteNumbering" : ""}
      ${documentFooter !== undefined ? ", document_footer = :documentFooter" : ""}
      ${themePreset !== undefined ? ", theme_preset = :themePreset" : ""}
      ${
        themePreset !== undefined ||
        clockDisplay !== undefined ||
        flashDisplay !== undefined ||
        pageLayout !== undefined ||
        navLauncher !== undefined ||
        homeHeroCard !== undefined ||
        quoteTaxonomy !== undefined ||
        quoteNumbering !== undefined
          ? ", config_version = config_version + 1"
          : ""
      }
      ${pageLayout !== undefined ? ", page_width_pct = :pageWidthPct" : ""}
      ${navLauncher !== undefined ? ", nav_launcher_style = :navLauncherStyle" : ""}
      ${homeHeroCard !== undefined ? ", home_hero_card_json = :homeHeroCardJson" : ""}
      ${clockDisplay !== undefined ? ", clock_display_visible = :clockVisible, clock_display_format = :clockFormat" : ""}
      ${
        flashDisplay !== undefined
          ? ", flash_error_seconds = :flashErrorSeconds, flash_ok_seconds = :flashOkSeconds"
          : ""
      }
      ${homeToolIds !== undefined ? ", home_tool_ids = :homeToolIds" : ""}
      ${downloadFolder !== undefined ? ", download_folder = :downloadFolder" : ""}
      ${conflictPolicy !== undefined ? ", download_folder_conflict_policy = :conflictPolicy" : ""}
      ${artifactDestination !== undefined ? ", artifact_destination = :artifactDestination" : ""}
      ${artifactWebhookUrl !== undefined ? ", artifact_webhook_url = :artifactWebhookUrl" : ""}
      ${artifactWebhookSecret !== undefined ? ", artifact_webhook_secret = :artifactWebhookSecret" : ""}
      ${emailWebhookUrl !== undefined ? ", email_webhook_url = :emailWebhookUrl" : ""}
     WHERE id = :id`,
    {
      id: profileId,
      logo,
      logoLarge,
      letterheadLogoMode,
      businessName,
      addressLine1: body.addressLine1 || null,
      addressLine2: body.addressLine2 || null,
      gstin,
      pan: body.pan || null,
      state: body.state || null,
      stateCode: body.stateCode || null,
      pincode: body.pincode || null,
      phone: body.phone || null,
      email: body.email || null,
      bankName: body.bankName || null,
      bankBranch: body.bankBranch || null,
      bankAccount: body.bankAccount || null,
      bankIfsc: body.bankIfsc || null,
      bankUpi: body.bankUpi || null,
      terms: body.terms || null,
      sendSettings: JSON.stringify(sendSettings),
      ...(quoteTerms !== undefined ? { quoteTerms } : {}),
      ...(quoteTaxonomy !== undefined ? { quoteTaxonomy } : {}),
      ...(documentAccentColor !== undefined ? { documentAccentColor } : {}),
      ...(documentTextTone !== undefined ? { documentTextTone } : {}),
      ...(documentFontFamily !== undefined ? { documentFontFamily } : {}),
      ...(documentFontSize !== undefined ? { documentFontSize } : {}),
      ...(documentFontWeight !== undefined ? { documentFontWeight } : {}),
      ...(authorizedSignatureUrl !== undefined ? { authorizedSignatureUrl } : {}),
      ...(showGstinOnQuotation !== undefined ? { showGstinOnQuotation } : {}),
      ...(quoteNumbering !== undefined ? { quoteNumbering } : {}),
      ...(documentFooter !== undefined ? { documentFooter } : {}),
      ...(themePreset !== undefined ? { themePreset } : {}),
      ...(clockDisplay !== undefined
        ? { clockVisible: clockDisplay.visible ? 1 : 0, clockFormat: clockDisplay.format }
        : {}),
      ...(flashDisplay !== undefined
        ? {
            flashErrorSeconds: flashDisplay.errorSeconds,
            flashOkSeconds: flashDisplay.okSeconds,
          }
        : {}),
      ...(pageLayout !== undefined ? { pageWidthPct: pageLayout.widthPct } : {}),
      ...(navLauncher !== undefined ? { navLauncherStyle: navLauncher.style } : {}),
      ...(homeHeroCard !== undefined ? { homeHeroCardJson: JSON.stringify(homeHeroCard) } : {}),
      ...(homeToolIds !== undefined ? { homeToolIds: JSON.stringify(homeToolIds) } : {}),
      ...(downloadFolder !== undefined ? { downloadFolder } : {}),
      ...(conflictPolicy !== undefined ? { conflictPolicy } : {}),
      ...(artifactDestination !== undefined ? { artifactDestination } : {}),
      ...(artifactWebhookUrl !== undefined ? { artifactWebhookUrl } : {}),
      ...(artifactWebhookSecret !== undefined ? { artifactWebhookSecret } : {}),
      ...(emailWebhookUrl !== undefined ? { emailWebhookUrl } : {}),
    },
  );

  // Individual / no-GSTIN workspaces: keep the users row in sync with personal name/phone.
  const userId = getActiveUserId();
  if (!gstin && userId && businessName) {
    await pool.query(
      `UPDATE users SET name = :name, phone = COALESCE(:phone, phone) WHERE id = :userId`,
      {
        userId,
        name: businessName,
        phone: body.phone ? String(body.phone).trim() || null : null,
      },
    );
  }

  // Keep IMS Settings quoteSettings.taxonomy in sync (same DB source for all consumers).
  if (quoteTaxonomy !== undefined) {
    await mirrorQuoteTaxonomyToIms(profileId, JSON.parse(quoteTaxonomy));
  }

  const [rows] = await pool.query("SELECT * FROM business_profiles WHERE id = :id", {
    id: profileId,
  });
  const row = (Array.isArray(rows) ? rows[0] : null) as ProfileRow;
  await logAudit("profile.update", "business_profile", String(profileId), undefined, req.ip);
  publishNotificationAsync({
    eventType: "business.profile_updated",
    title: "Business profile updated",
    body: `${row.business_name || "Branch"} details were updated.`,
    organizationId: getActiveOrgId(),
    businessProfileId: profileId,
    href: "/profile",
    entityType: "business_profile",
    entityId: String(profileId),
    dedupeKey: `profile-upd:${profileId}:${Date.now()}`,
    expiresInHours: 72,
  });
  const cfg = await loadProfileDeliveryConfig(profileId);
  const orgId = getActiveOrgId();
  const [orgThemes, organizationTheme] = await Promise.all([
    listOrgThemeOptions(orgId),
    loadOrgActiveThemeTokens(orgId),
  ]);
  res.json(toApi(row, cfg ? await publicDeliveryConfig(cfg) : null, { orgThemes, organizationTheme }));
});

router.patch("/clock-display", requireWriteAccess, requireBusinessProfileOwner, async (req, res) => {
  const profileId = getActiveProfileId();
  const next = normalizeClockDisplaySettings(req.body ?? {});
  await pool.query(
    `UPDATE business_profiles
     SET clock_display_visible = :visible,
         clock_display_format = :format,
         config_version = config_version + 1
     WHERE id = :id`,
    {
      id: profileId,
      visible: next.visible ? 1 : 0,
      format: next.format,
    },
  );
  await logAudit("profile.clock_display_update", "business_profile", String(profileId), undefined, req.ip);
  res.json({ clockDisplay: next });
});

router.patch("/page-layout", requireWriteAccess, requireBusinessProfileOwner, async (req, res) => {
  const profileId = getActiveProfileId();
  await ensurePageLayoutColumn();
  const next = normalizePageLayoutSettings(req.body ?? {});
  await pool.query(
    `UPDATE business_profiles
     SET page_width_pct = :pct,
         config_version = config_version + 1
     WHERE id = :id`,
    { id: profileId, pct: next.widthPct },
  );
  await logAudit("profile.page_layout_update", "business_profile", String(profileId), undefined, req.ip);
  res.json({ pageLayout: next });
});

router.patch("/nav-launcher", requireWriteAccess, requireBusinessProfileOwner, async (req, res) => {
  const profileId = getActiveProfileId();
  await ensureNavLauncherColumn();
  const next = normalizeNavLauncherSettings(req.body ?? {});
  await pool.query(
    `UPDATE business_profiles
     SET nav_launcher_style = :style,
         config_version = config_version + 1
     WHERE id = :id`,
    {
      id: profileId,
      style: next.style,
    },
  );
  await logAudit("profile.nav_launcher_update", "business_profile", String(profileId), undefined, req.ip);
  res.json({ navLauncher: next });
});

export default router;
