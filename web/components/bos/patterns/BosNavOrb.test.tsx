/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BosRoot } from "../BosRoot";
import { AppShell } from "./AppShell";

const ITEMS = [
  { key: "dashboard", label: "Dashboard", section: "Overview" },
  { key: "invoices", label: "Invoices", section: "Finance" },
  { key: "settings", label: "Settings", section: "System" },
] as const;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("AppShell collapseToOrb (IMS & BOS)", () => {
  it("renders the glass sidebar when expanded and calls onCollapsedChange(true) on minimize", () => {
    const onCollapsedChange = vi.fn();
    const { container } = render(
      <BosRoot>
        <AppShell
          items={ITEMS}
          active="dashboard"
          onSelect={vi.fn()}
          collapsible
          collapseToOrb
          collapsed={false}
          onCollapsedChange={onCollapsedChange}
          aria-label="IMS modules"
        >
          <div>Main content</div>
        </AppShell>
      </BosRoot>,
    );

    expect(container.querySelector(".bos-nav.bos-nav-nx")).toBeTruthy();
    expect(container.querySelector(".bos-shell.is-nav-orb")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Minimize navigation to floating launcher/i }));
    expect(onCollapsedChange).toHaveBeenCalledWith(true);
  });

  it("hides the sidebar for full-screen width and shows the floating orb + searchable popover when collapsed", () => {
    const onSelect = vi.fn();
    const onCollapsedChange = vi.fn();
    const { container } = render(
      <BosRoot>
        <AppShell
          items={ITEMS}
          active="dashboard"
          onSelect={onSelect}
          collapsible
          collapseToOrb
          collapsed={true}
          onCollapsedChange={onCollapsedChange}
          orbBrandName="Acme Corp"
          aria-label="IMS modules"
        >
          <div>Main content</div>
        </AppShell>
      </BosRoot>,
    );

    // Sidebar is removed so main gets 100% width.
    expect(container.querySelector(".bos-shell.is-nav-orb")).toBeTruthy();
    expect(container.querySelector("nav.bos-nav")).toBeNull();

    // Floating launcher opens the popover on keyboard Enter.
    const orb = screen.getByRole("button", { name: /Open IMS modules/i });
    fireEvent.keyDown(orb, { key: "Enter" });

    // Filter modules and select via Enter.
    const filter = screen.getByLabelText("Filter modules");
    fireEvent.change(filter, { target: { value: "inv" } });
    fireEvent.keyDown(filter, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("invoices");

    // Reopen and dock back as sidebar.
    fireEvent.keyDown(orb, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: /Dock sidebar/i }));
    expect(onCollapsedChange).toHaveBeenCalledWith(false);
  });
});
