import { describe, expect, it } from "vitest";
import {
  clientQuoteNoSegment,
  computeTotals,
  DEFAULT_COMPANY,
  hasCommonDiscount,
  mergeCompanyFromBusinessProfile,
  newQuotationDraft,
  numToWordsIndian,
  printedQuoteTotals,
  resolveDocumentDiscountAmount,
  sanitizeSignedNumStr,
} from "@/lib/quotation-v1";

describe("quotation-v1 computeTotals", () => {
  it("does not throw when a legacy quote is missing items or customer", () => {
    const q = newQuotationDraft("solar", "epc");
    const legacy = { ...q, items: undefined, customer: undefined, extraCharge: undefined } as unknown as typeof q;
    const t = computeTotals(legacy, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.grand).toBe(0);
  });

  it("splits CGST/SGST for intra-state and folds extra charge into subtotal", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [
      { id: "1", desc: "A", qty: 2, rate: 1000, gst: 18, discount: 0 },
      { id: "2", desc: "B", qty: 1, rate: 500, gst: 18, discount: 0 },
    ];
    q.extraCharge = { label: "Transport", amount: 100, gst: 18 };
    q.gstOverride = { mode: "auto", cgst: null, sgst: null, igst: null };
    const company = { ...DEFAULT_COMPANY, state: "Karnataka" };
    const t = computeTotals(q, company);
    expect(t.taxable).toBe(2600);
    expect(t.interState).toBe(false);
    expect(t.cgst + t.sgst).toBeCloseTo(450, 5);
    expect(t.exBase).toBe(100);
    expect(t.exGstAmt).toBeCloseTo(18, 5);
    expect(t.subtotal).toBe(2600);
    expect(t.subtotalGst).toBeCloseTo(468, 5);
    expect(t.totalGst).toBeCloseTo(468 + 450, 5);
    expect(t.grand).toBe(Math.round(2600 + 918));
  });

  it("uses manual CGST/SGST of zero so grand is subtotal + line GST", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000.4, gst: 18, discount: 0 }];
    q.extraCharge = { label: "Transport", amount: 100, gst: 0 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.subtotal).toBeCloseTo(1100.4, 5);
    expect(t.taxable).toBeCloseTo(t.subtotal, 5);
    expect(t.totalGst).toBeCloseTo(180.072, 5);
    expect(t.grand).toBe(1280);
    expect(t.subtotal + t.totalGst + t.roundOff).toBeCloseTo(t.grand, 5);
  });

  it("excludes negative line rates from subtotal and taxable, deducts them from grand", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [
      { id: "1", desc: "Credit", qty: 1, rate: -500, gst: 18, discount: 0 },
      { id: "2", desc: "Item", qty: 1, rate: 1500, gst: 18, discount: 0 },
    ];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.gstOverride = { mode: "auto", cgst: null, sgst: null, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.taxable).toBe(1500);
    expect(t.subtotal).toBe(1500);
    expect(t.cgst + t.sgst).toBeCloseTo(270, 5);
    expect(t.oldBuybackLess).toBe(-500);
    expect(t.grand).toBe(Math.round(1500 + 270 + 270 - 500));
    expect(t.subtotal + t.totalGst + t.roundOff - Math.abs(t.oldBuybackLess)).toBeCloseTo(t.grand, 5);
  });

  it("computes Subtotal GST, Total GST and old buyback rows", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [
      { id: "1", desc: "Item", qty: 2, rate: 1000, gst: 18, discount: 0 },
      { id: "2", desc: "Buyback", qty: 1, rate: -500, gst: 18, discount: 0 },
    ];
    q.extraCharge = { label: "Transport", amount: 100, gst: 18 };
    q.gstOverride = { mode: "auto", cgst: null, sgst: null, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.subtotal).toBe(2100);
    expect(t.taxable).toBe(2100);
    expect(t.subtotalGst).toBeCloseTo(360 + 18, 5);
    expect(t.cgst + t.sgst).toBeCloseTo(360, 5);
    expect(t.totalGst).toBeCloseTo(378 + 360, 5);
    expect(t.oldBuybackLess).toBe(-500);
    expect(t.grand).toBe(Math.round(2100 + 738 - 500));
  });

  it("uses IGST for inter-state", () => {
    const q = newQuotationDraft("ups", "sale");
    q.customer.state = "Maharashtra";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.gstOverride = { mode: "auto", cgst: null, sgst: null, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.interState).toBe(true);
    expect(t.igst).toBeCloseTo(180, 5);
    expect(t.cgst).toBe(0);
  });

  it("applies document percent discount before GST and keeps grand identity", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.documentDiscount = { mode: "percent", value: 10 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.documentDiscountAmount).toBeCloseTo(100, 5);
    expect(t.taxable).toBeCloseTo(900, 5);
    expect(t.subtotalGst).toBeCloseTo(162, 5); // 180 * 0.9
    expect(t.taxable + t.totalGst + t.roundOff).toBeCloseTo(t.grand, 5);
  });

  it("applies fixed document discount and respects round-off modes", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000.4, gst: 0, discount: 0 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.documentDiscount = { mode: "fixed", value: 0.4 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    q.roundOffMode = "off";
    const off = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(off.documentDiscountAmount).toBeCloseTo(0.4, 5);
    expect(off.grand).toBeCloseTo(1000, 5);
    expect(Math.abs(off.roundOff)).toBeLessThan(0.001);

    q.roundOffMode = "manual";
    q.roundOffManual = 1;
    const manual = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(manual.roundOff).toBe(1);
    expect(manual.grand).toBeCloseTo(1001, 5);
  });

  it("uses line discount net for sheet subtotal GST", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 10 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.lineDiscountTotal).toBeCloseTo(100, 5);
    expect(t.taxable).toBeCloseTo(900, 5);
    expect(t.subtotalGst).toBeCloseTo(162, 5);
    expect(t.grand).toBe(1062);
    expect(t.subtotal - t.discountTotal + t.totalGst + t.roundOff).toBeCloseTo(t.grand, 5);
  });

  it("ignores line discounts when common discount is positive and keeps grand identity", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 10 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.documentDiscount = { mode: "percent", value: 10 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.lineDiscountTotal).toBe(0);
    expect(t.documentDiscountAmount).toBeCloseTo(100, 5);
    expect(t.taxable).toBeCloseTo(900, 5);
    expect(t.subtotalGst).toBeCloseTo(162, 5);
    expect(t.grand).toBe(1062);
  });

  it("treats any common discount greater than zero as active", () => {
    expect(hasCommonDiscount({ documentDiscount: { mode: "percent", value: 0 } })).toBe(false);
    expect(hasCommonDiscount({ documentDiscount: { mode: "percent", value: "" } })).toBe(false);
    expect(hasCommonDiscount({ documentDiscount: { mode: "percent", value: 0.5 } })).toBe(true);
    expect(hasCommonDiscount({ documentDiscount: { mode: "fixed", value: 1 } })).toBe(true);
  });

  it("caps line discount at 100% and keeps taxable non-negative", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 150 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.lineDiscountTotal).toBeCloseTo(1000, 5);
    expect(t.taxable).toBe(0);
    expect(t.subtotalGst).toBe(0);
    expect(t.grand).toBe(0);
  });

  it("applies 100% document discount and caps a fixed discount above the base", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    q.documentDiscount = { mode: "percent", value: 100 };
    const full = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(full.taxable).toBe(0);
    expect(full.totalGst).toBe(0);
    expect(full.grand).toBe(0);

    q.documentDiscount = { mode: "fixed", value: 5000 };
    const capped = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(capped.documentDiscountAmount).toBe(1000);
    expect(capped.taxable).toBe(0);
    expect(capped.grand).toBe(0);
  });

  it("applies document discount to extra charge and line GST together", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "Transport", amount: 100, gst: 18 };
    q.documentDiscount = { mode: "percent", value: 10 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.subtotal).toBe(1100);
    expect(t.documentDiscountAmount).toBeCloseTo(110, 5);
    expect(t.taxable).toBeCloseTo(990, 5);
    expect(t.subtotalGst).toBeCloseTo(178.2, 5);
    expect(t.grand).toBe(Math.round(990 + 178.2));
  });

  it("uses taxable for manual CGST/SGST after document discount", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.documentDiscount = { mode: "percent", value: 10 };
    q.gstOverride = { mode: "manual", cgst: 9, sgst: 9, igst: null };
    q.showGstColumns = false;
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.taxable).toBeCloseTo(900, 5);
    expect(t.cgst).toBeCloseTo(81, 5);
    expect(t.sgst).toBeCloseTo(81, 5);
    expect(t.totalGst).toBeCloseTo(162, 5);
    expect(t.grand).toBe(1062);
    const printed = printedQuoteTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(printed.totalGst).toBeCloseTo(162, 5);
    expect(printed.grand).toBe(1062);
  });

  it("deducts buyback after discounted taxable plus GST", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [
      { id: "1", desc: "Item", qty: 1, rate: 1000, gst: 18, discount: 0 },
      { id: "2", desc: "Buyback", qty: 1, rate: -200, gst: 18, discount: 0 },
    ];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.documentDiscount = { mode: "fixed", value: 100 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.taxable).toBeCloseTo(900, 5);
    expect(t.subtotalGst).toBeCloseTo(162, 5);
    expect(t.oldBuybackLess).toBe(-200);
    expect(t.grand).toBe(Math.round(900 + 162 - 200));
  });

  it("uses IGST on discounted taxable for inter-state quotes", () => {
    const q = newQuotationDraft("ups", "sale");
    q.customer.state = "Maharashtra";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.documentDiscount = { mode: "percent", value: 10 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: 18 };
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.interState).toBe(true);
    expect(t.taxable).toBeCloseTo(900, 5);
    expect(t.igst).toBeCloseTo(162, 5);
    expect(t.grand).toBe(1062);
  });

  it("drops GST from the printed grand after document discount when GST is hidden", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.documentDiscount = { mode: "percent", value: 10 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    q.showGstColumns = false;
    const t = printedQuoteTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.taxable).toBeCloseTo(900, 5);
    expect(t.totalGst).toBe(0);
    expect(t.grand).toBe(900);
  });

  it("keeps line-discount grand identity with nearest round-off", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000.4, gst: 18, discount: 10 }];
    q.extraCharge = { label: "x", amount: 0, gst: 0 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    q.roundOffMode = "nearest";
    const t = computeTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.taxable).toBeCloseTo(900.36, 5);
    expect(t.subtotalGst).toBeCloseTo(162.0648, 5);
    expect(t.grand).toBe(Math.round(t.taxable + t.totalGst));
    expect(t.taxable + t.totalGst + t.roundOff).toBeCloseTo(t.grand, 5);
  });
});

