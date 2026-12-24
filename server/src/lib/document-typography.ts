import { pool } from "../db.js";

const ALLOWED_FAMILIES = new Set([
  "",
  "Segoe UI",
  "Georgia",
  "Garamond",
  "Trebuchet MS",
  "Calibri",
  "Arial",
]);

let ensured = false;

export async function ensureDocumentTypographyColumns(): Promise<void> {
  if (ensured) return;
  const alters = [
    "ALTER TABLE business_profiles ADD COLUMN document_font_family VARCHAR(120) NULL",
    "ALTER TABLE business_profiles ADD COLUMN document_font_size TINYINT UNSIGNED NULL",
    "ALTER TABLE business_profiles ADD COLUMN document_font_weight SMALLINT UNSIGNED NULL",
    "ALTER TABLE business_profiles ADD COLUMN authorized_signature_url TEXT NULL",
  ];
  for (const sql of alters) {
    try {
      await pool.query(sql);
    } catch {
      /* column may already exist */
    }
  }
  ensured = true;
}

export function normalizeDocumentFontFamily(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (ALLOWED_FAMILIES.has(s)) return s;
  // Allow custom stacks that are already safe CSS identifiers / quoted families.
  if (/^[A-Za-z0-9 ,'"\-_]+$/.test(s) && s.length <= 120) return s;
  return "";
}

export function normalizeDocumentFontSize(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 12;
  return Math.max(10, Math.min(14, Math.round(n)));
}

export function normalizeDocumentFontWeight(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 400;
  const allowed = [400, 500, 600, 700];
  return allowed.includes(n) ? n : 400;
}
