/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_OVERFLOW_PREVIEW_MODE,
  OVERFLOW_PREVIEW_STORAGE_KEY,
  normalizeOverflowPreviewMode,
  readOverflowPreviewMode,
  writeOverflowPreviewMode,
} from "@/lib/field-overflow-preview-settings";

afterEach(() => {
  localStorage.clear();
});

describe("overflow preview settings", () => {
  it("defaults to hover so typing is not covered by a preview card", () => {
    expect(normalizeOverflowPreviewMode(undefined)).toBe(DEFAULT_OVERFLOW_PREVIEW_MODE);
    expect(normalizeOverflowPreviewMode("nope")).toBe("hover");
    expect(readOverflowPreviewMode()).toBe("hover");
  });

  it("persists Off and While editing from Profile", () => {
    writeOverflowPreviewMode("off");
    expect(localStorage.getItem(OVERFLOW_PREVIEW_STORAGE_KEY)).toBe("off");
    expect(readOverflowPreviewMode()).toBe("off");
    writeOverflowPreviewMode("edit");
    expect(readOverflowPreviewMode()).toBe("edit");
  });
});
