/** Shared theme tokens + CSS application for admin studio and runtime ConfigProvider. */

export type ColorScheme = "dark" | "light";

export type ThemeTokens = {
  accent: string;
  teal: string;
  bg0: string;
  bg1: string;
  bg2: string;
  radius: string;
  font: string;
  /** Optional; derived from accent when omitted. */
  accentStrong?: string;
  /** Surfaces + text contrast. Defaults to dark. */
  scheme?: ColorScheme;
  /** Optional design-pack id (e.g. "bos") for CSS scoped beyond simple token substitution — see [data-pack] rules in jbt.css. */
  pack?: string;
};

export type ThemeExportPayload = {
  version: 1;
  name: string;
  exportedAt: string;
  tokens: ThemeTokens;
};

/** @deprecated Soft BOS is the sole theme. Kept for alias / import tests; applyThemeTokens forces pack=bos. */
export const JUSTX_ELECTRIC: ThemeTokens = {
  accent: "#00dfff",
  teal: "#00dfff",
  accentStrong: "#1a6fd4",
  bg0: "#081018",
  bg1: "#0c1829",
  bg2: "#122440",
  radius: "16px",
  font: "system-ui",
  scheme: "dark",
};

/** @deprecated Use JUSTX_BOS_LIGHT. */
export const JUSTX_LIGHT: ThemeTokens = {
  accent: "#007a99",
  teal: "#0f766e",
  accentStrong: "#1a6fd4",
  bg0: "#eef3f8",
  bg1: "#f7fafc",
  bg2: "#ffffff",
  radius: "16px",
  font: "system-ui",
  scheme: "light",
};

/**
 * Justxsystems BOS — soft/calm system: white surfaces, soft shadows instead of glass,
 * low-saturation blue accent, generous rounding, IBM Plex type. Mirrors the
 * preset of the same name in server/src/routes/admin/themes.ts — keep in sync.
 */
