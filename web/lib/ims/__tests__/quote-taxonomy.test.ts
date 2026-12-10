import { describe, expect, it } from "vitest";
import {
  defaultQuoteTaxonomy,
  engagementsForCategory,
  normalizeQuoteTaxonomy,
  resolveQuoteTaxonomy,
  taxonomyTypeLabel,
} from "../quote-taxonomy";

describe("quote taxonomy", () => {
  it("defaults include solar/ups categories and matrix", () => {
    const tax = defaultQuoteTaxonomy();
    expect(tax.categories.some((c) => c.key === "solar" && c.enabled)).toBe(true);
    expect(engagementsForCategory(tax, "solar")).toContain("amc");
    expect(engagementsForCategory(tax, "ups")).toContain("srv");
  });

  it("normalizes renames and disables safely", () => {
    const tax = normalizeQuoteTaxonomy({
      categories: [{ key: "solar", label: "PV Solar", code: "SOL", enabled: true }],
      byCategory: { solar: ["amc", "srv"] },
    });
    expect(tax.categories.find((c) => c.key === "solar")?.label).toBe("PV Solar");
    expect(engagementsForCategory(tax, "solar")).toEqual(["amc", "srv"]);
    expect(taxonomyTypeLabel(tax, "solar", "amc")).toMatch(/PV Solar/);
  });

  it("resolve falls back when settings omit taxonomy", () => {
    expect(resolveQuoteTaxonomy(undefined).categories.length).toBe(5);
    expect(resolveQuoteTaxonomy({}).categories.length).toBe(5);
  });

  it("allows any For under any Category in the matrix", () => {
    const tax = normalizeQuoteTaxonomy({
      byCategory: { solar: ["sale", "epc", "gsr"] },
    });
    expect(tax.byCategory.solar).toEqual(["sale", "epc", "gsr"]);
  });

  it("resolve accepts wire ImsQuoteSettings-shaped taxonomy", () => {
    const tax = resolveQuoteTaxonomy({
      taxonomy: {
        categories: [{ key: "solar", label: "Solar PV", code: "SOL", enabled: true }],
        byCategory: { solar: ["amc", "srv"] },
      },
    });
    expect(tax.categories.find((c) => c.key === "solar")?.label).toBe("Solar PV");
    expect(engagementsForCategory(tax, "solar")).toEqual(["amc", "srv"]);
  });
});
