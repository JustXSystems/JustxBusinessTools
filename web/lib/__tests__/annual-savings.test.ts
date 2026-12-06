import { describe, expect, it } from "vitest";
import { annualSavingsFromMonths } from "@/lib/annual-savings";

describe("annualSavingsFromMonths", () => {
  it("maps 10 billed months to ~17% / 2 months free", () => {
    expect(annualSavingsFromMonths(10)).toEqual({
      billedMonths: 10,
      freeMonths: 2,
      savingsPct: 17,
      saveLabel: "Save 17%",
      freeMonthsLabel: "2 months free",
    });
  });

  it("clamps invalid values", () => {
    expect(annualSavingsFromMonths(0).billedMonths).toBe(1);
    expect(annualSavingsFromMonths(99).billedMonths).toBe(12);
    expect(annualSavingsFromMonths(12).freeMonths).toBe(0);
  });
});
