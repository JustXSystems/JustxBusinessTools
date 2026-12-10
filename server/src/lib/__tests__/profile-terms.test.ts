import { describe, expect, it } from "vitest";
import { defaultQuoteTaxonomy } from "../../ims/quote-logic.js";
import {
  isCustomQuoteTaxonomy,
  normalizeProfileQuoteTaxonomy,
  normalizeQuoteTerms,
  serializeQuoteTaxonomy,
  serializeQuoteTerms,
} from "../profile-terms.js";

describe("profile quote terms", () => {
  it("keeps known For keys with text and drops the rest", () => {
    expect(
      normalizeQuoteTerms({ amc: "AMC terms", sale: "  ", bogus: "x", epc: 5 }),
    ).toEqual({ amc: "AMC terms" });
  });

  it("parses JSON text and tolerates junk", () => {
    expect(normalizeQuoteTerms('{"srv":"Repair terms"}')).toEqual({ srv: "Repair terms" });
    expect(normalizeQuoteTerms("not json")).toEqual({});
    expect(normalizeQuoteTerms(null)).toEqual({});
    expect(normalizeQuoteTerms(["amc"])).toEqual({});
  });

  it("caps very long terms", () => {
    expect(normalizeQuoteTerms({ pm: "x".repeat(25_000) }).pm).toHaveLength(20_000);
  });

  it("serializes to null when nothing is customised", () => {
    expect(serializeQuoteTerms({ amc: "" })).toBeNull();
    expect(serializeQuoteTerms({ amc: "A" })).toBe('{"amc":"A"}');
  });
});

describe("profile quote taxonomy", () => {
  it("normalizes null to defaults", () => {
    const tax = normalizeProfileQuoteTaxonomy(null);
    expect(tax.categories).toHaveLength(5);
    expect(isCustomQuoteTaxonomy(null)).toBe(false);
  });

  it("serializes renames and round-trips", () => {
    const base = defaultQuoteTaxonomy();
    base.categories = base.categories.map((c) =>
      c.key === "solar" ? { ...c, label: "PV Solar" } : c,
    );
    const json = serializeQuoteTaxonomy(base);
    const again = normalizeProfileQuoteTaxonomy(JSON.parse(json));
    expect(again.categories.find((c) => c.key === "solar")?.label).toBe("PV Solar");
    expect(isCustomQuoteTaxonomy(again)).toBe(true);
  });
});
