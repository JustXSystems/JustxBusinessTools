/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { applyThemeTokens, JUSTX_BOS_DARK, JUSTX_BOS_LIGHT, JUSTX_ELECTRIC } from "@/lib/theme";

describe("applyThemeTokens", () => {
  beforeEach(() => {
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-scheme");
    document.documentElement.removeAttribute("data-pack");
    document.documentElement.removeAttribute("data-theme");
    document.body.removeAttribute("style");
  });

  afterEach(() => {
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-scheme");
    document.documentElement.removeAttribute("data-pack");
    document.documentElement.removeAttribute("data-theme");
    document.body.removeAttribute("style");
  });

  it("applies soft BOS light color, radius, font, pack, and surface aliases", () => {
    applyThemeTokens(JUSTX_BOS_LIGHT);
    const root = document.documentElement;
    expect(root.dataset.scheme).toBe("light");
    expect(root.dataset.pack).toBe("bos");
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--accent").trim()).toBe(JUSTX_BOS_LIGHT.accent);
    expect(root.style.getPropertyValue("--bg-0").trim()).toBe(JUSTX_BOS_LIGHT.bg0);
    expect(root.style.getPropertyValue("--radius").trim()).toBe(JUSTX_BOS_LIGHT.radius);
    expect(root.style.getPropertyValue("--font-sans").trim()).toBe(JUSTX_BOS_LIGHT.font);
    expect(root.style.getPropertyValue("--panel").trim()).toBe(JUSTX_BOS_LIGHT.bg1);
    expect(root.style.getPropertyValue("--panel-elevated").trim()).toBe(JUSTX_BOS_LIGHT.bg2);
    expect(root.style.getPropertyValue("--glass-1").trim()).toBe("#FFFFFF");
    expect(root.style.getPropertyValue("--text-hi").trim()).toBe("#1B1F27");
    expect(root.style.getPropertyValue("--on-accent").trim()).toBe("#FFFFFF");
    expect(root.style.colorScheme).toBe("light");
  });

  it("forces pack=bos even for legacy electric tokens", () => {
    applyThemeTokens(JUSTX_ELECTRIC);
    expect(document.documentElement.dataset.pack).toBe("bos");
    expect(document.documentElement.dataset.scheme).toBe("dark");
  });

  it("applies soft BOS dark surfaces when scheme is dark", () => {
    applyThemeTokens(JUSTX_BOS_DARK);
    const root = document.documentElement;
    expect(root.dataset.scheme).toBe("dark");
    expect(root.dataset.pack).toBe("bos");
    expect(root.style.getPropertyValue("--bg-0").trim()).toBe(JUSTX_BOS_DARK.bg0);
    expect(root.style.getPropertyValue("--glass-1").trim()).toBe("#2C2C2E");
    expect(root.style.getPropertyValue("--text-hi").trim()).toBe("#F2F2F7");
  });

  it("falls back to soft BOS light when tokens are null", () => {
    applyThemeTokens(null);
    expect(document.documentElement.dataset.pack).toBe("bos");
    expect(document.documentElement.dataset.scheme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--accent").trim()).toBe(JUSTX_BOS_LIGHT.accent);
  });
});
