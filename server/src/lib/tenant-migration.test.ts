import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import {
  MIGRATION_MIN_PASSPHRASE,
  assertSchemaCompatible,
  assertSyncRowBudget,
  decryptMigrationBundle,
  encryptMigrationBundle,
  exportTenantBundle,
  importTenantBundle,
  isDeniedMigrationTable,
  isTableInMigrationScope,
  preflightTenantMigration,
  shouldDeleteOnReplace,
  summarizeMigrationBundle,
  validateMigrationBundle,
} from "./tenant-migration.js";

const SCHEMA_COLS = [
  { table_name: "jbt_parties", column_name: "id" },
  { table_name: "jbt_parties", column_name: "tenant_id" },
  { table_name: "jbt_parties", column_name: "name" },
  { table_name: "ims_items", column_name: "id" },
  { table_name: "ims_items", column_name: "tenant_id" },
  { table_name: "ims_items", column_name: "sku" },
  { table_name: "bos_employees", column_name: "id" },
  { table_name: "bos_employees", column_name: "tenant_id" },
  { table_name: "bos_employees", column_name: "full_name" },
  { table_name: "users", column_name: "id" },
  { table_name: "users", column_name: "tenant_id" },
  { table_name: "onprem_licenses", column_name: "id" },
  { table_name: "onprem_licenses", column_name: "tenant_id" },
];

const SOURCE_DATA: Record<string, Array<Record<string, unknown>>> = {
  jbt_parties: [{ id: "p-1", tenant_id: 14, name: "Acme Traders" }],
  ims_items: [{ id: "i-1", tenant_id: 14, sku: "SOLAR-550W" }],
  bos_employees: [{ id: "e-1", tenant_id: 14, full_name: "Asha Rao" }],
};

function makeSourceDb(): Pool {
  return {
    query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
      if (sql.includes("information_schema.columns")) return [SCHEMA_COLS, []];
      if (sql.includes("schema_migrations")) {
        return [
          [
            { id: "001_schema_migrations" },
            { id: "039_jbt_party_registry" },
            { id: "ims_items_v1" },
            { id: "bos_employees_v1" },
          ],
          [],
        ];
      }
      if (sql.includes("COUNT(*)")) {
        const m = sql.match(/FROM `([a-zA-Z0-9_]+)`/);
        return [[{ cnt: m ? (SOURCE_DATA[m[1]]?.length ?? 0) : 0 }], []];
      }
      const m = sql.match(/FROM `([a-zA-Z0-9_]+)`/);
      if (m && params?.tenantId === 14) return [SOURCE_DATA[m[1]] ?? [], []];
      return [[], []];
    }),
  } as unknown as Pool;
}

function makeTargetDb(tracker: {
  deleted: string[];
  inserted: Array<{ table: string; params: Record<string, unknown> }>;
}): Pool {
  const conn = {
    beginTransaction: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    rollback: vi.fn(async () => undefined),
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
      if (sql.startsWith("DELETE FROM")) {
        const m = sql.match(/DELETE FROM `([a-zA-Z0-9_]+)`/);
        if (m) tracker.deleted.push(m[1]!);
      }
      if (sql.includes("INSERT INTO") && params) {
        const m = sql.match(/INSERT INTO `([a-zA-Z0-9_]+)`/);
        if (m) tracker.inserted.push({ table: m[1]!, params });
      }
      return [{ affectedRows: 1 }, []];
    }),
  };
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("information_schema.columns")) return [SCHEMA_COLS, []];
      if (sql.includes("schema_migrations")) {
        return [
          [
            { id: "001_schema_migrations" },
            { id: "039_jbt_party_registry" },
            { id: "ims_items_v1" },
            { id: "bos_employees_v1" },
          ],
          [],
        ];
      }
      return [[], []];
    }),
    getConnection: vi.fn(async () => conn),
  } as unknown as Pool;
}

