/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DrPlaybookPanel } from "./DrPlaybookPanel";

afterEach(() => {
  cleanup();
});

describe("DrPlaybookPanel", () => {
  it("renders go-live cutover board for SaaS", () => {
    render(<DrPlaybookPanel surface="saas" compact />);
    expect(screen.getByRole("region", { name: /go-live cutover checklist/i })).toBeTruthy();
    expect(screen.getByText(/Cutover checklist/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/reachable in freeze/i)).toBeTruthy();
    const phases = within(screen.getByRole("tablist", { name: /cutover phases/i }));
    expect(phases.getByRole("tab", { name: /Prepare/i })).toBeTruthy();
    expect(phases.getByRole("tab", { name: /Rollback/i })).toBeTruthy();
    expect(screen.getByText(/Prepare & backup/i)).toBeTruthy();
  });

  it("switches phase boards", () => {
    render(<DrPlaybookPanel surface="onprem" />);
    const phases = within(screen.getByRole("tablist", { name: /cutover phases/i }));
    fireEvent.click(phases.getByRole("tab", { name: /03\s*Prove/i }));
    expect(screen.getByRole("tabpanel", { name: /Prove it works/i })).toBeTruthy();
    expect(screen.getByText(/Spot-check live documents/i)).toBeTruthy();
  });
});
