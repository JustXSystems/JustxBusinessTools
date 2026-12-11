import { allCountries, type CountryData } from "country-region-data";

export const DEFAULT_COUNTRY = "India";
export const DEFAULT_STATE = "Karnataka";

/**
 * Trading / ops partners pinned above the full A–Z country list in Compose.
 * Names must match `country-region-data` country names exactly.
 */
export const PRIORITY_COUNTRIES = [
  "India",
  "United Arab Emirates",
  "United States",
  "United Kingdom",
  "Singapore",
  "Saudi Arabia",
  "Qatar",
  "Oman",
  "Bahrain",
  "Kuwait",
  "Australia",
  "Canada",
  "Germany",
  "Netherlands",
  "Malaysia",
  "Sri Lanka",
  "Nepal",
  "Bangladesh",
  "Japan",
  "China",
  "Korea, Republic of",
  "Hong Kong",
  "Thailand",
  "Indonesia",
  "Vietnam",
  "South Africa",
  "Kenya",
  "Nigeria",
  "Brazil",
  "France",
  "Italy",
  "Spain",
  "Switzerland",
] as const;

export type CountryOption = {
  name: string;
  code: string;
};

const byName = new Map<string, CountryData>();
const byCode = new Map<string, CountryData>();
const byNameLower = new Map<string, CountryData>();

for (const row of allCountries) {
  byName.set(row[0], row);
  byCode.set(row[1], row);
  byNameLower.set(row[0].toLowerCase(), row);
}

function resolveCountry(country: string | null | undefined): CountryData | undefined {
  const raw = String(country ?? "").trim();
  if (!raw) return undefined;
  return byName.get(raw) ?? byCode.get(raw.toUpperCase()) ?? byNameLower.get(raw.toLowerCase());
}

/** Full worldwide country list with business partners first, then A–Z. */
export function listCountries(): CountryOption[] {
  return COUNTRY_OPTIONS;
}

const prioritySet = new Set<string>(PRIORITY_COUNTRIES);
const priorityOptions: CountryOption[] = [];
for (const name of PRIORITY_COUNTRIES) {
  const row = byName.get(name);
  if (row) priorityOptions.push({ name: row[0], code: row[1] });
}
const restOptions = allCountries
  .filter((row) => !prioritySet.has(row[0]))
  .map((row) => ({ name: row[0], code: row[1] }))
  .sort((a, b) => a.name.localeCompare(b.name));

/** Cached dropdown options (priority partners first, then A–Z). */
export const COUNTRY_OPTIONS: CountryOption[] = [...priorityOptions, ...restOptions];

/** State / province / emirate names for a country (empty when unknown). */
export function statesForCountry(country: string | null | undefined): string[] {
  const row = resolveCountry(country);
  if (!row) return [];
  return row[2].map((r) => r[0]);
}

/** True when the country has a known subdivision list (use select; else free text). */
export function countryHasStates(country: string | null | undefined): boolean {
  return statesForCountry(country).length > 0;
}

export function isKnownCountry(country: string | null | undefined): boolean {
  return Boolean(resolveCountry(country));
}

/** Prefer Karnataka for India; otherwise keep current if valid, else first subdivision. */
export function defaultStateForCountry(
  country: string | null | undefined,
  currentState?: string | null,
): string {
  const states = statesForCountry(country);
  if (!states.length) return String(currentState ?? "").trim();
  const current = String(currentState ?? "").trim();
  if (current && states.includes(current)) return current;
  const resolved = resolveCountry(country);
  if (resolved?.[0] === DEFAULT_COUNTRY && states.includes(DEFAULT_STATE)) return DEFAULT_STATE;
  return states[0]!;
}

export function normalizeCountryName(country: string | null | undefined): string {
  const row = resolveCountry(country);
  if (row) return row[0];
  const raw = String(country ?? "").trim();
  return raw || DEFAULT_COUNTRY;
}
