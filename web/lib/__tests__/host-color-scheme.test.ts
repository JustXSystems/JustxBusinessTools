/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JUSTX_BOS_DARK, JUSTX_BOS_LIGHT } from "@/lib/theme";
import {
  applyCurrentHostColorScheme,
  buildHostColorSchemeInlineScript,
  followHostDefaultColorScheme,
  HOST_COLOR_SCHEME_COOKIE,
  HOST_COLOR_SCHEME_STORAGE_KEY,
  resolveHostColorScheme,
  schemeFromThemeTokens,
  setHostColorScheme,
  setHostDefaultTokens,
  tokensForHostScheme,
} from "@/lib/host-color-scheme";

describe("resolveHostColorScheme", () => {
  it("prefers the stored user choice", () => {
    expect(resolveHostColorScheme({ stored: "dark", defaultScheme: "light" })).toBe("dark");
  });

  it("falls back to Brand & UI / organization default", () => {
    expect(resolveHostColorScheme({ defaultScheme: "dark" })).toBe("dark");
    expect(resolveHostColorScheme({ stored: "purple", defaultScheme: "light" })).toBe("light");
  });

  it("defaults to light — the BOS design-system default", () => {
    expect(resolveHostColorScheme({})).toBe("light");
  });
});

describe("tokensForHostScheme", () => {
  it("keeps Brand tokens when the scheme already matches", () => {
    const custom = { ...JUSTX_BOS_LIGHT, accent: "#112233" };
    expect(tokensForHostScheme(custom, "light").accent).toBe("#112233");
    expect(tokensForHostScheme(custom, "light").bg0).toBe(JUSTX_BOS_LIGHT.bg0);
  });

  it("swaps to BOS dark surfaces while keeping the Brand accent", () => {
    const next = tokensForHostScheme({ ...JUSTX_BOS_LIGHT, accent: "#112233" }, "dark");
    expect(next.scheme).toBe("dark");
    expect(next.bg0).toBe(JUSTX_BOS_DARK.bg0);
    expect(next.accent).toBe("#112233");
  });
});

describe("host color scheme runtime", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    document.documentElement.dataset.scheme = "light";
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.pack = "bos";
    followHostDefaultColorScheme();
    setHostDefaultTokens(JUSTX_BOS_LIGHT);
  });

  afterEach(() => {
    localStorage.clear();
    followHostDefaultColorScheme();
    setHostDefaultTokens(JUSTX_BOS_LIGHT);
  });

  it("paints dark BOS tokens after an explicit switch", () => {
    setHostColorScheme("dark");
    expect(localStorage.getItem(HOST_COLOR_SCHEME_STORAGE_KEY)).toBe("dark");
    expect(document.cookie).toContain(`${HOST_COLOR_SCHEME_STORAGE_KEY}=dark`);
    expect(document.documentElement.dataset.scheme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--bg-0").trim()).toBe(JUSTX_BOS_DARK.bg0);
  });

  it("returns to the Brand default after clearing the override", () => {
    setHostDefaultTokens(JUSTX_BOS_DARK);
    setHostColorScheme("light");
    followHostDefaultColorScheme();
    expect(localStorage.getItem(HOST_COLOR_SCHEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.scheme).toBe("dark");
  });

  it("applies the stored choice on boot", () => {
    localStorage.setItem(HOST_COLOR_SCHEME_STORAGE_KEY, "dark");
    applyCurrentHostColorScheme();
    expect(document.documentElement.dataset.scheme).toBe("dark");
  });
});

describe("schemeFromThemeTokens / boot script", () => {
  it("treats missing tokens as light", () => {
    expect(schemeFromThemeTokens(null)).toBe("light");
    expect(schemeFromThemeTokens(JUSTX_BOS_DARK)).toBe("dark");
  });

  it("emits a before-paint script that reads the BOS storage key", () => {
    const script = buildHostColorSchemeInlineScript();
    expect(script).toContain(HOST_COLOR_SCHEME_STORAGE_KEY);
    expect(script).toContain("dataset.scheme");
    expect(script).toContain("document.cookie");
    expect(HOST_COLOR_SCHEME_COOKIE).toBe(HOST_COLOR_SCHEME_STORAGE_KEY);
  });
});
