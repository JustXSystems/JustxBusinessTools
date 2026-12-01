import crypto from "node:crypto";
import zlib from "node:zlib";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import type { OnPremProduct } from "./onprem-license-crypto.js";

export type TenantMigrationTableData = {
  name: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
};

export type TenantMigrationBundle = {
  formatVersion: 1;
  exportedAt: string;
  sourceTenantId: number;
  scope: OnPremProduct;
  tableCounts: Record<string, number>;
  tables: TenantMigrationTableData[];
  sha256: string;
};

export type TenantImportResult = {
  dryRun: boolean;
  sourceTenantId: number;
  targetTenantId: number;
  scope: OnPremProduct;
  tablesImported: number;
  totalRows: number;
  tableCounts: Record<string, number>;
  skippedTables: string[];
};

const SAFE_IDENT = /^[a-zA-Z0-9_]+$/;
const SHARED_TENANT_TABLES = new Set(["jbt_parties", "jbt_party_origins"]);
const MAGIC_PREFIX = Buffer.from("JBT-MIG-V1:", "ascii");

function assertSafeIdentifier(name: string): string {
  if (!SAFE_IDENT.test(name)) {
    throw new Error(`Unsafe SQL identifier rejected: ${name}`);
  }
  return name;
}

/** Decide whether a table belongs to the requested portable ERP migration scope. */
export function isTableInMigrationScope(tableName: string, scope: OnPremProduct): boolean {
  const t = tableName.toLowerCase();
  if (SHARED_TENANT_TABLES.has(t)) return true;
  if ((scope === "ims" || scope === "suite") && t.startsWith("ims_")) return true;
  if ((scope === "bos" || scope === "suite") && t.startsWith("bos_")) return true;
  return false;
}

/** Compute deterministic SHA-256 checksum over the canonical payload of a bundle. */
export function computeBundleChecksum(
  bundle: Pick<TenantMigrationBundle, "formatVersion" | "sourceTenantId" | "scope" | "tables">,
): string {
  const payload = JSON.stringify({
    formatVersion: bundle.formatVersion,
    sourceTenantId: bundle.sourceTenantId,
    scope: bundle.scope,
    tables: bundle.tables,
  });
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return { __jbtType: "date", iso: val.toISOString() };
  if (Buffer.isBuffer(val)) return { __jbtType: "buffer", base64: val.toString("base64") };
  if (typeof val === "bigint") return val.toString();
  return val;
}

function deserializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === "object" && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    if (obj.__jbtType === "date" && typeof obj.iso === "string") {
      return new Date(obj.iso);
    }
    if (obj.__jbtType === "buffer" && typeof obj.base64 === "string") {
      return Buffer.from(obj.base64, "base64");
    }
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return JSON.stringify(val);
  }
  return val;
}

