/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NavLauncherSettingsPanel } from "@/components/profile/NavLauncherSettingsPanel";

afterEach(cleanup);

describe("NavLauncherSettingsPanel", () => {
  it("offers ring, square and breathing logo, with the current one checked", () => {
    render(<NavLauncherSettingsPanel value={{ style: "square" }} onChange={vi.fn()} />);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Glowing ring"),
      expect.stringContaining("Glowing square"),
      expect.stringContaining("Breathing logo"),
    ]);
    expect(screen.getByRole("radio", { name: /Glowing square/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("reports the picked style", () => {
    const onChange = vi.fn();
    render(<NavLauncherSettingsPanel value={{ style: "ring" }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: /Breathing logo/ }));
    expect(onChange).toHaveBeenCalledWith({ style: "logo" });
  });

  it("previews the company logo, or initials when none is uploaded", () => {
    const { container, rerender } = render(
      <NavLauncherSettingsPanel value={{ style: "logo" }} logoUrl="/api/files/logos/z.png" companyName="Zigma Tech" onChange={vi.fn()} />,
    );
    expect(container.querySelector(".nx-orb-logo")?.getAttribute("src")).toContain("/api/files/logos/z.png");
    rerender(<NavLauncherSettingsPanel value={{ style: "logo" }} logoUrl={null} companyName="Zigma Tech" onChange={vi.fn()} />);
    expect(container.querySelector(".nx-orb-monogram")?.textContent).toBe("ZT");
    expect(screen.getByText(/No company logo uploaded yet/)).toBeTruthy();
  });

  it("is read-only for people who cannot edit", () => {
    render(<NavLauncherSettingsPanel value={{ style: "ring" }} disabled onChange={vi.fn()} />);
    for (const r of screen.getAllByRole("radio")) expect((r as HTMLButtonElement).disabled).toBe(true);
  });
});
