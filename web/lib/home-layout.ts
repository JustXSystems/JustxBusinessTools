/**
 * Home page width (Business Profile → Brand & UI).
 *
 * `widthPct` is how much of the unused side margin Home may claim:
 * 0 = the standard centered column (as before), 100 = every available pixel.
 */

export type HomeLayoutSettings = {
  widthPct: number;
};

export const DEFAULT_HOME_WIDTH_PCT = 0;
export const HOME_WIDTH_MIN = 0;
export const HOME_WIDTH_MAX = 100;

export function normalizeHomeWidthPct(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(n)) return DEFAULT_HOME_WIDTH_PCT;
  return Math.min(HOME_WIDTH_MAX, Math.max(HOME_WIDTH_MIN, Math.round(n)));
}

export function normalizeHomeLayoutSettings(input?: Partial<HomeLayoutSettings> | null): HomeLayoutSettings {
  return { widthPct: normalizeHomeWidthPct(input?.widthPct) };
}

/** Human label for the slider value. */
export function homeWidthLabel(pct: number): string {
  const v = normalizeHomeWidthPct(pct);
  if (v === 0) return "Standard";
  if (v === 100) return "Full width (100%)";
  return `${v}% of the free space`;
}

/** CSS custom property the Home page stylesheet reads (see operator-home.css). */
export const HOME_WIDTH_CSS_VAR = "--home-width-pct";
