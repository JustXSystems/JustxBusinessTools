import { describe, expect, it } from "vitest";
import { normalizeNavLauncherSettings, normalizeNavLauncherStyle } from "./nav-launcher.js";

describe("nav launcher style", () => {
  it("accepts the three styles, case-insensitively", () => {
    expect(normalizeNavLauncherStyle("ring")).toBe("ring");
    expect(normalizeNavLauncherStyle("SQUARE")).toBe("square");
    expect(normalizeNavLauncherStyle(" logo ")).toBe("logo");
  });

  it("falls back to the glowing ring", () => {
    for (const bad of [undefined, null, "", "hexagon", 3, {}]) expect(normalizeNavLauncherStyle(bad)).toBe("ring");
    expect(normalizeNavLauncherSettings(null)).toEqual({ style: "ring" });
  });
});
