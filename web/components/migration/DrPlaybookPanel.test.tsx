/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DrPlaybookPanel } from "./DrPlaybookPanel";

describe("DrPlaybookPanel", () => {
  it("renders go-live cutover board for SaaS", () => {
    render(<DrPlaybookPanel surface="saas" compact />);
    expect(screen.getByRole("region", { name: /go-live cutover checklist/i })).toBeTruthy();
    expect(screen.getByText(/Cutover checklist/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/reachable in freeze/i)).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Prepare/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Rollback/i })).toBeTruthy();
    expect(screen.getByText(/Prepare & backup/i)).toBeTruthy();
  });

  it("switches phase boards", () => {
    render(<DrPlaybookPanel surface="onprem" />);
    fireEvent.click(screen.getByRole("tab", { name: /Prove/i }));
    expect(screen.getByText(/Prove it works/i)).toBeTruthy();
    expect(screen.getByText(/Spot-check live documents/i)).toBeTruthy();
  });
});
