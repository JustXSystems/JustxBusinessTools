import { describe, expect, it } from "vitest";
import { libraryCardLabel, resolveLibraryCardState } from "./library-card-state";

describe("library-card-state", () => {
  it("matches Host package library vocabulary", () => {
    expect(resolveLibraryCardState({ entitled: true, packageState: "uninstalled" })).toBe("uninstalled");
    expect(resolveLibraryCardState({ entitled: true, packageState: "available" })).toBe("entitled");
    expect(libraryCardLabel("entitled")).toBe("Entitled");
  });
});
