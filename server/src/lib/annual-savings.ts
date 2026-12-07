/**
 * Derive annual marketing copy from commerce policy `defaultAnnualMonths`
 * (e.g. 10 months billed → ~17% / 2 months free).
 */
export function annualSavingsFromMonths(defaultAnnualMonths = 10): {
  billedMonths: number;
  freeMonths: number;
  savingsPct: number;
  saveLabel: string;
  freeMonthsLabel: string;
} {
  const raw = Number(defaultAnnualMonths);
  const billed = Math.max(1, Math.min(12, Math.round(Number.isFinite(raw) ? raw : 10)));
  const freeMonths = Math.max(0, 12 - billed);
  const savingsPct = Math.round((freeMonths / 12) * 100);
  return {
    billedMonths: billed,
    freeMonths,
    savingsPct,
    saveLabel: savingsPct > 0 ? `Save ${savingsPct}%` : "Annual billing",
    freeMonthsLabel:
      freeMonths <= 0
        ? "Annual coverage"
        : freeMonths === 1
          ? "1 month free"
          : `${freeMonths} months free`,
  };
}
