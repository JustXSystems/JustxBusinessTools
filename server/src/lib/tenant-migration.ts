import crypto from "node:crypto";
import zlib from "node:zlib";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import type { OnPremProduct } from "./onprem-license-crypto.js";
import {
  collectFileKeysFromTables,
  materializeMigrationFiles,
  packMigrationFiles,
  rewriteFileUrlsInTables,
  type TenantMigrationFileBlob,
} from "./tenant-migration-files.js";

export type { TenantMigrationFileBlob };

export type TenantMigrationTableData = {
  name: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
};

export type TenantMigrationBundle = {
  formatVersion: 1 | 2;
  exportedAt: string;
  sourceTenantId: number;
  scope: OnPremProduct;
  /** Sorted SHA-256 of applied ERP-relevant schema_migrations ids (compatibility gate). */
  schemaFingerprint?: string;
  tableCounts: Record<string, number>;
  tables: TenantMigrationTableData[];
  /** formatVersion 2: packed disk/S3 file blobs referenced by row URLs. */
  files?: TenantMigrationFileBlob[];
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
  /** Columns present in archive but missing on target (never written). */
  droppedColumns: Record<string, string[]>;
  /** Shared party tables upserted without DELETE on IMS-/BOS-only replace. */
  sharedUpsertOnly: string[];
  filesImported?: number;
  filesSkipped?: string[];
  urlsRewritten?: number;
  schemaFingerprint?: string;
  schemaMismatch?: boolean;
};

export type TenantMigrationPreflight = {
  tenantId: number;
  scope: OnPremProduct;
  schemaFingerprint: string;
  tableCounts: Record<string, number>;
  totalRows: number;
  tableCount: number;
  empty: boolean;
};

export type TenantMigrationInspectSummary = {
  formatVersion: number;
  exportedAt: string;
  sourceTenantId: number;
  scope: OnPremProduct;
  schemaFingerprint: string | null;
  tables: number;
  totalRows: number;
  sha256: string;
  tableCounts: Record<string, number>;
  empty: boolean;
};

const SAFE_IDENT = /^[a-zA-Z0-9_]+$/;
const SHARED_TENANT_TABLES = new Set(["jbt_parties", "jbt_party_origins"]);
/** Never pack identity / appliance / credential stores (defense in depth). */
const DENIED_EXACT_TABLES = new Set([
  "users",
  "organizations",
  "sessions",
  "refresh_tokens",
  "password_resets",
  "billing_events",
  "subscriptions",
]);
const DENIED_TABLE_RE = /(^|_)(password|passwd|secret|credential|session_token|refresh_token|otp_code|mfa_secret)s?($|_)/i;
const MAGIC_PREFIX = Buffer.from("JBT-MIG-V1:", "ascii");

/** Minimum passphrase length for AES-256-GCM archives. */
export const MIGRATION_MIN_PASSPHRASE = 12;
/** Sync HTTP export/import soft ceiling — larger tenants should use the CLI. */
export const MIGRATION_MAX_SYNC_ROWS = 250_000;
/** Multi-row INSERT batch size inside a single import transaction. */
export const MIGRATION_INSERT_BATCH_SIZE = 200;

export function parseMigrationScope(raw: unknown): OnPremProduct {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "ims" || s === "bos" || s === "suite") return s;
  throw Object.assign(new Error("scope must be ims | bos | suite"), {
    status: 400,
    code: "INVALID_SCOPE",
  });
}

function assertSafeIdentifier(name: string): string {
  if (!SAFE_IDENT.test(name)) {
    throw Object.assign(new Error(`Unsafe SQL identifier rejected: ${name}`), {
      status: 400,
      code: "UNSAFE_IDENTIFIER",
    });
  }
  return name;
}

export function isSharedMigrationTable(tableName: string): boolean {
  return SHARED_TENANT_TABLES.has(tableName.toLowerCase());
}

