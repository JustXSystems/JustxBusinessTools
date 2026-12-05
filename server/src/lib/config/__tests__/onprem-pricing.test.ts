import { describe, expect, it } from "vitest";
import {
  analyzeOnPremPricing,
  DEFAULT_ONPREM_PRICING,
  normalizeOnPremPricing,
  publicOnPremPricing,
  skuPrice,
  yearlySavingInr,
} from "../onprem-pricing.js";

describe("onprem-pricing", () => {
  it("defaults match the published list (₹5k/mo · ₹50k/yr per SKU, Suite discount)", () => {
    const p = normalizeOnPremPricing({});
    expect(p.ims).toEqual(DEFAULT_ONPREM_PRICING.ims);
    expect(p.bos.monthlyInr).toBe(5_000);
    expect(p.bos.yearlyInr).toBe(50_000);
    expect(p.suite.monthlyInr).toBe(8_000);
    expect(p.suite.yearlyInr).toBe(80_000);
    expect(p.supportAvailable).toBe(true);
    expect(p.servicesAvailable).toBe(true);
  });

  it("clamps money and seat fields, and accepts partial patches", () => {
    const p = normalizeOnPremPricing({
      ims: { monthlyInr: -10, yearlyInr: 99_999_999, includedUsers: 0, includedBranches: 9999 },
      supportMonthlyInr: "2500",
      notes: "x".repeat(500),
      showOnPublicStore: false,
    });
    expect(p.ims.monthlyInr).toBe(0);
    expect(p.ims.yearlyInr).toBe(10_000_000);
    expect(p.ims.includedUsers).toBe(1);
    expect(p.ims.includedBranches).toBe(500);
    expect(p.supportMonthlyInr).toBe(2_500);
    expect(p.notes.length).toBe(400);
    expect(p.showOnPublicStore).toBe(false);
    // Untouched SKUs keep defaults
    expect(p.bos.monthlyInr).toBe(5_000);
  });

  it("computes yearly savings and public visibility", () => {
    expect(yearlySavingInr({ monthlyInr: 5_000, yearlyInr: 50_000, includedUsers: 15, includedBranches: 1, available: true })).toBe(10_000);
    expect(skuPrice(DEFAULT_ONPREM_PRICING, "suite", "month")).toBe(8_000);
    expect(skuPrice(DEFAULT_ONPREM_PRICING, "suite", "year")).toBe(80_000);
    expect(publicOnPremPricing({ ...DEFAULT_ONPREM_PRICING, showOnPublicStore: false })).toBeNull();
    expect(publicOnPremPricing(DEFAULT_ONPREM_PRICING)?.ims.monthlyInr).toBe(5_000);
  });

  it("warns when Suite is not discounted, yearly is costlier, or store is hidden", () => {
    const healthy = analyzeOnPremPricing(DEFAULT_ONPREM_PRICING);
    expect(healthy.some((w) => w.code === "SUITE_NOT_DISCOUNTED")).toBe(false);

    const priceySuite = analyzeOnPremPricing({
      ...DEFAULT_ONPREM_PRICING,
      suite: { ...DEFAULT_ONPREM_PRICING.suite, monthlyInr: 12_000, yearlyInr: 120_000 },
      showOnPublicStore: false,
      ims: { ...DEFAULT_ONPREM_PRICING.ims, yearlyInr: 80_000 },
    });
    expect(priceySuite.map((w) => w.code)).toEqual(
      expect.arrayContaining(["SUITE_NOT_DISCOUNTED", "YEARLY_COSTLIER", "HIDDEN_FROM_STORE"]),
    );

    const zero = analyzeOnPremPricing({
      ...DEFAULT_ONPREM_PRICING,
      ims: { ...DEFAULT_ONPREM_PRICING.ims, monthlyInr: 0, yearlyInr: 0 },
      bos: { ...DEFAULT_ONPREM_PRICING.bos, available: false },
      suite: { ...DEFAULT_ONPREM_PRICING.suite, available: false },
    });
    expect(zero.some((w) => w.code === "ZERO_PRICE")).toBe(true);
  });
});
