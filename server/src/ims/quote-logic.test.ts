import { describe, expect, it } from "vitest";
import { JUSTX_SOFTWARE_CATEGORIES } from "@jbt/shared";
import {
  assertMilestoneNotBilled,
  billedMilestoneSeqsFromJson,
  computeQuoteTotals,
  DEFAULT_IMS_QUOTE_SETTINGS,
  enabledQuoteCategories,
  ensureGstinQuoteTaxonomy,
  formatV1QuoteNo,
  justxSoftwareQuoteTaxonomy,
  milestoneBySeq,
  normalizeBillingMilestones,
  normalizeImsQuoteSettings,
  parseQuoteTrailingSeq,
  quoteEngMeta,
  amountMilestoneProgressPct,
  remainingProgressCap,
  scaleQtysByProgressPct,
} from "./quote-logic.js";

describe("IMS quote-logic (V1 parity)", () => {
  it("seeds JustX software Category/For catalog for GSTIN 29AAXFJ3720F1Z1", () => {
    const tax = ensureGstinQuoteTaxonomy("29AAXFJ3720F1Z1", null);
    expect(enabledQuoteCategories(tax)).toHaveLength(JUSTX_SOFTWARE_CATEGORIES.length);
    expect(enabledQuoteCategories(tax).map((c) => c.key)).toContain("digital_marketing");
    expect(justxSoftwareQuoteTaxonomy().engagements.filter((e) => e.enabled).map((e) => e.key)).toContain(
      "subscription",
    );
  });

  it("computes intra-state CGST + SGST and extra charge identically to Quotation V1", () => {
    const t = computeQuoteTotals({
      items: [
        { desc: "5kW Solar Kit", qty: 1, rate: 100000, gst: 18, discount: 10 },
        { desc: "Installation", qty: 1, rate: 10000, gst: 18, discount: 0 },
      ],
      extraCharge: { label: "Transport", amount: 5000, gst: 18 },
      gstOverride: { mode: "auto", cgst: null, sgst: null, igst: null },
      customerState: "Karnataka",
      companyState: "Karnataka",
    });

    expect(t.interState).toBe(false);
    expect(t.subtotal).toBe(115000);
    expect(t.discountTotal).toBe(10000);
    expect(t.taxable).toBe(105000);
    expect(t.exBase).toBe(5000);
    expect(t.exGstAmt).toBe(900);
    expect(t.cgst).toBe(9000);
    expect(t.sgst).toBe(9000);
    expect(t.igst).toBe(0);
    expect(t.grand).toBe(Math.round(t.taxable + t.totalGst));
  });

  it("ignores line discounts when common discount is positive and keeps taxable/grand identity", () => {
    const t = computeQuoteTotals({
      items: [{ desc: "UPS", qty: 1, rate: 1000, gst: 18, discount: 10 }],
      extraCharge: { label: "x", amount: 0, gst: 0 },
      gstOverride: { mode: "manual", cgst: 0, sgst: 0, igst: null },
      documentDiscount: { mode: "percent", value: 10 },
      customerState: "Karnataka",
      companyState: "Karnataka",
    });
    expect(t.lineDiscountTotal).toBe(0);
    expect(t.documentDiscountAmount).toBe(100);
    expect(t.taxable).toBe(900);
    expect(t.subtotalGst).toBe(162);
    expect(t.grand).toBe(1062);
  });

  it("applies line discount to taxable and grand", () => {
    const t = computeQuoteTotals({
      items: [{ desc: "UPS", qty: 1, rate: 1000, gst: 18, discount: 10 }],
      extraCharge: { label: "x", amount: 0, gst: 0 },
      gstOverride: { mode: "manual", cgst: 0, sgst: 0, igst: null },
      customerState: "Karnataka",
      companyState: "Karnataka",
    });
    expect(t.lineDiscountTotal).toBe(100);
    expect(t.taxable).toBe(900);
    expect(t.grand).toBe(1062);
  });

  it("applies document discount before manual CGST/SGST", () => {
    const t = computeQuoteTotals({
      items: [{ desc: "UPS", qty: 1, rate: 1000, gst: 18, discount: 0 }],
      extraCharge: { label: "x", amount: 0, gst: 0 },
      gstOverride: { mode: "manual", cgst: 9, sgst: 9, igst: null },
      documentDiscount: { mode: "percent", value: 10 },
      customerState: "Karnataka",
      companyState: "Karnataka",
    });
    expect(t.taxable).toBe(900);
    expect(t.cgst).toBe(81);
    expect(t.sgst).toBe(81);
    expect(t.totalGst).toBe(162);
    expect(t.grand).toBe(1062);
  });

  it("handles inter-state IGST and negative buyback lines without taxing buyback", () => {
    const t = computeQuoteTotals({
      items: [
        { desc: "Inverter 5kVA", qty: 2, rate: 25000, gst: 18 },
        { desc: "Old Battery Buyback", qty: 1, rate: -8000, gst: 18 },
      ],
      customerState: "Maharashtra",
      companyState: "Karnataka",
    });

    expect(t.interState).toBe(true);
    expect(t.subtotal).toBe(50000);
    expect(t.oldBuybackLess).toBe(-8000);
    expect(t.igst).toBe(9000);
    expect(t.cgst).toBe(0);
    expect(t.sgst).toBe(0);
    expect(t.grand).toBe(Math.round(50000 + t.totalGst - 8000));
  });

  it("supports manual GST override", () => {
    const t = computeQuoteTotals({
      items: [{ desc: "Battery", qty: 1, rate: 10000, gst: 28 }],
      gstOverride: { mode: "manual", cgst: 9, sgst: 9, igst: null },
      customerState: "Karnataka",
      companyState: "Karnataka",
    });

    expect(t.isManual).toBe(true);
    expect(t.cgstRate).toBe(9);
    expect(t.sgstRate).toBe(9);
    expect(t.cgst).toBe(900);
    expect(t.sgst).toBe(900);
    expect(t.totalGst).toBe(1800);
    expect(t.grand).toBe(11800);
  });

  it("formats V1 category/engagement quote numbers and parses trailing sequence", () => {
    const no = formatV1QuoteNo({
      prefix: "zign",
      category: "solar",
      engagement: "epc",
      dateIso: "2026-11-27",
      seq: 42,
    });
    expect(no).toBe("ZIGN-SOL/INST-2026/11-0042");
    expect(
      formatV1QuoteNo({
        prefix: "zign",
        category: "solar",
        engagement: "epc",
        dateIso: "2026-11-27",
        seq: 42,
        dateSeparator: "-",
      }),
    ).toBe("ZIGN-SOL/INST-2026-11-0042");
    expect(
      formatV1QuoteNo({
        prefix: "zign",
        category: "solar",
        engagement: "epc",
        dateIso: "2026-11-27",
        seq: 42,
        dateSeparator: "",
      }),
    ).toBe("ZIGN-SOL/INST-202611-0042");
    expect(parseQuoteTrailingSeq(no)).toBe(42);
    expect(parseQuoteTrailingSeq(`${no}-R2`)).toBe(42);
    expect(parseQuoteTrailingSeq("ZIG-QT-CLI-UPS-2026/12-0007")).toBe(7);
    expect(parseQuoteTrailingSeq("ZIG-QT-CLI-UPS-2026/12-0007-R3")).toBe(7);
    expect(quoteEngMeta("ups", "sale").code).toBe("SEL");
    expect(
      formatV1QuoteNo({
        prefix: "",
        category: "solar",
        engagement: "epc",
        dateIso: "2026-11-27",
        seq: 1,
      }),
    ).toBe("QT-SOL/INST-2026/11-0001");
    expect(
      formatV1QuoteNo({
        prefix: "JUS-QT",
        category: "solar",
        engagement: "epc",
        dateIso: "2026-11-27",
        seq: 7,
      }),
    ).toBe("JUS-QT-SOL/INST-2026/11-0007");
    expect(
      formatV1QuoteNo({
        prefix: "QT",
        category: "solar",
        engagement: "epc",
        dateIso: "2026-11-27",
        seq: 1,
        clientSegment: "Acme-01",
      }),
    ).toBe("QT-ACME01-SOL/INST-2026/11-0001");
  });

  it("normalizes IMS quote settings safely", () => {
    const s = normalizeImsQuoteSettings({
      quotePrefix: "qt-01!",
      numberingMode: "ims_fy",
      defaultValidityDays: 30,
      defaultShowGstColumns: false,
      defaultShowGstNote: false,
      defaultShowDiscountColumns: false,
      termsByEngagement: { epc: "Custom EPC terms", bogus: "ignore" },
      taxonomy: {
        categories: [{ key: "solar", label: "PV", code: "SOL", enabled: true }],
        byCategory: { solar: ["amc"] },
      },
    });
    expect(s.quotePrefix).toBe("QT01");
    expect(s.numberingMode).toBe("ims_fy");
    expect(s.defaultValidityDays).toBe(30);
    expect(s.defaultShowGstColumns).toBe(false);
    expect(s.defaultShowGstNote).toBe(false);
    expect(s.defaultShowDiscountColumns).toBe(false);
    expect(s.termsByEngagement).toEqual({ epc: "Custom EPC terms" });
    expect(s.taxonomy.categories.find((c) => c.key === "solar")?.label).toBe("PV");
    expect(s.taxonomy.byCategory.solar).toEqual(["amc"]);
    const blank = normalizeImsQuoteSettings(null);
    expect(blank.taxonomy.categories).toHaveLength(5);
    expect(blank.numberingMode).toBe(DEFAULT_IMS_QUOTE_SETTINGS.numberingMode);
    expect(blank.defaultShowGstNote).toBe(true);
    expect(blank.defaultShowDiscountColumns).toBe(true);
  });
});

