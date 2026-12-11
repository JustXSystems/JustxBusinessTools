import { describe, expect, it } from "vitest";
import {
  DEFAULT_LETTERHEAD_LOGO_MODE,
  normalizeLetterheadLogoMode,
  resolveLetterheadLogo,
} from "./letterhead-logo";

describe("normalizeLetterheadLogoMode", () => {
  it("defaults to large", () => {
    expect(normalizeLetterheadLogoMode(undefined)).toBe(DEFAULT_LETTERHEAD_LOGO_MODE);
    expect(normalizeLetterheadLogoMode(null)).toBe("large");
    expect(normalizeLetterheadLogoMode("")).toBe("large");
    expect(normalizeLetterheadLogoMode("LARGE")).toBe("large");
  });

  it("accepts mark", () => {
    expect(normalizeLetterheadLogoMode("mark")).toBe("mark");
    expect(normalizeLetterheadLogoMode("MARK")).toBe("mark");
  });
});

describe("resolveLetterheadLogo", () => {
  it("uses wordmark when mode is large and large logo exists", () => {
    const r = resolveLetterheadLogo({
      logo: "/mark.png",
      logoLarge: "/wordmark.png",
      letterheadLogoMode: "large",
    });
    expect(r).toEqual({
      imageUrl: "/wordmark.png",
      showName: false,
      isWordmark: true,
      mode: "large",
    });
  });

  it("falls back to mark when mode is large but large logo is missing", () => {
    const r = resolveLetterheadLogo({
      logo: "/mark.png",
      logoLarge: null,
      letterheadLogoMode: "large",
    });
    expect(r).toEqual({
      imageUrl: "/mark.png",
      showName: true,
      isWordmark: false,
      mode: "large",
    });
  });

  it("forces mark when mode is mark even if large exists", () => {
    const r = resolveLetterheadLogo({
      logo: "/mark.png",
      logoLarge: "/wordmark.png",
      letterheadLogoMode: "mark",
    });
    expect(r).toEqual({
      imageUrl: "/mark.png",
      showName: true,
      isWordmark: false,
      mode: "mark",
    });
  });

  it("handles neither logo", () => {
    const r = resolveLetterheadLogo({ letterheadLogoMode: "large" });
    expect(r.imageUrl).toBeNull();
    expect(r.showName).toBe(true);
    expect(r.isWordmark).toBe(false);
  });
});
