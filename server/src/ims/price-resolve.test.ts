import { describe, expect, it } from "vitest";
import { pickResolvedRate } from "./price-resolve.js";

describe("price resolve", () => {
  it("prefers price-list rate over selling price", () => {
    expect(pickResolvedRate({ listRate: 120, sellingPrice: 99 })).toEqual({
      rate: 120,
      source: "price_list",
      priceListId: null,
    });
  });

  it("falls back to selling price", () => {
    expect(pickResolvedRate({ listRate: null, sellingPrice: 45.5 })).toEqual({
      rate: 45.5,
      source: "item",
      priceListId: null,
    });
  });

  it("returns zero when nothing set", () => {
    expect(pickResolvedRate({ listRate: null, sellingPrice: null }).source).toBe("zero");
  });
});
