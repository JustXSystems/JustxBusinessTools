import { describe, expect, it } from "vitest";
import {
  addDaysISO,
  advanceRecurringDate,
  agingBucket,
  apPriority,
  arPriority,
  billDisplayStatus,
  canMovePo,
  computeTotals,
  daysBetween,
  DEFAULT_PERMISSIONS,
  stockQtyOf,
  exciseApplies,
  expectedCash,
  fiscalYearLabel,
  docSeriesCode,
  formatDocNo,
  haversineKm,
  hsnSummary,
  invoiceBalance,
  invoiceDisplayStatus,
  isISODate,
  isIntraState,
  movementEffect,
  normalizePermissions,
  normalizeReminders,
  normalizeTaxonomy,
  periodRange,
  permissionsFor,
  poNeedsApproval,
  poReceiptStatus,
  threeWayMatch,
  reminderRuleFor,
  renderTemplate,
  reorderQty,
  round2,
  stockStatus,
  travelKm,
  withShippingTotals,
} from "./logic.js";

describe("dates", () => {
  it("validates real calendar dates", () => {
    expect(isISODate("2026-02-28")).toBe(true);
    expect(isISODate("2026-02-30")).toBe(false);
    expect(isISODate("26-02-01")).toBe(false);
  });

  it("adds days and measures gaps across months", () => {
    expect(addDaysISO("2026-01-31", 1)).toBe("2026-02-01");
    expect(daysBetween("2026-03-01", "2026-02-27")).toBe(-2);
  });

  it("labels fiscal years from April", () => {
    expect(fiscalYearLabel("2026-03-31")).toBe("25-26");
    expect(fiscalYearLabel("2026-04-01")).toBe("26-27");
    expect(fiscalYearLabel("2026-06-01", 1)).toBe("2026");
  });

  it("formats document numbers like Quotation V1", () => {
    expect(formatDocNo("Zigma Technologies", "BOM", "2026-11-12", 7)).toBe("ZIG-BOM-2026/11-0007");
    expect(formatDocNo("po", "INV", "2026-03-01", 12)).toBe("PO-INV-2026/03-0012");
    expect(formatDocNo("", "po", "2026-11-12", 1)).toBe("JBT-PO-2026/11-0001");
    expect(formatDocNo("MUM01", "INV", "2026-03-01", 3)).toBe("MUM01-INV-2026/03-0003");
    expect(formatDocNo("DEL", "SI", "2026-12-07", 1)).toBe("DEL-SI-2026/12-0001");
    expect(docSeriesCode({ seriesCode: "BOM", businessName: "Acme" })).toBe("BOM");
    expect(docSeriesCode({ seriesCode: null, businessName: "Acme" })).toBe("Acme");
  });

  it("resolves period presets", () => {
    expect(periodRange("today", "2026-10-12")).toEqual({ from: "2026-10-12", to: "2026-10-12" });
    expect(periodRange("7d", "2026-10-12")).toEqual({ from: "2026-10-06", to: "2026-10-12" });
    expect(periodRange("mtd", "2026-10-12")).toEqual({ from: "2026-10-01", to: "2026-10-12" });
    expect(periodRange("lastmonth", "2026-10-12")).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(periodRange("qtd", "2026-11-05")).toEqual({ from: "2026-10-01", to: "2026-11-05" });
    expect(periodRange("fytd", "2026-02-10")).toEqual({ from: "2025-04-01", to: "2026-02-10" });
    expect(periodRange("custom", "2026-10-12", 4, { from: "2026-10-05", to: "2026-10-01" })).toEqual({ from: "2026-09-13", to: "2026-10-12" });
  });
});

