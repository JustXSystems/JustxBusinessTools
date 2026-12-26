import { describe, expect, it } from "vitest";
import {
  formatQuoteMonthStamp,
  formatStructuredQuoteNo,
  isImsFyQuoteNo,
  isLegacyV1QuoteNo,
  isStructuredQuoteNo,
  maxStructuredQuoteSeq,
  normalizeQuoteNumbering,
  previewStructuredQuoteNo,
  quoteNoCode3,
  quoteNoDateSeparator,
  quoteNoMatchesFormat,
  quoteNoProductCode,
  quoteNoRevisionSuffix,
  quoteNoTrailingSeq,
  stripQuoteNoRevision,
} from "../quote-numbering";

describe("quote numbering", () => {
  it("defaults missing settings to the current legacy format", () => {
    expect(normalizeQuoteNumbering(null)).toEqual({
      format: "legacy",
      companyCode: "",
      productCode: "QT",
      dateSeparator: "/",
    });
    expect(normalizeQuoteNumbering({ format: "legacy", companyCode: "zig", productCode: "qt" })).toEqual({
      format: "legacy",
      companyCode: "ZIG",
      productCode: "QT",
      dateSeparator: "/",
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

  it("detects whether a saved number already uses the active format", () => {
    expect(stripQuoteNoRevision("ZIG-QT-ABC-UPS-2026/12-0001-R2")).toBe("ZIG-QT-ABC-UPS-2026/12-0001");
    expect(quoteNoRevisionSuffix("ZIG-QT-ABC-UPS-2026/12-0001-R2")).toBe("-R2");
    expect(isLegacyV1QuoteNo("ZIG-UPS/RPR-2026/12-0045")).toBe(true);
    expect(isLegacyV1QuoteNo("ZIG-QT-ABC-UPS/RPR-2026/12-0045")).toBe(true);
    expect(isImsFyQuoteNo("ZIG-QTN-2026/12-0001")).toBe(true);
    expect(isImsFyQuoteNo("ZIG-UPS/RPR-2026/12-0045")).toBe(false);
    expect(quoteNoMatchesFormat("ZIG-UPS/RPR-2026/12-0045", "legacy")).toBe(true);
    expect(quoteNoMatchesFormat("ZIG-UPS/RPR-2026/12-0045", "structured")).toBe(false);
    expect(quoteNoMatchesFormat("ZIG-QT-ABC-UPS-2026/12-0001", "structured")).toBe(true);
    expect(quoteNoMatchesFormat("ZIG-QT-ABC-UPS-2026/12-0001-R2", "structured")).toBe(true);
    expect(quoteNoMatchesFormat("ZIG-QTN-2026/12-0001", "ims_fy")).toBe(true);
    expect(quoteNoMatchesFormat("ZIG-QTN-2026/12-0001", "legacy")).toBe(false);
    expect(quoteNoMatchesFormat("", "structured")).toBe(true);
  });

  it("lets Year/Month use slash, hyphen, or no join", () => {
    expect(formatQuoteMonthStamp("2026-12-26", "/")).toBe("2026/12");
    expect(formatQuoteMonthStamp("2026-12-26", "-")).toBe("2026-12");
    expect(formatQuoteMonthStamp("2026-12-26", "")).toBe("202612");
    expect(
      formatStructuredQuoteNo({
        companyCode: "ZIG",
        productCode: "QT",
        clientCode: "ABC",
        categoryCode: "UPS",
        dateIso: "2026-12-26",
        seq: 1,
        dateSeparator: "-",
      }),
    ).toBe("ZIG-QT-ABC-UPS-2026-12-0001");
    expect(
      previewStructuredQuoteNo({
        settings: { format: "structured", companyCode: "ZIG", productCode: "QT", dateSeparator: "" },
        businessName: "Zigma Technologies",
        client: { code: "ABC" },
        categoryCode: "UPS",
        dateIso: "2026-12-26",
        seq: 1,
      }),
    ).toBe("ZIG-QT-ABC-UPS-202612-0001");
    expect(isStructuredQuoteNo("ZIG-QT-ABC-UPS-2026-12-0001")).toBe(true);
    expect(isStructuredQuoteNo("ZIG-QT-ABC-UPS-202612-0001")).toBe(true);
    expect(isLegacyV1QuoteNo("ZIG-UPS/RPR-2026-12-0045")).toBe(true);
    expect(isLegacyV1QuoteNo("ZIG-UPS/RPR-202612-0045")).toBe(true);
    expect(quoteNoDateSeparator("ZIG-UPS/RPR-2026/12-0045")).toBe("/");
    expect(quoteNoDateSeparator("ZIG-QT-ABC-UPS-2026-12-0001")).toBe("-");
    expect(quoteNoDateSeparator("ZIG-QT-ABC-UPS-202612-0001-R2")).toBe("");
    expect(normalizeQuoteNumbering({ dateSeparator: "" }).dateSeparator).toBe("");
    expect(normalizeQuoteNumbering({ dateSeparator: "-" }).dateSeparator).toBe("-");
    expect(quoteNoMatchesFormat("ZIG-UPS/RPR-2026/12-0045", "legacy", "/")).toBe(true);
    expect(quoteNoMatchesFormat("ZIG-UPS/RPR-2026/12-0045", "legacy", "-")).toBe(false);
    expect(quoteNoMatchesFormat("ZIG-QT-ABC-UPS-202612-0001", "structured", "")).toBe(true);
  });
});
