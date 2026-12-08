import { describe, expect, it } from "vitest";
import { einvoiceQrPayload, isEinvoiceQrImageDataUrl } from "../einvoice-qr";

describe("einvoiceQrPayload", () => {
  it("returns null for empty", () => {
    expect(einvoiceQrPayload(null)).toBeNull();
    expect(einvoiceQrPayload("")).toBeNull();
  });

  it("passes through live SignedQRCode JWT strings", () => {
    const jwt = "eyJhbGciOiJSUzI1NiJ9.payload.sig";
    expect(einvoiceQrPayload(jwt)).toBe(jwt);
  });

  it("decodes sandbox data:application/json;base64 payloads to JSON text", () => {
    const body = JSON.stringify({ Irn: "abc", DocNo: "INV/1" });
    const stored = `data:application/json;base64,${Buffer.from(body).toString("base64")}`;
    expect(einvoiceQrPayload(stored)).toBe(body);
  });

  it("keeps image data URLs for direct img render", () => {
    const img = "data:image/png;base64,AAAA";
    expect(einvoiceQrPayload(img)).toBe(img);
    expect(isEinvoiceQrImageDataUrl(img)).toBe(true);
    expect(isEinvoiceQrImageDataUrl("eyJ")).toBe(false);
  });
});
