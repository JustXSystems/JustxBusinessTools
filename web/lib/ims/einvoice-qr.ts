/**
 * Normalize stored `signed_qr` into the string that should be encoded in the
 * printed e-Invoice QR (IRP SignedQRCode JWT, or sandbox JSON payload).
 *
 * Returns null when there is nothing printable. Image data-URLs are returned as-is
 * so the UI can `<img>` them without re-encoding.
 */
export function einvoiceQrPayload(signedQr: string | null | undefined): string | null {
  const raw = String(signedQr ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("data:image/")) return raw;
  if (raw.startsWith("data:application/json;base64,")) {
    try {
      const b64 = raw.slice("data:application/json;base64,".length);
      if (typeof atob === "function") {
        return decodeURIComponent(
          Array.prototype.map
            .call(atob(b64), (c: string) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
            .join(""),
        );
      }
      // Node / Vitest
      return Buffer.from(b64, "base64").toString("utf8");
    } catch {
      return raw;
    }
  }
  return raw;
}

export function isEinvoiceQrImageDataUrl(payload: string | null | undefined): boolean {
  return Boolean(payload && String(payload).startsWith("data:image/"));
}
