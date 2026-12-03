import { describe, expect, it } from "vitest";
import { DEFAULT_HOME_WIDTH_PCT, normalizeHomeLayoutSettings, normalizeHomeWidthPct } from "./home-layout.js";

describe("home layout width", () => {
  it("defaults to the standard column", () => {
    expect(DEFAULT_HOME_WIDTH_PCT).toBe(0);
    expect(normalizeHomeLayoutSettings(null)).toEqual({ widthPct: 0 });
    expect(normalizeHomeLayoutSettings({})).toEqual({ widthPct: 0 });
  });

  it("clamps to 0..100 and rounds", () => {
    expect(normalizeHomeWidthPct(-20)).toBe(0);
    expect(normalizeHomeWidthPct(250)).toBe(100);
    expect(normalizeHomeWidthPct(42.6)).toBe(43);
    expect(normalizeHomeWidthPct("75")).toBe(75);
  });

  it("falls back to the default for junk", () => {
    for (const bad of [undefined, null, "", "abc", NaN, {}]) expect(normalizeHomeWidthPct(bad)).toBe(0);
  });
});
