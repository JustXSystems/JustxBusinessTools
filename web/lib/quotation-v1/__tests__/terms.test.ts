import { describe, expect, it } from "vitest";
import {
  BASE_TERMS,
  buildTerms,
  DEFAULT_GST_NOTE,
  ENGAGEMENTS,
  getMissingRequiredFields,
  gstNoteOf,
  isOtherEngagement,
  newQuotationDraft,
  normalizeQuotation,
  quoteTermsForOptions,
  showDiscountColumnsOf,
  showGstColumnsOf,
  showGstNoteOf,
  showGstTotalsOf,
  typeLabel,
  withDocumentDiscount,
  withGstOverride,
} from "@/lib/quotation-v1";

describe("buildTerms with Business Profile terms per For", () => {
  it("uses the profile terms for the selected For", () => {
    expect(buildTerms("ups", "amc", { amc: "1. Custom AMC" })).toBe("1. Custom AMC");
    expect(buildTerms("ups", "sale", { sale: "1. Custom sale" })).toBe("1. Custom sale");
  });

  it("falls back to the built-in terms when the For has none", () => {
    expect(buildTerms("solar", "amc", { amc: "   " })).toBe(BASE_TERMS.amc);
    expect(buildTerms("solar", "amc", null)).toBe(BASE_TERMS.amc);
    expect(buildTerms("ups", "sale", { amc: "1. Custom AMC" })).toBe(buildTerms("ups", "sale"));
  });

  it("fills {WARRANTY} in profile terms", () => {
    expect(buildTerms("ups", "amc", { amc: "Warranty: {WARRANTY}" })).toContain("UPS system carries");
  });

  it("seeds a new draft with the profile terms for its For", () => {
    const q = newQuotationDraft("solar", "epc", "", { epc: "EPC terms" });
    expect(q.notes).toBe("EPC terms");
  });
});

describe("gstNote", () => {
  it("seeds drafts with the default GST note", () => {
    expect(newQuotationDraft().gstNote).toBe(DEFAULT_GST_NOTE);
  });

  it("keeps the default for legacy quotes without gstNote", () => {
    const q = newQuotationDraft();
    delete q.gstNote;
    expect(gstNoteOf(q)).toBe(DEFAULT_GST_NOTE);
    expect(normalizeQuotation(q).gstNote).toBe(DEFAULT_GST_NOTE);
  });

  it("fills missing items, extraCharge, notes and customer on legacy saved quotes", () => {
    const q = newQuotationDraft();
    const legacy = {
      ...q,
      items: undefined,
      extraCharge: undefined,
      notes: undefined,
      customer: undefined,
      gstOverride: undefined,
    } as unknown as typeof q;
    const full = normalizeQuotation(legacy);
    expect(full.items).toEqual([]);
    expect(full.extraCharge.amount).toBe(0);
    expect(full.notes).toBe("");
    expect(full.customer.name).toBe("");
    expect(full.gstOverride.mode).toBe("auto");
  });

  it("keeps stored quotation numbers when opening legacy or structured saved quotes", () => {
    const legacy = { ...newQuotationDraft(), quoteNo: "ZIG-UPS/RPR-2026/12-0045" };
    const structured = { ...newQuotationDraft(), quoteNo: "ZIG-QT-CLI-UPS-2026/12-0001" };
    expect(normalizeQuotation(legacy).quoteNo).toBe("ZIG-UPS/RPR-2026/12-0045");
    expect(normalizeQuotation(structured).quoteNo).toBe("ZIG-QT-CLI-UPS-2026/12-0001");
  });

  it("allows clearing the note so the sheet can hide it", () => {
    expect(gstNoteOf({ gstNote: "" })).toBe("");
  });
});

describe("showGstNote", () => {
  it("seeds drafts with the GST / tax note visible", () => {
    expect(newQuotationDraft().showGstNote).toBe(true);
    expect(showGstNoteOf(newQuotationDraft())).toBe(true);
  });

  it("keeps the note visible for legacy quotes without the field", () => {
    const q = newQuotationDraft();
    delete q.showGstNote;
    expect(showGstNoteOf(q)).toBe(true);
    expect(normalizeQuotation(q).showGstNote).toBe(true);
  });

  it("honours an explicit hide without clearing the stored note", () => {
    const q = newQuotationDraft();
    q.showGstNote = false;
    expect(showGstNoteOf(q)).toBe(false);
    expect(normalizeQuotation(q).showGstNote).toBe(false);
    expect(normalizeQuotation(q).gstNote).toBe(DEFAULT_GST_NOTE);
  });
});