describe("GST totals", () => {
  const lines = [
    { name: "LED panel", qty: 10, rate: 450, gstRate: 18 },
    { name: "Cable", qty: 2.5, rate: 120, discountPct: 10, gstRate: 18 },
    { name: "Installation", qty: 1, rate: 1000, gstRate: 0 },
  ];

  it("splits intra-state tax into CGST + SGST", () => {
    const t = computeTotals(lines, true);
    expect(t.subtotal).toBe(5800);
    expect(t.discountTotal).toBe(30);
    expect(t.taxable).toBe(5770);
    expect(t.taxTotal).toBe(858.6);
    expect(t.cgst + t.sgst).toBe(858.6);
    expect(t.igst).toBe(0);
    expect(t.grandTotal).toBe(6628.6);
  });

  it("charges IGST inter-state and rounds to the rupee when asked", () => {
    const t = computeTotals(lines, false, true);
    expect(t.igst).toBe(858.6);
    expect(t.cgst).toBe(0);
    expect(t.grandTotal).toBe(6629);
    expect(t.roundOff).toBe(0.4);
  });

  it("clamps bad input", () => {
    const t = computeTotals([{ name: "", qty: -3, rate: 10, discountPct: 150, gstRate: 500 }], true);
    expect(t.lines[0]).toMatchObject({ name: "Item", qty: 0, discountPct: 100, gstRate: 100, amount: 0 });
  });

  it("compares states case-insensitively and treats unknown as intra-state", () => {
    expect(isIntraState("Karnataka", "karnataka ")).toBe(true);
    expect(isIntraState("Karnataka", "Kerala")).toBe(false);
    expect(isIntraState(null, "Kerala")).toBe(true);
  });

  it("rolls up HSN by code and rate", () => {
    const t = computeTotals(
      [
        { name: "A", hsn: "9405", qty: 2, rate: 100, gstRate: 18 },
        { name: "B", hsn: "9405", qty: 1, rate: 50, gstRate: 18 },
        { name: "C", hsn: "8544", qty: 1, rate: 10, gstRate: 12 },
      ],
      true,
    );
    expect(hsnSummary(t.lines)).toEqual([
      { hsn: "8544", unit: "", gstRate: 12, qty: 1, taxable: 10, tax: 1.2 },
      { hsn: "9405", unit: "", gstRate: 18, qty: 3, taxable: 250, tax: 45 },
    ]);
  });

  it("keeps free qty off the taxable base", () => {
    const t = computeTotals([{ name: "Panel", qty: 10, freeQty: 2, rate: 100, gstRate: 18 }], true);
    expect(t.lines[0]).toMatchObject({ qty: 10, freeQty: 2, taxable: 1000, tax: 180 });
    expect(t.taxable).toBe(1000);
    expect(stockQtyOf(t.lines[0]!)).toBe(12);
  });

  it("keeps godown on the line without changing totals", () => {
    const t = computeTotals([{ name: "Cable", qty: 1, rate: 50, gstRate: 18, godown: "Main store" }], true);
    expect(t.lines[0]).toMatchObject({ godown: "Main store", taxable: 50 });
  });
});

describe("stock rules", () => {
  it("derives stock status", () => {
    expect(stockStatus(0, 5)).toBe("OUT_OF_STOCK");
    expect(stockStatus(5, 5)).toBe("LOW");
    expect(stockStatus(50, 5, 40)).toBe("OVERSTOCK");
    expect(stockStatus(20, 5, 40)).toBe("GOOD");
  });

  it("suggests reorder quantities", () => {
    expect(reorderQty({ current: 2, min: 5, max: 20 })).toBe(18);
    expect(reorderQty({ current: 2, min: 5 })).toBe(8);
    expect(reorderQty({ current: 2, min: 5, reorderQty: 24 })).toBe(24);
  });

  it("moves units between saleable and quarantine buckets", () => {
    expect(movementEffect("IN", 4)).toEqual({ saleable: 4, damaged: 0 });
    expect(movementEffect("OUT", 4)).toEqual({ saleable: -4, damaged: 0 });
    expect(movementEffect("DAMAGE", 2)).toEqual({ saleable: -2, damaged: 2 });
    expect(movementEffect("WRITE_OFF", 2)).toEqual({ saleable: 0, damaged: -2 });
    expect(movementEffect("RETURN_IN", 1, { damaged: true })).toEqual({ saleable: 0, damaged: 1 });
    expect(movementEffect("RETURN_OUT", 1, { damaged: true })).toEqual({ saleable: 0, damaged: -1 });
    expect(movementEffect("ADJUSTMENT", -3)).toEqual({ saleable: -3, damaged: 0 });
  });
});

