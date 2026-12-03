/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HomeLayoutSettingsPanel } from "@/components/profile/HomeLayoutSettingsPanel";

afterEach(cleanup);

describe("HomeLayoutSettingsPanel", () => {
  it("shows the current width and reports slider changes", () => {
    const onChange = vi.fn();
    render(<HomeLayoutSettingsPanel value={{ widthPct: 0 }} onChange={onChange} />);
    expect(screen.getByTestId("home-width-label").textContent).toBe("Standard");
    fireEvent.change(screen.getByRole("slider", { name: "Home page width" }), { target: { value: "60" } });
    expect(onChange).toHaveBeenCalledWith({ widthPct: 60 });
  });

  it("has one-click Standard and full-width shortcuts", () => {
    const onChange = vi.fn();
    render(<HomeLayoutSettingsPanel value={{ widthPct: 40 }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Use full width" }));
    expect(onChange).toHaveBeenLastCalledWith({ widthPct: 100 });
    fireEvent.click(screen.getByRole("button", { name: "Standard" }));
    expect(onChange).toHaveBeenLastCalledWith({ widthPct: 0 });
  });

  it("is read-only for people who cannot edit the profile", () => {
    render(<HomeLayoutSettingsPanel value={{ widthPct: 100 }} disabled onChange={vi.fn()} />);
    expect((screen.getByRole("slider") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("home-width-label").textContent).toBe("Full width (100%)");
  });
});
