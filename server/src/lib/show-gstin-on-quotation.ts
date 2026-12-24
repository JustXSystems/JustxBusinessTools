import type { Pool } from "mysql2/promise";
import { pool } from "../db.js";

/**
 * Whether quotation preview / PDF should print GSTIN.
 * Missing / NULL keeps the historical default (show).
 */
export function normalizeShowGstinOnQuotation(raw: unknown): boolean {
  if (raw === false || raw === 0 || raw === "0") return false;
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "false" || s === "off" || s === "hide" || s === "no") return false;
  return true;
}

let ready: Promise<void> | null = null;
let onpremReady: Promise<void> | null = null;

async function addColumnIfMissing(db: Pool, sql: string): Promise<void> {
  try {
    await db.query(sql);
  } catch (err) {
    const e = err as { code?: string; errno?: number };
    if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
  }
}

/** Ensures `business_profiles.show_gstin_on_quotation`. */
export function ensureShowGstinOnQuotationColumn(): Promise<void> {
  if (!ready) {
    ready = addColumnIfMissing(
      pool,
      `ALTER TABLE business_profiles ADD COLUMN show_gstin_on_quotation TINYINT(1) NULL`,
    ).catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** Ensures `onprem_tenants.show_gstin_on_quotation`. */
export function ensureOnPremShowGstinOnQuotationColumn(db: Pool = pool): Promise<void> {
  if (!onpremReady) {
    onpremReady = addColumnIfMissing(
      db,
      `ALTER TABLE onprem_tenants ADD COLUMN show_gstin_on_quotation TINYINT(1) NULL`,
    ).catch((err) => {
      onpremReady = null;
      throw err;
    });
  }
  return onpremReady;
}
