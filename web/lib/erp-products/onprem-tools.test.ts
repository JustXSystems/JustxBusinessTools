import { describe, expect, it } from "vitest";
import { expandOnPremLicensedToolIds, onPremCatalogFromLicensedToolIds } from "./onprem-tools";

describe("expandOnPremLicensedToolIds", () => {
  it("uses legacy modular bundle when no a-la-carte On-Prem tools (no Quotation V1)", () => {
    const ids = expandOnPremLicensedToolIds(["ims"]);
    expect(ids).toContain("imsdealer");
    expect(ids).toContain("erp-crm");
    expect(ids).toContain("erp-bom");
    expect(ids).not.toContain("quotationv1");
    expect(ids).not.toContain("erp-quotation");
    expect(ids).not.toContain("bos");
  });

  it("does not grant Quotation V1 from BOS/IMS suite alone", () => {
    const ids = expandOnPremLicensedToolIds(["ims", "bos"]);
    expect(ids).toContain("imsdealer");
    expect(ids).toContain("bos");
    expect(ids).toContain("erp-hrms");
    expect(ids).not.toContain("quotationv1");
  });

  it("adds a-la-carte On-Prem tools (Quotation V1) without mixing SaaS licences", () => {
    const ids = expandOnPremLicensedToolIds(["ims"], {
      onPremToolIds: ["quotationv1", "erp-crm"],
      legacyBundleIfEmpty: true,
    });
    // a-la-carte present → no legacy dump of every modular tool
    expect(ids).toContain("imsdealer");
    expect(ids).toContain("quotationv1");
    expect(ids).toContain("erp-crm");
    expect(ids).not.toContain("erp-inventory");
  });

  it("honours feature flags for extra JBT tools", () => {
    const ids = expandOnPremLicensedToolIds(["bos"], {
      onPremToolIds: ["erp-hrms"],
      features: { "jbt.tool.quotationv1": true },
    });
    expect(ids).toContain("quotationv1");
    expect(ids).toContain("erp-hrms");
  });

  it("builds available catalog rows for launchpad", () => {
    const rows = onPremCatalogFromLicensedToolIds(["imsdealer", "quotationv1"]);
    expect(rows).toEqual([
      { id: "imsdealer", groupName: "ERP Launchpad", sortOrder: 0, available: true, openStandalone: true },
      { id: "quotationv1", groupName: "ERP Launchpad", sortOrder: 10, available: true, openStandalone: true },
    ]);
  });
});
