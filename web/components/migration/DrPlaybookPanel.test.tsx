/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DrPlaybookPanel } from "./DrPlaybookPanel";

describe("DrPlaybookPanel", () => {
  it("renders cutover gates for SaaS", () => {
    render(<DrPlaybookPanel surface="saas" compact />);
    expect(screen.getByRole("region", { name: /disaster recovery playbook/i })).toBeTruthy();
    expect(screen.getByText(/Cutover playbook/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/reachable during freeze/i)).toBeTruthy();
    expect(screen.getByText(/1 · Backup/i)).toBeTruthy();
    expect(screen.getByText(/4 · Rollback/i)).toBeTruthy();
  });
});
