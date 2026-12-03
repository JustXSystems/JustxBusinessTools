import { pool } from "../../db.js";
import { getActiveOrgId, getActiveProfileId } from "../request-context.js";
import { getPlatformBranding, type PlatformBranding } from "./branding.js";
import { getPoweredBy, type PoweredByConfig } from "./powered-by.js";
import { getImsLayout, type ImsLayoutConfig } from "./ims-layout.js";
import { getToolContentWidths, type ToolContentWidthsMap } from "./tool-layout.js";
import { getToolGrouping, type ToolGroupingConfig } from "./tool-grouping.js";
import {
  appendToolToOrgHomeSelections,
  listOrgCatalog,
  type OrgCatalogTool,
} from "../home-tools.js";
import { resolveEffectiveTheme } from "../theme-presets.js";
import {
  ensureClockDisplayColumns,
  normalizeClockDisplaySettings,
  type ClockDisplaySettings,
} from "../clock-display.js";
import {
  ensureFlashDisplayColumns,
  normalizeFlashDisplaySettings,
  type FlashDisplaySettings,
} from "../flash-display.js";
import { ensurePageLayoutColumn, normalizePageLayoutSettings, type PageLayoutSettings } from "../page-layout.js";
import { ensureNavLauncherColumn, normalizeNavLauncherSettings, type NavLauncherSettings } from "../nav-launcher.js";
import {
  ensureHomeHeroCardColumn,
  normalizeHomeHeroCardSettings,
  type HomeHeroCardSettings,
} from "../home-hero-card.js";
import { withBrowserFileAccessToken } from "../storage.js";
import { getOrgFeatureSwitches, type FeatureSwitchState } from "../feature-switches.js";
import {
  DEFAULT_PERSONAL_USAGE_TOOL_IDS,
  getToolPersonalUsageMap,
  type ToolPersonalUsageMap,
} from "./tool-personal-usage.js";
import { listToolSkus } from "../tool-skus.js";
import { getRequestContext } from "../request-context.js";
import { entitledToolIdSet, licensedToolIdSet } from "../tool-licenses.js";
import { getToolIconsMap, type ToolIconsMap } from "./tool-icons.js";