/** Hard denylist — never migrate even if a table wrongly carries tenant_id. */
export function isDeniedMigrationTable(tableName: string): boolean {
  const t = tableName.toLowerCase();
  if (t.startsWith("onprem_")) return true;
  if (t.startsWith("schema_")) return true;
  if (DENIED_EXACT_TABLES.has(t)) return true;
  return DENIED_TABLE_RE.test(t);
}

/**
 * Decide whether a table belongs to the requested portable ERP migration scope.
 * IMS-only / BOS-only / Suite are strict; shared party registry is included for all.
 */
export function isTableInMigrationScope(tableName: string, scope: OnPremProduct): boolean {
  const t = tableName.toLowerCase();
  if (isDeniedMigrationTable(t)) return false;
  if (SHARED_TENANT_TABLES.has(t)) return true;
  if ((scope === "ims" || scope === "suite") && t.startsWith("ims_")) return true;
  if ((scope === "bos" || scope === "suite") && t.startsWith("bos_")) return true;
  return false;
}

/**
 * Partial-product replace must never wipe shared parties (would corrupt the other product).
 * Suite replace may delete shared party rows for a clean cutover.
 */
export function shouldDeleteOnReplace(tableName: string, scope: OnPremProduct): boolean {
  if (!isSharedMigrationTable(tableName)) return true;
  return scope === "suite";
}

/**
 * Compute deterministic SHA-256 over the canonical payload of a bundle.
 * schemaFingerprint is advisory metadata and intentionally excluded so older
 * CLI archives (pre-fingerprint) still verify.
 */
