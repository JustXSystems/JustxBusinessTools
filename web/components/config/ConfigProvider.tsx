"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/lib/api";
import {
  DEFAULT_BRANDING,
  DEFAULT_POWERED_BY,
  type PlatformBranding,
} from "@/components/branding/BrandingProvider";
import { JUSTX_BOS_DARK, type ThemeTokens } from "@/lib/theme";
import { setHostDefaultTokens } from "@/lib/host-color-scheme";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { COMMERCE_CHANNEL, COMMERCE_REV_KEY } from "@/lib/commerce-revision";
import {
  liveFirstFetch,
  readContingencyJson,
  writeContingencyJson,
} from "@/lib/live-first";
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
import {
  DEFAULT_PAGE_WIDTH_PCT,
  normalizePageLayoutSettings,
  type PageLayoutSettings,
} from "@/lib/page-layout";
import {
  DEFAULT_NAV_LAUNCHER_STYLE,
  normalizeNavLauncherSettings,
  type NavLauncherSettings,
} from "@/lib/nav-launcher";
import {
  DEFAULT_HOME_HERO_CARD_SETTINGS,
  normalizeHomeHeroCardSettings,
  type HomeHeroCardSettings,
} from "@/lib/home-hero-card";
import { configureAppFlashDurations } from "@/lib/app-flash";
import { BUILTIN_TOOL_ICON_DEFAULTS, normalizeToolIconsMap, type ToolIconConfig, type ToolIconsMap } from "@/lib/tool-icons";

function clampImsContentWidthPct(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 90;
  return Math.min(100, Math.max(50, Math.round(n)));
}

function normalizeToolContentWidths(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = k.trim();
    if (!id) continue;
    const n = typeof v === "number" ? v : Number(v);
    if (Number.isFinite(n)) out[id] = clampImsContentWidthPct(n);
  }
  return out;
}

export type PlatformToolDefinition = {
  id: string;
  toolType: string;
  definition: Record<string, unknown>;
};

export type PlatformCatalogTool = {
  id: string;
  groupName: string;
  sortOrder: number;
  available: boolean;
  /** Open full-screen `/bos` or `/ims` in a new window (Admin → Tools → Placement). */
  openStandalone?: boolean;
};

export type EffectiveConfig = {
  poweredBy: { text: string; locked: boolean };
  branding: PlatformBranding;
  toolGrouping?: { enabled: boolean };
  /** Full-screen IMS (`/ims`) content width as % of the viewport. */
  imsLayout?: { contentWidthPct: number };
  /** Platform map of toolId → full-screen content width as % of the viewport (50–100). */
  toolContentWidths?: Record<string, number>;
  configVersion: number;
  tools: PlatformToolDefinition[];
  catalog?: PlatformCatalogTool[];
  theme?: ThemeTokens | Record<string, string> | null;
  /** Where the active UI theme came from. */
  themeSource?: "profile" | "organization";
  /** Profile override key when themeSource is profile. */
  themePreset?: string | null;
  /** Footer date/time chrome (Business Profile). */
  clockDisplay?: ClockDisplaySettings;
  /** Top-right toast durations (Business Profile). */
  flashDisplay?: FlashDisplaySettings;
  /** Home page width (Business Profile → Brand & UI). */
  pageLayout?: PageLayoutSettings;
  /** Look of the floating nav launcher when the sidebar is minimized (Business Profile → Brand & UI). */
  navLauncher?: NavLauncherSettings;
  /** Configurable operator details card in the Home hero (Business Profile → Brand & UI). */
  homeHeroCard?: HomeHeroCardSettings;
  /** Active Business Profile's logo URL (for the "logo" launcher). */
  companyLogo?: string | null;
  /** Org feature switches (Admin → Tools → Switches). Missing keys are off. */
  features?: Record<string, boolean>;
  /**
   * Platform map of toolId → personal (GSTIN-independent) usage.
   * Personal accounts may only use tools marked true.
   */
  toolPersonalUsage?: Record<string, boolean>;
  /** Platform map of toolId → admin-configured product name (from tool_skus). */
  toolNames?: Record<string, string>;
  /** Platform map of toolId → admin-configured tagline (from tool_skus). */
  toolTaglines?: Record<string, string>;
  /** Platform map of toolId → admin-configured icon variants (light/dark/favicon/sizes). */
  toolIcons?: ToolIconsMap;
  /**
   * Tool ids the active business profile may use right now (licensed, live trial, or free/included).
   * On-Prem: runnable packages only (lease entitled AND Host package installed/enabled).
   * Cross-tool UI (IMS ↔ BOS switcher, "Send to BOS") shows only for tools listed here; absent means "none".
   */
  licensedToolIds?: string[];
  /**
   * On-Prem only: lease-entitled tool ids including disabled/uninstalled Host packages.
   * Use with licensedToolIds to show “entitled but not installed” library states.
   */
  entitledToolIds?: string[];
};

