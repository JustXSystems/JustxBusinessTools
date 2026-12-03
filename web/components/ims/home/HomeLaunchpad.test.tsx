/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BosRoot } from "@/components/bos";
import { FAV_KEY } from "@/lib/ims/recent";
import type { ImsModuleDef } from "../modules";
import { HomeLaunchpad } from "./HomeLaunchpad";

const mod = (key: string, label: string, section: ImsModuleDef["section"], keywords = ""): ImsModuleDef =>
  ({ key, label, section, desc: `${label} desc`, keywords, icon: "•", component: () => null }) as unknown as ImsModuleDef;

const MODS = [
  mod("dashboard", "Dashboard", "Inventory"),
  mod("items", "Items", "Inventory", "sku"),
  mod("purchase", "Purchase Orders", "Purchasing", "po"),
  mod("reports", "Reports", "Insights"),
];

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function setup(onOpen = vi.fn()) {
  render(
    <BosRoot>
      <HomeLaunchpad modules={MODS} badges={new Map([["purchase", 3]])} onOpen={onOpen} />
    </BosRoot>,
  );
  return onOpen;
}

describe("HomeLaunchpad", () => {
  it("lists every workspace by section (not the dashboard itself) with badges", () => {
    setup();
    expect(screen.getByText("3 workspaces · pin the ones you use most with ☆")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Dashboard$/ })).toBeNull();
    expect(screen.getByTitle("Purchase Orders desc").textContent).toContain("3");
  });

  it("searches and opens the first match on Enter", () => {
    const onOpen = setup();
    const input = screen.getByLabelText("Find a workspace");
    fireEvent.change(input, { target: { value: "sku" } });
    expect(screen.getAllByRole("button", { name: /Items/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Reports/ })).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledWith("items");
  });

  it("filters by section chip", () => {
    setup();
    const chips = screen.getByRole("group", { name: "Filter by section" });
    fireEvent.click(within(chips).getByRole("button", { name: "Insights" }));
    expect(screen.getByTitle("Reports desc")).toBeTruthy();
    expect(screen.queryByTitle("Items desc")).toBeNull();
  });

  it("pins a workspace into the shared favourites list", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Pin Reports" }));
    expect(JSON.parse(window.localStorage.getItem(FAV_KEY) ?? "[]")).toEqual(["reports"]);
    expect(screen.getByText("★ Pinned")).toBeTruthy();
  });
});
