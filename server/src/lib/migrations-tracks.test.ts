import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  classifyMainMigration,
  resolveMigrationsForTracks,
  splitSqlStatements,
  tracksForOnPremProduct,
} from "./migrations.js";

describe("Migration track resolver (SaaS vs On-Premise)", () => {
  it("classifies IMS, BOS, shared-erp, and SaaS-only migrations accurately", () => {
    expect(classifyMainMigration("001_schema_migrations")).toBe("shared-erp");
    expect(classifyMainMigration("039_jbt_party_registry")).toBe("shared-erp");
    expect(classifyMainMigration("097_jbt_party_code")).toBe("shared-erp");
    expect(classifyMainMigration("098_jbt_party_code_unique")).toBe("shared-erp");
    expect(classifyMainMigration("076_hybrid_sync")).toBe("shared-erp");
    expect(classifyMainMigration("038_ims_profile_modules")).toBe("saas");
    expect(classifyMainMigration("075_saas_business_profile_series")).toBe("saas");
    expect(classifyMainMigration("077_saas_hybrid_sync_link")).toBe("saas");
    expect(classifyMainMigration("028_ims_core")).toBe("ims");
    expect(classifyMainMigration("070_ims_module_configs")).toBe("ims");
    expect(classifyMainMigration("074_ims_multi_gstin_series")).toBe("ims");
    expect(classifyMainMigration("010_bos_core")).toBe("bos");
    expect(classifyMainMigration("024_bos_project_tasks")).toBe("bos");
    expect(classifyMainMigration("071_onprem_licenses")).toBe("saas");
  });

  it("resolves IMS-only, BOS-only, and Suite tracks without any JBT SaaS-only migrations", async () => {
    const imsEntries = await resolveMigrationsForTracks(tracksForOnPremProduct("ims"));
    const imsIds = imsEntries.map((e) => e.id);
    expect(imsIds[0]).toBe("onprem_001_onprem_core");
    expect(imsIds).toContain("039_jbt_party_registry");
    expect(imsIds).toContain("097_jbt_party_code");
    expect(imsIds).toContain("098_jbt_party_code_unique");
    expect(imsIds).toContain("076_hybrid_sync");
    expect(imsIds).toContain("028_ims_core");
    expect(imsIds).toContain("074_ims_multi_gstin_series");
    expect(imsIds).not.toContain("038_ims_profile_modules");
    expect(imsIds).not.toContain("075_saas_business_profile_series");
    expect(imsIds).not.toContain("077_saas_hybrid_sync_link");
    expect(imsIds).not.toContain("010_bos_core");
    expect(imsIds).not.toContain("071_onprem_licenses");

    const bosEntries = await resolveMigrationsForTracks(tracksForOnPremProduct("bos"));
    const bosIds = bosEntries.map((e) => e.id);
    expect(bosIds[0]).toBe("onprem_001_onprem_core");
    expect(bosIds).toContain("039_jbt_party_registry");
    expect(bosIds).toContain("010_bos_core");
    expect(bosIds).not.toContain("028_ims_core");

    const suiteEntries = await resolveMigrationsForTracks(tracksForOnPremProduct("suite"));
    const suiteIds = suiteEntries.map((e) => e.id);
    expect(suiteIds).toContain("onprem_001_onprem_core");
    expect(suiteIds).toContain("028_ims_core");
    expect(suiteIds).toContain("010_bos_core");
    expect(suiteIds).not.toContain("038_ims_profile_modules");

    // Verify 001_onprem_core.sql parses into valid DDL statements
    const coreSql = await readFile(imsEntries[0].fullPath, "utf8");
    const stmts = splitSqlStatements(coreSql);
    expect(stmts.length).toBeGreaterThanOrEqual(10);
    expect(stmts.every((s) => /^CREATE TABLE IF NOT EXISTS onprem_/i.test(s))).toBe(true);
  });

  it("keeps default SaaS track unchanged (includes all main migrations and excludes onprem_core)", async () => {
    const saasEntries = await resolveMigrationsForTracks();
    const ids = saasEntries.map((e) => e.id);
    expect(ids).toContain("038_ims_profile_modules");
    expect(ids).toContain("071_onprem_licenses");
    expect(ids).not.toContain("onprem_001_onprem_core");
  });
});
