import { pool } from "../db.js";

/**
 * Page width for the whole app (Business Profile → Brand & UI). `widthPct` is how much of the unused side margin
 * every page may claim: 0 = the standard centered column (today's look), 100 = every available pixel.
 */

export type PageLayoutSettings = {
  widthPct: number;
};

export const DEFAULT_PAGE_WIDTH_PCT = 0;
const MIN = 0;
const MAX = 100;

export function normalizePageWidthPct(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(n)) return DEFAULT_PAGE_WIDTH_PCT;
  return Math.min(MAX, Math.max(MIN, Math.round(n)));
}

export function normalizePageLayoutSettings(input?: Partial<PageLayoutSettings> | null): PageLayoutSettings {
  return { widthPct: normalizePageWidthPct(input?.widthPct) };
}

let columnReady: Promise<void> | null = null;

export async function ensurePageLayoutColumn(): Promise<void> {
  if (!columnReady) {
    columnReady = (async () => {
      try {
        await pool.query(`ALTER TABLE business_profiles ADD COLUMN page_width_pct INT NOT NULL DEFAULT 0`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|exists/i.test(msg)) {
          columnReady = null; // let the next request retry instead of caching a failure
          throw err;
        }
        return; // column already existed: nothing to carry over
      }
      // The setting first shipped as a Home-only `home_width_pct`; carry any saved value over. Harmless when the old
      // column never existed.
      try {
        await pool.query(`UPDATE business_profiles SET page_width_pct = home_width_pct WHERE home_width_pct > 0`);
      } catch {
        /* no legacy column */
      }
    })();
  }
  await columnReady;
}
