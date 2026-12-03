// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiscoverTab } from "@/components/market/DiscoverTab";
import { MyToolsTab } from "@/components/market/MyToolsTab";
import { groupMyTools } from "@/lib/market-helpers";
import type { ToolCatalogSku } from "@/lib/types/subscription";

vi.mock("@/components/common/ToolIconMark", () => ({ ToolIconMark: () => null }));
vi.mock("@/components/market/OpenToolButton", () => ({
  OpenToolButton: ({ toolId }: { toolId: string }) => <button type="button">Open {toolId}</button>,
}));

afterEach(cleanup);

const sku = (toolId: string, over: Partial<ToolCatalogSku> = {}): ToolCatalogSku => ({
  toolId,
  name: toolId,
  category: "Sales",
  priceInr: 199,
  billingInterval: "month",
  includedFree: false,
  licensed: false,
  ...over,
});

const CATALOG: ToolCatalogSku[] = [
  sku("invoice", { category: "Sales" }),
  sku("stock", { category: "Inventory" }),
  sku("emicalc", { category: "Calculators", priceInr: 0, includedFree: true, licensed: true, licenseHeld: false }),
];

function renderDiscover(over: Partial<React.ComponentProps<typeof DiscoverTab>> = {}) {
  const props: React.ComponentProps<typeof DiscoverTab> = {
    catalog: CATALOG,
    query: "",
    onQuery: vi.fn(),
    filter: "all",
    onFilter: vi.fn(),
    category: null,
    onCategory: vi.fn(),
    grouped: true,
    userCategory: "business",
    scope: "all",
    canPreviewBusiness: false,
    onScope: vi.fn(),
    cart: [],
    cycle: "month",
    billingAllowed: true,
    erpMode: "both",
    trialBusy: null,
    freeBusy: null,
    allowBatchTrials: true,
    recommendation: null,
    onApplyRecommendation: vi.fn(),
    onAddFree: vi.fn(),
    onRemoveFree: vi.fn(),
    onTrial: vi.fn(),
    onStartAllTrials: vi.fn(),
    onToggleCart: vi.fn(),
    ...over,
  };
  render(<DiscoverTab {...props} />);
  return props;
}

describe("DiscoverTab", () => {
  it("shows one action per tool and wires them to the handlers", () => {
    const props = renderDiscover();
    fireEvent.click(screen.getByRole("button", { name: "Add free" }));
    expect(props.onAddFree).toHaveBeenCalledWith(["emicalc"]);
    fireEvent.click(screen.getAllByRole("button", { name: "Add to cart" })[0]);
    expect(props.onToggleCart).toHaveBeenCalled();
  });

  it("narrows by category from the rail", () => {
    const props = renderDiscover();
    fireEvent.click(screen.getByRole("button", { name: /Inventory/ }));
    expect(props.onCategory).toHaveBeenCalledWith("Inventory");
  });

  it("offers a reset when nothing matches", () => {
    const props = renderDiscover({ query: "zzz-nothing" });
    expect(screen.getByText("No tools match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(props.onQuery).toHaveBeenCalledWith("");
  });
});

describe("MyToolsTab", () => {
  const baseProps = {
    billingItems: [],
    billingAllowed: true,
    busyToolId: null,
    canCancelAll: false,
    cancellingAll: false,
    onRenew: vi.fn(),
    onCancel: vi.fn(),
    onRemoveFree: vi.fn(),
    onCancelAll: vi.fn(),
  };

  it("guides an organization with no tools to the market", () => {
    const onBrowse = vi.fn();
    render(<MyToolsTab {...baseProps} groups={groupMyTools(CATALOG)} onBrowse={onBrowse} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse the Tool Market" }));
    expect(onBrowse).toHaveBeenCalled();
  });

  it("lists a held free licence and lets an admin remove it", () => {
    const held = [sku("gstcalc", { includedFree: true, priceInr: 0, licensed: true, licenseHeld: true })];
    const onRemoveFree = vi.fn();
    render(<MyToolsTab {...baseProps} onRemoveFree={onRemoveFree} groups={groupMyTools(held)} onBrowse={vi.fn()} />);
    expect(screen.getByText("Free tools")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemoveFree).toHaveBeenCalled();
  });
});