/** Dynamically discover all tables & columns for the given scope that contain a `tenant_id` column. */
export async function discoverTenantTables(
  db: Pool | PoolConnection,
  scope: OnPremProduct,
): Promise<Map<string, string[]>> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = DATABASE()
     ORDER BY table_name ASC, ordinal_position ASC`,
  );

  const byTable = new Map<string, string[]>();
  for (const r of Array.isArray(rows) ? rows : []) {
    const t = String(r.table_name ?? r.TABLE_NAME ?? "");
    const c = String(r.column_name ?? r.COLUMN_NAME ?? "");
    if (!t || !c || !SAFE_IDENT.test(t) || !SAFE_IDENT.test(c)) continue;
    if (!isTableInMigrationScope(t, scope)) continue;
    const cols = byTable.get(t) ?? [];
    cols.push(c);
    byTable.set(t, cols);
  }

  // Keep only tables that actually carry `tenant_id`
  for (const [t, cols] of Array.from(byTable.entries())) {
    if (!cols.includes("tenant_id")) {
      byTable.delete(t);
    }
  }
  return byTable;
}

/** Export all rows for a single `tenantId` across the requested ERP scope (`ims` | `bos` | `suite`). */
export async function exportTenantBundle(
  db: Pool,
  opts: { tenantId: number; scope: OnPremProduct },
): Promise<TenantMigrationBundle> {
  if (!Number.isInteger(opts.tenantId) || opts.tenantId <= 0) {
    throw new Error("tenantId must be a positive integer");
  }
  const tableMap = await discoverTenantTables(db, opts.scope);
  const tables: TenantMigrationTableData[] = [];
  const tableCounts: Record<string, number> = {};

  for (const [tableName, columns] of Array.from(tableMap.entries())) {
    assertSafeIdentifier(tableName);
    const colList = columns.map((c) => `\`${assertSafeIdentifier(c)}\``).join(", ");
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT ${colList} FROM \`${tableName}\` WHERE tenant_id = :tenantId`,
      { tenantId: opts.tenantId },
    );
    const list = (Array.isArray(rows) ? rows : []).map((r) => {
      const out: Record<string, unknown> = {};
      for (const c of columns) {
        out[c] = serializeValue((r as Record<string, unknown>)[c]);
      }
      return out;
    });
    tables.push({ name: tableName, columns, rows: list });
    tableCounts[tableName] = list.length;
  }

  const base = {
    formatVersion: 1 as const,
    exportedAt: new Date().toISOString(),
    sourceTenantId: opts.tenantId,
    scope: opts.scope,
    tableCounts,
    tables,
  };
  return {
    ...base,
    sha256: computeBundleChecksum(base),
  };
}

/** Compress (gzip) and encrypt a tenant migration bundle with AES-256-GCM + scrypt key derivation. */
export function encryptMigrationBundle(bundle: TenantMigrationBundle, passphrase: string): Buffer {
  if (!passphrase || passphrase.length < 8) {
    throw new Error("Migration passphrase must be at least 8 characters");
  }
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(bundle), "utf8"), { level: 6 });
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC_PREFIX, salt, iv, tag, ciphertext]);
}

/** Decrypt, decompress, and verify the SHA-256 integrity checksum of a tenant migration bundle. */
export function decryptMigrationBundle(encrypted: Buffer, passphrase: string): TenantMigrationBundle {
  if (encrypted.length < MAGIC_PREFIX.length + 16 + 12 + 16) {
    throw new Error("Invalid migration archive: file too short");
  }
  const magic = encrypted.subarray(0, MAGIC_PREFIX.length);
  if (!magic.equals(MAGIC_PREFIX)) {
    throw new Error("Invalid migration archive: unrecognized format header");
  }
  let offset = MAGIC_PREFIX.length;
  const salt = encrypted.subarray(offset, offset + 16);
  offset += 16;
  const iv = encrypted.subarray(offset, offset + 12);
  offset += 12;
  const tag = encrypted.subarray(offset, offset + 16);
  offset += 16;
  const ciphertext = encrypted.subarray(offset);

  const key = crypto.scryptSync(passphrase, salt, 32);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);

  let compressed: Buffer;
  try {
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("Failed to decrypt migration archive: wrong passphrase or corrupted file");
  }

  const jsonStr = zlib.gunzipSync(compressed).toString("utf8");
  const bundle = JSON.parse(jsonStr) as TenantMigrationBundle;
  if (bundle.formatVersion !== 1 || !Array.isArray(bundle.tables)) {
    throw new Error("Unsupported migration bundle formatVersion");
  }
  const expected = computeBundleChecksum(bundle);
  if (bundle.sha256 !== expected) {
    throw new Error("BUNDLE_CHECKSUM_MISMATCH: migration archive integrity verification failed");
  }
  return bundle;
}

/**
 * Import a verified `TenantMigrationBundle` into a target database & `targetTenantId`
 * (remapping `tenant_id` cleanly inside a transaction with FK checks disabled during load).
 */
