import { describe, expect, it } from "vitest";
import { isBosTheme, resolveBosSkin, resolveInitialBosTheme } from "./theme";

describe("resolveInitialBosTheme", () => {
  it("prefers the stored user choice", () => {
    expect(resolveInitialBosTheme({ stored: "dark", hostPack: "bos", hostScheme: "light" })).toBe("dark");
  });

  it("follows the host scheme (soft BOS is always the pack)", () => {
    expect(resolveInitialBosTheme({ hostPack: "bos", hostScheme: "dark" })).toBe("dark");
    expect(resolveInitialBosTheme({ hostPack: "ims", hostScheme: "dark" })).toBe("dark");
    expect(resolveInitialBosTheme({ hostPack: "classic", hostScheme: "dark" })).toBe("dark");
  });

  it("ignores garbage values and defaults to light", () => {
    expect(resolveInitialBosTheme({ stored: "purple", hostScheme: "neon" })).toBe("light");
    expect(resolveInitialBosTheme({})).toBe("light");
  });

  it("uses the caller fallback only when nothing else is set", () => {
    expect(resolveInitialBosTheme({ fallback: "dark" })).toBe("dark");
    expect(resolveInitialBosTheme({ hostScheme: "light", fallback: "dark" })).toBe("light");
  });

  it("guards theme values", () => {
    expect(isBosTheme("light")).toBe(true);
    expect(isBosTheme("Dark")).toBe(false);
    expect(isBosTheme(null)).toBe(false);
  });
});

describe("resolveBosSkin", () => {
  it("always returns soft BOS — the only shipping skin", () => {
    expect(resolveBosSkin({ explicit: "ims", hostPack: "bos" })).toBe("bos");
    expect(resolveBosSkin({ explicit: "bos", hostPack: "ims" })).toBe("bos");
    expect(resolveBosSkin({ hostPack: "ims" })).toBe("bos");
    expect(resolveBosSkin({ hostPack: "bos" })).toBe("bos");
    expect(resolveBosSkin({ hostPack: null })).toBe("bos");
    expect(resolveBosSkin({})).toBe("bos");
  });
});
