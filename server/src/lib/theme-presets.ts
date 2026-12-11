import { pool } from "../db.js";
import { jsonVal } from "./admin/approvals.js";

/**
 * Soft BOS light/dark — the sole shipping theme for JBT and all tools.
 * Keep in sync with `web/lib/theme.ts` / `web/lib/theme-presets.ts`.
 */
export const JUSTX_BOS_LIGHT = {
  accent: "#5B8DEF",
  teal: "#34B27B",
  accentStrong: "#4271D6",
  bg0: "#F5F6F8",
  bg1: "#FAFBFC",
  bg2: "#FFFFFF",
  radius: "14px",
  font: "var(--font-plex-sans, 'IBM Plex Sans', system-ui)",
  scheme: "light",
  pack: "bos",
};

export const JUSTX_BOS_DARK = {
  accent: "#6E9BFF",
  teal: "#3DCB8F",
  accentStrong: "#618DED",
  bg0: "#1C1C1E",
  bg1: "#262628",
  bg2: "#2C2C2E",
  radius: "14px",
  font: "var(--font-plex-sans, 'IBM Plex Sans', system-ui)",
  scheme: "dark",
  pack: "bos",
};

export const DEFAULT_THEME_TOKENS = { ...JUSTX_BOS_LIGHT };

/** Built-in theme presets — soft BOS only. Keep in sync with `web/lib/theme-presets.ts`. */
export const THEME_PRESETS = [
  { name: "Justxsystems BOS (Light)", tokens: JUSTX_BOS_LIGHT },
  { name: "Justxsystems BOS (Dark)", tokens: JUSTX_BOS_DARK },
] as const;

export type ThemeTokensRecord = Record<string, string>;

/** null / empty / "default" → inherit organization Admin active theme. */
export function normalizeThemePreset(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s || s === "default" || s === "__org_default__") return null;
  return s.slice(0, 120);
}

/** Legacy / retired preset labels → soft BOS light or dark. */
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

export function findPresetTokens(name: string): ThemeTokensRecord | null {
  const resolved = THEME_PRESET_ALIASES[name] ?? name;
  const hit = THEME_PRESETS.find((p) => p.name === resolved);
  return hit ? ({ ...hit.tokens } as ThemeTokensRecord) : null;
}

export function parseSavedThemeId(preset: string | null): number | null {
  if (!preset) return null;
  const m = /^saved:(\d+)$/i.exec(preset.trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isFinite(id) && id > 0 ? id : null;
}

let columnReady: Promise<void> | null = null;

export async function ensureThemePresetColumn(): Promise<void> {
  if (!columnReady) {
    columnReady = (async () => {
      try {
        await pool.query(
          `ALTER TABLE business_profiles ADD COLUMN theme_preset VARCHAR(120) NULL`,
        );
      } catch (err) {
        const e = err as { code?: string; errno?: number };
        if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
      }
    })().catch((err) => {
      columnReady = null;
      throw err;
    });
  }
  await columnReady;
}

async function loadOrgActiveTheme(orgId: number): Promise<ThemeTokensRecord | null> {
  const [themeRows] = await pool.query(
    `SELECT tokens FROM org_themes WHERE organization_id = :orgId AND is_active = 1 LIMIT 1`,
    { orgId },
  );
  const themeRow = Array.isArray(themeRows) ? themeRows[0] : null;
  if (!themeRow) return null;
  const raw = (themeRow as { tokens: string | Record<string, unknown> }).tokens;
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  return (parsed ?? null) as ThemeTokensRecord | null;
}

async function loadOrgThemeById(
  orgId: number,
  themeId: number,
): Promise<ThemeTokensRecord | null> {
  const [rows] = await pool.query(
    `SELECT tokens FROM org_themes WHERE id = :id AND organization_id = :orgId LIMIT 1`,
    { id: themeId, orgId },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  const raw = (row as { tokens: string | Record<string, unknown> }).tokens;
  const parsed = jsonVal(raw) ?? (typeof raw === "string" ? null : raw);
  return (parsed ?? null) as ThemeTokensRecord | null;
}

function normalizeToBosPack(tokens: ThemeTokensRecord | null): ThemeTokensRecord {
  if (!tokens) return { ...JUSTX_BOS_LIGHT };
  const scheme = tokens.scheme === "dark" ? "dark" : "light";
  const base = scheme === "dark" ? JUSTX_BOS_DARK : JUSTX_BOS_LIGHT;
  return { ...base, ...tokens, scheme, pack: "bos" };
}

/**
 * Resolve UI theme for the active Business Profile.
 * Profile override (preset name or saved:{id}) always wins; otherwise Admin active theme.
 * Soft BOS is always the fallback when nothing is configured.
 */
export async function resolveEffectiveTheme(opts: {
  orgId: number;
  profileId: number;
}): Promise<{
  theme: ThemeTokensRecord;
  themeSource: "profile" | "organization";
  themePreset: string | null;
}> {
  await ensureThemePresetColumn();
  const [rows] = await pool.query(
    `SELECT theme_preset FROM business_profiles WHERE id = :id LIMIT 1`,
    { id: opts.profileId },
  );
  const row = Array.isArray(rows) ? (rows[0] as { theme_preset?: string | null } | undefined) : undefined;
  const themePreset = normalizeThemePreset(row?.theme_preset);

  if (themePreset) {
    const savedId = parseSavedThemeId(themePreset);
    if (savedId) {
      const tokens = await loadOrgThemeById(opts.orgId, savedId);
      if (tokens) {
        return { theme: normalizeToBosPack(tokens), themeSource: "profile", themePreset };
      }
    } else {
      const tokens = findPresetTokens(themePreset);
      if (tokens) {
        return { theme: normalizeToBosPack(tokens), themeSource: "profile", themePreset };
      }
    }
  }

  const orgTheme = await loadOrgActiveTheme(opts.orgId);
  return {
    theme: normalizeToBosPack(orgTheme),
    themeSource: "organization",
    themePreset: null,
  };
}
