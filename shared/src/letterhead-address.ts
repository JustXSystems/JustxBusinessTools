/** Format `Karnataka (29)` for letterheads / PDF preview. */
export function formatStateWithCode(
  state?: string | null,
  stateCode?: string | null,
): string {
  const st = String(state ?? "").trim();
  const code = String(stateCode ?? "").trim();
  if (st && code) return `${st} (${code})`;
  return st || code;
}

/**
 * Address line 2 for Live Preview / PDF: line-2 text plus State (code).
 * Example: "Poornapragna Nagara, Uttarahalli, Bengaluru, Karnataka (29)"
 */
export function formatAddressLine2WithState(
  addressLine2?: string | null,
  state?: string | null,
  stateCode?: string | null,
): string {
  const line2 = String(addressLine2 ?? "").trim();
  const statePart = formatStateWithCode(state, stateCode);
  return [line2, statePart].filter(Boolean).join(", ");
}

/** Multi-line letterhead address from Business Profile fields. */
export function formatLetterheadAddress(opts: {
  addressLine1?: string | null;
  addressLine2?: string | null;
  state?: string | null;
  stateCode?: string | null;
  /** Join lines with this separator; default newline for quote sheets. */
  separator?: string;
}): string {
  const line1 = String(opts.addressLine1 ?? "").trim();
  const line2 = formatAddressLine2WithState(opts.addressLine2, opts.state, opts.stateCode);
  return [line1, line2].filter(Boolean).join(opts.separator ?? "\n");
}
