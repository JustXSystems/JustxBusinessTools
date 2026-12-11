/** Which asset to prefer on document Live Preview / PDF letterheads. */
export type LetterheadLogoMode = "mark" | "large";

export const DEFAULT_LETTERHEAD_LOGO_MODE: LetterheadLogoMode = "large";

export function normalizeLetterheadLogoMode(raw: unknown): LetterheadLogoMode {
  return String(raw ?? "").trim().toLowerCase() === "mark" ? "mark" : "large";
}

export type LetterheadLogoInput = {
  logo?: string | null;
  logoLarge?: string | null;
  letterheadLogoMode?: LetterheadLogoMode | string | null;
};

export type ResolvedLetterheadLogo = {
  imageUrl: string | null;
  showName: boolean;
  isWordmark: boolean;
  mode: LetterheadLogoMode;
};

/**
 * Resolve letterhead image + whether to print the business-name text.
 * Mode `large` prefers the wordmark when present; `mark` always uses the icon logo.
 */
export function resolveLetterheadLogo(input: LetterheadLogoInput): ResolvedLetterheadLogo {
  const mode = normalizeLetterheadLogoMode(input.letterheadLogoMode);
  const mark = String(input.logo ?? "").trim() || null;
  const large = String(input.logoLarge ?? "").trim() || null;

  if (mode === "large" && large) {
    return { imageUrl: large, showName: false, isWordmark: true, mode };
  }
  return {
    imageUrl: mark,
    showName: true,
    isWordmark: false,
    mode,
  };
}
