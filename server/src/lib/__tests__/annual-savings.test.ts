import { describe, expect, it } from "vitest";
import { annualSavingsFromMonths } from "../annual-savings.js";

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

  it("maps 11 billed months to ~8% / 1 month free", () => {
    expect(annualSavingsFromMonths(11).savingsPct).toBe(8);
    expect(annualSavingsFromMonths(11).freeMonthsLabel).toBe("1 month free");
  });
});
