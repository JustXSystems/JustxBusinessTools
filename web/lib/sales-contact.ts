/**
 * Single source for storefront → sales quote mailto links.
 * Prefer an optional runtime override (`window.__JBT_SALES_EMAIL__`) when present.
 */

export const SALES_QUOTE_EMAIL_DEFAULT = "hello@justxsystems.com";
export const SALES_QUOTE_SUBJECT = "On-Premise quote request";

declare global {
  interface Window {
    __JBT_SALES_EMAIL__?: string;
  }
}

function resolveSalesEmail(): string {
  if (typeof window !== "undefined") {
    const fromWindow = String(window.__JBT_SALES_EMAIL__ ?? "").trim();
    if (fromWindow.includes("@")) return fromWindow;
  }
  return SALES_QUOTE_EMAIL_DEFAULT;
}

/** Stable mailto used by cart dock / checkout when On-Prem needs a custom quote. */
export function salesQuoteMailto(): string {
  const email = resolveSalesEmail();
  return `mailto:${email}?subject=${encodeURIComponent(SALES_QUOTE_SUBJECT)}`;
}

/** Default href for SSR / static markup (no window override). */
export const SALES_QUOTE_MAILTO = `mailto:${SALES_QUOTE_EMAIL_DEFAULT}?subject=${encodeURIComponent(SALES_QUOTE_SUBJECT)}`;
