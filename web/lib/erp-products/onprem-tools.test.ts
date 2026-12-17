import { describe, expect, it } from "vitest";
import { expandOnPremLicensedToolIds, onPremCatalogFromLicensedToolIds } from "./onprem-tools";

describe("expandOnPremLicensedToolIds", () => {
  it("bundles modular IMS products with IMS lease", () => {
    const ids = expandOnPremLicensedToolIds(["ims"]);
    expect(ids).toContain("imsdealer");
    expect(ids).toContain("erp-crm");
    expect(ids).toContain("erp-bom");
    expect(ids).toContain("erp-quotation");
    expect(ids).not.toContain("bos");
    expect(ids).not.toContain("erp-hrms");
  });

  it("bundles HRMS with BOS lease", () => {
    const ids = expandOnPremLicensedToolIds(["bos"]);
    expect(ids).toContain("bos");
    expect(ids).toContain("erp-hrms");
    expect(ids).not.toContain("imsdealer");
  });

  it("suite unlocks both families plus feature-flagged JBT tools", () => {
    const ids = expandOnPremLicensedToolIds(["ims", "bos"], {
      "jbt.tool.quotationv1": true,
      "tool.gstcalc": true,
      "other.flag": true,
    });
    expect(ids).toContain("imsdealer");
    expect(ids).toContain("bos");
    expect(ids).toContain("erp-crm");
    expect(ids).toContain("erp-hrms");
    expect(ids).toContain("quotationv1");
    expect(ids).toContain("gstcalc");
    expect(ids).not.toContain("other.flag");
  });

  it("builds available catalog rows for launchpad", () => {
    const rows = onPremCatalogFromLicensedToolIds(["imsdealer", "erp-crm"]);
    expect(rows).toEqual([
      { id: "imsdealer", groupName: "ERP Launchpad", sortOrder: 0, available: true, openStandalone: true },
      { id: "erp-crm", groupName: "ERP Launchpad", sortOrder: 10, available: true, openStandalone: true },
    ]);
  });
});
