import { describe, expect, it } from "vitest";
import {
  countEnabledHeroFields,
  DEFAULT_HOME_HERO_CARD_SETTINGS,
  formatRoleLabel,
  hasVisibleHeroCard,
  HOME_HERO_CARD_FIELD_META,
  HOME_HERO_CARD_FIELDS,
  normalizeHomeHeroCardSettings,
  userInitials,
} from "../home-hero-card";

describe("home-hero-card", () => {
  it("normalizes missing or partial settings safely", () => {
    expect(normalizeHomeHeroCardSettings(null)).toEqual(DEFAULT_HOME_HERO_CARD_SETTINGS);
    const partial = normalizeHomeHeroCardSettings({
      visible: true,
      fields: { gstin: false, phone: false },
    });
    expect(partial.fields.gstin).toBe(false);
    expect(partial.fields.phone).toBe(false);
    expect(partial.fields.name).toBe(true);
    expect(countEnabledHeroFields(partial)).toBe(HOME_HERO_CARD_FIELDS.length - 2);
  });

  it("hides the card when master switch is off or zero fields are enabled", () => {
    expect(hasVisibleHeroCard(DEFAULT_HOME_HERO_CARD_SETTINGS)).toBe(true);
    expect(hasVisibleHeroCard({ ...DEFAULT_HOME_HERO_CARD_SETTINGS, visible: false })).toBe(false);
    const allOff = Object.fromEntries(HOME_HERO_CARD_FIELDS.map((k) => [k, false])) as typeof DEFAULT_HOME_HERO_CARD_SETTINGS.fields;
    expect(hasVisibleHeroCard({ visible: true, fields: allOff })).toBe(false);
  });

  it("has metadata for every configurable field", () => {
    expect(HOME_HERO_CARD_FIELD_META.map((m) => m.id)).toEqual([...HOME_HERO_CARD_FIELDS]);
  });

  it("formats role labels and user initials cleanly", () => {
    expect(formatRoleLabel("owner")).toBe("Owner");
    expect(formatRoleLabel("staff", { isPlatformAdmin: true })).toBe("Platform Admin");
    expect(formatRoleLabel("staff", { isPlatformAdmin: true, actAsRole: "admin" })).toBe("Acting as Admin");
    expect(userInitials("Santhosh HS", "a@b.com")).toBe("SH");
    expect(userInitials(null, "hello@acme.in")).toBe("HE");
  });
});
