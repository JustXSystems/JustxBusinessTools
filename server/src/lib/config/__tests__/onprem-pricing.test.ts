import { describe, expect, it } from "vitest";
import {
  analyzeOnPremPricing,
  applyOnPremListPricesToLines,
  DEFAULT_ONPREM_PRICING,
  normalizeOnPremPricing,
  onPremSelfServeBlockReason,
  onPremSelfServeBlockReasonForModes,
  parseErpModesByTool,
  publicOnPremPricing,
  serializeErpModesByTool,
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

  it("overrides cart lines for onprem / both and applies Suite when cheaper", () => {
    const lines = [
      { toolId: "imsdealer", name: "IMS", priceInr: 999, monthlyPriceInr: 999, annualSavingsInr: 0 },
      { toolId: "bos", name: "BOS", priceInr: 999, monthlyPriceInr: 999, annualSavingsInr: 0 },
    ];
    const onprem = applyOnPremListPricesToLines(lines, {
      mode: "onprem",
      cycle: "month",
      pricing: DEFAULT_ONPREM_PRICING,
    });
    // Suite 8000 < 5000+5000 → split
    expect(onprem.totalInr).toBe(8_000);
    expect(onprem.lines[0]!.name).toMatch(/On-Premise/);

    const both = applyOnPremListPricesToLines(
      [{ toolId: "imsdealer", name: "IMS", priceInr: 3_000, monthlyPriceInr: 3_000, annualSavingsInr: 0 }],
      { mode: "both", cycle: "month", pricing: DEFAULT_ONPREM_PRICING },
    );
    expect(both.totalInr).toBe(3_000 + 5_000);
    expect(both.lines[0]!.name).toMatch(/Cloud \+ On-Premise/);

    const saas = applyOnPremListPricesToLines(lines, {
      mode: "saas",
      cycle: "month",
      pricing: DEFAULT_ONPREM_PRICING,
    });
    expect(saas.applied).toBe(false);
    expect(saas.totalInr).toBe(1_998);
  });

  it("blocks self-serve when On-Prem list price is ₹0, unpublished, or hidden from store", () => {
    expect(onPremSelfServeBlockReason(["imsdealer"], "saas", "month", DEFAULT_ONPREM_PRICING)).toBeNull();
    expect(onPremSelfServeBlockReason(["imsdealer"], "onprem", "month", DEFAULT_ONPREM_PRICING)).toBeNull();

    const zero = {
      ...DEFAULT_ONPREM_PRICING,
      ims: { ...DEFAULT_ONPREM_PRICING.ims, monthlyInr: 0, yearlyInr: 0 },
    };
    expect(onPremSelfServeBlockReason(["imsdealer"], "onprem", "month", zero)).toMatch(/custom quote/i);

    const off = {
      ...DEFAULT_ONPREM_PRICING,
      bos: { ...DEFAULT_ONPREM_PRICING.bos, available: false },
    };
    // both + unpublished: allow cloud portion (do not block whole purchase)
    expect(onPremSelfServeBlockReason(["bos"], "both", "month", off)).toBeNull();
    expect(onPremSelfServeBlockReason(["bos"], "onprem", "month", off)).toMatch(/not available/i);

    const hidden = { ...DEFAULT_ONPREM_PRICING, showOnPublicStore: false };
    expect(onPremSelfServeBlockReason(["imsdealer"], "onprem", "month", hidden)).toMatch(/hidden/i);
  });

  it("supports per-tool ERP modes and Suite savings flags", () => {
    expect(parseErpModesByTool("imsdealer:onprem,bos:saas")).toEqual({
      imsdealer: "onprem",
      bos: "saas",
    });
    expect(serializeErpModesByTool({ bos: "saas", imsdealer: "onprem" })).toBe(
      "bos:saas,imsdealer:onprem",
    );

    const lines = [
      { toolId: "imsdealer", name: "IMS", priceInr: 999, monthlyPriceInr: 999, annualSavingsInr: 0 },
      { toolId: "bos", name: "BOS", priceInr: 999, monthlyPriceInr: 999, annualSavingsInr: 0 },
    ];
    const mixed = applyOnPremListPricesToLines(lines, {
      modesByToolId: { imsdealer: "onprem", bos: "saas" },
      cycle: "month",
      pricing: DEFAULT_ONPREM_PRICING,
    });
    expect(mixed.applied).toBe(true);
    expect(mixed.suiteApplied).toBe(false);
    expect(mixed.lines[0]!.priceInr).toBe(5_000);
    expect(mixed.lines[1]!.priceInr).toBe(999);

    const suite = applyOnPremListPricesToLines(lines, {
      mode: "onprem",
      cycle: "month",
      pricing: DEFAULT_ONPREM_PRICING,
    });
    expect(suite.suiteApplied).toBe(true);
    expect(suite.suiteSavingsInr).toBe(2_000);
    expect(suite.totalInr).toBe(8_000);

    expect(
      onPremSelfServeBlockReasonForModes(["imsdealer", "bos"], {
        modesByToolId: { imsdealer: "onprem", bos: "saas" },
        cycle: "month",
        pricing: DEFAULT_ONPREM_PRICING,
      }),
    ).toBeNull();
  });

  it("keeps cloud price when both + unpublished On-Prem", () => {
    const off = {
      ...DEFAULT_ONPREM_PRICING,
      ims: { ...DEFAULT_ONPREM_PRICING.ims, available: false },
    };
    const both = applyOnPremListPricesToLines(
      [{ toolId: "imsdealer", name: "IMS", priceInr: 3_000, monthlyPriceInr: 3_000, annualSavingsInr: 0 }],
      { mode: "both", cycle: "month", pricing: off },
    );
    expect(both.totalInr).toBe(3_000);
    expect(both.lines[0]!.name).toMatch(/Cloud; On-Premise quote/i);
  });
});