export const JUSTX_BOS_LIGHT: ThemeTokens = {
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

/** Justxsystems BOS Dark — same soft/calm philosophy, macOS Dark Mode adjacent. */
export const JUSTX_BOS_DARK: ThemeTokens = {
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

/** @deprecated Soft BOS only — IMS pack is retired. */
export const JUSTX_IMS_LIGHT: ThemeTokens = {
  accent: "#4854EB",
  teal: "#32C7F6",
  accentStrong: "#3A46DE",
  bg0: "#D6E1F8",
  bg1: "#EFF4FD",
  bg2: "#F7FBFE",
  radius: "24px",
  font: "var(--font-inter, 'Inter', system-ui)",
  scheme: "light",
  pack: "ims",
};

/** @deprecated Soft BOS only — IMS pack is retired. */
export const JUSTX_IMS_DARK: ThemeTokens = {
  accent: "#7B85FF",
  teal: "#45D3FF",
  accentStrong: "#5E69F5",
  bg0: "#0E1430",
  bg1: "#161E40",
  bg2: "#18204A",
  radius: "24px",
  font: "var(--font-inter, 'Inter', system-ui)",
  scheme: "dark",
  pack: "ims",
};

/** Sole platform default — soft BOS light. */
export const DEFAULT_THEME_TOKENS: ThemeTokens = { ...JUSTX_BOS_LIGHT };

function schemeOf(tokens: Partial<ThemeTokens>): ColorScheme {
  return tokens.scheme === "light" ? "light" : "dark";
}

function bosBaseFor(scheme: ColorScheme): ThemeTokens {
  return scheme === "light" ? JUSTX_BOS_LIGHT : JUSTX_BOS_DARK;
}

/** Soft BOS surfaces — opaque panels, no glass/frost. Maps onto legacy --glass-* names used by jbt.css. */
function schemeSurfaceVars(scheme: ColorScheme): Record<string, string> {
  if (scheme === "light") {
    return {
      "--text-hi": "#1B1F27",
      "--text-mid": "#667085",
      "--text-low": "#98A2B3",
      "--glass-1": "#FFFFFF",
      "--glass-2": "#FAFBFC",
      "--glass-3": "#FFFFFF",
      "--glass-hover": "#E6F7EF",
      "--border-hair": "#E5E8EC",
      "--border-hair-strong": "#EDEFF2",
      "--shadow-soft": "0 1px 3px rgba(16,24,40,0.08), 0 1px 2px rgba(16,24,40,0.05)",
      "--shadow-lift": "0 3px 10px rgba(16,24,40,0.11), 0 1px 3px rgba(16,24,40,0.06)",
      "--success": "#34B27B",
      "--warning": "#E5A155",
      "--danger": "#EE8B76",
    };
  }
  return {
    "--text-hi": "#F2F2F7",
    "--text-mid": "#98989D",
    "--text-low": "#6E6E73",
    "--glass-1": "#2C2C2E",
    "--glass-2": "#262628",
    "--glass-3": "#2C2C2E",
    "--glass-hover": "#343434",
    "--border-hair": "#3A3A3D",
    "--border-hair-strong": "#333335",
    "--shadow-soft": "0 1px 3px rgba(0,0,0,0.35), 0 1px 2px rgba(0,0,0,0.25)",
    "--shadow-lift": "0 4px 14px rgba(0,0,0,0.4)",
    "--success": "#3DCB8F",
    "--warning": "#F0B36B",
    "--danger": "#FF9B85",
  };
}

export function hexToRgbChannels(hex: string): string | null {
  const raw = hex.trim().replace("#", "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const n = Number.parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `${r}, ${g}, ${b}`;
}

function darkenHex(hex: string, amount = 0.22): string {
  const raw = hex.trim().replace("#", "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return hex;
  const n = Number.parseInt(full, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.max(0, Math.min(255, Math.round(c * (1 - amount)))),
  );
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** CSS custom properties for scoped preview frames (does not touch :root). */
export function themeTokensToCssVars(tokens: ThemeTokens): Record<string, string> {
  const scheme = schemeOf(tokens);
  const base = bosBaseFor(scheme);
  const accent = tokens.accent?.trim() || base.accent;
  const teal = tokens.teal?.trim() || accent;
  const accentStrong = tokens.accentStrong?.trim() || base.accentStrong || darkenHex(accent, 0.18);
  const rgb = hexToRgbChannels(accent) ?? hexToRgbChannels(base.accent) ?? "91, 141, 239";
  const bg0 = tokens.bg0 || base.bg0;
  const bg1 = tokens.bg1 || base.bg1;
  const bg2 = tokens.bg2 || base.bg2;
  return {
    "--accent": accent,
    "--accent-rgb": rgb,
    "--accent-strong": accentStrong,
    "--teal": teal,
    "--blue-400": accent,
    "--blue-500": accentStrong,
    "--bg-0": bg0,
    "--bg-1": bg1,
    "--bg-2": bg2,
    "--navy-950": bg0,
    "--radius": tokens.radius || base.radius,
    "--font-sans": tokens.font || base.font,
    /* Soft BOS: primary actions are solid — keep --grad as solid fill for legacy rules */
    "--grad": accentStrong,
    "--grad-soft": `color-mix(in srgb, ${accent} 14%, transparent)`,
    "--panel": bg1,
    "--panel-elevated": bg2,
    "--on-accent": "#FFFFFF",
    ...schemeSurfaceVars(scheme),
  };
}

export function buildThemeExport(name: string, tokens: ThemeTokens): ThemeExportPayload {
  const scheme = schemeOf(tokens);
  return {
    version: 1,
    name: name.trim() || "Custom theme",
    exportedAt: new Date().toISOString(),
    tokens: { ...bosBaseFor(scheme), ...tokens, scheme, pack: "bos" },
  };
}

export function parseThemeImport(raw: unknown): { name: string; tokens: ThemeTokens } | { error: string } {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return { error: "Invalid JSON" };
    }
  }
  if (!data || typeof data !== "object") return { error: "Expected a theme object" };
  const obj = data as Record<string, unknown>;
  const tokensRaw =
    obj.tokens && typeof obj.tokens === "object"
      ? (obj.tokens as Record<string, unknown>)
      : obj;
  const scheme: ColorScheme = tokensRaw.scheme === "light" ? "light" : "dark";
  const base = bosBaseFor(scheme);
  const tokens: ThemeTokens = {
    ...base,
    accent: String(tokensRaw.accent ?? base.accent),
    teal: String(tokensRaw.teal ?? tokensRaw.accent ?? base.teal),
    bg0: String(tokensRaw.bg0 ?? base.bg0),
    bg1: String(tokensRaw.bg1 ?? base.bg1),
    bg2: String(tokensRaw.bg2 ?? base.bg2),
    radius: String(tokensRaw.radius ?? base.radius),
    font: String(tokensRaw.font ?? base.font),
    accentStrong: tokensRaw.accentStrong ? String(tokensRaw.accentStrong) : base.accentStrong,
    scheme,
    pack: "bos",
  };
  const name = String(obj.name ?? "Imported theme").trim() || "Imported theme";
  return { name, tokens };
}

/** Apply theme tokens to :root. Soft BOS is the only shipping pack — always forced. */
export function applyThemeTokens(tokens: Partial<ThemeTokens> | null | undefined): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const scheme = schemeOf(tokens ?? JUSTX_BOS_LIGHT);
  const base = bosBaseFor(scheme);
  const merged: ThemeTokens = {
    ...base,
    ...(tokens ?? {}),
    scheme,
    pack: "bos",
  };

  root.dataset.scheme = scheme;
  root.style.colorScheme = scheme;
  root.dataset.pack = "bos";
  root.dataset.theme = scheme;

  const vars = themeTokensToCssVars(merged);
  for (const [k, v] of Object.entries(vars)) {
    // Keep --radius-sm / --radius-xl as calc() from variables.css so they track --radius.
    if (k === "--radius-sm" || k === "--radius-xl") continue;
    root.style.setProperty(k, v);
  }

  // Explicit aliases always mirror surfaces (even if themeTokens omitted them historically).
  root.style.setProperty("--panel", vars["--bg-1"] ?? merged.bg1);
  root.style.setProperty("--panel-elevated", vars["--bg-2"] ?? merged.bg2);
  root.style.setProperty("--on-accent", "#FFFFFF");

  if (merged.font) {
    root.style.setProperty("--font-sans", merged.font);
    document.body?.style.setProperty("font-family", `var(--font-sans), system-ui, sans-serif`);
  }
}
