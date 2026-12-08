import { describe, expect, it } from "vitest";
import { buildMigrationDryRunHtml } from "./migration-dry-run-report";
import type { MigrationImportResult } from "./tenant-migration";

describe("migration dry-run report", () => {
  it("renders scope and counts", () => {
    const result: MigrationImportResult = {
      dryRun: true,
      sourceTenantId: 14,
      targetTenantId: 1,
      scope: "suite",
      tablesImported: 2,
      totalRows: 12,
      tableCounts: { ims_items: 10, jbt_parties: 2 },
      skippedTables: [],
      schemaMismatch: false,
      schemaFingerprint: "abc123",
    };
    const html = buildMigrationDryRunHtml(result);
    expect(html).toContain("SUITE");
    expect(html).toContain("ims_items");
    expect(html).toContain("14 → 1");
    expect(html).toContain("Print / Save PDF");
  });
});