describe("receivables & payables", () => {
  it("buckets aging and prioritises collections", () => {
    expect(agingBucket(0)).toBe("0-15");
    expect(agingBucket(16)).toBe("16-30");
    expect(agingBucket(61)).toBe("61-90");
    expect(agingBucket(400)).toBe("90+");
    expect(agingBucket(20, [10, 20, 40, 80])).toBe("11-20");
    expect(arPriority(95)).toBe("CRITICAL");
    expect(arPriority(61)).toBe("HIGH");
    expect(arPriority(31)).toBe("MEDIUM");
    expect(arPriority(3)).toBe("LOW");
    expect(arPriority(45, { critical: 60, high: 40, medium: 20 })).toBe("HIGH");
  });

  it("applies vendor credit to bill balance", async () => {
    const { billBalance, billDisplayStatus } = await import("./logic.js");
    expect(billBalance({ status: "approved", grandTotal: 1000, amountPaid: 200, creditApplied: 300 })).toBe(500);
    expect(billBalance({ status: "cancelled", grandTotal: 1000, amountPaid: 0, creditApplied: 0 })).toBe(0);
    expect(billDisplayStatus({ status: "approved", grandTotal: 1000, amountPaid: 0, creditApplied: 1000, dueDate: "2026-10-20" }, "2026-10-12")).toBe("paid");
    expect(billDisplayStatus({ status: "approved", grandTotal: 1000, amountPaid: 0, creditApplied: 100, dueDate: "2026-10-20" }, "2026-10-12")).toBe("partial");
  });

  it("applies supplier advance to bill balance", async () => {
    const { billBalance, billDisplayStatus } = await import("./logic.js");
    expect(billBalance({ status: "approved", grandTotal: 1000, amountPaid: 100, creditApplied: 200, advanceApplied: 300 })).toBe(400);
    expect(billDisplayStatus({ status: "approved", grandTotal: 1000, amountPaid: 0, advanceApplied: 1000, dueDate: "2026-10-20" }, "2026-10-12")).toBe("paid");
    expect(billDisplayStatus({ status: "approved", grandTotal: 1000, amountPaid: 0, advanceApplied: 250, dueDate: "2026-10-20" }, "2026-10-12")).toBe("partial");
  });

  it("computes TDS withhold from gross", async () => {
    const { tdsWithholdAmount } = await import("./logic.js");
    expect(tdsWithholdAmount(10000, 10)).toBe(1000);
    expect(tdsWithholdAmount(10000, 0)).toBe(0);
    expect(tdsWithholdAmount(0, 10)).toBe(0);
  });

  it("derives invoice display status", () => {
    const base = { status: "issued", grandTotal: 1000, amountPaid: 0, dueDate: "2026-10-01" };
    expect(invoiceDisplayStatus({ ...base, status: "draft" }, "2026-10-12")).toBe("draft");
    expect(invoiceDisplayStatus({ ...base, status: "pending_approval" }, "2026-10-12")).toBe("pending_approval");
    expect(invoiceDisplayStatus(base, "2026-10-12")).toBe("overdue");
    expect(invoiceDisplayStatus({ ...base, dueDate: "2026-10-20", amountPaid: 200 }, "2026-10-12")).toBe("partial");
    expect(invoiceDisplayStatus({ ...base, amountPaid: 1000 }, "2026-10-12")).toBe("paid");
    expect(invoiceBalance({ status: "cancelled", grandTotal: 1000, amountPaid: 0 })).toBe(0);
    expect(invoiceBalance({ status: "issued", grandTotal: 1000, amountPaid: 200, creditApplied: 300 })).toBe(500);
    expect(invoiceBalance({ status: "issued", grandTotal: 1000, amountPaid: 100, advanceApplied: 200, creditApplied: 100 })).toBe(600);
    expect(invoiceDisplayStatus({ ...base, amountPaid: 200, creditApplied: 800 }, "2026-10-12")).toBe("paid");
    expect(invoiceBalance({ status: "issued", grandTotal: 500, amountPaid: 0, docKind: "credit_note" })).toBe(0);
    expect(invoiceDisplayStatus({ ...base, docKind: "proforma" }, "2026-10-12")).toBe("paid");
  });

  it("gates invoice approval by threshold", async () => {
    const { invoiceNeedsApproval, invoiceSkipsStock, isArTaxInvoice } = await import("./logic.js");
    expect(invoiceNeedsApproval(50_000, 0)).toBe(false);
    expect(invoiceNeedsApproval(50_000, 75_000)).toBe(false);
    expect(invoiceNeedsApproval(75_000, 75_000)).toBe(true);
    expect(invoiceSkipsStock("retainer")).toBe(true);
    expect(invoiceSkipsStock("tax_invoice")).toBe(false);
    expect(isArTaxInvoice("retainer")).toBe(true);
  });

  it("builds UPI payment intents", async () => {
    const { upiPayIntent, isArTaxInvoice } = await import("./logic.js");
    expect(isArTaxInvoice("tax_invoice")).toBe(true);
    expect(isArTaxInvoice("credit_note")).toBe(false);
    expect(upiPayIntent({ vpa: "shop@upi", payeeName: "JustTestX", amount: 1250.5, note: "SI-1" })).toBe(
      "upi://pay?pa=shop%40upi&pn=JustTestX&cu=INR&am=1250.50&tn=SI-1",
    );
    expect(upiPayIntent({ vpa: "bad" })).toBeNull();
  });

  it("applies shipping charges with GST onto totals", () => {
    const base = computeTotals([{ name: "Item", qty: 1, rate: 100, gstRate: 18 }], true, false);
    const withShip = withShippingTotals(base, { shippingCharges: 50, shippingGstRate: 18, intraState: true, roundToRupee: false });
    expect(withShip.shippingCharges).toBe(50);
    expect(withShip.shippingTax).toBe(9);
    expect(withShip.grandTotal).toBe(round2(base.grandTotal + 50 + 9));
  });

  it("advances recurring schedule dates", () => {
    expect(advanceRecurringDate("2026-01-31", "months", 1)).toBe("2026-02-28");
    expect(advanceRecurringDate("2026-01-15", "weeks", 2)).toBe("2026-01-29");
    expect(advanceRecurringDate("2026-11-22", "days", 10)).toBe("2026-12-02");
    expect(advanceRecurringDate("2026-11-22", "years", 1)).toBe("2027-11-22");
  });

  it("withholds retention from invoice balance", () => {
    expect(invoiceBalance({ status: "issued", grandTotal: 1000, amountPaid: 0, retentionAmount: 100 })).toBe(900);
  });

  it("derives bill status and urgency", () => {
    const bill = { status: "approved", grandTotal: 500, amountPaid: 0, dueDate: "2026-10-10" };
    expect(billDisplayStatus(bill, "2026-10-12")).toBe("overdue");
    expect(billDisplayStatus({ ...bill, status: "on_hold" }, "2026-10-12")).toBe("on_hold");
    expect(billDisplayStatus({ ...bill, amountPaid: 500 }, "2026-10-12")).toBe("paid");
    expect(apPriority("2026-10-12", "2026-10-12")).toBe("DUE_TODAY");
    expect(apPriority("2026-10-15", "2026-10-12")).toBe("DUE_SOON");
    expect(apPriority("2026-10-01", "2026-10-12")).toBe("OVERDUE");
    expect(apPriority(null, "2026-10-12")).toBe("UPCOMING");
  });

  it("matches reminder rules and renders templates", () => {
    expect(reminderRuleFor("2026-10-15", "2026-10-12")).toBe("3b");
    expect(reminderRuleFor("2026-10-12", "2026-10-12")).toBe("due");
    expect(reminderRuleFor("2026-09-12", "2026-10-12")).toBe("30d");
    expect(reminderRuleFor("2026-10-01", "2026-10-12")).toBeNull();
    expect(
      reminderRuleFor("2026-10-17", "2026-10-12", {
        "3b": -5,
        due: 0,
        "7d": 7,
        "15d": 15,
        "30d": 30,
        "60d": 60,
        "90d": 90,
      }),
    ).toBe("3b");
    expect(renderTemplate("Hi {customer}, {invoice} {unknown}", { customer: "Asha", invoice: "INV/1" })).toBe("Hi Asha, INV/1 {unknown}");
  });

  it("computes expected cash for the day", () => {
    expect(expectedCash({ openingCash: 1000, cashSales: 5000, cashCollections: 2000, cashPaid: 1500, cashExpenses: 250.5 })).toBe(6249.5);
  });
});

