import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";

/**
 * Metadata describing the latest published Justxsystems On-Premise ERP Docker release.
 * Stored on JBT Online in `platform_config` (`onprem_latest_release`), with env fallback
 * (`ONPREM_LATEST_VERSION`, `ONPREM_LATEST_SHA`, `ONPREM_RELEASE_NOTES`, `ONPREM_RELEASE_NOTES_URL`).
 */
export type OnPremReleaseInfo = {
  version: string;
  buildSha: string | null;
  publishedAt: string | null;
  releaseNotes: string | null;
  releaseNotesUrl: string | null;
  mandatory: boolean;
};

export type RunningBuildInfo = {
  version: string;
  buildSha: string | null;
  builtAt: string | null;
};

const RELEASE_CONFIG_KEY = "onprem_latest_release";

function normalizeSha(sha: unknown): string | null {
  if (typeof sha !== "string") return null;
  const clean = sha.trim().toLowerCase();
  if (!clean || clean === "dev" || clean === "local" || clean === "unknown") return null;
  return clean.slice(0, 40);
}

function normalizeText(v: unknown, maxLen: number): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

export function normalizeOnPremRelease(raw: unknown): OnPremReleaseInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const version = normalizeText(r.version, 64);
  if (!version) return null;
  return {
    version,
    buildSha: normalizeSha(r.buildSha),
    publishedAt: normalizeText(r.publishedAt, 64),
    releaseNotes: normalizeText(r.releaseNotes, 2000),
    releaseNotesUrl: normalizeText(r.releaseNotesUrl, 500),
    mandatory: Boolean(r.mandatory),
  };
}

export function envFallbackOnPremRelease(env: NodeJS.ProcessEnv = process.env): OnPremReleaseInfo | null {
  const version = normalizeText(env.ONPREM_LATEST_VERSION, 64);
  const buildSha = normalizeSha(env.ONPREM_LATEST_SHA);
  if (!version && !buildSha) return null;
  return {
    version: version || "2026.12.0",
    buildSha,
    publishedAt: normalizeText(env.ONPREM_LATEST_PUBLISHED_AT, 64),
    releaseNotes: normalizeText(env.ONPREM_RELEASE_NOTES, 2000),
    releaseNotesUrl: normalizeText(env.ONPREM_RELEASE_NOTES_URL, 500),
    mandatory: env.ONPREM_RELEASE_MANDATORY === "true" || env.ONPREM_RELEASE_MANDATORY === "1",
  };
}

/**
 * Determine whether `latest` is a different/newer release than `current`.
 * - When both carry real git commit SHAs, compare normalized 7-char prefixes (handles continuous `:latest` builds on master).
 * - Otherwise compare version strings (calver/semver).
 */
export function isReleaseNewer(current: RunningBuildInfo, latest: OnPremReleaseInfo | null | undefined): boolean {
  if (!latest) return false;
  const curSha = normalizeSha(current.buildSha);
  const latSha = normalizeSha(latest.buildSha);
  if (curSha && latSha) {
    const len = Math.min(curSha.length, latSha.length, 12);
    if (len >= 7 && curSha.slice(0, len) !== latSha.slice(0, len)) {
      return true;
    }
    if (len >= 7 && curSha.slice(0, len) === latSha.slice(0, len)) {
      return false;
    }
  }
  const curVer = (current.version || "").trim();
  const latVer = (latest.version || "").trim();
  if (!latVer) return false;
  return latVer !== curVer;
}

export async function getLatestOnPremRelease(db: Pool = pool): Promise<OnPremReleaseInfo | null> {
  try {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT value FROM platform_config WHERE config_key = :k LIMIT 1`,
      { k: RELEASE_CONFIG_KEY },
    );
    const raw = Array.isArray(rows) ? rows[0]?.value : null;
    if (raw) {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      const normalized = normalizeOnPremRelease(parsed);
      if (normalized) return normalized;
    }
  } catch {
    /* platform_config may be absent in isolated tests */
  }
  return envFallbackOnPremRelease();
}

export async function publishOnPremRelease(
  input: {
    version: string;
    buildSha?: string | null;
    publishedAt?: string | null;
    releaseNotes?: string | null;
    releaseNotesUrl?: string | null;
    mandatory?: boolean;
  },
  db: Pool = pool,
): Promise<OnPremReleaseInfo> {
  const normalized = normalizeOnPremRelease({
    version: input.version,
    buildSha: input.buildSha ?? null,
    publishedAt: input.publishedAt || new Date().toISOString(),
    releaseNotes: input.releaseNotes ?? null,
    releaseNotesUrl: input.releaseNotesUrl ?? null,
    mandatory: Boolean(input.mandatory),
  });
  if (!normalized) {
    throw Object.assign(new Error("version is required"), { status: 400 });
  }
  await db.query(
    `INSERT INTO platform_config (config_key, value)
     VALUES (:k, CAST(:v AS JSON))
     ON DUPLICATE KEY UPDATE value = VALUES(value)`,
    { k: RELEASE_CONFIG_KEY, v: JSON.stringify(normalized) },
  );
  return normalized;
}
