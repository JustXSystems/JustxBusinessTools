/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QuoteNumberingFormatPanel } from "@/components/profile/QuoteNumberingFormatPanel";

afterEach(cleanup);

const legacy = { format: "legacy" as const, companyCode: "", productCode: "QT", dateSeparator: "/" as const };

describe("QuoteNumberingFormatPanel", () => {
  it("shows the active format and an Edit option", () => {
    render(
      <QuoteNumberingFormatPanel value={legacy} businessName="Zigma Technologies" onChange={vi.fn()} />,
    );
    expect(screen.getByText("Active quotation format")).toBeTruthy();
    expect(screen.getByText("Current")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Structured" })).toBeNull();
  });

  it("lets an editor switch format and restore the previous value on Cancel", () => {
    const onChange = vi.fn();
    render(
      <QuoteNumberingFormatPanel value={legacy} businessName="Zigma Technologies" onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: /Structured/ }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ format: "structured", productCode: "QT" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onChange).toHaveBeenLastCalledWith(legacy);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("keeps the chosen format after Done", () => {
    const onChange = vi.fn();
    render(
      <QuoteNumberingFormatPanel value={legacy} businessName="Zigma Technologies" onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: /Structured/ }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ format: "structured", productCode: "QT" }),
    );
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("lets an editor change the Year/Month join", () => {
    const onChange = vi.fn();
    render(
      <QuoteNumberingFormatPanel value={legacy} businessName="Zigma Technologies" onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: /None/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dateSeparator: "" }));
    fireEvent.change(screen.getByLabelText("Year Month separator"), { target: { value: "-" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ dateSeparator: "-" }));
  });

  it("hides Edit when the profile is read-only", () => {
    render(
      <QuoteNumberingFormatPanel
        value={legacy}
        businessName="Zigma Technologies"
        disabled
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByText("View only")).toBeTruthy();
  });
});
