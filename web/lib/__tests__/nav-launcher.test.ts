import { describe, expect, it } from "vitest";
import { companyMonogram, normalizeNavLauncherSettings, normalizeNavLauncherStyle } from "@/lib/nav-launcher";

describe("nav launcher", () => {
  it("normalizes the style and defaults to the ring", () => {
    expect(normalizeNavLauncherStyle("Logo")).toBe("logo");
    expect(normalizeNavLauncherStyle("square")).toBe("square");
    expect(normalizeNavLauncherStyle("triangle")).toBe("ring");
    expect(normalizeNavLauncherSettings(undefined)).toEqual({ style: "ring" });
  });

  it("builds a company monogram", () => {
    expect(companyMonogram("Zigma Technologies")).toBe("ZT");
    expect(companyMonogram("justxsystems")).toBe("JU");
    expect(companyMonogram("  A & B Traders ")).toBe("AB");
    expect(companyMonogram("")).toBe("•");
  });
});