export async function importTenantBundle(
  db: Pool,
  bundle: TenantMigrationBundle,
  opts: {
    targetTenantId: number;
    dryRun?: boolean;
    replaceExisting?: boolean;
  },
): Promise<TenantImportResult> {
  if (!Number.isInteger(opts.targetTenantId) || opts.targetTenantId <= 0) {
    throw new Error("targetTenantId must be a positive integer");
  }
  const expectedHash = computeBundleChecksum(bundle);
  if (bundle.sha256 !== expectedHash) {
    throw new Error("BUNDLE_CHECKSUM_MISMATCH: migration bundle checksum mismatch");
  }

  const targetTables = await discoverTenantTables(db, bundle.scope);
  const skippedTables: string[] = [];
  const tableCounts: Record<string, number> = {};
  let totalRows = 0;

  const plan: Array<{ name: string; columns: string[]; rows: Array<Record<string, unknown>> }> = [];
  for (const tbl of bundle.tables) {
    if (!isTableInMigrationScope(tbl.name, bundle.scope)) {
      skippedTables.push(tbl.name);
      continue;
    }
    const targetCols = targetTables.get(tbl.name);
    if (!targetCols) {
      skippedTables.push(tbl.name);
      continue;
    }
    const targetColSet = new Set(targetCols);
    const commonCols = tbl.columns.filter((c) => targetColSet.has(c) && SAFE_IDENT.test(c));
    if (!commonCols.includes("tenant_id")) {
      skippedTables.push(tbl.name);
      continue;
    }
    plan.push({ name: tbl.name, columns: commonCols, rows: tbl.rows });
    tableCounts[tbl.name] = tbl.rows.length;
    totalRows += tbl.rows.length;
  }

  if (opts.dryRun) {
    return {
      dryRun: true,
      sourceTenantId: bundle.sourceTenantId,
      targetTenantId: opts.targetTenantId,
      scope: bundle.scope,
      tablesImported: plan.length,
      totalRows,
      tableCounts,
      skippedTables,
    };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");

    for (const item of plan) {
      const safeTable = assertSafeIdentifier(item.name);
      if (opts.replaceExisting) {
        await conn.query(`DELETE FROM \`${safeTable}\` WHERE tenant_id = :targetTenantId`, {
          targetTenantId: opts.targetTenantId,
        });
      }
      if (item.rows.length === 0) continue;

      const colSql = item.columns.map((c) => `\`${assertSafeIdentifier(c)}\``).join(", ");
      const updateCols = item.columns
        .filter((c) => c !== "id")
        .map((c) => `\`${c}\` = VALUES(\`${c}\`)`)
        .join(", ");

      for (const row of item.rows) {
        const params: Record<string, unknown> = {};
        const placeholders: string[] = [];
        for (let i = 0; i < item.columns.length; i++) {
          const col = item.columns[i];
          const pKey = `p${i}`;
          placeholders.push(`:${pKey}`);
          params[pKey] = col === "tenant_id" ? opts.targetTenantId : deserializeValue(row[col]);
        }
        const sql = updateCols
          ? `INSERT INTO \`${safeTable}\` (${colSql}) VALUES (${placeholders.join(", ")}) ON DUPLICATE KEY UPDATE ${updateCols}`
          : `INSERT IGNORE INTO \`${safeTable}\` (${colSql}) VALUES (${placeholders.join(", ")})`;
        await conn.query(sql, params as Record<string, string | number | Date | null>);
      }
    }

    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    await conn.commit();
  } catch (err) {
    await conn.query("SET FOREIGN_KEY_CHECKS = 1").catch(() => undefined);
    await conn.rollback().catch(() => undefined);
    throw err;
  } finally {
    conn.release();
  }

  return {
    dryRun: false,
    sourceTenantId: bundle.sourceTenantId,
    targetTenantId: opts.targetTenantId,
    scope: bundle.scope,
    tablesImported: plan.length,
    totalRows,
    tableCounts,
    skippedTables,
  };
}