describe("ERP portable migration — all scopes & directions", () => {
  it("scopes IMS / BOS / Suite strictly and never leaks identity tables", () => {
    expect(isTableInMigrationScope("ims_items", "ims")).toBe(true);
    expect(isTableInMigrationScope("bos_employees", "ims")).toBe(false);
    expect(isTableInMigrationScope("ims_items", "bos")).toBe(false);
    expect(isTableInMigrationScope("bos_employees", "bos")).toBe(true);
    expect(isTableInMigrationScope("ims_items", "suite")).toBe(true);
    expect(isTableInMigrationScope("bos_employees", "suite")).toBe(true);
    expect(isTableInMigrationScope("jbt_parties", "ims")).toBe(true);
    expect(isTableInMigrationScope("jbt_parties", "bos")).toBe(true);
    expect(isTableInMigrationScope("users", "suite")).toBe(false);
    expect(isTableInMigrationScope("organizations", "suite")).toBe(false);
    expect(isTableInMigrationScope("onprem_licenses", "suite")).toBe(false);
    expect(isDeniedMigrationTable("users")).toBe(true);
    expect(isDeniedMigrationTable("onprem_sessions")).toBe(true);
    expect(isDeniedMigrationTable("ims_items")).toBe(false);
    expect(shouldDeleteOnReplace("ims_items", "ims")).toBe(true);
    expect(shouldDeleteOnReplace("jbt_parties", "ims")).toBe(false);
    expect(shouldDeleteOnReplace("jbt_parties", "bos")).toBe(false);
    expect(shouldDeleteOnReplace("jbt_parties", "suite")).toBe(true);
  });

  it("enforces passphrase floor and sync row budget", () => {
    expect(MIGRATION_MIN_PASSPHRASE).toBeGreaterThanOrEqual(12);
    expect(() => assertSyncRowBudget(10)).not.toThrow();
    expect(() => assertSyncRowBudget(250_001)).toThrow(/CLI/);
  });

  it.each([
    ["ims", ["ims_items", "jbt_parties"], ["bos_employees"]] as const,
    ["bos", ["bos_employees", "jbt_parties"], ["ims_items"]] as const,
    ["suite", ["ims_items", "bos_employees", "jbt_parties"], []] as const,
  ])(
    "exports %s scope only (SaaS→On-Prem / On-Prem→SaaS same engine)",
    async (scope, expectTables, forbidTables) => {
      const sourceDb = makeSourceDb();
      const preflight = await preflightTenantMigration(sourceDb, { tenantId: 14, scope });
      expect(preflight.empty).toBe(false);

      const bundle = await exportTenantBundle(sourceDb, { tenantId: 14, scope });
      expect(bundle.scope).toBe(scope);
      for (const t of expectTables) expect(bundle.tableCounts[t]).toBe(1);
      for (const t of forbidTables) expect(bundle.tableCounts[t]).toBeUndefined();
      expect(Object.keys(bundle.tableCounts).every((t) => isTableInMigrationScope(t, scope))).toBe(true);
      expect(bundle.tables.some((t) => t.name === "users")).toBe(false);

      const encrypted = encryptMigrationBundle(bundle, "SuperSecretPassphrase!2026");
      const decrypted = decryptMigrationBundle(encrypted, "SuperSecretPassphrase!2026");
      expect(decrypted.sha256).toBe(bundle.sha256);
      expect(summarizeMigrationBundle(decrypted).scope).toBe(scope);
    },
  );

  it("IMS-only replace never deletes shared parties or BOS tables (corruption guard)", async () => {
    const sourceDb = makeSourceDb();
    const bundle = await exportTenantBundle(sourceDb, { tenantId: 14, scope: "ims" });
    const encrypted = encryptMigrationBundle(bundle, "SuperSecretPassphrase!2026");
    const decrypted = decryptMigrationBundle(encrypted, "SuperSecretPassphrase!2026");

    const tracker = { deleted: [] as string[], inserted: [] as Array<{ table: string; params: Record<string, unknown> }> };
    const targetDb = makeTargetDb(tracker);

    const dry = await importTenantBundle(targetDb, decrypted, {
      targetTenantId: 1,
      dryRun: true,
      replaceExisting: true,
    });
    expect(dry.sharedUpsertOnly).toContain("jbt_parties");
    expect(dry.tableCounts.bos_employees).toBeUndefined();

    const live = await importTenantBundle(targetDb, decrypted, {
      targetTenantId: 1,
      dryRun: false,
      replaceExisting: true,
    });
    expect(live.dryRun).toBe(false);
    expect(tracker.deleted).toContain("ims_items");
    expect(tracker.deleted).not.toContain("jbt_parties");
    expect(tracker.deleted).not.toContain("bos_employees");
    expect(tracker.inserted.every((r) => r.table === "ims_items" || r.table === "jbt_parties")).toBe(true);
    // tenant_id remapped to target
    for (const row of tracker.inserted) {
      const tenantParam = Object.entries(row.params).find(([k]) => k.endsWith("_1"));
      expect(tenantParam?.[1]).toBe(1);
    }
  });

  it("BOS-only replace never deletes IMS tables", async () => {
    const sourceDb = makeSourceDb();
    const bundle = await exportTenantBundle(sourceDb, { tenantId: 14, scope: "bos" });
    const decrypted = decryptMigrationBundle(
      encryptMigrationBundle(bundle, "SuperSecretPassphrase!2026"),
      "SuperSecretPassphrase!2026",
    );
    const tracker = { deleted: [] as string[], inserted: [] as Array<{ table: string; params: Record<string, unknown> }> };
    const targetDb = makeTargetDb(tracker);
    await importTenantBundle(targetDb, decrypted, {
      targetTenantId: 99,
      dryRun: false,
      replaceExisting: true,
    });
    expect(tracker.deleted).toContain("bos_employees");
    expect(tracker.deleted).not.toContain("ims_items");
    expect(tracker.deleted).not.toContain("jbt_parties");
  });

  it("Suite replace may wipe shared parties for clean cutover", async () => {
    const sourceDb = makeSourceDb();
    const bundle = await exportTenantBundle(sourceDb, { tenantId: 14, scope: "suite" });
    const decrypted = decryptMigrationBundle(
      encryptMigrationBundle(bundle, "SuperSecretPassphrase!2026"),
      "SuperSecretPassphrase!2026",
    );
    const tracker = { deleted: [] as string[], inserted: [] as Array<{ table: string; params: Record<string, unknown> }> };
    const targetDb = makeTargetDb(tracker);
    await importTenantBundle(targetDb, decrypted, {
      targetTenantId: 1,
      dryRun: false,
      replaceExisting: true,
    });
    expect(tracker.deleted.sort()).toEqual(["bos_employees", "ims_items", "jbt_parties"].sort());
    expect(tracker.inserted).toHaveLength(3);
  });

  it("rejects tampering, weak passphrase, denied tables, and schema mismatch", async () => {
    const sourceDb = makeSourceDb();
    const bundle = await exportTenantBundle(sourceDb, { tenantId: 14, scope: "suite" });
    expect(() => encryptMigrationBundle(bundle, "short")).toThrow(/at least/i);

    const encrypted = encryptMigrationBundle(bundle, "SuperSecretPassphrase!2026");
    expect(() => decryptMigrationBundle(encrypted, "WrongPassphrase!!")).toThrow(/wrong passphrase|DECRYPT/i);

    const decrypted = decryptMigrationBundle(encrypted, "SuperSecretPassphrase!2026");
    const tampered = structuredClone(decrypted);
    tampered.tables[0]!.rows[0]!.name = "TAMPERED";
    expect(() => validateMigrationBundle(tampered)).toThrow(/BUNDLE_CHECKSUM_MISMATCH/);

    const withDenied = structuredClone(decrypted);
    withDenied.tables.push({
      name: "users",
      columns: ["id", "tenant_id"],
      rows: [{ id: 1, tenant_id: 14 }],
    });
    withDenied.sha256 = (
      await import("./tenant-migration.js")
    ).computeBundleChecksum(withDenied);
    expect(() => validateMigrationBundle(withDenied)).toThrow(/BUNDLE_DENIED_TABLE|BUNDLE_SCOPE/);

    const mismatchDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("schema_migrations")) return [[{ id: "001_schema_migrations" }], []];
        if (sql.includes("information_schema.columns")) return [SCHEMA_COLS, []];
        return [[], []];
      }),
    } as unknown as Pool;
    await expect(assertSchemaCompatible(mismatchDb, decrypted)).rejects.toThrow(/SCHEMA_FINGERPRINT_MISMATCH/);
    const forced = await assertSchemaCompatible(mismatchDb, decrypted, { force: true });
    expect(forced.mismatch).toBe(true);
  });
});
