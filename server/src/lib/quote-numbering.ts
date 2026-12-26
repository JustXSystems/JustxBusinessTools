import type { Pool, PoolConnection } from "mysql2/promise";
import {
  DEFAULT_QUOTE_NUMBERING,
  normalizeQuoteNumbering,
  type QuoteNumberingSettings,
} from "@jbt/shared";
import { pool } from "../db.js";

export {
  DEFAULT_QUOTE_NUMBERING,
  normalizeQuoteNumbering,
  type QuoteNumberingSettings,
};

let ready: Promise<void> | null = null;
let onpremReady: Promise<void> | null = null;

type Queryable = Pool | PoolConnection;

async function addColumnIfMissing(db: Queryable, sql: string): Promise<void> {
  try {
    await db.query(sql);
  } catch (err) {
    const e = err as { code?: string; errno?: number };
    if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
  }
}

function parseJson(raw: unknown): unknown {
  if (raw == null) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

/** Ensures `business_profiles.quote_numbering`. */
export function ensureQuoteNumberingColumn(): Promise<void> {
  if (!ready) {
    ready = addColumnIfMissing(
      pool,
      `ALTER TABLE business_profiles ADD COLUMN quote_numbering JSON NULL`,
    ).catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** Ensures `onprem_tenants.quote_numbering_json`. */
export function ensureOnPremQuoteNumberingColumn(db: Queryable = pool): Promise<void> {
  if (!onpremReady) {
    onpremReady = addColumnIfMissing(
      db,
      `ALTER TABLE onprem_tenants ADD COLUMN quote_numbering_json JSON NULL`,
    ).catch((err) => {
      onpremReady = null;
      throw err;
    });
  }
  return onpremReady;
}

export function serializeQuoteNumbering(raw: unknown, businessName?: unknown): string {
  return JSON.stringify(normalizeQuoteNumbering(raw, businessName));
}

/**
 * Load numbering for the active tenant. SaaS reads `business_profiles`;
 * on-prem falls back to `onprem_tenants` when that table is absent.
 * Missing / NULL keeps the current legacy format.
 */
export async function loadQuoteNumbering(
  profileId: number,
  db: Queryable = pool,
): Promise<QuoteNumberingSettings> {
  await ensureQuoteNumberingColumn().catch(() => undefined);
  try {
    const [rows] = await db.query(
      `SELECT quote_numbering, business_name FROM business_profiles WHERE id = :id LIMIT 1`,
      { id: profileId },
    );
    const row = Array.isArray(rows)
      ? (rows[0] as { quote_numbering?: unknown; business_name?: string | null } | undefined)
      : undefined;
    if (row) {
      return normalizeQuoteNumbering(parseJson(row.quote_numbering), row.business_name);
    }
  } catch {
    /* on-prem databases may not have business_profiles */
  }

  await ensureOnPremQuoteNumberingColumn(db).catch(() => undefined);
  try {
    const [rows] = await db.query(
      `SELECT quote_numbering_json, business_name FROM onprem_tenants WHERE id = :id LIMIT 1`,
      { id: profileId },
    );
    const row = Array.isArray(rows)
      ? (rows[0] as { quote_numbering_json?: unknown; business_name?: string | null } | undefined)
      : undefined;
    if (row) {
      return normalizeQuoteNumbering(parseJson(row.quote_numbering_json), row.business_name);
    }
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_QUOTE_NUMBERING };
}
