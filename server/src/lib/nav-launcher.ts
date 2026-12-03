import { pool } from "../db.js";

/**
 * Look of the floating navigation launcher shown when the sidebar is minimized (Business Profile → Brand & UI).
 * ring = glowing ring, square = glowing rounded square, logo = the company logo, breathing.
 */

export const NAV_LAUNCHER_STYLES = ["ring", "square", "logo"] as const;
export type NavLauncherStyle = (typeof NAV_LAUNCHER_STYLES)[number];

export type NavLauncherSettings = {
  style: NavLauncherStyle;
};

export const DEFAULT_NAV_LAUNCHER_STYLE: NavLauncherStyle = "ring";

export function normalizeNavLauncherStyle(raw: unknown): NavLauncherStyle {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (NAV_LAUNCHER_STYLES as readonly string[]).includes(v) ? (v as NavLauncherStyle) : DEFAULT_NAV_LAUNCHER_STYLE;
}

export function normalizeNavLauncherSettings(input?: Partial<{ style: unknown }> | null): NavLauncherSettings {
  return { style: normalizeNavLauncherStyle(input?.style) };
}

let columnReady: Promise<void> | null = null;

export async function ensureNavLauncherColumn(): Promise<void> {
  if (!columnReady) {
    columnReady = (async () => {
      try {
        await pool.query(
          `ALTER TABLE business_profiles ADD COLUMN nav_launcher_style VARCHAR(16) NOT NULL DEFAULT 'ring'`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|exists/i.test(msg)) {
          columnReady = null; // let the next request retry instead of caching a failure
          throw err;
        }
      }
    })();
  }
  await columnReady;
}
