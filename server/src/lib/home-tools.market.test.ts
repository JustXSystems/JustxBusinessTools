import { describe, expect, it } from "vitest";
import { filterMarketCatalogByPlacementLive, liveOrgCatalogToolIds } from "./home-tools.js";

describe("filterMarketCatalogByPlacementLive", () => {
  const catalog = [
    { toolId: "gstcalc" },
    { toolId: "invoice" },
    { toolId: "imsdealer" },
    { toolId: "erp-crm" },
    { toolId: "bos" },
  ];

  it("keeps only Placement Live tools — licensed/held does not bypass Hidden", () => {
    const org = [
      { id: "gstcalc", available: true },
      { id: "invoice", available: false },
      { id: "imsdealer", available: false },
      { id: "erp-crm", available: false },
    ];
    const ids = filterMarketCatalogByPlacementLive(catalog, org).map((r) => r.toolId);
    expect(ids).toEqual(["gstcalc"]);
  });

  it("treats missing catalog rows as not Live", () => {
    expect(filterMarketCatalogByPlacementLive(catalog, []).map((r) => r.toolId)).toEqual([]);
  });

  it("includes every Live tool and nothing else", () => {
    const org = [
      { id: "gstcalc", available: true },
      { id: "imsdealer", available: true },
      { id: "bos", available: false },
    ];
    expect(liveOrgCatalogToolIds(org)).toEqual(new Set(["gstcalc", "imsdealer"]));
    const ids = filterMarketCatalogByPlacementLive(catalog, org).map((r) => r.toolId);
    expect(ids.sort()).toEqual(["gstcalc", "imsdealer"].sort());
  });
});
