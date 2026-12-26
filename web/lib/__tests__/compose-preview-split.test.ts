/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  COMPOSE_PREVIEW_DEFAULT_PCT,
  COMPOSE_PREVIEW_MAX_PCT,
  COMPOSE_PREVIEW_MIN_PCT,
  clampComposePct,
  composePreviewAvailHeight,
  readStoredComposePct,
  readStoredMinimized,
  readStoredMobileTab,
} from "@/lib/compose-preview-split";

afterEach(() => {
  localStorage.clear();
});

describe("compose preview split", () => {
  it("clamps the composer width so both panes stay usable until minimized", () => {
    expect(clampComposePct(4)).toBe(COMPOSE_PREVIEW_MIN_PCT);
    expect(clampComposePct(96)).toBe(COMPOSE_PREVIEW_MAX_PCT);
    expect(clampComposePct("nope")).toBe(COMPOSE_PREVIEW_DEFAULT_PCT);
    expect(clampComposePct(61.4)).toBe(61);
  });

  it("migrates older BOM split keys into the shared storage namespace", () => {
    localStorage.setItem("ims.bom.split.composePct", "62");
    localStorage.setItem("ims.bom.split.min", "preview");
    localStorage.setItem("ims.bom.split.mobileTab", "preview");

    expect(readStoredComposePct("ims.bom.split", "ims.bom.split.composePct")).toBe(62);
    expect(readStoredMinimized("ims.bom.split", "ims.bom.split.min")).toBe("preview");
    expect(readStoredMobileTab("ims.bom.split", "ims.bom.split.mobileTab")).toBe("preview");
    expect(localStorage.getItem("ims.bom.split.pct")).toBe("62");
    expect(localStorage.getItem("ims.bom.split.min")).toBe("preview");
    expect(localStorage.getItem("ims.bom.split.tab")).toBe("preview");
  });

  it("sizes the split to the remaining viewport above fixed chrome", () => {
    expect(
      composePreviewAvailHeight({
        rootTop: 180,
        viewportHeight: 900,
        obstacleTops: [870],
      }),
    ).toBe(680);
    expect(
      composePreviewAvailHeight({
        rootTop: 40,
        viewportHeight: 200,
      }),
    ).toBe(150);
    expect(
      composePreviewAvailHeight({
        rootTop: 900,
        viewportHeight: 900,
      }),
    ).toBe(280);
  });
});