describe("numToWordsIndian", () => {
  it("uses Indian Rupees format", () => {
    expect(numToWordsIndian(0)).toBe("Indian Rupees Zero Only");
    expect(numToWordsIndian(1500)).toBe("Indian Rupees One Thousand Five Hundred Only");
  });
});

describe("resolveDocumentDiscountAmount", () => {
  it("caps percent and fixed discounts at the base", () => {
    expect(resolveDocumentDiscountAmount({ mode: "percent", value: 10 }, 1000)).toBe(100);
    expect(resolveDocumentDiscountAmount({ mode: "fixed", value: 5000 }, 1000)).toBe(1000);
    expect(resolveDocumentDiscountAmount({ mode: "percent", value: 0 }, 1000)).toBe(0);
  });
});

describe("clientQuoteNoSegment", () => {
  it("prefers code or sanitized name", () => {
    expect(clientQuoteNoSegment("code", { code: "acme-01", name: "Ignored" })).toBe("ACME01");
    expect(clientQuoteNoSegment("name", { name: "Zigma Tech", code: "Z01" })).toBe("ZIGMATEC");
    expect(clientQuoteNoSegment("code", { code: "", name: "" })).toBe("CLIENT");
  });
});

describe("printedQuoteTotals", () => {
  it("keeps GST-inclusive grand when GST is shown on the sheet", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "Transport", amount: 0, gst: 0 };
    q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
    q.showGstColumns = true;
    const company = { ...DEFAULT_COMPANY, state: "Karnataka" };
    expect(printedQuoteTotals(q, company).grand).toBe(computeTotals(q, company).grand);
  });

  it("uses entered CGST/SGST as the only GST in totals and grand", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "Transport", amount: 0, gst: 0 };
    q.gstOverride = { mode: "manual", cgst: 9, sgst: 9, igst: null };
    q.showGstColumns = false;
    const company = { ...DEFAULT_COMPANY, state: "Karnataka" };
    const t = computeTotals(q, company);
    expect(t.cgst).toBeCloseTo(90, 5);
    expect(t.sgst).toBeCloseTo(90, 5);
    expect(t.totalGst).toBeCloseTo(180, 5);
    expect(t.grand).toBe(1180);
    const printed = printedQuoteTotals(q, company);
    expect(printed.cgst).toBeCloseTo(90, 5);
    expect(printed.sgst).toBeCloseTo(90, 5);
    expect(printed.totalGst).toBeCloseTo(180, 5);
    expect(printed.subtotalGst).toBe(0);
    expect(printed.grand).toBe(1180);
  });

  it("drops GST from the printed grand when GST is hidden", () => {
    const q = newQuotationDraft("solar", "epc");
    q.customer.state = "Karnataka";
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 0 }];
    q.extraCharge = { label: "Transport", amount: 100, gst: 18 };
    q.gstOverride = { mode: "auto", cgst: null, sgst: null, igst: null };
    q.showGstColumns = false;
    const t = printedQuoteTotals(q, { ...DEFAULT_COMPANY, state: "Karnataka" });
    expect(t.subtotalGst).toBe(0);
    expect(t.cgst).toBe(0);
    expect(t.sgst).toBe(0);
    expect(t.igst).toBe(0);
    expect(t.totalGst).toBe(0);
    expect(t.exGstAmt).toBe(0);
    expect(t.exTotal).toBe(100);
    expect(t.grand).toBe(Math.round(t.taxable));
  });
});

