/**
 * Look of the floating navigation launcher shown when the sidebar is minimized (Business Profile → Brand & UI).
 */

export const NAV_LAUNCHER_STYLES = ["ring", "square", "logo"] as const;
export type NavLauncherStyle = (typeof NAV_LAUNCHER_STYLES)[number];

export type NavLauncherSettings = {
  style: NavLauncherStyle;
};

export const DEFAULT_NAV_LAUNCHER_STYLE: NavLauncherStyle = "ring";

export const NAV_LAUNCHER_OPTIONS: ReadonlyArray<{ id: NavLauncherStyle; label: string; hint: string }> = [
  { id: "ring", label: "Glowing ring", hint: "A softly glowing ring in your theme colour" },
  { id: "square", label: "Glowing square", hint: "A rounded glass tile with a glowing edge" },
  { id: "logo", label: "Breathing logo", hint: "Your company logo, gently breathing" },
];

export function normalizeNavLauncherStyle(raw: unknown): NavLauncherStyle {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (NAV_LAUNCHER_STYLES as readonly string[]).includes(v) ? (v as NavLauncherStyle) : DEFAULT_NAV_LAUNCHER_STYLE;
}

export function normalizeNavLauncherSettings(input?: Partial<{ style: unknown }> | null): NavLauncherSettings {
  return { style: normalizeNavLauncherStyle(input?.style) };
}

/** Two-letter monogram for a company name, used when the "logo" launcher has no uploaded logo. */
export function companyMonogram(name: string | null | undefined): string {
  const words = (name || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "•";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export const NAV_LAUNCHER_LOCAL_KEY = "jbt.nav-launcher-style";
export const NAV_LAUNCHER_CHANGE_EVENT = "jbt:nav-launcher-change";

export function readLocalNavLauncherStyle(): NavLauncherStyle | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(NAV_LAUNCHER_LOCAL_KEY);
    if (!raw) return null;
    return normalizeNavLauncherStyle(raw);
  } catch {
    return null;
  }
}

export function writeLocalNavLauncherStyle(style: NavLauncherStyle): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(NAV_LAUNCHER_LOCAL_KEY, style);
    window.dispatchEvent(new CustomEvent(NAV_LAUNCHER_CHANGE_EVENT, { detail: style }));
  } catch {
    // ignore storage quota / private mode
  }
}
