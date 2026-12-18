import { describe, expect, it } from "vitest";
import {
  expandEntitledToolIds,
  expandSuitePurchase,
  getToolPackage,
  listOnPremCapablePackages,
  listToolPackages,
  resetToolPackageRegistryForTests,
  suiteLegacyBundle,
  validateToolPackageRegistry,
} from "./index.js";

describe("tool package registry", () => {
  it("registers every commercial SKU with saas+onprem deployments", () => {
    resetToolPackageRegistryForTests();
    const all = listToolPackages();
    expect(all.length).toBeGreaterThan(30);
    expect(getToolPackage("invoice")?.runtime).toBe("native");
    expect(getToolPackage("invoice")?.deployments).toEqual(["saas", "onprem"]);
    expect(getToolPackage("imsdealer")?.runtime).toBe("ims-module");
    expect(getToolPackage("bos")?.runtime).toBe("bos-workspace");
    expect(getToolPackage("quotationv1")?.entry.route).toBe("/quotation");
  });

  it("marks ERP suites as heavy launchpad packages with expandsTo", () => {
    const ims = getToolPackage("imsdealer");
    expect(ims?.install.weight).toBe("heavy");
    expect(ims?.ui.launchpad).toBe(true);
    expect(ims?.expandsTo).toEqual(
      expect.arrayContaining(["imsdealer", "erp-crm", "erp-inventory", "erp-sales"]),
    );
    expect(suiteLegacyBundle("ims")).toEqual(ims?.expandsTo);
    expect(suiteLegacyBundle("bos")).toEqual(getToolPackage("bos")?.expandsTo);
  });

  it("lists on-prem capable packages including native tools", () => {
    const onprem = listOnPremCapablePackages();
    expect(onprem.some((p) => p.toolId === "gstcalc")).toBe(true);
    expect(onprem.some((p) => p.toolId === "erp-crm")).toBe(true);
    expect(onprem.every((p) => p.deployments.includes("onprem"))).toBe(true);
  });

  it("passes CI manifest validation", () => {
    resetToolPackageRegistryForTests();
    expect(validateToolPackageRegistry()).toEqual([]);
  });
});

describe("expandEntitledToolIds", () => {
  it("expands IMS legacy bundle when a-la-carte is empty", () => {
    const ids = expandEntitledToolIds({ enabledProducts: ["ims"] });
    expect(ids).toEqual(
      expect.arrayContaining(["imsdealer", "erp-crm", "erp-bom", "erp-inventory", "erp-sales"]),
    );
    expect(ids).not.toContain("quotationv1");
    expect(ids).not.toContain("erp-quotation");
  });

  it("uses only a-la-carte + suite core when rows exist (no legacy flood)", () => {
    const ids = expandEntitledToolIds({
      enabledProducts: ["ims"],
      toolIds: ["imsdealer", "quotationv1"],
    });
    expect(ids.sort()).toEqual(["imsdealer", "quotationv1"].sort());
  });

  it("honors feature-flag tool keys", () => {
    const ids = expandEntitledToolIds({
      enabledProducts: ["bos"],
      toolIds: ["bos"],
      features: { "jbt.tool.gstcalc": true, "tool.invoice": true, "other.flag": true },
      legacyBundleIfEmpty: false,
    });
    expect(ids).toEqual(expect.arrayContaining(["bos", "gstcalc", "invoice"]));
    expect(ids).not.toContain("erp-hrms");
  });

  it("expandSuitePurchase returns modular set for IMS/BOS", () => {
    expect(expandSuitePurchase("imsdealer")).toContain("erp-field");
    expect(expandSuitePurchase("invoice")).toEqual(["invoice"]);
  });
});