export function computeBundleChecksum(
  bundle: Pick<TenantMigrationBundle, "formatVersion" | "sourceTenantId" | "scope" | "tables" | "files">,
): string {
  // v1 checksum must stay byte-compatible with archives shipped before the files sidecar.
  const payload =
    bundle.formatVersion >= 2
      ? JSON.stringify({
          formatVersion: bundle.formatVersion,
          sourceTenantId: bundle.sourceTenantId,
          scope: bundle.scope,
          tables: bundle.tables,
          files: bundle.files ?? [],
        })
      : JSON.stringify({
          formatVersion: bundle.formatVersion,
          sourceTenantId: bundle.sourceTenantId,
          scope: bundle.scope,
          tables: bundle.tables,
        });
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

/** Compare source archive fingerprint to the target DB; throw unless force. */
export async function assertSchemaCompatible(
  db: Pool | PoolConnection,
  bundle: TenantMigrationBundle,
  opts?: { force?: boolean },
): Promise<{ ok: boolean; source: string | null; target: string; mismatch: boolean }> {
  const target = await computeSchemaFingerprint(db, bundle.scope);
  const source = bundle.schemaFingerprint ?? null;
  const mismatch = Boolean(source && source !== target);
  if (mismatch && !opts?.force) {
    throw Object.assign(
      new Error(
        "SCHEMA_FINGERPRINT_MISMATCH: Cloud and On-Premise ERP schemas differ. Upgrade both sides to the same release, or retry with force (ops only).",
      ),
      { status: 409, code: "SCHEMA_FINGERPRINT_MISMATCH", source, target },
    );
  }
  return { ok: !mismatch, source, target, mismatch };
}

/**
 * Fingerprint applied ERP schema migrations for the requested scope.
 * Used so Cloud↔On-Prem imports refuse incompatible schema without ops force.
 */
export async function computeSchemaFingerprint(
  db: Pool | PoolConnection,
  scope: OnPremProduct,
): Promise<string> {
  try {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id FROM schema_migrations ORDER BY id ASC`,
    );
    const ids = (Array.isArray(rows) ? rows : [])
      .map((r) => String(r.id ?? ""))
      .filter(Boolean)
      .filter((id) => {
        if (id === "001_schema_migrations" || id === "039_jbt_party_registry") return true;
        if ((scope === "ims" || scope === "suite") && /ims/i.test(id)) return true;
        if ((scope === "bos" || scope === "suite") && /bos/i.test(id)) return true;
        if (/^00\d_onprem_/.test(id) || id.startsWith("onprem")) return true;
        return false;
      });
    return crypto.createHash("sha256").update(ids.join("\n"), "utf8").digest("hex");
  } catch {
    return crypto.createHash("sha256").update(`missing-schema:${scope}`, "utf8").digest("hex");
  }
}

/** Public inspect payload (no row bodies). */
export function summarizeMigrationBundle(bundle: TenantMigrationBundle): TenantMigrationInspectSummary {
  const totalRows = Object.values(bundle.tableCounts).reduce((a, b) => a + b, 0);
  return {
    formatVersion: bundle.formatVersion,
    exportedAt: bundle.exportedAt,
    sourceTenantId: bundle.sourceTenantId,
    scope: bundle.scope,
    schemaFingerprint: bundle.schemaFingerprint ?? null,
    tables: bundle.tables.length,
    totalRows,
    sha256: bundle.sha256,
    tableCounts: bundle.tableCounts,
    empty: totalRows === 0,
  };
}

/** Structural + integrity validation before any write path. */
export function validateMigrationBundle(bundle: unknown): TenantMigrationBundle {
  if (!bundle || typeof bundle !== "object") {
    throw Object.assign(new Error("Invalid migration bundle: not an object"), {
      status: 400,
      code: "INVALID_BUNDLE",
    });
  }
  const b = bundle as Partial<TenantMigrationBundle>;
  if (b.formatVersion !== 1 && b.formatVersion !== 2) {
    throw Object.assign(new Error("Unsupported migration bundle formatVersion"), {
      status: 400,
      code: "UNSUPPORTED_FORMAT",
    });
  }
  if (!Number.isInteger(b.sourceTenantId) || (b.sourceTenantId as number) <= 0) {
    throw Object.assign(new Error("Invalid migration bundle: sourceTenantId"), {
      status: 400,
      code: "INVALID_BUNDLE",
    });
  }
  parseMigrationScope(b.scope);
  if (!Array.isArray(b.tables)) {
    throw Object.assign(new Error("Invalid migration bundle: tables[] required"), {
      status: 400,
      code: "INVALID_BUNDLE",
    });
  }
  if (typeof b.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(b.sha256)) {
    throw Object.assign(new Error("Invalid migration bundle: sha256"), {
      status: 400,
      code: "INVALID_BUNDLE",
    });
  }
  for (const tbl of b.tables) {
    if (!tbl || typeof tbl.name !== "string" || !SAFE_IDENT.test(tbl.name)) {
      throw Object.assign(new Error("Invalid migration bundle: bad table name"), {
        status: 400,
        code: "INVALID_BUNDLE",
      });
    }
    if (isDeniedMigrationTable(tbl.name)) {
      throw Object.assign(
        new Error(`BUNDLE_DENIED_TABLE: archive contains forbidden table '${tbl.name}'`),
        { status: 400, code: "BUNDLE_DENIED_TABLE" },
      );
    }
    if (!isTableInMigrationScope(tbl.name, b.scope as OnPremProduct)) {
      throw Object.assign(
        new Error(
          `BUNDLE_SCOPE_VIOLATION: table '${tbl.name}' is outside declared scope '${b.scope}'`,
        ),
        { status: 400, code: "BUNDLE_SCOPE_VIOLATION" },
      );
    }
    if (!Array.isArray(tbl.columns) || !Array.isArray(tbl.rows)) {
      throw Object.assign(new Error(`Invalid migration bundle: table '${tbl.name}' rows/columns`), {
        status: 400,
        code: "INVALID_BUNDLE",
      });
    }
    for (const col of tbl.columns) {
      assertSafeIdentifier(col);
    }
  }
  if (b.files != null) {
    if (!Array.isArray(b.files)) {
      throw Object.assign(new Error("Invalid migration bundle: files[]"), {
        status: 400,
        code: "INVALID_BUNDLE",
      });
    }
    for (const f of b.files) {
      if (!f || typeof f.key !== "string" || typeof f.base64 !== "string" || typeof f.sha256 !== "string") {
        throw Object.assign(new Error("Invalid migration bundle: file entry"), {
          status: 400,
          code: "INVALID_BUNDLE",
        });
      }
      if (f.key.includes("..")) {
        throw Object.assign(new Error("Invalid migration bundle: unsafe file key"), {
          status: 400,
          code: "INVALID_BUNDLE",
        });
      }
    }
  }
  const expected = computeBundleChecksum(b as TenantMigrationBundle);
  if (b.sha256 !== expected) {
    throw Object.assign(
      new Error("BUNDLE_CHECKSUM_MISMATCH: migration archive integrity verification failed"),
      { status: 400, code: "BUNDLE_CHECKSUM_MISMATCH" },
    );
  }
  return b as TenantMigrationBundle;
}

/** Count portable rows for a tenant without shipping row bodies (wizard preflight). */
export async function preflightTenantMigration(
  db: Pool,
  opts: { tenantId: number; scope: OnPremProduct },
): Promise<TenantMigrationPreflight> {
  if (!Number.isInteger(opts.tenantId) || opts.tenantId <= 0) {
    throw Object.assign(new Error("tenantId must be a positive integer"), {
      status: 400,
      code: "INVALID_TENANT",
    });
  }
  parseMigrationScope(opts.scope);
  const tableMap = await discoverTenantTables(db, opts.scope);
  const tableCounts: Record<string, number> = {};
  let totalRows = 0;
  for (const [tableName] of Array.from(tableMap.entries())) {
    assertSafeIdentifier(tableName);
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM \`${tableName}\` WHERE tenant_id = :tenantId`,
      { tenantId: opts.tenantId },
    );
    const cnt = Number(Array.isArray(rows) ? rows[0]?.cnt ?? 0 : 0);
    tableCounts[tableName] = cnt;
    totalRows += cnt;
  }
  return {
    tenantId: opts.tenantId,
    scope: opts.scope,
    schemaFingerprint: await computeSchemaFingerprint(db, opts.scope),
    tableCounts,
    totalRows,
    tableCount: Object.keys(tableCounts).length,
    empty: totalRows === 0,
  };
}

