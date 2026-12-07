import type { Pool, RowDataPacket } from "mysql2/promise";
import type { OnPremProduct } from "./onprem-license-crypto.js";
import {
  computeSchemaFingerprint,
  discoverTenantTables,
  type TenantImportResult,
  type TenantMigrationBundle,
} from "./tenant-migration.js";

export type MigrationHealthIssue = {
  code: string;
  severity: "info" | "warn" | "error";
  message: string;
  table?: string;
};

export type MigrationHealthReport = {
  ok: boolean;
  tenantId: number;
  scope: OnPremProduct;
  schemaFingerprint: string;
  schemaMatch: boolean | null;
  expectedRows: number;
  actualRows: number;
  tableDiffs: Array<{ table: string; expected: number; actual: number; delta: number }>;
  issues: MigrationHealthIssue[];
  checkedAt: string;
};

/** Compare imported archive expectations against live DB counts for the target tenant. */
export async function runMigrationHealthCheck(
  db: Pool,
  opts: {
    tenantId: number;
    scope: OnPremProduct;
    expectedCounts?: Record<string, number>;
    expectedSchemaFingerprint?: string | null;
    importResult?: Pick<TenantImportResult, "skippedTables" | "droppedColumns" | "sharedUpsertOnly">;
  },
): Promise<MigrationHealthReport> {
  const tableMap = await discoverTenantTables(db, opts.scope);
  const expected = opts.expectedCounts ?? {};
  const tableDiffs: MigrationHealthReport["tableDiffs"] = [];
  const issues: MigrationHealthIssue[] = [];
  let actualRows = 0;
  let expectedRows = 0;

  for (const [tableName] of Array.from(tableMap.entries())) {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM \`${tableName}\` WHERE tenant_id = :tenantId`,
      { tenantId: opts.tenantId },
    );
    const actual = Number(Array.isArray(rows) ? rows[0]?.cnt ?? 0 : 0);
    const exp = Number(expected[tableName] ?? 0);
    actualRows += actual;
    if (tableName in expected) expectedRows += exp;
    if (tableName in expected && actual !== exp) {
      tableDiffs.push({ table: tableName, expected: exp, actual, delta: actual - exp });
      issues.push({
        code: "ROW_COUNT_MISMATCH",
        severity: "warn",
        message: `${tableName}: expected ${exp}, found ${actual}`,
        table: tableName,
      });
    }
  }

  for (const [tableName, exp] of Object.entries(expected)) {
    if (!tableMap.has(tableName) && exp > 0) {
      issues.push({
        code: "TABLE_MISSING_ON_TARGET",
        severity: "error",
        message: `Archive had ${exp} rows for '${tableName}' but table is missing on target`,
        table: tableName,
      });
    }
  }

  const schemaFingerprint = await computeSchemaFingerprint(db, opts.scope);
  const schemaMatch =
    opts.expectedSchemaFingerprint == null
      ? null
      : opts.expectedSchemaFingerprint === schemaFingerprint;
  if (schemaMatch === false) {
    issues.push({
      code: "SCHEMA_FINGERPRINT_MISMATCH",
      severity: "warn",
      message: "Target schema fingerprint differs from archive",
    });
  }

  if (opts.importResult?.skippedTables?.length) {
    issues.push({
      code: "SKIPPED_TABLES",
      severity: "info",
      message: `Skipped tables: ${opts.importResult.skippedTables.slice(0, 12).join(", ")}`,
    });
  }
  const dropped = Object.keys(opts.importResult?.droppedColumns ?? {});
  if (dropped.length) {
    issues.push({
      code: "DROPPED_COLUMNS",
      severity: "info",
      message: `Columns missing on target for: ${dropped.slice(0, 12).join(", ")}`,
    });
  }
  if (opts.importResult?.sharedUpsertOnly?.length) {
    issues.push({
      code: "SHARED_UPSERT_ONLY",
      severity: "info",
      message: `Shared parties upsert-only: ${opts.importResult.sharedUpsertOnly.join(", ")}`,
    });
  }

  if (expectedRows === 0 && actualRows === 0) {
    issues.push({
      code: "EMPTY_TENANT",
      severity: "warn",
      message: "No portable rows found for this tenant/scope after import",
    });
  }

  const ok = !issues.some((i) => i.severity === "error");
  return {
    ok,
    tenantId: opts.tenantId,
    scope: opts.scope,
    schemaFingerprint,
    schemaMatch,
    expectedRows,
    actualRows,
    tableDiffs,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

export function healthCheckFromBundle(
  db: Pool,
  bundle: Pick<TenantMigrationBundle, "scope" | "tableCounts" | "schemaFingerprint">,
  targetTenantId: number,
  importResult?: Pick<TenantImportResult, "skippedTables" | "droppedColumns" | "sharedUpsertOnly">,
): Promise<MigrationHealthReport> {
  return runMigrationHealthCheck(db, {
    tenantId: targetTenantId,
    scope: bundle.scope,
    expectedCounts: bundle.tableCounts,
    expectedSchemaFingerprint: bundle.schemaFingerprint ?? null,
    importResult,
  });
}
