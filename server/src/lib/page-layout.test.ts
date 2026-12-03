import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE_WIDTH_PCT, normalizePageLayoutSettings, normalizePageWidthPct } from "./page-layout.js";

describe("home layout width", () => {
  it("defaults to the standard column", () => {
    expect(DEFAULT_PAGE_WIDTH_PCT).toBe(0);
    expect(normalizePageLayoutSettings(null)).toEqual({ widthPct: 0 });
    expect(normalizePageLayoutSettings({})).toEqual({ widthPct: 0 });
  });

  it("clamps to 0..100 and rounds", () => {
    expect(normalizePageWidthPct(-20)).toBe(0);
    expect(normalizePageWidthPct(250)).toBe(100);
    expect(normalizePageWidthPct(42.6)).toBe(43);
    expect(normalizePageWidthPct("75")).toBe(75);
  });

  it("falls back to the default for junk", () => {
    for (const bad of [undefined, null, "", "abc", NaN, {}]) expect(normalizePageWidthPct(bad)).toBe(0);
  });
});