type ConfigContextValue = {
  config: EffectiveConfig | null;
  loading: boolean;
  refresh: () => Promise<void>;
  getToolDefinition: (toolId: string) => PlatformToolDefinition | undefined;
};

const CONFIG_CONTINGENCY_KEY = "jbt.config.effective.contingency.v1";

const ConfigContext = createContext<ConfigContextValue | null>(null);

const DEFAULT_CONFIG: EffectiveConfig = {
  poweredBy: DEFAULT_POWERED_BY,
  branding: DEFAULT_BRANDING,
  toolGrouping: { enabled: true },
  imsLayout: { contentWidthPct: 90 },
  toolContentWidths: {},
  configVersion: 1,
  tools: [],
  catalog: [],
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
  homeHeroCard: DEFAULT_HOME_HERO_CARD_SETTINGS,
  companyLogo: null,
  toolPersonalUsage: {},
  toolNames: {},
  toolTaglines: {},
  toolIcons: {},
  licensedToolIds: [],
  entitledToolIds: [],
};

function normalizeEffectiveConfig(data: Partial<EffectiveConfig> | null | undefined): EffectiveConfig {
  return {
    poweredBy: data?.poweredBy ?? DEFAULT_POWERED_BY,
    branding: data?.branding ?? DEFAULT_BRANDING,
    toolGrouping: {
      enabled: data?.toolGrouping?.enabled !== false,
    },
    imsLayout: {
      contentWidthPct: clampImsContentWidthPct(data?.imsLayout?.contentWidthPct),
    },
    toolContentWidths: normalizeToolContentWidths(data?.toolContentWidths),
    configVersion: Number(data?.configVersion) || 1,
    tools: Array.isArray(data?.tools) ? data.tools : [],
    catalog: Array.isArray(data?.catalog) ? data.catalog : [],
    theme: data?.theme ?? undefined,
    themeSource: data?.themeSource === "profile" ? "profile" : "organization",
    themePreset: data?.themePreset ?? null,
    clockDisplay: normalizeClockDisplaySettings(data?.clockDisplay),
    flashDisplay: normalizeFlashDisplaySettings(data?.flashDisplay),
    pageLayout: normalizePageLayoutSettings(data?.pageLayout),
    navLauncher: normalizeNavLauncherSettings(data?.navLauncher),
    homeHeroCard: normalizeHomeHeroCardSettings(data?.homeHeroCard),
    companyLogo: typeof data?.companyLogo === "string" && data.companyLogo.trim() ? data.companyLogo : null,
    features: normalizeFeatures(data?.features),
    toolPersonalUsage: normalizeToolPersonalUsage(data?.toolPersonalUsage),
    toolNames: normalizeToolNames(data?.toolNames),
    toolTaglines: normalizeToolNames(data?.toolTaglines),
    toolIcons: normalizeToolIconsMap(data?.toolIcons),
    licensedToolIds: normalizeToolIds(data?.licensedToolIds),
    entitledToolIds: normalizeToolIds(data?.entitledToolIds),
  };
}

function normalizeToolIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
}

function normalizeToolNames(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [id, name] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof name === "string" && name.trim()) out[id] = name.trim();
  }
  return out;
}

function normalizeFeatures(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => v === true).map(([k]) => [k, true]));
}

function normalizeToolPersonalUsage(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [id, flag] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof flag === "boolean") out[id] = flag;
  }
  return out;
}

