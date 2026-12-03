import { pool } from "../db.js";

/**
 * Configurable right-side operator details card in the Home page hero (Business Profile → Brand & UI).
 * Each field can be independently toggled on or off, or the entire card can be hidden.
 */

export const HOME_HERO_CARD_FIELDS = [
  "avatar",
  "name",
  "role",
  "email",
  "phone",
  "organization",
  "branch",
  "gstin",
  "plan",
  "today",
  "quickLinks",
] as const;

export type HomeHeroCardField = (typeof HOME_HERO_CARD_FIELDS)[number];

export type HomeHeroCardFieldsMap = Record<HomeHeroCardField, boolean>;

export type HomeHeroCardSettings = {
  visible: boolean;
  fields: HomeHeroCardFieldsMap;
};

export const DEFAULT_HOME_HERO_CARD_FIELDS: HomeHeroCardFieldsMap = {
  avatar: true,
  name: true,
  role: true,
  email: true,
  phone: true,
  organization: true,
  branch: true,
  gstin: true,
  plan: true,
  today: true,
  quickLinks: true,
};

export const DEFAULT_HOME_HERO_CARD_SETTINGS: HomeHeroCardSettings = {
  visible: true,
  fields: { ...DEFAULT_HOME_HERO_CARD_FIELDS },
};

function parseRaw(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return null;
}

export function normalizeHomeHeroCardSettings(raw: unknown): HomeHeroCardSettings {
  const obj = parseRaw(raw);
  const visible = typeof obj?.visible === "boolean" ? obj.visible : DEFAULT_HOME_HERO_CARD_SETTINGS.visible;
  const rawFields =
    obj?.fields && typeof obj.fields === "object" && !Array.isArray(obj.fields)
      ? (obj.fields as Record<string, unknown>)
      : null;

  const fields = { ...DEFAULT_HOME_HERO_CARD_FIELDS };
  if (rawFields) {
    for (const key of HOME_HERO_CARD_FIELDS) {
      if (typeof rawFields[key] === "boolean") {
        fields[key] = rawFields[key] as boolean;
      }
    }
  }
  return { visible, fields };
}

let columnReady: Promise<void> | null = null;

export async function ensureHomeHeroCardColumn(): Promise<void> {
  if (!columnReady) {
    columnReady = (async () => {
      try {
        await pool.query(`ALTER TABLE business_profiles ADD COLUMN home_hero_card_json TEXT NULL`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/duplicate column|exists/i.test(msg)) {
          columnReady = null;
          throw err;
        }
      }
    })();
  }
  await columnReady;
}