/** Reject oversized sync cutovers with a clear CLI fallback message. */
export function assertSyncRowBudget(totalRows: number, label = "Migration"): void {
  if (totalRows > MIGRATION_MAX_SYNC_ROWS) {
    throw Object.assign(
      new Error(
        `${label} has ${totalRows.toLocaleString()} rows (limit ${MIGRATION_MAX_SYNC_ROWS.toLocaleString()} for browser/API). Use the CLI: npm run tenant:export -w server`,
      ),
      { status: 413, code: "MIGRATION_TOO_LARGE" },
    );
  }
}

export function assertMigrationPassphrase(passphrase: string): void {
  if (!passphrase || passphrase.length < MIGRATION_MIN_PASSPHRASE) {
    throw Object.assign(
      new Error(`Migration passphrase must be at least ${MIGRATION_MIN_PASSPHRASE} characters`),
      { status: 400, code: "WEAK_PASSPHRASE" },
    );
  }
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
    // Preserve plain JSON objects for JSON/JSONB columns.
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return JSON.stringify(val);
  }
  return val;
}

/** Dynamically discover BASE TABLEs (+ columns) in scope that carry `tenant_id`. */
export async function discoverTenantTables(
  db: Pool | PoolConnection,
  scope: OnPremProduct,
): Promise<Map<string, string[]>> {
  parseMigrationScope(scope);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT c.table_name, c.column_name
     FROM information_schema.columns c
     INNER JOIN information_schema.tables t
       ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     WHERE c.table_schema = DATABASE()
       AND t.table_type = 'BASE TABLE'
     ORDER BY c.table_name ASC, c.ordinal_position ASC`,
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
  opts: {
    tenantId: number;
    scope: OnPremProduct;
    skipRowBudget?: boolean;
    /** Pack referenced `/api/files/...` blobs (formatVersion 2). Default true. */
    includeFiles?: boolean;
    deployment?: "saas" | "onprem";
  },
): Promise<TenantMigrationBundle> {
  if (!Number.isInteger(opts.tenantId) || opts.tenantId <= 0) {
    throw Object.assign(new Error("tenantId must be a positive integer"), {
      status: 400,
      code: "INVALID_TENANT",
    });
  }
  const scope = parseMigrationScope(opts.scope);
  if (!opts.skipRowBudget) {
    const pre = await preflightTenantMigration(db, { tenantId: opts.tenantId, scope });
    assertSyncRowBudget(pre.totalRows, "Export");
  }
  const tableMap = await discoverTenantTables(db, scope);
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

  const includeFiles = opts.includeFiles !== false;
  const deployment = opts.deployment ?? "saas";
  const files = includeFiles
    ? await packMigrationFiles({
        keys: collectFileKeysFromTables(tables),
        deployment,
      })
    : [];

  const schemaFingerprint = await computeSchemaFingerprint(db, scope);
  const base = {
    formatVersion: (files.length > 0 ? 2 : 1) as 1 | 2,
    exportedAt: new Date().toISOString(),
    sourceTenantId: opts.tenantId,
    scope,
    schemaFingerprint,
    tableCounts,
    tables,
    files,
  };
  return {
    ...base,
    sha256: computeBundleChecksum(base),
  };
}

/** Compress (gzip) and encrypt a tenant migration bundle with AES-256-GCM + scrypt key derivation. */
export function encryptMigrationBundle(bundle: TenantMigrationBundle, passphrase: string): Buffer {
  assertMigrationPassphrase(passphrase);
  validateMigrationBundle(bundle);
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
  assertMigrationPassphrase(passphrase);
  if (!Buffer.isBuffer(encrypted) || encrypted.length < MAGIC_PREFIX.length + 16 + 12 + 16) {
    throw Object.assign(new Error("Invalid migration archive: file too short"), {
      status: 400,
      code: "INVALID_ARCHIVE",
    });
  }
  const magic = encrypted.subarray(0, MAGIC_PREFIX.length);
  if (!magic.equals(MAGIC_PREFIX)) {
    throw Object.assign(new Error("Invalid migration archive: unrecognized format header"), {
      status: 400,
      code: "INVALID_ARCHIVE",
    });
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
    throw Object.assign(
      new Error("Failed to decrypt migration archive: wrong passphrase or corrupted file"),
      { status: 400, code: "DECRYPT_FAILED" },
    );
  }

  let parsed: unknown;
  try {
    const jsonStr = zlib.gunzipSync(compressed).toString("utf8");
    parsed = JSON.parse(jsonStr);
  } catch {
    throw Object.assign(new Error("Invalid migration archive: corrupt payload"), {
      status: 400,
      code: "INVALID_ARCHIVE",
    });
  }
  return validateMigrationBundle(parsed);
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
    /** Ops-only: allow import when schemaFingerprint differs. */
    forceSchema?: boolean;
    deployment?: "saas" | "onprem";
  },
): Promise<TenantImportResult> {
  if (!Number.isInteger(opts.targetTenantId) || opts.targetTenantId <= 0) {
    throw Object.assign(new Error("targetTenantId must be a positive integer"), {
      status: 400,
      code: "INVALID_TENANT",
    });
  }
  const validated = validateMigrationBundle(bundle);
  const schemaGate = await assertSchemaCompatible(db, validated, { force: opts.forceSchema });
  const deployment = opts.deployment ?? "saas";

  const targetTables = await discoverTenantTables(db, validated.scope);
  const skippedTables: string[] = [];
  const droppedColumns: Record<string, string[]> = {};
  const sharedUpsertOnly: string[] = [];
  const tableCounts: Record<string, number> = {};
  let totalRows = 0;

  const plan: Array<{
    name: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
    allowDelete: boolean;
  }> = [];

  for (const tbl of validated.tables) {
    if (!isTableInMigrationScope(tbl.name, validated.scope) || isDeniedMigrationTable(tbl.name)) {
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
    const dropped = tbl.columns.filter((c) => !targetColSet.has(c));
    if (dropped.length) droppedColumns[tbl.name] = dropped;
    if (!commonCols.includes("tenant_id")) {
      skippedTables.push(tbl.name);
      continue;
    }
    const allowDelete = Boolean(opts.replaceExisting) && shouldDeleteOnReplace(tbl.name, validated.scope);
    if (opts.replaceExisting && isSharedMigrationTable(tbl.name) && !allowDelete) {
      sharedUpsertOnly.push(tbl.name);
    }
    plan.push({ name: tbl.name, columns: commonCols, rows: tbl.rows, allowDelete });
    tableCounts[tbl.name] = tbl.rows.length;
    totalRows += tbl.rows.length;
  }

  const fileResult = await materializeMigrationFiles({
    files: validated.files ?? [],
    sourceTenantId: validated.sourceTenantId,
    targetTenantId: opts.targetTenantId,
    deployment,
    dryRun: Boolean(opts.dryRun),
  });
  const urlsRewritten = rewriteFileUrlsInTables(plan, fileResult.urlMap);

  if (opts.dryRun) {
    return {
      dryRun: true,
      sourceTenantId: validated.sourceTenantId,
      targetTenantId: opts.targetTenantId,
      scope: validated.scope,
      tablesImported: plan.length,
      totalRows,
      tableCounts,
      skippedTables,
      droppedColumns,
      sharedUpsertOnly,
      filesImported: fileResult.filesImported,
      filesSkipped: fileResult.skipped,
      urlsRewritten,
      schemaFingerprint: schemaGate.target,
      schemaMismatch: schemaGate.mismatch,
    };
  }

  assertSyncRowBudget(totalRows, "Import");

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");

    for (const item of plan) {
      const safeTable = assertSafeIdentifier(item.name);
      if (item.allowDelete) {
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

      for (let offset = 0; offset < item.rows.length; offset += MIGRATION_INSERT_BATCH_SIZE) {
        const chunk = item.rows.slice(offset, offset + MIGRATION_INSERT_BATCH_SIZE);
        const params: Record<string, unknown> = {};
        const valueGroups: string[] = [];
        for (let r = 0; r < chunk.length; r++) {
          const row = chunk[r]!;
          const placeholders: string[] = [];
          for (let i = 0; i < item.columns.length; i++) {
            const col = item.columns[i]!;
            const pKey = `p${offset + r}_${i}`;
            placeholders.push(`:${pKey}`);
            params[pKey] = col === "tenant_id" ? opts.targetTenantId : deserializeValue(row[col]);
          }
          valueGroups.push(`(${placeholders.join(", ")})`);
        }
        const sql = updateCols
          ? `INSERT INTO \`${safeTable}\` (${colSql}) VALUES ${valueGroups.join(", ")} ON DUPLICATE KEY UPDATE ${updateCols}`
          : `INSERT IGNORE INTO \`${safeTable}\` (${colSql}) VALUES ${valueGroups.join(", ")}`;
        await conn.query(sql, params as Record<string, string | number | Date | null>);
      }
    }

    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    await conn.commit();
  } catch (err) {
    await conn.query("SET FOREIGN_KEY_CHECKS = 1").catch(() => undefined);
    await conn.rollback().catch(() => undefined);
    throw Object.assign(
      err instanceof Error ? err : new Error("Import transaction failed"),
      { status: (err as { status?: number }).status ?? 500, code: (err as { code?: string }).code ?? "IMPORT_FAILED" },
    );
  } finally {
    conn.release();
  }

  return {
    dryRun: false,
    sourceTenantId: validated.sourceTenantId,
    targetTenantId: opts.targetTenantId,
    scope: validated.scope,
    tablesImported: plan.length,
    totalRows,
    tableCounts,
    skippedTables,
    droppedColumns,
    sharedUpsertOnly,
    filesImported: fileResult.filesImported,
    filesSkipped: fileResult.skipped,
    urlsRewritten,
    schemaFingerprint: schemaGate.target,
    schemaMismatch: schemaGate.mismatch,
  };
}
