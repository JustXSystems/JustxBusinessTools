import { pool } from "../db.js";

/** Which asset to prefer on document Live Preview / PDF letterheads. */
export type LetterheadLogoMode = "mark" | "large";

export const DEFAULT_LETTERHEAD_LOGO_MODE: LetterheadLogoMode = "large";

export function normalizeLetterheadLogoMode(raw: unknown): LetterheadLogoMode {
  return String(raw ?? "").trim().toLowerCase() === "mark" ? "mark" : "large";
}

export type LetterheadLogoInput = {
  logo?: string | null;
  logoLarge?: string | null;
  letterheadLogoMode?: LetterheadLogoMode | string | null;
};

export type ResolvedLetterheadLogo = {
  imageUrl: string | null;
  showName: boolean;
  isWordmark: boolean;
  mode: LetterheadLogoMode;
};

/**
 * Resolve letterhead image + whether to print the business-name text.
 * Mode `large` prefers the wordmark when present; `mark` always uses the icon logo.
 */
export function resolveLetterheadLogo(input: LetterheadLogoInput): ResolvedLetterheadLogo {
  const mode = normalizeLetterheadLogoMode(input.letterheadLogoMode);
  const mark = String(input.logo ?? "").trim() || null;
  const large = String(input.logoLarge ?? "").trim() || null;

  if (mode === "large" && large) {
    return { imageUrl: large, showName: false, isWordmark: true, mode };
  }
  return {
    imageUrl: mark,
    showName: true,
    isWordmark: false,
    mode,
  };
}

let ready: Promise<void> | null = null;

async function addColumnIfMissing(sql: string): Promise<void> {
  try {
    await pool.query(sql);
  } catch (err) {
    const e = err as { code?: string; errno?: number };
    if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
  }
}

/** Ensures large-logo + letterhead mode columns on business_profiles. */
export async function ensureLetterheadLogoColumns(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await addColumnIfMissing(
        `ALTER TABLE business_profiles ADD COLUMN logo_large_data_url LONGTEXT NULL`,
      );
      await addColumnIfMissing(
        `ALTER TABLE business_profiles ADD COLUMN letterhead_logo_mode VARCHAR(16) NULL`,
      );
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  await ready;
}