describe("showGstColumns", () => {
  it("seeds drafts with GST columns visible", () => {
    expect(newQuotationDraft().showGstColumns).toBe(true);
    expect(showGstColumnsOf(newQuotationDraft())).toBe(true);
  });

  it("keeps columns visible for legacy quotes without the field", () => {
    const q = newQuotationDraft();
    delete q.showGstColumns;
    expect(showGstColumnsOf(q)).toBe(true);
    expect(normalizeQuotation(q).showGstColumns).toBe(true);
  });

  it("honours an explicit hide", () => {
    expect(showGstColumnsOf({ showGstColumns: false })).toBe(false);
  });

  it("hides line GST columns and keeps totals when CGST or SGST is entered", () => {
    const q = newQuotationDraft();
    const entered = withGstOverride(q, { mode: "manual", cgst: 9, sgst: 0, igst: null });
    expect(entered.showGstColumns).toBe(false);
    expect(showGstColumnsOf(entered)).toBe(false);
    expect(showGstTotalsOf(entered)).toBe(true);
    const cleared = withGstOverride(entered, { mode: "manual", cgst: 0, sgst: 0, igst: null });
    expect(cleared.showGstColumns).toBe(true);
    expect(showGstColumnsOf(cleared)).toBe(true);
  });
});

describe("showDiscountColumns", () => {
  it("seeds drafts with Discount visible", () => {
    expect(newQuotationDraft().showDiscountColumns).toBe(true);
    expect(showDiscountColumnsOf(newQuotationDraft())).toBe(true);
  });

  it("keeps Discount visible for legacy quotes without the field", () => {
    const q = newQuotationDraft();
    delete q.showDiscountColumns;
    expect(showDiscountColumnsOf(q)).toBe(true);
    expect(normalizeQuotation(q).showDiscountColumns).toBe(true);
  });

  it("honours an explicit hide", () => {
    expect(showDiscountColumnsOf({ showDiscountColumns: false })).toBe(false);
  });

  it("locks Discount off and zeros line discounts while common discount is positive", () => {
    const q = newQuotationDraft();
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 10 }];
    const entered = withDocumentDiscount(q, { value: 10 });
    expect(entered.showDiscountColumns).toBe(false);
    expect(showDiscountColumnsOf(entered)).toBe(false);
    expect(entered.items[0]?.discount).toBe(0);
    const cleared = withDocumentDiscount(entered, { value: 0 });
    expect(cleared.showDiscountColumns).toBe(true);
    expect(showDiscountColumnsOf(cleared)).toBe(true);
    expect(cleared.documentDiscount?.value).toBe(0);
  });

  it("normalizes saved mixed discounts by dropping line discounts when common discount is on", () => {
    const q = newQuotationDraft();
    q.items = [{ id: "1", desc: "A", qty: 1, rate: 1000, gst: 18, discount: 15 }];
    q.documentDiscount = { mode: "percent", value: 5 };
    q.showDiscountColumns = true;
    const n = normalizeQuotation(q);
    expect(n.showDiscountColumns).toBe(false);
    expect(n.items[0]?.discount).toBe(0);
  });
});

describe("quoteTermsForOptions", () => {
  it("lists every For once with its composer labels and categories", () => {
    const options = quoteTermsForOptions();
    expect(options.map((o) => o.key).sort()).toEqual(Object.keys(ENGAGEMENTS).sort());
    expect(options.find((o) => o.key === "amc")).toMatchObject({
      label: "Annual Maintenance -AMC",
      categories: "Solar, UPS",
    });
    expect(options.find((o) => o.key === "setup")?.categories).toBe("UPS, Inverter");
  });
});

describe("Other For free-text details", () => {
  it("detects misc / other engagement keys", () => {
    expect(isOtherEngagement("misc")).toBe(true);
    expect(isOtherEngagement("other")).toBe(true);
    expect(isOtherEngagement("sale")).toBe(false);
    expect(isOtherEngagement("custom", "Other scope")).toBe(true);
  });

  it("uses engagementCustomLabel in the type line", () => {
    expect(
      typeLabel({
        category: "other",
        engagement: "misc",
        categoryCustomLabel: "Website Development",
        engagementCustomLabel: "Landing page redesign",
      }),
    ).toBe("Website Development — Landing page redesign");
  });

  it("prefers frozen typeDisplayLabel over category keys", () => {
    expect(
      typeLabel({
        category: "justxsystems_busines",
        engagement: "sale",
        typeDisplayLabel: "Justxsystems Business Tool — Sales",
      }),
    ).toBe("Justxsystems Business Tool — Sales");
  });

  it("requires Other details before save", () => {
    const q = newQuotationDraft("other", "misc", "Alex");
    q.customer.name = "Customer";
    q.customer.phone = "9999999999";
    expect(getMissingRequiredFields(q)).toContain('"For" details (Other)');
    q.engagementCustomLabel = "Custom scope";
    expect(getMissingRequiredFields(q)).not.toContain('"For" details (Other)');
  });

  it("backfills engagementCustomLabel on older docs", () => {
    const q = newQuotationDraft();
    delete (q as { engagementCustomLabel?: string }).engagementCustomLabel;
    expect(normalizeQuotation(q).engagementCustomLabel).toBe("");
  });
});
