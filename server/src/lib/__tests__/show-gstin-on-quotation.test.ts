import { describe, expect, it } from "vitest";
import { normalizeShowGstinOnQuotation } from "../show-gstin-on-quotation.js";

describe("normalizeShowGstinOnQuotation", () => {
  it("defaults to showing GSTIN for missing or true-like values", () => {
    expect(normalizeShowGstinOnQuotation(undefined)).toBe(true);
    expect(normalizeShowGstinOnQuotation(null)).toBe(true);
    expect(normalizeShowGstinOnQuotation(true)).toBe(true);
    expect(normalizeShowGstinOnQuotation(1)).toBe(true);
    expect(normalizeShowGstinOnQuotation("1")).toBe(true);
  });

  it("hides GSTIN for explicit off values", () => {
    expect(normalizeShowGstinOnQuotation(false)).toBe(false);
    expect(normalizeShowGstinOnQuotation(0)).toBe(false);
    expect(normalizeShowGstinOnQuotation("0")).toBe(false);
    expect(normalizeShowGstinOnQuotation("false")).toBe(false);
  });
});
