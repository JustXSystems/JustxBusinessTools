/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_COMPANY, newQuotationDraft } from "@/lib/quotation-v1";
import { QuoteSheet } from "./QuoteSheet";

afterEach(() => {
  cleanup();
});

function sampleQuote(showGstColumns: boolean) {
  const q = newQuotationDraft("ups", "sale", "Alex");
  q.customer.name = "Site Owner";
  q.customer.phone = "9999999999";
  q.customer.state = "Karnataka";
  q.items = [{ id: "1", desc: "UPS 1kVA", qty: 1, rate: 1000, gst: 18, discount: 0 }];
  q.extraCharge = { label: "Transport", amount: 0, gst: 0 };
  q.gstOverride = { mode: "manual", cgst: 0, sgst: 0, igst: null };
  q.showGstColumns = showGstColumns;
  q.gstNote = "GST extra as applicable.";
  return q;
}

const company = { ...DEFAULT_COMPANY, name: "Zigma", state: "Karnataka", gstin: "29AAAFZ4321M1ZU" };

describe("QuoteSheet GST visibility", () => {
  it("prints GST columns, CGST, SGST and the GST note when GST is shown", () => {
    render(<QuoteSheet quote={sampleQuote(true)} company={company} />);
    expect(screen.getByText("GST%")).toBeTruthy();
    expect(screen.getByText("GST Amount")).toBeTruthy();
    expect(screen.getAllByText(/CGST/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/SGST/).length).toBeGreaterThan(0);
    expect(screen.getByText("Total GST")).toBeTruthy();
    expect(screen.getByText("Subtotal GST")).toBeTruthy();
    expect(screen.getByText(/Tax treatment/)).toBeTruthy();
    expect(screen.getByText("GST extra as applicable.")).toBeTruthy();
  });

  it("hides every GST amount, CGST, SGST and the GST note when GST is off", () => {
    const { container } = render(<QuoteSheet quote={sampleQuote(false)} company={company} />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/GST%/);
    expect(text).not.toMatch(/GST Amount/);
    expect(text).not.toMatch(/CGST/);
    expect(text).not.toMatch(/SGST/);
    expect(text).not.toMatch(/IGST/);
    expect(text).not.toMatch(/Total GST/);
    expect(text).not.toMatch(/Subtotal GST/);
    expect(text).not.toMatch(/Tax treatment/);
    expect(text).not.toMatch(/GST extra as applicable/);
    expect(screen.getByText("Total")).toBeTruthy();
    expect(text).toContain("GSTIN");
  });

  it("keeps CGST, SGST, Total GST and the taxed grand when document rates are entered", () => {
    const q = sampleQuote(true);
    q.gstOverride = { mode: "manual", cgst: 9, sgst: 9, igst: null };
    q.showGstColumns = false;
    const { container } = render(<QuoteSheet quote={q} company={company} />);
    const totals = container.querySelector(".qgv1-qs-totals")?.textContent ?? "";
    expect(container.textContent ?? "").not.toMatch(/GST%/);
    expect(totals).toMatch(/CGST \(9\.00%\)/);
    expect(totals).toMatch(/SGST \(9\.00%\)/);
    expect(totals).toContain("₹90.00");
    expect(totals).toContain("Total GST");
    expect(totals).toContain("₹180.00");
    expect(totals).toContain("₹1,180.00");
    expect(totals).not.toMatch(/Subtotal GST/);
  });
});

function lineDiscountQuote(showDiscountColumns: boolean) {
  const q = sampleQuote(true);
  q.items = [{ id: "1", desc: "UPS 1kVA", qty: 1, rate: 1000, gst: 18, discount: 10 }];
  q.documentDiscount = { mode: "percent", value: 0 };
  q.showDiscountColumns = showDiscountColumns;
  return q;
}

function commonDiscountQuote() {
  const q = sampleQuote(true);
  q.items = [{ id: "1", desc: "UPS 1kVA", qty: 1, rate: 1000, gst: 18, discount: 10 }];
  q.documentDiscount = { mode: "percent", value: 10 };
  q.showDiscountColumns = true;
  return q;
}

describe("QuoteSheet Discount visibility", () => {
  it("prints Disc % and a line Discount row when Discount is shown", () => {
    render(<QuoteSheet quote={lineDiscountQuote(true)} company={company} />);
    expect(screen.getByText("Disc %")).toBeTruthy();
    expect(screen.getAllByText("10%").length).toBeGreaterThan(0);
    expect(screen.getByText("Discount")).toBeTruthy();
    expect(screen.getAllByText("₹1,000.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹900.00").length).toBeGreaterThan(0);
  });

  it("hides Disc % and the Discount row when Discount is off", () => {
    const { container } = render(<QuoteSheet quote={lineDiscountQuote(false)} company={company} />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/Disc %/);
    expect(screen.queryByText("Discount")).toBeNull();
    expect(text).toContain("₹900.00");
    expect(text).not.toContain("₹1,000.00");
  });

  it("hides Discount columns and folds common discount into line amounts", () => {
    const { container } = render(<QuoteSheet quote={commonDiscountQuote()} company={company} />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/Disc %/);
    expect(screen.queryByText("Discount")).toBeNull();
    expect(text).toContain("₹900.00");
    expect(text).toContain("₹162.00");
    expect(text).toContain("₹1,062.00");
    expect(text).not.toContain("₹1,000.00");
  });

  it("scales extra charge with common discount so lines and GST match taxable", () => {
    const q = commonDiscountQuote();
    q.extraCharge = { label: "Transport", amount: 100, gst: 18 };
    const { container } = render(<QuoteSheet quote={q} company={company} />);
    const totals = container.querySelector(".qgv1-qs-totals")?.textContent ?? "";
    const text = container.textContent ?? "";
    expect(text).toContain("₹90.00");
    expect(text).toContain("₹16.20");
    expect(totals).toContain("₹990.00");
    expect(totals).toContain("₹178.20");
    expect(totals).toContain("₹1,168.00");
  });
});
