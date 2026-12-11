import type { ThemeTokens } from "./theme";
import { JUSTX_BOS_DARK, JUSTX_BOS_LIGHT } from "./theme";

/**
 * Built-in theme presets — soft BOS light/dark only.
 * Keep in sync with `server/src/lib/theme-presets.ts`.
 */
export const THEME_PRESETS: Array<{ name: string; tokens: ThemeTokens }> = [
  { name: "Justxsystems BOS (Light)", tokens: JUSTX_BOS_LIGHT },
  { name: "Justxsystems BOS (Dark)", tokens: JUSTX_BOS_DARK },
];

/** Sentinel / empty → inherit Admin (organization) active theme. */
export const THEME_PRESET_ORG_DEFAULT = "";

export function normalizeThemePreset(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s || s === "default" || s === "__org_default__") return null;
  return s.slice(0, 120);
}

/**
 * Legacy / retired preset labels → soft BOS light or dark.
 * Electric/IMS/custom palette names all map onto the sole shipping system.
 */
const THEME_PRESET_ALIASES: Record<string, string> = {
  "JustXSystems Electric": "Justxsystems BOS (Dark)",
  "Justxsystems Electric": "Justxsystems BOS (Dark)",
  "JustXSystems Light": "Justxsystems BOS (Light)",
  "Justxsystems Light": "Justxsystems BOS (Light)",
  "JustX BOS (Light)": "Justxsystems BOS (Light)",
  "JustX BOS (Dark)": "Justxsystems BOS (Dark)",
  "Justx BOS (Light)": "Justxsystems BOS (Light)",
  "Justx BOS (Dark)": "Justxsystems BOS (Dark)",
  "JustX IMS (Light)": "Justxsystems BOS (Light)",
  "JustX IMS (Dark)": "Justxsystems BOS (Dark)",
  "Justx IMS (Light)": "Justxsystems BOS (Light)",
  "Justx IMS (Dark)": "Justxsystems BOS (Dark)",
  "Justxsystems IMS (Light)": "Justxsystems BOS (Light)",
  "Justxsystems IMS (Dark)": "Justxsystems BOS (Dark)",
  "Midnight Cyan": "Justxsystems BOS (Dark)",
  "Royal Indigo": "Justxsystems BOS (Dark)",
  "Emerald Ledger": "Justxsystems BOS (Dark)",
  "Sunset Gold": "Justxsystems BOS (Dark)",
};

export function findThemePresetTokens(name: string | null | undefined): ThemeTokens | null {
  if (!name) return null;
  const resolved = THEME_PRESET_ALIASES[name] ?? name;
  const hit = THEME_PRESETS.find((p) => p.name === resolved);
  return hit ? { ...hit.tokens } : null;
}

/** `saved:123` → org theme id, else null. */
export function parseSavedThemeId(preset: string | null | undefined): number | null {
  if (!preset) return null;
  const m = /^saved:(\d+)$/i.exec(preset.trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function savedThemePresetKey(id: number): string {
  return `saved:${id}`;
}
