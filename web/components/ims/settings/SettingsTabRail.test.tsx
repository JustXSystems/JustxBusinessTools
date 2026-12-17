/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsTabRail } from "./SettingsTabRail";

const OPTIONS = [
  { value: "business", label: "Business", group: "General" },
  { value: "crm", label: "Customer Relationship Management", group: "Commerce" },
  { value: "data", label: "Data", group: "Workspace" },
] as const;

afterEach(() => cleanup());

describe("SettingsTabRail", () => {
  it("renders tabs and switches on click", () => {
    const onChange = vi.fn();
    render(<SettingsTabRail value="business" onChange={onChange} label="Settings sections" options={[...OPTIONS]} />);
    expect(screen.getByRole("tab", { name: "Customer Relationship Management" })).toHaveAttribute("aria-selected", "false");
    fireEvent.click(screen.getByRole("tab", { name: "Customer Relationship Management" }));
    expect(onChange).toHaveBeenCalledWith("crm");
  });

  it("opens browse panel and jumps via mosaic tile", () => {
    const onChange = vi.fn();
    render(<SettingsTabRail value="business" onChange={onChange} label="Settings sections" options={[...OPTIONS]} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse all settings sections" }));
    expect(screen.getByRole("dialog", { name: "All settings sections" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Data" }));
    expect(onChange).toHaveBeenCalledWith("data");
    expect(screen.queryByRole("dialog", { name: "All settings sections" })).not.toBeInTheDocument();
  });

  it("filters browse mosaic by query", () => {
    render(<SettingsTabRail value="business" onChange={() => {}} label="Settings sections" options={[...OPTIONS]} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse all settings sections" }));
    fireEvent.change(screen.getByLabelText("Filter settings sections"), { target: { value: "customer" } });
    expect(screen.getByRole("button", { name: "Customer Relationship Management" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Data" })).not.toBeInTheDocument();
  });
});
