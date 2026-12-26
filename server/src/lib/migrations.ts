import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Pool } from "mysql2/promise";
import { pool } from "../db.js";
import type { OnPremProductMode } from "./onprem-license-crypto.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export type MigrationTrack = "saas" | "onprem-core" | "shared-erp" | "ims" | "bos";

export type MigrationEntry = {
  id: string;
  file: string;
  fullPath: string;
  track: MigrationTrack;
};

/**
 * IMS migrations in `mysql/migrations/` that alter JBT SaaS-only tables (`business_profiles`)
 * and therefore belong ONLY to the `saas` track, never to standalone On-Premise databases.
 */
const SAAS_ONLY_IMS_MIGRATIONS = new Set(["038_ims_profile_modules"]);

const SHARED_ERP_MIGRATIONS = new Set([
  "001_schema_migrations",
  "039_jbt_party_registry",
  "076_hybrid_sync",
  "097_jbt_party_code",
  "098_jbt_party_code_unique",
]);

/** Resolve mysql/migrations relative to monorepo root (server/src/lib → ../../../mysql/migrations). */
export function migrationsDir(): string {
  if (process.env.MYSQL_MIGRATIONS_DIR?.trim()) {
    return path.resolve(process.env.MYSQL_MIGRATIONS_DIR.trim());
  }
  return path.resolve(here, "../../../mysql/migrations");
}

/** Resolve mysql/onprem relative to monorepo root (server/src/lib → ../../../mysql/onprem). */
export function onPremMigrationsDir(): string {
  if (process.env.MYSQL_ONPREM_MIGRATIONS_DIR?.trim()) {
    return path.resolve(process.env.MYSQL_ONPREM_MIGRATIONS_DIR.trim());
  }
  return path.resolve(here, "../../../mysql/onprem");
}

/** Classify a migration file inside `mysql/migrations/` into its domain track. */
export function classifyMainMigration(id: string): MigrationTrack {
  if (SHARED_ERP_MIGRATIONS.has(id)) return "shared-erp";
  if (SAAS_ONLY_IMS_MIGRATIONS.has(id)) return "saas";
  if (/^\d{3,}_ims_/.test(id)) return "ims";
  if (/^\d{3,}_bos_/.test(id)) return "bos";
  return "saas";
}

/** Return the ordered migration tracks required for a standalone On-Premise product SKU. */
export function tracksForOnPremProduct(product: OnPremProductMode): MigrationTrack[] {
  if (product === "auto") return ["onprem-core", "shared-erp"];
  if (product === "ims") return ["onprem-core", "shared-erp", "ims"];
  if (product === "bos") return ["onprem-core", "shared-erp", "bos"];
  return ["onprem-core", "shared-erp", "ims", "bos"];
}

async function ensureMigrationsTable(db: Pool = pool): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(128) NOT NULL,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

export function splitSqlStatements(sql: string): string[] {
  return sql
    .split(/;\s*[\r\n]+/)
    .map((s) =>
      s
        .split("\n")
        .filter((line) => !/^\s*--/.test(line))
        .join("\n")
        .trim(),
    )
    .filter(Boolean);
}

function migrationId(file: string): string {
  return file.replace(/\.(sql|mjs)$/i, "");
}

async function migrationFiles(dir: string): Promise<string[] | null> {
  try {
    return (await readdir(dir))
      .filter((f) => /^\d{3,}_.+\.(sql|mjs)$/i.test(f))
      .sort((a, b) => a.localeCompare(b));
  } catch (err) {
    console.warn("[migrations] directory missing:", dir, err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Resolve the ordered list of migrations to run for the requested tracks.
 * When `tracks` is omitted or includes `"saas"`, all `mysql/migrations/` files run (default JBT SaaS behavior).
 */
export async function resolveMigrationsForTracks(
  tracks?: MigrationTrack[],
): Promise<MigrationEntry[]> {
  const effectiveTracks: MigrationTrack[] = tracks && tracks.length > 0 ? tracks : ["saas"];
  const trackSet = new Set(effectiveTracks);
  const entries: MigrationEntry[] = [];

  if (trackSet.has("onprem-core")) {
    const dir = onPremMigrationsDir();
    const files = await migrationFiles(dir);
    if (files) {
      for (const file of files) {
        const id = `onprem_${migrationId(file)}`;
        entries.push({ id, file, fullPath: path.join(dir, file), track: "onprem-core" });
      }
    }
  }

  const needsMainDir =
    trackSet.has("saas") || trackSet.has("shared-erp") || trackSet.has("ims") || trackSet.has("bos");
  if (needsMainDir) {
    const dir = migrationsDir();
    const files = await migrationFiles(dir);
    if (files) {
      for (const file of files) {
        const id = migrationId(file);
        const fileTrack = classifyMainMigration(id);
        if (trackSet.has("saas") || trackSet.has(fileTrack)) {
          entries.push({ id, file, fullPath: path.join(dir, file), track: fileTrack });
        }
      }
    }
  }

  return entries;
}

async function appliedIds(db: Pool = pool): Promise<Set<string>> {
  const [rows] = await db.query(`SELECT id FROM schema_migrations`);
  return new Set((Array.isArray(rows) ? rows : []).map((r) => String((r as { id: string }).id)));
}

/** Migrations that would run next, without applying anything (used by deploys to decide on a backup). */
export async function listPendingMigrations(opts?: {
  tracks?: MigrationTrack[];
  db?: Pool;
}): Promise<string[]> {
  const db = opts?.db ?? pool;
  const entries = await resolveMigrationsForTracks(opts?.tracks);
  if (entries.length === 0) return [];
  let done = new Set<string>();
  try {
    done = await appliedIds(db);
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw err;
  }
  return entries.map((e) => e.id).filter((id) => !done.has(id));
}

export async function runPendingMigrations(opts?: {
  tracks?: MigrationTrack[];
  db?: Pool;
}): Promise<{ applied: string[]; skipped: string[] }> {
  const db = opts?.db ?? pool;
  await ensureMigrationsTable(db);
  const entries = await resolveMigrationsForTracks(opts?.tracks);
  if (entries.length === 0) return { applied: [], skipped: [] };

  const done = await appliedIds(db);

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const entry of entries) {
    if (done.has(entry.id)) {
      skipped.push(entry.id);
      continue;
    }
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      if (/\.mjs$/i.test(entry.file)) {
        const mod = (await import(pathToFileURL(entry.fullPath).href)) as {
          default?: (c: typeof conn) => Promise<void>;
        };
        if (typeof mod.default !== "function") {
          throw new Error(`Migration ${entry.file} must export default async function(conn)`);
        }
        await mod.default(conn);
      } else {
        const raw = await readFile(entry.fullPath, "utf8");
        const statements = splitSqlStatements(raw);
        for (const stmt of statements) {
          try {
            await conn.query(stmt);
          } catch (err) {
            const code = (err as { code?: string }).code;
            // Idempotent DDL: duplicate key/index/column is OK when re-applying repaired files.
            if (
              code === "ER_DUP_KEYNAME" ||
              code === "ER_DUP_FIELDNAME" ||
              code === "ER_TABLE_EXISTS_ERROR" ||
              code === "ER_DUP_ENTRY"
            ) {
              continue;
            }
            throw err;
          }
        }
      }
      await conn.query(`INSERT INTO schema_migrations (id) VALUES (:id)`, { id: entry.id });
      await conn.commit();
      applied.push(entry.id);
      console.log(`[migrations] applied ${entry.id} (${entry.track})`);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  return { applied, skipped };
}
