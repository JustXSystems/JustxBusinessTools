import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOME_HERO_CARD_SETTINGS,
  HOME_HERO_CARD_FIELDS,
  normalizeHomeHeroCardSettings,
} from "./home-hero-card.js";

describe("normalizeHomeHeroCardSettings", () => {
  it("returns defaults for null, undefined, or invalid input", () => {
    expect(normalizeHomeHeroCardSettings(null)).toEqual(DEFAULT_HOME_HERO_CARD_SETTINGS);
    expect(normalizeHomeHeroCardSettings(undefined)).toEqual(DEFAULT_HOME_HERO_CARD_SETTINGS);
    expect(normalizeHomeHeroCardSettings("{not json")).toEqual(DEFAULT_HOME_HERO_CARD_SETTINGS);
    expect(normalizeHomeHeroCardSettings(["bad"])).toEqual(DEFAULT_HOME_HERO_CARD_SETTINGS);
  });

  it("parses JSON strings and merges partial field flags with defaults", () => {
    const res = normalizeHomeHeroCardSettings(
      JSON.stringify({
        visible: false,
        fields: { phone: false, gstin: false, unknownField: true },
      }),
    );
    expect(res.visible).toBe(false);
    expect(res.fields.phone).toBe(false);
    expect(res.fields.gstin).toBe(false);
    expect(res.fields.name).toBe(true);
    expect(Object.keys(res.fields).sort()).toEqual([...HOME_HERO_CARD_FIELDS].sort());
  });

  it("ignores non-boolean field values", () => {
    const res = normalizeHomeHeroCardSettings({
      visible: "no",
      fields: { email: "false", role: 0, plan: false },
    });
    expect(res.visible).toBe(true);
    expect(res.fields.email).toBe(true);
    expect(res.fields.role).toBe(true);
    expect(res.fields.plan).toBe(false);
  });
});
