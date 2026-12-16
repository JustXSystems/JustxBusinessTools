import { describe, expect, it } from "vitest";
import { JUSTX_SOFTWARE_CATEGORIES, JUSTX_SOFTWARE_ENGAGEMENTS } from "@jbt/shared";
import { enabledQuoteCategories, engagementsForCategory } from "../quote-taxonomy";
import {
  ensureGstinQuoteTaxonomy,
  justxSoftwareQuoteTaxonomy,
} from "../justx-software-quote-taxonomy";

describe("JustX software quote taxonomy", () => {
  it("seeds 34 enabled categories including independent tracking ones", () => {
    const tax = justxSoftwareQuoteTaxonomy();
    const enabled = enabledQuoteCategories(tax).map((c) => c.key);
    expect(enabled).toHaveLength(JUSTX_SOFTWARE_CATEGORIES.length);
    expect(enabled[0]).toBe("website");
    expect(enabled.at(-1)).toBe("other");
    for (const key of [
      "domain",
      "hosting",
      "email_solutions",
      "server_setup",
      "networking",
      "social_media",
      "digital_marketing",
    ]) {
      expect(enabled).toContain(key);
    }
    expect(tax.categories.find((c) => c.key === "solar")?.enabled).toBe(false);
  });

  it("exposes the full Quotation For list under every category", () => {
    const tax = justxSoftwareQuoteTaxonomy();
    const fors = engagementsForCategory(tax, "domain");
    expect(fors).toHaveLength(JUSTX_SOFTWARE_ENGAGEMENTS.length);
    expect(fors).toContain("sale");
    expect(fors).toContain("subscription");
    expect(fors).toContain("consulting_for");
    expect(fors).toContain("misc");
    expect(engagementsForCategory(tax, "digital_marketing")).toEqual(fors);
  });

  it("applies only for JustX GSTIN when Website is missing", () => {
    const seeded = ensureGstinQuoteTaxonomy("29AAXFJ3720F1Z1", undefined);
    expect(enabledQuoteCategories(seeded).map((c) => c.key)).toContain("website");

    const other = ensureGstinQuoteTaxonomy("29ABCDE1234F1Z5", undefined);
    expect(enabledQuoteCategories(other).map((c) => c.key)).toContain("solar");
    expect(enabledQuoteCategories(other).map((c) => c.key)).not.toContain("website");

    const already = justxSoftwareQuoteTaxonomy();
    already.categories = already.categories.map((c) =>
      c.key === "website" ? { ...c, label: "Websites Custom" } : c,
    );
    const kept = ensureGstinQuoteTaxonomy("29AAXFJ3720F1Z1", already);
    expect(kept.categories.find((c) => c.key === "website")?.label).toBe("Websites Custom");
  });
});
