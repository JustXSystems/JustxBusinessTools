import { describe, expect, it } from "vitest";
import { filterMarketCatalogByPlacementLive, liveOrgCatalogToolIds } from "./home-tools.js";

describe("filterMarketCatalogByPlacementLive", () => {
  const catalog = [
    { toolId: "gstcalc", licenseHeld: false, licensed: true, includedFree: true },
    { toolId: "invoice", licenseHeld: false, licensed: false, includedFree: false },
    { toolId: "imsdealer", licenseHeld: false, licensed: false, includedFree: false },
    { toolId: "erp-crm", licenseHeld: true, licensed: true, includedFree: false },
    { toolId: "bos", licenseHeld: false, licensed: false, includedFree: false },
  ];

  it("keeps only Placement Live tools when nothing is held", () => {
    const org = [
      { id: "gstcalc", available: true },
      { id: "invoice", available: false },
      { id: "imsdealer", available: false },
    ];
    const ids = filterMarketCatalogByPlacementLive(catalog, org).map((r) => r.toolId);
    expect(ids).toEqual(["gstcalc", "erp-crm"]); // erp-crm held; invoice/ims/bos not Live
  });

  it("treats missing catalog rows as not Live (no denylist leak)", () => {
    const ids = filterMarketCatalogByPlacementLive(catalog, []).map((r) => r.toolId);
    expect(ids).toEqual(["erp-crm"]);
  });

  it("includes Live tools and held licences", () => {
    const org = [
      { id: "gstcalc", available: true },
      { id: "imsdealer", available: true },
      { id: "bos", available: false },
    ];
    expect(liveOrgCatalogToolIds(org)).toEqual(new Set(["gstcalc", "imsdealer"]));
    const ids = filterMarketCatalogByPlacementLive(catalog, org).map((r) => r.toolId);
    expect(ids.sort()).toEqual(["erp-crm", "gstcalc", "imsdealer"].sort());
  });
});