describe("billing milestones", () => {
  it("normalizes pct milestones and rejects over 100%", () => {
    expect(
      normalizeBillingMilestones([
        { label: "Advance", pct: 30 },
        { label: "Delivery", pct: 40 },
        { label: "Retention", pct: 30 },
      ]),
    ).toEqual([
      { seq: 1, label: "Advance", pct: 30, amount: null },
      { seq: 2, label: "Delivery", pct: 40, amount: null },
      { seq: 3, label: "Retention", pct: 30, amount: null },
    ]);
    expect(() => normalizeBillingMilestones([{ pct: 60 }, { pct: 50 }])).toThrow(/100%/);
  });

  it("accepts amount-only milestones", () => {
    expect(normalizeBillingMilestones([{ label: "Mob", amount: 50000 }])).toEqual([
      { seq: 1, label: "Mob", pct: null, amount: 50000 },
    ]);
  });

  it("computes remaining progress cap", () => {
    const ms = normalizeBillingMilestones([{ pct: 40 }, { pct: 60 }]);
    expect(remainingProgressCap(0, ms)).toBe(100);
    expect(remainingProgressCap(40, ms)).toBe(60);
    expect(remainingProgressCap(100, ms)).toBe(0);
  });

  it("attributes amount milestones into progress % of order total", () => {
    expect(amountMilestoneProgressPct(25000, 100000, 100)).toBe(25);
    expect(amountMilestoneProgressPct(25000, 100000, 10)).toBe(10); // capped by remaining
    expect(amountMilestoneProgressPct(0, 100000, 100)).toBe(0);
    expect(amountMilestoneProgressPct(5000, 0, 100)).toBe(0);
  });

  it("scales qtys by progress pct", () => {
    expect(scaleQtysByProgressPct([{ qty: 10 }, { qty: 4 }], 25)).toEqual([{ qty: 2.5 }, { qty: 1 }]);
    expect(scaleQtysByProgressPct([{ qty: 10 }], 0)).toEqual([]);
  });

  it("finds milestone by seq", () => {
    const ms = normalizeBillingMilestones([
      { label: "A", pct: 50 },
      { label: "B", pct: 50 },
    ]);
    expect(milestoneBySeq(ms, 2)?.label).toBe("B");
    expect(milestoneBySeq(ms, 9)).toBeNull();
  });

  it("parses billed seqs and rejects re-bill", () => {
    expect(billedMilestoneSeqsFromJson([1, "2", 2])).toEqual([1, 2]);
    expect(() => assertMilestoneNotBilled([1, 3], 3)).toThrow(/already billed/);
    expect(() => assertMilestoneNotBilled([1], 2)).not.toThrow();
  });
});
