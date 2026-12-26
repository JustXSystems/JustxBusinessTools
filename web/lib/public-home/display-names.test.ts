import { describe, expect, it } from "vitest";
import { overlayPublicHomeToolName } from "./display-names";

describe("overlayPublicHomeToolName", () => {
  it("uses the SKU product name when the card is linked to a tool", () => {
    expect(
      overlayPublicHomeToolName("quotationv1", "Quotation Generator", {
        quotationv1: "Quotation Creator",
      }),
    ).toBe("Quotation Creator");
  });

  it("keeps the editorial fallback when no SKU name is configured", () => {
    expect(overlayPublicHomeToolName("quotationv1", "Quotation Generator", {})).toBe(
      "Quotation Generator",
    );
    expect(overlayPublicHomeToolName("", "Custom card", { quotationv1: "Quotation Creator" })).toBe(
      "Custom card",
    );
  });
});
