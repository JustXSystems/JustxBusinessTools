import { describe, expect, it } from "vitest";
import { homeWidthLabel, normalizeHomeLayoutSettings, normalizeHomeWidthPct } from "@/lib/home-layout";

describe("home layout width", () => {
  it("defaults to the standard column", () => {
    expect(normalizeHomeLayoutSettings(undefined)).toEqual({ widthPct: 0 });
  });

  it("clamps, rounds and rejects junk", () => {
    expect(normalizeHomeWidthPct(-5)).toBe(0);
    expect(normalizeHomeWidthPct(180)).toBe(100);
    expect(normalizeHomeWidthPct("60")).toBe(60);
    expect(normalizeHomeWidthPct(33.4)).toBe(33);
    for (const bad of [null, undefined, "", "x", NaN]) expect(normalizeHomeWidthPct(bad)).toBe(0);
  });

  it("labels the slider", () => {
    expect(homeWidthLabel(0)).toBe("Standard");
    expect(homeWidthLabel(100)).toBe("Full width (100%)");
    expect(homeWidthLabel(40)).toBe("40% of the free space");
  });
});
