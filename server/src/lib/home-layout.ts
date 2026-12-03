import { pool } from "../db.js";

/**
 * Home page width (Business Profile → Brand & UI). `widthPct` is how much of the unused side margin the Home
 * page may claim: 0 = the standard centered column (today's look), 100 = every available pixel.
 */

export type HomeLayoutSettings = {
  widthPct: number;
};

export const DEFAULT_HOME_WIDTH_PCT = 0;
const MIN = 0;
const MAX = 100;

export function normalizeHomeWidthPct(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(n)) return DEFAULT_HOME_WIDTH_PCT;
  return Math.min(MAX, Math.max(MIN, Math.round(n)));
}

export function normalizeHomeLayoutSettings(input?: Partial<HomeLayoutSettings> | null): HomeLayoutSettings {
  return { widthPct: normalizeHomeWidthPct(input?.widthPct) };
}

let columnReady: Promise<void> | null = null;

export async function ensureHomeLayoutColumn(): Promise<void> {
  if (!columnReady) {
    columnReady = (async () => {
      try {
        await pool.query(`ALTER TABLE business_profiles ADD COLUMN home_width_pct INT NOT NULL DEFAULT 0`);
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
