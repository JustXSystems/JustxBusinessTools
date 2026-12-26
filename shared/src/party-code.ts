/** Canonical client / party code stored on the Party / Customer master. */
export const PARTY_CODE_MAX = 24;

/** Uppercase A–Z, 0–9, `_` and `-`, max 24. Blank input returns empty string. */
export function normalizePartyCode(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, PARTY_CODE_MAX);
}

export function partyCodeOrNull(raw: unknown): string | null {
  const code = normalizePartyCode(raw);
  return code || null;
}
