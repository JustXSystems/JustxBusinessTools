import { describe, expect, it } from "vitest";
import {
  catalogAvailableFlag,
  filterMarketCatalogByPlacementLive,
  liveOrgCatalogToolIds,
} from "./home-tools.js";

describe("catalogAvailableFlag", () => {
  it("treats MySQL-ish values correctly so Hidden is not mistaken for Live", () => {
    expect(catalogAvailableFlag(1)).toBe(true);
    expect(catalogAvailableFlag(0)).toBe(false);
    expect(catalogAvailableFlag("1")).toBe(true);
    expect(catalogAvailableFlag("0")).toBe(false);
    expect(catalogAvailableFlag(true)).toBe(true);
    expect(catalogAvailableFlag(false)).toBe(false);
    expect(catalogAvailableFlag(Buffer.from([1]))).toBe(true);
    expect(catalogAvailableFlag(Buffer.from([0]))).toBe(false);
  });
});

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

  it("lists unlicensed Live tools for purchase (not only held licences)", () => {
    const org = [
      { id: "invoice", available: true },
      { id: "quotationv1", available: true },
      { id: "gstcalc", available: true },
      { id: "imsdealer", available: false },
    ];
    const skus = [
      { toolId: "invoice" },
      { toolId: "quotationv1" },
      { toolId: "gstcalc" },
      { toolId: "imsdealer" },
      { toolId: "erp-crm" },
    ];
    // Only invoice is licensed — market must still include other Live tools.
    const market = filterMarketCatalogByPlacementLive(skus, org).map((r) => r.toolId);
    expect(market.sort()).toEqual(["gstcalc", "invoice", "quotationv1"].sort());
    expect(market).not.toContain("imsdealer");
    expect(market).not.toContain("erp-crm");
  });
});
