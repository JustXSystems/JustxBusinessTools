import { describe, expect, it } from "vitest";
import { clampSchemeSwitchPos, defaultSchemeSwitchPos } from "@/lib/scheme-switch-pos";

describe("scheme switch position", () => {
  it("keeps the chip inside the viewport", () => {
    expect(clampSchemeSwitchPos(-20, 900, { width: 80, height: 36 }, { width: 400, height: 700 })).toEqual({
      x: 8,
      y: 656,
    });
  });

  it("defaults to the bottom-right corner", () => {
    expect(defaultSchemeSwitchPos({ width: 72, height: 36 }, { width: 1280, height: 800 })).toEqual({
      x: 1196,
      y: 752,
    });
  });
});
