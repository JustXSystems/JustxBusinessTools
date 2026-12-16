import { describe, expect, it } from "vitest";
import {
  addTaxonomyCategory,
  addTaxonomyEngagement,
  coerceQuoteType,
  defaultQuoteTaxonomy,
  defaultQuoteType,
  engagementsForCategory,
  normalizeQuoteTaxonomy,
  removeTaxonomyCategory,
  removeTaxonomyEngagement,
  resolveQuoteTaxonomy,
  taxonomyTypeLabel,
} from "../quote-taxonomy";

describe("quote taxonomy", () => {
  it("defaults include built-in categories", () => {
    const tax = defaultQuoteTaxonomy();
    expect(tax.categories.map((c) => c.key)).toContain("solar");
    expect(tax.engagements.length).toBeGreaterThanOrEqual(9);
  });

  it("preserves custom Category and For order from saved taxonomy", () => {
    const tax = normalizeQuoteTaxonomy({
      categories: [
        { key: "website", label: "Website", code: "WEB", enabled: true },
        { key: "domain", label: "Domain", code: "DOM", enabled: true },
        { key: "other", label: "Other", code: "OTH", enabled: true },
        { key: "solar", label: "Solar", code: "SOL", enabled: false },
        { key: "ups", label: "UPS", code: "UPS", enabled: false },
        { key: "battery", label: "Battery", code: "BAT", enabled: false },
        { key: "inverter", label: "Inverter", code: "INV", enabled: false },
      ],
      engagements: [
        { key: "sale", label: "Sale", code: "SEL", enabled: true },
        { key: "subscription", label: "Subscription", code: "SUB", enabled: true },
        { key: "misc", label: "Other", code: "OTH", enabled: true },
        { key: "epc", label: "EPC", code: "EPC", enabled: false },
        { key: "amc", label: "AMC", code: "AMC", enabled: false },
        { key: "srv", label: "Repair", code: "RPR", enabled: false },
        { key: "setup", label: "Setup", code: "STP", enabled: false },
        { key: "pm", label: "PM", code: "PM", enabled: false },
        { key: "stin", label: "STIN", code: "STIN", enabled: false },
        { key: "gsr", label: "GSR", code: "GSR", enabled: false },
      ],
      byCategory: { website: ["sale", "subscription", "misc"], domain: ["sale"], other: ["misc"] },
    });
    expect(tax.categories.filter((c) => c.enabled).map((c) => c.key)).toEqual([
      "website",
      "domain",
      "other",
    ]);
    expect(tax.engagements.filter((e) => e.enabled).map((e) => e.key)).toEqual([
      "sale",
      "subscription",
      "misc",
    ]);
  });

  it("renames and resolves labels", () => {
    const tax = normalizeQuoteTaxonomy({
      categories: [{ key: "solar", label: "PV Solar", code: "SOL", enabled: true }],
    });
    expect(taxonomyTypeLabel(tax, "solar", "amc")).toMatch(/PV Solar/);
  });

  it("substitutes Other For free-text details in the type label", () => {
    const tax = defaultQuoteTaxonomy();
    expect(taxonomyTypeLabel(tax, "other", "misc", "Website Development", "Landing page")).toBe(
      "Website Development — Landing page",
    );
  });

  it("uses custom category display labels (not slug keys) in the type line", () => {
    let tax = addTaxonomyCategory(defaultQuoteTaxonomy(), "Justxsystems Business Tool", "JBT");
    const key = tax.categories.find((c) => c.label === "Justxsystems Business Tool")!.key;
    expect(key).toBe("justxsystems_busines");
    expect(taxonomyTypeLabel(tax, key, "sale")).toBe("Justxsystems Business Tool — Sale");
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

  it("adds and removes custom category", () => {
    let tax = addTaxonomyCategory(defaultQuoteTaxonomy(), "EV Charger", "EV");
    const custom = tax.categories.find((c) => c.key === "ev_charger");
    expect(custom?.label).toBe("EV Charger");
    expect(custom?.code).toBe("EV");
    expect(tax.byCategory.ev_charger).toEqual(["sale"]);
    tax = removeTaxonomyCategory(tax, "ev_charger");
    expect(tax.categories.some((c) => c.key === "ev_charger")).toBe(false);
  });

  it("hides built-in on remove instead of deleting", () => {
    const tax = removeTaxonomyCategory(defaultQuoteTaxonomy(), "battery");
    expect(tax.categories.find((c) => c.key === "battery")?.enabled).toBe(false);
  });

  it("adds custom For and links under category", () => {
    let tax = addTaxonomyEngagement(defaultQuoteTaxonomy(), "Warranty Ext", "WXT");
    const key = tax.engagements.find((e) => e.label === "Warranty Ext")!.key;
    tax = {
      ...tax,
      byCategory: { ...tax.byCategory, solar: [...tax.byCategory.solar, key] },
    };
    expect(engagementsForCategory(tax, "solar")).toContain(key);
    tax = removeTaxonomyEngagement(tax, key);
    expect(tax.engagements.some((e) => e.key === key)).toBe(false);
    expect(engagementsForCategory(tax, "solar")).not.toContain(key);
  });

  it("resolve accepts wire ImsQuoteSettings-shaped taxonomy", () => {
    const tax = resolveQuoteTaxonomy({
      taxonomy: {
        categories: [{ key: "solar", label: "Solar", code: "SOL", enabled: true }],
        engagements: [{ key: "epc", label: "EPC", code: "EPC", enabled: true }],
        byCategory: { solar: ["epc"] },
      },
    });
    expect(tax.categories.length).toBeGreaterThanOrEqual(5);
  });

  it("defaultQuoteType prefers the first enabled category and its linked For", () => {
    let tax = addTaxonomyCategory(defaultQuoteTaxonomy(), "Justxsystems Business Tool", "JBT");
    const custom = tax.categories.find((c) => c.label === "Justxsystems Business Tool")!.key;
    tax = {
      ...tax,
      categories: tax.categories.map((c) =>
        c.key === custom ? c : { ...c, enabled: false },
      ),
      byCategory: { ...tax.byCategory, [custom]: ["epc", "amc"] },
    };
    expect(defaultQuoteType(tax)).toEqual({ category: custom, engagement: "epc" });
  });

  it("coerceQuoteType moves off hidden categories and unlinked For values", () => {
    let tax = addTaxonomyCategory(defaultQuoteTaxonomy(), "Website Development", "WSD");
    const custom = tax.categories.find((c) => c.label === "Website Development")!.key;
    tax = {
      ...tax,
      categories: tax.categories.map((c) =>
        c.key === custom ? c : { ...c, enabled: false },
      ),
      byCategory: { ...tax.byCategory, [custom]: ["sale", "misc", "setup"] },
    };
    const coerced = coerceQuoteType(tax, "solar", "epc");
    expect(coerced.changed).toBe(true);
    expect(coerced.category).toBe(custom);
    expect(coerced.engagement).toBe("sale");
    expect(engagementsForCategory(tax, coerced.category)).toEqual(["sale", "misc", "setup"]);
  });
});
