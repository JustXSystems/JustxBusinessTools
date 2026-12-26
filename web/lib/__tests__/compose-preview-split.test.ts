import { describe, expect, it } from "vitest";
import {
  COMPOSE_PREVIEW_DEFAULT_PCT,
  COMPOSE_PREVIEW_MAX_PCT,
  COMPOSE_PREVIEW_MIN_PCT,
  clampComposePct,
} from "@/lib/compose-preview-split";

describe("compose preview split", () => {
  it("clamps the composer width so both panes stay usable until minimized", () => {
    expect(clampComposePct(4)).toBe(COMPOSE_PREVIEW_MIN_PCT);
    expect(clampComposePct(96)).toBe(COMPOSE_PREVIEW_MAX_PCT);
    expect(clampComposePct("nope")).toBe(COMPOSE_PREVIEW_DEFAULT_PCT);
    expect(clampComposePct(61.4)).toBe(61);
  });
});
