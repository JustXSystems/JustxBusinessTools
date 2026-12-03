/**
 * Page width for the whole app (Business Profile → Brand & UI).
 *
 * `widthPct` is how much of the unused side margin every page may claim:
 * 0 = the standard centered column (as before), 100 = every available pixel.
 */

export type PageLayoutSettings = {
  widthPct: number;
};

export const DEFAULT_PAGE_WIDTH_PCT = 0;
export const PAGE_WIDTH_MIN = 0;
export const PAGE_WIDTH_MAX = 100;

export function normalizePageWidthPct(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(n)) return DEFAULT_PAGE_WIDTH_PCT;
  return Math.min(PAGE_WIDTH_MAX, Math.max(PAGE_WIDTH_MIN, Math.round(n)));
}

export function normalizePageLayoutSettings(input?: Partial<PageLayoutSettings> | null): PageLayoutSettings {
  return { widthPct: normalizePageWidthPct(input?.widthPct) };
}

/** Human label for the slider value. */
export function pageWidthLabel(pct: number): string {
  const v = normalizePageWidthPct(pct);
  if (v === 0) return "Standard";
  if (v === 100) return "Full width (100%)";
  return `${v}% of the free space`;
}

/** CSS custom property the shared `.page-shell` rules read (see "Page width" in jbt.css). */
export const PAGE_WIDTH_CSS_VAR = "--page-width-pct";

/**
 * Width (as % of the window) a full-screen IMS / BOS workspace uses. `basePct` is the admin-configured share
 * (default 90); the profile's page-width slider (`pct`, 0-100) hands it the remaining margin: 0 keeps `basePct`,
 * 100 uses the whole window.
 */
export function workspaceContentWidthPct(basePct: number, pct: unknown): number {
  const base = Math.min(100, Math.max(0, Number.isFinite(basePct) ? basePct : 90));
  const p = normalizePageWidthPct(pct);
  return Math.round(base + ((100 - base) * p) / 100);
}
