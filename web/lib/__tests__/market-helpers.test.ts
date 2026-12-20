import { describe, expect, it } from "vitest";
import {
  buildMarketStats,
  categoryCounts,
  filterDiscover,
  groupMyTools,
  isMyTool,
  marketCardBlurb,
  marketCardState,
  parseMarketTab,
  sortFeaturedFirst,
} from "@/lib/market-helpers";
import type { ToolCatalogSku } from "@/lib/types/subscription";

const sku = (toolId: string, over: Partial<ToolCatalogSku> = {}): ToolCatalogSku => ({
  toolId,
  name: toolId,
  category: "Sales",
  priceInr: 199,
  billingInterval: "month",
  includedFree: false,
  licensed: false,
  ...over,
});

const usage = (status: string, over: Record<string, unknown> = {}) =>
  ({ toolId: "x", recordCount: 0, limit: null, utilizationPct: null, nearLimit: false, atLimit: false, status, isTrial: false, daysLeft: null, periodEnd: null, ...over }) as ToolCatalogSku["usage"];

const CATALOG: ToolCatalogSku[] = [
  sku("invoice", { licensed: true, licenseHeld: true, usage: usage("licensed") }),
  sku("quotation", { licensed: true, licenseHeld: true, usage: usage("expiring_soon", { daysLeft: 3 }) }),
  sku("amc", { licensed: true, licenseHeld: true, usage: usage("trial", { isTrial: true, daysLeft: 9 }) }),
  sku("po", { category: "Procurement", trialEligible: true }),
  sku("stock", { category: "Inventory", priceInr: 149 }),
  sku("gstcalc", { category: "Calculators", priceInr: 0, includedFree: true, licensed: true, licenseHeld: true }),
  sku("emicalc", { category: "Calculators", priceInr: 0, includedFree: true, licensed: true, licenseHeld: false }),
];

describe("tool market helpers", () => {
  it("reads the tab from the URL with friendly aliases and a safe default", () => {
    expect(parseMarketTab("packs")).toBe("packs");
    expect(parseMarketTab("My-Tools")).toBe("mytools");
    expect(parseMarketTab("billing")).toBe("billing");
    expect(parseMarketTab("nonsense")).toBe("discover");
    expect(parseMarketTab(null)).toBe("discover");
  });

  it("treats paid, trial and added-free tools as owned — but not free tools never added", () => {
    expect(CATALOG.filter(isMyTool).map((s) => s.toolId)).toEqual(["invoice", "quotation", "amc", "gstcalc"]);
  });

  it("summarises the workspace for the status strip", () => {
    expect(buildMarketStats(CATALOG, { trialCount: 1 })).toEqual({
      owned: 4,
      paid: 3,
      trials: 1,
      freeAdded: 1,
      available: 3,
      availableFree: 1,
      trialReady: 1,
      attention: 1,
    });
  });

  it("groups My Tools into attention, active and free", () => {
    const g = groupMyTools(CATALOG);
    expect(g.attention.map((s) => s.toolId)).toEqual(["quotation"]);
    expect(g.active.map((s) => s.toolId)).toEqual(["invoice", "amc"]);
    expect(g.free.map((s) => s.toolId)).toEqual(["gstcalc"]);
  });

  it("filters Discover by search, category and chip", () => {
    const base = { query: "", filter: "all" as const, category: null, scope: "all" as const };
    expect(filterDiscover(CATALOG, base)).toHaveLength(7);
    expect(filterDiscover(CATALOG, { ...base, filter: "available" }).map((s) => s.toolId)).toEqual(["po", "stock", "emicalc"]);
    expect(filterDiscover(CATALOG, { ...base, filter: "free" }).map((s) => s.toolId)).toEqual(["gstcalc", "emicalc"]);
    expect(filterDiscover(CATALOG, { ...base, filter: "trial" }).map((s) => s.toolId)).toEqual(["po"]);
    expect(filterDiscover(CATALOG, { ...base, filter: "paid" })).toHaveLength(5);
    expect(filterDiscover(CATALOG, { ...base, category: "Calculators" })).toHaveLength(2);
    expect(filterDiscover(CATALOG, { ...base, query: "procure" }).map((s) => s.toolId)).toEqual(["po"]);
  });

  it("sorts featured SKUs ahead of the rest while keeping relative order", () => {
    const cat = [
      sku("a"),
      sku("b", { featured: true }),
      sku("c"),
      sku("d", { featured: true }),
    ];
    expect(sortFeaturedFirst(cat).map((s) => s.toolId)).toEqual(["b", "d", "a", "c"]);
    expect(filterDiscover(cat, { query: "", filter: "all", category: null, scope: "all" }).map((s) => s.toolId)).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });

  it("hides business-only tools from a personal workspace", () => {
    const cat = [sku("a", { personalUsage: true }), sku("b", { personalUsage: false })];
    const opts = { query: "", filter: "all" as const, category: null, userCategory: "individual" as const };
    expect(filterDiscover(cat, { ...opts, scope: "personal" }).map((s) => s.toolId)).toEqual(["a"]);
    expect(filterDiscover(cat, { ...opts, scope: "all" })).toHaveLength(2);
  });

  it("lists categories in catalog order with counts", () => {
    expect(categoryCounts(CATALOG)).toEqual([
      { category: "Sales", count: 3 },
      { category: "Procurement", count: 1 },
      { category: "Inventory", count: 1 },
      { category: "Calculators", count: 2 },
    ]);
  });

  it("maps every tool to exactly one card state", () => {
    const st = (s: ToolCatalogSku, businessLocked = false) => marketCardState(s, { businessLocked });
    expect(st(CATALOG[5])).toBe("free_added");
    expect(st(CATALOG[6])).toBe("free_available");
    expect(st(CATALOG[3])).toBe("paid_available");
    expect(st(CATALOG[0])).toBe("paid_licensed");
    expect(st(sku("r", { licensed: true, canConvertOrRenew: true }))).toBe("paid_renewable");
    expect(st(CATALOG[3], true)).toBe("locked");
  });

  it("fills a card blurb from the SKU tagline, then the built-in tool description", () => {
    expect(marketCardBlurb(sku("invoice", { tagline: "Bill faster" }))).toBe("Bill faster");
    expect(marketCardBlurb(sku("invoice"))).toBe("GST-ready tax invoices");
    expect(marketCardBlurb(sku("custom-tool", { description: "Custom copy" }))).toBe("Custom copy");
  });
});
