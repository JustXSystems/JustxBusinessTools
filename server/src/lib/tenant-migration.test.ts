import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import {
  decryptMigrationBundle,
  encryptMigrationBundle,
  exportTenantBundle,
  importTenantBundle,
  isTableInMigrationScope,
} from "./tenant-migration.js";

describe("SaaS <-> On-Premise Portable Tenant Data Migration (#77)", () => {
  it("scopes tables strictly to portable ERP domains (never SaaS users/organizations)", () => {
    expect(isTableInMigrationScope("jbt_parties", "ims")).toBe(true);
    expect(isTableInMigrationScope("ims_items", "ims")).toBe(true);
    expect(isTableInMigrationScope("bos_employees", "ims")).toBe(false);
    expect(isTableInMigrationScope("bos_employees", "bos")).toBe(true);
    expect(isTableInMigrationScope("ims_items", "bos")).toBe(false);
    expect(isTableInMigrationScope("ims_items", "suite")).toBe(true);
    expect(isTableInMigrationScope("bos_employees", "suite")).toBe(true);
    expect(isTableInMigrationScope("users", "suite")).toBe(false);
    expect(isTableInMigrationScope("organizations", "suite")).toBe(false);
    expect(isTableInMigrationScope("onprem_licenses", "suite")).toBe(false);
  });

  it("exports, AES-256-GCM encrypts, validates checksum, and imports with tenant_id remapping", async () => {
    const schemaCols = [
      { table_name: "jbt_parties", column_name: "id" },
      { table_name: "jbt_parties", column_name: "tenant_id" },
      { table_name: "jbt_parties", column_name: "name" },
      { table_name: "ims_items", column_name: "id" },
      { table_name: "ims_items", column_name: "tenant_id" },
      { table_name: "ims_items", column_name: "sku" },
      { table_name: "ims_items", column_name: "created_at" },
      { table_name: "bos_employees", column_name: "id" },
      { table_name: "bos_employees", column_name: "tenant_id" },
      { table_name: "bos_employees", column_name: "full_name" },
      { table_name: "users", column_name: "id" },
      { table_name: "users", column_name: "tenant_id" },
    ];

    const sourceData: Record<string, Array<Record<string, unknown>>> = {
      jbt_parties: [{ id: "p-1", tenant_id: 14, name: "Reliance Retail" }],
      ims_items: [{ id: "i-1", tenant_id: 14, sku: "SOLAR-550W", created_at: new Date("2026-06-01T00:00:00Z") }],
      bos_employees: [{ id: "e-1", tenant_id: 14, full_name: "Asha Rao" }],
    };

    const sourceDb = {
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.includes("information_schema.columns")) return [schemaCols, []];
        const m = sql.match(/FROM `([a-zA-Z0-9_]+)`/);
        if (m && params?.tenantId === 14) {
          return [sourceData[m[1]] ?? [], []];
        }
        return [[], []];
      }),
    } as unknown as Pool;

    // 1. Export tenant 14 (Suite)
    const bundle = await exportTenantBundle(sourceDb, { tenantId: 14, scope: "suite" });
    expect(bundle.sourceTenantId).toBe(14);
    expect(bundle.tableCounts).toEqual({
      bos_employees: 1,
      ims_items: 1,
      jbt_parties: 1,
    });

    // 2. Encrypt & verify wrong passphrase fails
    const encrypted = encryptMigrationBundle(bundle, "SuperSecretPassphrase!2026");
    expect(() => decryptMigrationBundle(encrypted, "WrongPassphrase!2026")).toThrow(/wrong passphrase/i);

    // 3. Decrypt & verify tamper detection
    const decrypted = decryptMigrationBundle(encrypted, "SuperSecretPassphrase!2026");
    expect(decrypted.sha256).toBe(bundle.sha256);

    const tampered = structuredClone(decrypted);
    tampered.tables[0].rows[0].name = "TAMPERED";
    await expect(
      importTenantBundle(sourceDb, tampered, { targetTenantId: 1, dryRun: true }),
    ).rejects.toThrow(/BUNDLE_CHECKSUM_MISMATCH/);

    // 4. Import into target On-Premise tenant_id = 1 (dry-run + live)
    const insertedRows: Array<{ table: string; params: Record<string, unknown> }> = [];
    const deletedTables: string[] = [];
    const conn = {
      beginTransaction: vi.fn(async () => undefined),
      commit: vi.fn(async () => undefined),
      rollback: vi.fn(async () => undefined),
      release: vi.fn(),
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.startsWith("DELETE FROM")) {
          deletedTables.push(sql);
        }
        const m = sql.match(/INSERT INTO `([a-zA-Z0-9_]+)`/);
        if (m && params) {
          insertedRows.push({ table: m[1], params });
        }
        return [{ affectedRows: 1 }, []];
      }),
    };
    const targetDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("information_schema.columns")) return [schemaCols, []];
        return [[], []];
      }),
      getConnection: vi.fn(async () => conn),
    } as unknown as Pool;

    const dry = await importTenantBundle(targetDb, decrypted, { targetTenantId: 1, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.totalRows).toBe(3);
    expect(insertedRows.length).toBe(0);

    const live = await importTenantBundle(targetDb, decrypted, {
      targetTenantId: 1,
      dryRun: false,
      replaceExisting: true,
    });
    expect(live.dryRun).toBe(false);
    expect(live.tablesImported).toBe(3);
    expect(live.totalRows).toBe(3);
    expect(deletedTables.length).toBe(3);
    expect(insertedRows.length).toBe(3);
    // Every imported row had tenant_id cleanly remapped from 14 -> 1!
    for (const row of insertedRows) {
      expect(row.params.p1).toBe(1);
    }
    expect(conn.commit).toHaveBeenCalledTimes(1);
  });
});