async function ensureBuiltinCatalogRows(orgId: number): Promise<void> {
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'quotationv1', 'Sales & Business', 1, 1)`,
    { orgId },
  );
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'sitesurveyv1', 'Solar Solutions', 14, 1)`,
    { orgId },
  );
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'qrgenerator', 'Utilities', 38, 1)`,
    { orgId },
  );
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'gmap2mappls', 'Utilities', 42, 1)`,
    { orgId },
  );
  // Opt-in tool: seeded hidden so admins enable it per org.
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'bosdesign', 'Utilities', 39, 0)`,
    { orgId },
  );
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'bos', 'Utilities', 40, 0)`,
    { orgId },
  );
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'imsdealer', 'Utilities', 41, 0)`,
    { orgId },
  );
}

export async function getEffectiveConfig(): Promise<{
  poweredBy: PoweredByConfig;
  branding: PlatformBranding;
  toolGrouping: ToolGroupingConfig;
  imsLayout: ImsLayoutConfig;
  toolContentWidths: ToolContentWidthsMap;
  configVersion: number;
  tools: Array<{ id: string; toolType: string; definition: Record<string, unknown> }>;
  catalog: OrgCatalogTool[];
  theme: Record<string, string> | null;
  themeSource: "profile" | "organization";
  themePreset: string | null;
  clockDisplay: ClockDisplaySettings;
  flashDisplay: FlashDisplaySettings;
  pageLayout: PageLayoutSettings;
  navLauncher: NavLauncherSettings;
  homeHeroCard: HomeHeroCardSettings;
  /** Active Business Profile's logo (browser-signed URL), shown by the "logo" nav launcher. */
  companyLogo: string | null;
  features: FeatureSwitchState;
  /** Platform map of toolId → allowed for personal (no-GSTIN) users. */
  toolPersonalUsage: ToolPersonalUsageMap;
  /** Admin-configured product name and tagline (from tool_skus). */
  toolNames: Record<string, string>;
  /** Platform map of toolId → admin-configured tagline (from tool_skus). */
  toolTaglines: Record<string, string>;
  /** Platform map of toolId → admin-configured icon variants (light/dark/favicon/sizes). */
  toolIcons: ToolIconsMap;
  /**
   * Tool ids the active business profile may use right now (licensed, in a live trial, or free/included).
   * Cross-tool UI (IMS ↔ BOS switcher, "Send to BOS") shows only for tools in this list.
   */
  licensedToolIds: string[];
}> {
  const orgId = getActiveOrgId();
  const profileId = getActiveProfileId();

  const [poweredBy, branding, toolGrouping, imsLayout, toolContentWidths] = await Promise.all([
    getPoweredBy(),
    getPlatformBranding(),
    getToolGrouping(),
    getImsLayout(),
    getToolContentWidths(),
  ]);

  await ensureClockDisplayColumns();
  await ensureFlashDisplayColumns();
  await ensurePageLayoutColumn();
  await ensureNavLauncherColumn();
  await ensureHomeHeroCardColumn();
  const [profileRows] = await pool.query(
    `SELECT config_version, clock_display_visible, clock_display_format,
            flash_error_seconds, flash_ok_seconds, page_width_pct, nav_launcher_style,
            home_hero_card_json, logo_data_url
     FROM business_profiles WHERE id = :id`,
    { id: profileId },
  );
  const profile = Array.isArray(profileRows)
    ? (profileRows[0] as
        | {
            config_version?: number;
            clock_display_visible?: number | boolean | null;
            clock_display_format?: string | null;
            flash_error_seconds?: number | null;
            flash_ok_seconds?: number | null;
            page_width_pct?: number | null;
            nav_launcher_style?: string | null;
            home_hero_card_json?: unknown;
            logo_data_url?: string | null;
          }
        | undefined)
    : undefined;
  const configVersion = Number(profile?.config_version) || 1;
  const clockDisplay = normalizeClockDisplaySettings({
    visible: profile?.clock_display_visible,
    format: profile?.clock_display_format,
  });
  const flashDisplay = normalizeFlashDisplaySettings({
    errorSeconds: profile?.flash_error_seconds,
    okSeconds: profile?.flash_ok_seconds,
  });
  const pageLayout = normalizePageLayoutSettings({ widthPct: profile?.page_width_pct ?? undefined });
  const navLauncher = normalizeNavLauncherSettings({ style: profile?.nav_launcher_style });
  const homeHeroCard = normalizeHomeHeroCardSettings(profile?.home_hero_card_json);
  const rawLogo = profile?.logo_data_url?.trim() || null;
  // Legacy inline data URLs can be very large; the config payload is fetched and cached on every page.
  const companyLogo =
    rawLogo && !(rawLogo.startsWith("data:") && rawLogo.length > 200_000) ? withBrowserFileAccessToken(rawLogo) : null;

  await ensureBuiltinCatalogRows(orgId);
  const [tools, catalog, features, skus, toolIcons, licensed] = await Promise.all([
    listToolDefinitions(),
    listOrgCatalog(orgId),
    getOrgFeatureSwitches(orgId),
    listToolSkus().catch(() => []),
    getToolIconsMap().catch(() => ({})),
    // A failed lookup yields an empty set → cross-tool UI hides (fails closed) instead of the whole config failing.
    licensedToolIdSet(profileId).catch(() => new Set<string>()),
  ]);
  // Platform admins can open every tool (the IMS/BOS hosts already allow them), so the client sees the same.
  const licensedToolIds = getRequestContext()?.isPlatformAdmin ? skus.map((s) => s.toolId) : [...entitledToolIdSet(skus, licensed)];
  const toolNames: Record<string, string> = {};
  const toolTaglines: Record<string, string> = {};
  for (const sku of skus) {
    const trimmed = sku.name?.trim();
    if (sku.toolId && trimmed) toolNames[sku.toolId] = trimmed;
    const tagline = sku.tagline?.trim();
    if (sku.toolId && tagline) toolTaglines[sku.toolId] = tagline;
  }
  const personalUsageIds = [
    ...DEFAULT_PERSONAL_USAGE_TOOL_IDS,
    ...tools.map((t) => t.id),
    ...catalog.map((c) => c.id),
  ];
  const toolPersonalUsage = await getToolPersonalUsageMap([...new Set(personalUsageIds)]);

  // Opt Live V1 tools into branch home allowlists that were frozen before these tools existed.
  for (const row of catalog) {
    if (
      row.available &&
      (row.id === "sitesurveyv1" ||
        row.id === "quotationv1" ||
        row.id === "qrgenerator" ||
        row.id === "gmap2mappls")
    ) {
      await appendToolToOrgHomeSelections(orgId, row.id);
    }
  }

  const resolved = await resolveEffectiveTheme({ orgId, profileId });

  return {
    poweredBy,
    branding,
    toolGrouping,
    imsLayout,
    toolContentWidths,
    configVersion,
    tools,
    catalog,
    theme: resolved.theme,
    themeSource: resolved.themeSource,
    themePreset: resolved.themePreset,
    clockDisplay,
    flashDisplay,
    pageLayout,
    navLauncher,
    homeHeroCard,
    companyLogo,
    features,
    toolPersonalUsage,
    toolNames,
    toolTaglines,
    toolIcons,
    licensedToolIds,
  };
}

export async function listToolDefinitions(): Promise<
  Array<{ id: string; toolType: string; definition: Record<string, unknown> }>
> {
  const orgId = getActiveOrgId();

  const [rows] = await pool.query(
    `SELECT id, tool_type, definition, published_version, organization_id
     FROM tool_definitions
     WHERE organization_id IS NULL OR organization_id = :orgId
     ORDER BY id, organization_id IS NULL DESC, published_version`,
    { orgId },
  );

  const byId = new Map<string, { id: string; toolType: string; definition: Record<string, unknown> }>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const r = row as {
      id: string;
      tool_type: string;
      definition: string | Record<string, unknown>;
      published_version?: number;
    };
    const definition =
      typeof r.definition === "string"
        ? (JSON.parse(r.definition) as Record<string, unknown>)
        : r.definition;
    byId.set(r.id, { id: r.id, toolType: r.tool_type, definition });
  }
  return [...byId.values()];
}

export async function publishToolDefinition(
  toolId: string,
  definition: Record<string, unknown>,
): Promise<{ id: string; publishedVersion: number }> {
  const orgId = getActiveOrgId();
  const profileId = getActiveProfileId();
  const toolType = String(definition.type ?? "tracker");

  const [existing] = await pool.query(
    `SELECT published_version FROM tool_definitions WHERE id = :id AND (organization_id IS NULL OR organization_id = :orgId)`,
    { id: toolId, orgId },
  );
  const prev = Array.isArray(existing) ? existing[0] : null;
  const version = Number((prev as { published_version?: number } | null)?.published_version ?? 0) + 1;

  await pool.query(
    `INSERT INTO tool_definitions (id, organization_id, tool_type, definition, published_version)
     VALUES (:id, :orgId, :toolType, :definition, :version)
     ON DUPLICATE KEY UPDATE
       tool_type = :toolType,
       definition = :definition,
       published_version = :version`,
    {
      id: toolId,
      orgId,
      toolType,
      definition: JSON.stringify(definition),
      version,
    },
  );

  await pool.query(
    `INSERT INTO config_revisions (organization_id, business_profile_id, scope, version, payload)
     VALUES (:orgId, :profileId, :scope, :version, :payload)`,
    {
      orgId,
      profileId,
      scope: `tool:${toolId}`,
      version,
      payload: JSON.stringify(definition),
    },
  );

  await pool.query(`UPDATE business_profiles SET config_version = config_version + 1 WHERE id = :id`, {
    id: profileId,
  });

  return { id: toolId, publishedVersion: version };
}
