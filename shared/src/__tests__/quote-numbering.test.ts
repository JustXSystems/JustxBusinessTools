import { describe, expect, it } from "vitest";
import {
  formatStructuredQuoteNo,
  isStructuredQuoteNo,
  maxStructuredQuoteSeq,
  normalizeQuoteNumbering,
  previewStructuredQuoteNo,
  quoteNoCode3,
  quoteNoProductCode,
  quoteNoTrailingSeq,
} from "../quote-numbering";

describe("quote numbering", () => {
  it("defaults missing settings to the current legacy format", () => {
    expect(normalizeQuoteNumbering(null)).toEqual({
      format: "legacy",
      companyCode: "",
      productCode: "QT",
    });
    expect(normalizeQuoteNumbering({ format: "legacy", companyCode: "zig", productCode: "qt" })).toEqual({
      format: "legacy",
      companyCode: "ZIG",
      productCode: "QT",
    });
  });

  it("formats the structured company-product-client-category number", () => {
    expect(
      formatStructuredQuoteNo({
        companyCode: "ZIG",
        productCode: "QT",
        clientCode: "ABC",
        categoryCode: "UPS",
        dateIso: "2026-12-26",
        seq: 1,
      }),
    ).toBe("ZIG-QT-ABC-UPS-2026/12-0001");
    expect(isStructuredQuoteNo("ZIG-QT-ABC-UPS-2026/12-0001")).toBe(true);
    expect(isStructuredQuoteNo("ZIG-QT-ABC-UPS-2026/12-0001-R2")).toBe(true);
    expect(isStructuredQuoteNo("ZIG-UPS/RPR-2026/12-0045")).toBe(false);
    expect(quoteNoTrailingSeq("ZIG-UPS/RPR-2026/12-0045")).toBe(45);
    expect(quoteNoTrailingSeq("ZIG-QT-ABC-UPS-2026/12-0001-R2")).toBe(1);
    expect(
      maxStructuredQuoteSeq([
        "ZIG-UPS/RPR-2026/12-0045",
        "ZIG-QT-ABC-UPS-2026/12-0003",
        "ZIG-QT-XYZ-SOL-2026/12-0007-R2",
      ]),
    ).toBe(7);
  });

  it("keeps 2- or 3-character product codes and 3-character client/category codes", () => {
    expect(quoteNoProductCode("inv")).toBe("INV");
    expect(quoteNoProductCode("Q")).toBe("QT");
    expect(quoteNoCode3("Acme Corp", "CLI")).toBe("ACM");
    expect(
      previewStructuredQuoteNo({
        settings: { format: "structured", companyCode: "", productCode: "SO" },
        businessName: "Zigma Technologies",
        client: { name: "Ravi" },
        categoryCode: "SOL",
        dateIso: "2026-12-01",
        seq: 45,
      }),
    ).toBe("ZIG-SO-RAV-SOL-2026/12-0045");
  });
});