describe("purchase orders", () => {
  it("allows only valid status moves", () => {
    expect(canMovePo("draft", "pending_approval")).toBe(true);
    expect(canMovePo("received", "cancelled")).toBe(false);
    expect(canMovePo("approved", "partially_received")).toBe(true);
  });

  it("needs approval at or above the limit", () => {
    expect(poNeedsApproval(50000, 50000)).toBe(true);
    expect(poNeedsApproval(49999, 50000)).toBe(false);
    expect(poNeedsApproval(1e7, 0)).toBe(false);
  });

  it("derives receipt status", () => {
    expect(poReceiptStatus([{ qty: 5, receivedQty: 5 }, { qty: 2, receivedQty: 2 }])).toBe("received");
    expect(poReceiptStatus([{ qty: 5, receivedQty: 3 }])).toBe("partially_received");
  });

  it("three-way matches bill vs PO ordered and received", () => {
    const match = threeWayMatch(
      [
        { itemId: "a", name: "LED", qty: 12, rate: 110 },
        { name: "Cable", qty: 5, rate: 20 },
        { name: "Extra Foam", qty: 1, rate: 50 },
      ],
      [
        { itemId: "a", name: "LED Panel", qty: 10, rate: 100, receivedQty: 8 },
        { name: "cable", qty: 5, rate: 20, receivedQty: 5 },
        { itemId: "b", name: "Bracket", qty: 2, rate: 40, receivedQty: 2 },
      ],
    );
    expect(match.hasVariance).toBe(true);
    const byKey = Object.fromEntries(match.rows.map((r) => [r.key, r]));
    expect(byKey["i:a"].orderedQty).toBe(10);
    expect(byKey["i:a"].receivedQty).toBe(8);
    expect(byKey["i:a"].billedQty).toBe(12);
    expect(byKey["i:a"].qtyVariance).toBe(4);
    expect(byKey["i:a"].priceVariance).toBe(10);
    expect(byKey["i:a"].flags).toEqual(expect.arrayContaining(["over_received_bill", "qty_over_order", "price_up"]));
    expect(byKey["n:cable"].flags).toEqual([]);
    expect(byKey["n:extra foam"].flags).toContain("unmatched_bill_line");
    expect(byKey["i:b"].flags).toContain("unbilled_po_line");
    expect(match.mismatchCount).toBe(3);
  });
});

