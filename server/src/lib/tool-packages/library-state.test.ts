import { describe, expect, it } from "vitest";
import { libraryCardLabel, resolveLibraryCardState } from "./library-state.js";

describe("resolveLibraryCardState", () => {
  it("maps entitlement + package row to unified Library vocabulary", () => {
    expect(resolveLibraryCardState({ entitled: false })).toBe("available");
    expect(resolveLibraryCardState({ entitled: false, packageState: "installed" })).toBe("available");
    expect(resolveLibraryCardState({ entitled: true, packageState: "available" })).toBe("entitled");
    expect(resolveLibraryCardState({ entitled: true, packageState: "uninstalled" })).toBe("uninstalled");
    expect(resolveLibraryCardState({ entitled: true, packageState: "disabled" })).toBe("disabled");
    expect(resolveLibraryCardState({ entitled: true, packageState: "installed" })).toBe("installed");
    expect(resolveLibraryCardState({ entitled: true })).toBe("installed");
  });

  it("exposes stable labels", () => {
    expect(libraryCardLabel("entitled")).toBe("Entitled");
    expect(libraryCardLabel("installed")).toBe("Installed");
  });
});