export function ConfigProvider({
  children,
  /** Admin Console: load config for tool names etc., but never paint operator BP theme/layout. */
  applyOperatorTheme = true,
}: {
  children: ReactNode;
  applyOperatorTheme?: boolean;
}) {
  const [config, setConfig] = useState<EffectiveConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const liveConfirmedRef = useRef(false);

  const refresh = useCallback(async () => {
    const result = await liveFirstFetch({
      fetchLive: async () => {
        const data = await api<EffectiveConfig>("/config/effective");
        return normalizeEffectiveConfig(data);
      },
      readContingency: () => {
        const cached = readContingencyJson<Partial<EffectiveConfig>>(CONFIG_CONTINGENCY_KEY);
        return cached ? normalizeEffectiveConfig(cached) : null;
      },
      defaults: DEFAULT_CONFIG,
      timeoutMs: 10_000,
    });

    if (result.source === "live") {
      liveConfirmedRef.current = true;
      writeContingencyJson(CONFIG_CONTINGENCY_KEY, result.data);
      setConfig(result.data);
    } else if (!liveConfirmedRef.current) {
      setConfig(result.data);
    }
    setLoading(false);
  }, []);

  useLiveRefresh(refresh, { intervalMs: 45_000 });

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === COMMERCE_REV_KEY) void refresh();
    };
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(COMMERCE_CHANNEL);
      bc.onmessage = () => void refresh();
    } catch {
      bc = null;
    }
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      bc?.close();
    };
  }, [refresh]);

  useEffect(() => {
    if (!applyOperatorTheme) {
      // Admin ignores the operator Business Profile theme; Light/Dark still follows the public switch.
      setHostDefaultTokens(JUSTX_BOS_DARK);
      return;
    }
    setHostDefaultTokens((config?.theme as ThemeTokens | null | undefined) ?? null);
  }, [applyOperatorTheme, config?.theme]);

  useEffect(() => {
    if (!applyOperatorTheme) return;
    configureAppFlashDurations(config?.flashDisplay ?? null);
  }, [applyOperatorTheme, config?.flashDisplay]);
  const getToolDefinition = useCallback(
    (toolId: string) => config?.tools.find((t) => t.id === toolId),
    [config],
  );

  const value = useMemo(
    () => ({ config, loading, refresh, getToolDefinition }),
    [config, loading, refresh, getToolDefinition],
  );

  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}

export function usePlatformConfig() {
  const ctx = useContext(ConfigContext);
  if (!ctx) throw new Error("usePlatformConfig must be used within ConfigProvider");
  return ctx;
}

/** Same as usePlatformConfig but safe outside the provider (e.g. public register). */
export function useOptionalPlatformConfig(): ConfigContextValue | null {
  return useContext(ConfigContext);
}

export function usePoweredByText(): string {
  const ctx = useContext(ConfigContext);
  // Optional-chain poweredBy too — contingency/partial payloads can omit it.
  return ctx?.config?.poweredBy?.text ?? DEFAULT_POWERED_BY.text;
}

export function useClockDisplaySettings(): ClockDisplaySettings {
  const ctx = useContext(ConfigContext);
  return normalizeClockDisplaySettings(ctx?.config?.clockDisplay);
}

export function useFlashDisplaySettings(): FlashDisplaySettings {
  const ctx = useContext(ConfigContext);
  return normalizeFlashDisplaySettings(ctx?.config?.flashDisplay);
}

/** Nav launcher look + the company logo it may show. Safe outside the provider. */
export function useNavLauncher(): NavLauncherSettings & { companyLogo: string | null } {
  const ctx = useContext(ConfigContext);
  return {
    ...normalizeNavLauncherSettings(ctx?.config?.navLauncher),
    companyLogo: ctx?.config?.companyLogo ?? null,
  };
}

/** Home hero operator details card configuration. Safe outside the provider. */
export function useHomeHeroCard(): HomeHeroCardSettings {
  const ctx = useContext(ConfigContext);
  return normalizeHomeHeroCardSettings(ctx?.config?.homeHeroCard);
}

export function usePageLayoutSettings(): PageLayoutSettings {
  const ctx = useContext(ConfigContext);
  return normalizePageLayoutSettings(ctx?.config?.pageLayout);
}

/** True only when an admin has turned the switch on for this org. Safe outside the provider. */
export function useFeatureSwitch(key: string): boolean {
  const ctx = useContext(ConfigContext);
  return ctx?.config?.features?.[key] === true;
}

/** Admin-configured product name for a tool (from tool_skus), falling back to caller default. */
export function useToolName(toolId: string, fallback?: string): string {
  const ctx = useContext(ConfigContext);
  const override = ctx?.config?.toolNames?.[toolId]?.trim();
  return override || fallback || toolId;
}

/** Admin-configured tagline for a tool (from tool_skus), falling back to caller default. */
export function useToolTagline(toolId: string, fallback?: string): string | undefined {
  const ctx = useContext(ConfigContext);
  const override = ctx?.config?.toolTaglines?.[toolId]?.trim();
  return override || fallback || undefined;
}

/** Admin-configured icon variants for a tool (light/dark/favicon/sizes), merged over built-in defaults. */
export function useToolIconConfig(toolId: string): ToolIconConfig | undefined {
  const ctx = useContext(ConfigContext);
  const builtin = BUILTIN_TOOL_ICON_DEFAULTS[toolId];
  const override = ctx?.config?.toolIcons?.[toolId];
  if (!builtin) return override;
  if (!override) return builtin;
  return { ...builtin, ...override };
}
