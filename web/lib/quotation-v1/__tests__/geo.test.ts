import { describe, expect, it } from "vitest";
import {
  COUNTRY_OPTIONS,
  DEFAULT_COUNTRY,
  DEFAULT_STATE,
  PRIORITY_COUNTRIES,
  countryHasStates,
  defaultStateForCountry,
  listCountries,
  normalizeCountryName,
  statesForCountry,
} from "../geo";

describe("quotation-v1 geo", () => {
  it("lists every country with business partners pinned first", () => {
    const countries = listCountries();
    expect(countries.length).toBeGreaterThanOrEqual(240);
    expect(countries[0]?.name).toBe("India");
    expect(countries[1]?.name).toBe("United Arab Emirates");
    for (const name of PRIORITY_COUNTRIES) {
      expect(COUNTRY_OPTIONS.some((c) => c.name === name), name).toBe(true);
    }
    const indiaIdx = countries.findIndex((c) => c.name === "India");
    const albaniaIdx = countries.findIndex((c) => c.name === "Albania");
    expect(indiaIdx).toBe(0);
    expect(albaniaIdx).toBeGreaterThan(PRIORITY_COUNTRIES.length - 1);
  });

  it("maps India and UAE subdivisions", () => {
    const india = statesForCountry("India");
    expect(india).toContain("Karnataka");
    expect(india).toContain("Maharashtra");
    expect(india.length).toBeGreaterThanOrEqual(28);
    expect(countryHasStates("IN")).toBe(true);

    const uae = statesForCountry("AE");
    expect(uae).toContain("Dubai");
    expect(uae.length).toBeGreaterThanOrEqual(7);
  });

  it("defaults state to Karnataka for India and preserves valid current state", () => {
    expect(defaultStateForCountry(DEFAULT_COUNTRY)).toBe(DEFAULT_STATE);
    expect(defaultStateForCountry("India", "Maharashtra")).toBe("Maharashtra");
    expect(defaultStateForCountry("United Arab Emirates", "Karnataka")).toBe("Abu Dhabi");
    expect(normalizeCountryName("in")).toBe("India");
    expect(normalizeCountryName("")).toBe(DEFAULT_COUNTRY);
  });
});
