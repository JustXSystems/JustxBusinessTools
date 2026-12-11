/**
 * Address line 2 for Live Preview / PDF: line-2 text plus State and pincode.
 * Example: "Poornapragna Nagara, Uttarahalli, Bengaluru, Karnataka - 560061"
 */
export function formatAddressLine2WithState(
  addressLine2?: string | null,
  state?: string | null,
  pincode?: string | null,
): string {
  const line2 = String(addressLine2 ?? "").trim();
  const st = String(state ?? "").trim();
  const pin = String(pincode ?? "").trim();
  const withState = [line2, st].filter(Boolean).join(", ");
  if (pin) return withState ? `${withState} - ${pin}` : pin;
  return withState;
}

/** Multi-line letterhead address from Business Profile fields. */
export function formatLetterheadAddress(opts: {
  addressLine1?: string | null;
  addressLine2?: string | null;
  state?: string | null;
  pincode?: string | null;
  /** Join lines with this separator; default newline for quote sheets. */
  separator?: string;
}): string {
  const line1 = String(opts.addressLine1 ?? "").trim();
  const line2 = formatAddressLine2WithState(opts.addressLine2, opts.state, opts.pincode);
  return [line1, line2].filter(Boolean).join(opts.separator ?? "\n");
}
