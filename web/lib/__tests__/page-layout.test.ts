import { describe, expect, it } from "vitest";
import {
  pageWidthLabel,
  normalizePageLayoutSettings,
  normalizePageWidthPct,
  workspaceContentWidthPct,
} from "@/lib/page-layout";

describe("page layout width", () => {
  it("defaults to the standard column", () => {
    expect(normalizePageLayoutSettings(undefined)).toEqual({ widthPct: 0 });
  });

  it("clamps, rounds and rejects junk", () => {
    expect(normalizePageWidthPct(-5)).toBe(0);
    expect(normalizePageWidthPct(180)).toBe(100);
    expect(normalizePageWidthPct("60")).toBe(60);
    expect(normalizePageWidthPct(33.4)).toBe(33);
    for (const bad of [null, undefined, "", "x", NaN]) expect(normalizePageWidthPct(bad)).toBe(0);
  });

  it("hands IMS / BOS the remaining margin as the slider moves", () => {
    expect(workspaceContentWidthPct(90, 0)).toBe(90);
    expect(workspaceContentWidthPct(90, 50)).toBe(95);
    expect(workspaceContentWidthPct(90, 100)).toBe(100);
    expect(workspaceContentWidthPct(100, 40)).toBe(100);
    expect(workspaceContentWidthPct(Number.NaN, 100)).toBe(100);
    expect(workspaceContentWidthPct(70, "junk")).toBe(70);
  });

  it("labels the slider", () => {
    expect(pageWidthLabel(0)).toBe("Standard");
    expect(pageWidthLabel(100)).toBe("Full width (100%)");
    expect(pageWidthLabel(40)).toBe("40% of the free space");
  });
});
