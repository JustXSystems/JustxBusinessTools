/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PageLayoutSettingsPanel } from "@/components/profile/PageLayoutSettingsPanel";

afterEach(cleanup);

describe("PageLayoutSettingsPanel", () => {
  it("shows the current width and reports slider changes", () => {
    const onChange = vi.fn();
    render(<PageLayoutSettingsPanel value={{ widthPct: 0 }} onChange={onChange} />);
    expect(screen.getByTestId("page-width-label").textContent).toBe("Standard");
    fireEvent.change(screen.getByRole("slider", { name: "Page width" }), { target: { value: "60" } });
    expect(onChange).toHaveBeenCalledWith({ widthPct: 60 });
  });

  it("has one-click Standard and full-width shortcuts", () => {
    const onChange = vi.fn();
    render(<PageLayoutSettingsPanel value={{ widthPct: 40 }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Use full width" }));
    expect(onChange).toHaveBeenLastCalledWith({ widthPct: 100 });
    fireEvent.click(screen.getByRole("button", { name: "Standard" }));
    expect(onChange).toHaveBeenLastCalledWith({ widthPct: 0 });
  });

  it("is read-only for people who cannot edit the profile", () => {
    render(<PageLayoutSettingsPanel value={{ widthPct: 100 }} disabled onChange={vi.fn()} />);
    expect((screen.getByRole("slider") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("page-width-label").textContent).toBe("Full width (100%)");
  });
});
