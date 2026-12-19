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
});