describe("roles & settings", () => {
  it("gives owners everything and others their matrix row", () => {
    expect(permissionsFor("owner", DEFAULT_PERMISSIONS)).toContain("settings");
    expect(permissionsFor("owner", DEFAULT_PERMISSIONS)).toContain("bomPackages");
    expect(permissionsFor("field", DEFAULT_PERMISSIONS)).toEqual([
      "enquiries",
      "field",
      "crmAccounts",
      "crmOpportunities",
      "crmService",
    ]);
    expect(permissionsFor("manager", DEFAULT_PERMISSIONS)).not.toContain("settings");
    expect(permissionsFor("manager", DEFAULT_PERMISSIONS)).not.toContain("bomPackages");
    expect(permissionsFor("manager", DEFAULT_PERMISSIONS)).toContain("bom");
    expect(permissionsFor("staff", DEFAULT_PERMISSIONS)).toContain("bom");
    expect(permissionsFor("incharge", DEFAULT_PERMISSIONS)).toContain("bom");
  });

  it("normalizes stored permission matrices", () => {
    const m = normalizePermissions({ staff: { sales: false, bogus: true }, nobody: { sales: true } });
    expect(m.staff.sales).toBe(false);
    expect(m.staff.stockIn).toBe(true);
    expect(Object.keys(m)).not.toContain("nobody");
  });

  it("normalizes taxonomy and reminders", () => {
    const t = normalizeTaxonomy({ categories: ["Fans", { name: "Lights", hsn: 9405, gstRate: 250 }], units: ["pcs", "pcs", " box "] });
    expect(t.categories).toEqual([
      { name: "Fans", hsn: null, gstRate: null },
      { name: "Lights", hsn: "9405", gstRate: 100 },
    ]);
    expect(t.units).toEqual(["pcs", "box"]);
    expect(t.damageReasons.length).toBeGreaterThan(0);
    const r = normalizeReminders({ autoEnabled: 1, channels: ["fax"], templates: [] });
    expect(r.autoEnabled).toBe(true);
    expect(r.channels).toEqual(["whatsapp"]);
    expect(r.templates.length).toBeGreaterThan(0);
  });

  it("turns excise on for liquor businesses", () => {
    expect(exciseApplies("bar_pub", false)).toBe(true);
    expect(exciseApplies("distributor", false)).toBe(false);
    expect(exciseApplies("distributor", true)).toBe(true);
  });
});

describe("field distance", () => {
  it("measures great-circle distance and skips missing fixes", () => {
    const blr = { lat: 12.9716, lng: 77.5946 };
    const mys = { lat: 12.2958, lng: 76.6394 };
    expect(haversineKm(blr, mys)).toBeGreaterThan(125);
    expect(haversineKm(blr, mys)).toBeLessThan(130);
    expect(travelKm([blr, { lat: null, lng: null }, mys])).toBe(haversineKm(blr, mys));
  });
});
