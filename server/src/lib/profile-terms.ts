import { pool } from "../db.js";
import {
  defaultQuoteTaxonomy,
  ensureGstinQuoteTaxonomy,
  normalizeImsQuoteSettings,
  normalizeQuoteTaxonomy,
  type QuoteTaxonomy,
} from "../ims/quote-logic.js";

/** Quotation V1 "For" (engagement) keys; mirrors ENGAGEMENTS in web/lib/quotation-v1/catalog.ts. */
export const QUOTE_TERMS_KEYS = ["epc", "amc", "srv", "setup", "sale", "pm", "stin", "gsr", "misc"] as const;

export type QuoteTermsKey = (typeof QUOTE_TERMS_KEYS)[number];
export type QuoteTerms = Partial<Record<QuoteTermsKey, string>>;
export type { QuoteTaxonomy };

const MAX_TERMS_CHARS = 20_000;

let ready: Promise<void> | null = null;

async function addColumnIfMissing(sql: string): Promise<void> {
  try {
    await pool.query(sql);
  } catch (err) {
    const e = err as { code?: string; errno?: number };
    if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
  }
}

/** Ensures `business_profiles.quote_terms`, `quote_taxonomy` (and legacy `amc_terms`). */
export function ensureQuoteTermsColumns(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await addColumnIfMissing(`ALTER TABLE business_profiles ADD COLUMN amc_terms TEXT NULL`);
      await addColumnIfMissing(`ALTER TABLE business_profiles ADD COLUMN quote_terms JSON NULL`);
      await addColumnIfMissing(`ALTER TABLE business_profiles ADD COLUMN quote_taxonomy JSON NULL`);
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** Normalize profile/IMS taxonomy JSON; always returns a full taxonomy. */
export function normalizeProfileQuoteTaxonomy(raw: unknown, gstin?: string | null): QuoteTaxonomy {
  return ensureGstinQuoteTaxonomy(gstin, raw);
}

/** Column value for `quote_taxonomy`: JSON text (always stores a complete taxonomy). */
export function serializeQuoteTaxonomy(raw: unknown): string {
  return JSON.stringify(normalizeQuoteTaxonomy(raw ?? defaultQuoteTaxonomy()));
}

/** Keeps known "For" keys with non-blank text; accepts a JSON string or object. */
export function normalizeQuoteTerms(raw: unknown): QuoteTerms {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const src = obj as Record<string, unknown>;
  const out: QuoteTerms = {};
  for (const key of QUOTE_TERMS_KEYS) {
    const value = src[key];
    if (typeof value !== "string" || !value.trim()) continue;
    out[key] = value.slice(0, MAX_TERMS_CHARS);
  }
  return out;
}

/** Column value for `quote_terms`: JSON text, or null when nothing is customised. */
export function serializeQuoteTerms(raw: unknown): string | null {
  const terms = normalizeQuoteTerms(raw);
  return Object.keys(terms).length ? JSON.stringify(terms) : null;
}

/** True when taxonomy differs from built-in defaults (for badges / empty omit). */
export function isCustomQuoteTaxonomy(raw: unknown): boolean {
  const tax = normalizeQuoteTaxonomy(raw);
  const def = defaultQuoteTaxonomy();
  return JSON.stringify(tax) !== JSON.stringify(def);
}

/**
 * One-time backfill: if `business_profiles.quote_taxonomy` is null, copy from
 * `ims_settings.quote_settings_json.taxonomy` so Profile and IMS share one row.
 */
export async function ensureProfileTaxonomySeeded(profileId: number): Promise<void> {
  await ensureQuoteTermsColumns();
  try {
    const [rows] = await pool.query(
      `SELECT quote_taxonomy FROM business_profiles WHERE id = :id LIMIT 1`,
      { id: profileId },
    );
    const row = Array.isArray(rows) ? (rows[0] as { quote_taxonomy?: unknown } | undefined) : undefined;
    if (!row || row.quote_taxonomy != null) return;

    const [imsRows] = await pool.query(
      `SELECT quote_settings_json FROM ims_settings WHERE tenant_id = :id LIMIT 1`,
      { id: profileId },
    );
    const ims = Array.isArray(imsRows)
      ? (imsRows[0] as { quote_settings_json?: unknown } | undefined)
      : undefined;
    const taxonomy = normalizeImsQuoteSettings(ims?.quote_settings_json).taxonomy;
    await pool.query(`UPDATE business_profiles SET quote_taxonomy = :tax WHERE id = :id AND quote_taxonomy IS NULL`, {
      id: profileId,
      tax: JSON.stringify(taxonomy),
    });
  } catch {
    /* On-Prem / missing tables — best-effort. */
  }
}

/** Mirror shared taxonomy into `ims_settings.quote_settings_json` (IMS Settings read path). */
export async function mirrorQuoteTaxonomyToIms(profileId: number, taxonomyRaw: unknown): Promise<void> {
  const taxonomy = normalizeQuoteTaxonomy(taxonomyRaw);
  try {
    const [rows] = await pool.query(
      `SELECT quote_settings_json FROM ims_settings WHERE tenant_id = :id LIMIT 1`,
      { id: profileId },
    );
    const row = Array.isArray(rows)
      ? (rows[0] as { quote_settings_json?: unknown } | undefined)
      : undefined;
    if (!row) return;
    const qs = normalizeImsQuoteSettings(row.quote_settings_json);
    qs.taxonomy = taxonomy;
    await pool.query(
      `UPDATE ims_settings SET quote_settings_json = :json WHERE tenant_id = :id`,
      { id: profileId, json: JSON.stringify(qs) },
    );
  } catch {
    /* best-effort */
  }
}

/** Mirror shared taxonomy into `business_profiles.quote_taxonomy` (Profile / Quotation V1). */
export async function mirrorQuoteTaxonomyToProfile(profileId: number, taxonomyRaw: unknown): Promise<void> {
  await ensureQuoteTermsColumns();
  try {
    await pool.query(`UPDATE business_profiles SET quote_taxonomy = :tax WHERE id = :id`, {
      id: profileId,
      tax: JSON.stringify(normalizeQuoteTaxonomy(taxonomyRaw)),
    });
  } catch {
    /* best-effort */
  }
}
