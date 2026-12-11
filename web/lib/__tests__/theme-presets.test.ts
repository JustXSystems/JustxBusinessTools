import { describe, expect, it } from "vitest";
import {
  findThemePresetTokens,
  normalizeThemePreset,
  parseSavedThemeId,
  savedThemePresetKey,
  THEME_PRESETS,
} from "../theme-presets";

describe("theme presets", () => {
  it("treats empty/default as organization inherit", () => {
    expect(normalizeThemePreset(null)).toBeNull();
    expect(normalizeThemePreset("")).toBeNull();
    expect(normalizeThemePreset("default")).toBeNull();
    expect(normalizeThemePreset("__org_default__")).toBeNull();
    expect(normalizeThemePreset("Justxsystems BOS (Light)")).toBe("Justxsystems BOS (Light)");
  });

  it("ships only soft BOS light and dark", () => {
    expect(THEME_PRESETS.map((p) => p.name)).toEqual([
      "Justxsystems BOS (Light)",
      "Justxsystems BOS (Dark)",
    ]);
    const light = findThemePresetTokens("Justxsystems BOS (Light)");
    const dark = findThemePresetTokens("Justxsystems BOS (Dark)");
    expect(light).toMatchObject({ scheme: "light", pack: "bos", accent: "#5B8DEF" });
    expect(dark).toMatchObject({ scheme: "dark", pack: "bos", accent: "#6E9BFF" });
  });

  it("maps retired Electric / IMS / palette presets onto soft BOS", () => {
    expect(findThemePresetTokens("Justxsystems Electric")?.pack).toBe("bos");
    expect(findThemePresetTokens("Justxsystems Electric")?.scheme).toBe("dark");
    expect(findThemePresetTokens("Justxsystems Light")?.scheme).toBe("light");
    expect(findThemePresetTokens("Justxsystems IMS (Light)")?.pack).toBe("bos");
    expect(findThemePresetTokens("Justxsystems IMS (Dark)")?.scheme).toBe("dark");
    expect(findThemePresetTokens("Midnight Cyan")?.scheme).toBe("dark");
  });

  it("resolves legacy JustX* / Justx* preset aliases", () => {
    expect(findThemePresetTokens("JustXSystems Electric")?.pack).toBe("bos");
    expect(findThemePresetTokens("JustX BOS (Light)")?.pack).toBe("bos");
    expect(findThemePresetTokens("Justx BOS (Light)")?.pack).toBe("bos");
    expect(findThemePresetTokens("Justx IMS (Dark)")?.scheme).toBe("dark");
  });

  it("matches the server preset list name-for-name and token-for-token", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const src = readFileSync(path.resolve(__dirname, "../../../server/src/lib/theme-presets.ts"), "utf8");
    for (const preset of THEME_PRESETS) {
      expect(src, preset.name).toContain(`name: "${preset.name}"`);
      if (preset.tokens.pack) expect(src, `${preset.name} accent`).toContain(`accent: "${preset.tokens.accent}"`);
    }
  });

  it("parses saved org theme keys", () => {
    expect(parseSavedThemeId("saved:42")).toBe(42);
    expect(parseSavedThemeId("Justxsystems BOS (Light)")).toBeNull();
    expect(savedThemePresetKey(7)).toBe("saved:7");
  });
});
