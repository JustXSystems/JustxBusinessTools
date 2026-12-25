import { describe, expect, it } from "vitest";
import {
  defaultCollectionViewState,
  fieldVisible,
  isCollectionViewId,
  parseCollectionViewState,
  serializeCollectionViewState,
} from "@/lib/collection-view";

describe("collection view prefs", () => {
  it("accepts the Windows layout ids", () => {
    expect(isCollectionViewId("tiles")).toBe(true);
    expect(isCollectionViewId("extra-large")).toBe(false);
  });

  it("round-trips stored view and custom fields", () => {
    const state = {
      view: "custom" as const,
      custom: { fields: ["icon", "price"], density: "compact" as const },
    };
    expect(parseCollectionViewState(serializeCollectionViewState(state))).toEqual(state);
  });

  it("falls back when storage is empty or corrupt", () => {
    expect(parseCollectionViewState(null, "details")).toEqual(defaultCollectionViewState("details"));
    expect(parseCollectionViewState("{nope", "large").view).toBe("large");
    expect(parseCollectionViewState("list").view).toBe("list");
  });

  it("hides custom fields that the person turned off", () => {
    const custom = { fields: ["icon", "price"], density: "comfortable" as const };
    expect(fieldVisible(custom, "blurb", "custom")).toBe(false);
    expect(fieldVisible(custom, "icon", "custom")).toBe(true);
    expect(fieldVisible(custom, "blurb", "medium")).toBe(true);
  });
});