describe("sanitizeSignedNumStr", () => {
  it("keeps a leading minus while typing and in final values", () => {
    expect(sanitizeSignedNumStr("-")).toBe("-");
    expect(sanitizeSignedNumStr("-12.5")).toBe("-12.5");
    expect(sanitizeSignedNumStr("12-3")).toBe("-123");
  });
});

describe("mergeCompanyFromBusinessProfile", () => {
  it("always applies Business Profile name and logo", () => {
    const merged = mergeCompanyFromBusinessProfile(
      { ...DEFAULT_COMPANY, name: "Old Letterhead", logo: null, phone: "999" },
      {
        businessName: "Acme Solar",
        logo: "/uploads/logo.png",
        logoLarge: "/uploads/wordmark.png",
        letterheadLogoMode: "large",
        phone: "111",
        addressLine1: "12 Main St",
        documentAccentColor: "#224466",
      },
    );
    expect(merged.name).toBe("Acme Solar");
    expect(merged.logo).toBe("/uploads/logo.png");
    expect(merged.logoLarge).toBe("/uploads/wordmark.png");
    expect(merged.letterheadLogoMode).toBe("large");
    expect(merged.phone).toBe("111");
    expect(merged.address).toBe("12 Main St");
    expect(merged.documentAccentColor).toBe("#224466");
    expect(merged.showGstinOnQuotation).toBe(true);
    expect(merged.quoteNumbering?.format).toBe("legacy");
  });

  it("applies Business Profile quotation numbering without changing other letterhead fields", () => {
    const merged = mergeCompanyFromBusinessProfile(
      { ...DEFAULT_COMPANY, name: "Old Letterhead" },
      {
        businessName: "Zigma Technologies",
        quoteNumbering: { format: "structured", companyCode: "ZIG", productCode: "QT", dateSeparator: "/" },
      },
    );
    expect(merged.quoteNumbering).toEqual({
      format: "structured",
      companyCode: "ZIG",
      productCode: "QT",
      dateSeparator: "/",
    });
    expect(merged.name).toBe("Zigma Technologies");
  });

  it("always applies Business Profile phone and email for quotation footer contact", () => {
    const merged = mergeCompanyFromBusinessProfile(
      { ...DEFAULT_COMPANY, phone: "9999999999", email: "old@example.com" },
      {
        businessName: "Acme Solar",
        phone: "8888888888",
        email: "hello@acme.example",
      },
    );
    expect(merged.phone).toBe("8888888888");
    expect(merged.email).toBe("hello@acme.example");
  });

  it("applies Business Profile show/hide GSTIN for quotation preview and PDF", () => {
    const hidden = mergeCompanyFromBusinessProfile(
      { ...DEFAULT_COMPANY, showGstinOnQuotation: true },
      { businessName: "Acme Solar", showGstinOnQuotation: false },
    );
    expect(hidden.showGstinOnQuotation).toBe(false);

    const shown = mergeCompanyFromBusinessProfile(
      { ...DEFAULT_COMPANY, showGstinOnQuotation: false },
      { businessName: "Acme Solar", showGstinOnQuotation: true },
    );
    expect(shown.showGstinOnQuotation).toBe(true);
  });

  it("appends state and pincode onto address line 2 for letterhead", () => {
    const merged = mergeCompanyFromBusinessProfile(
      { ...DEFAULT_COMPANY, address: "Stale letterhead address" },
      {
        businessName: "JustX",
        addressLine1: "Flat 102, 51 Cross",
        addressLine2: "Uttarahalli, Bengaluru",
        state: "Karnataka",
        pincode: "560061",
      },
    );
    expect(merged.address).toBe("Flat 102, 51 Cross\nUttarahalli, Bengaluru, Karnataka - 560061");
    expect(merged.state).toBe("Karnataka");
  });
});
