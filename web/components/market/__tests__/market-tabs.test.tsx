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

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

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
    erpMode: "saas",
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
    onToggleErpCart: vi.fn(),
    onUnlockOnPrem: vi.fn(),
    unlockBusy: null,
    ...over,
  };
  render(<DiscoverTab {...props} />);
  return props;
}

describe("DiscoverTab", () => {
  it("shows one action per tool and wires them to the handlers", () => {
    const props = renderDiscover();
    expect(screen.getByText("GST-ready tax invoices")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add free" }));
    expect(props.onAddFree).toHaveBeenCalledWith(["emicalc"]);
    fireEvent.click(screen.getAllByRole("button", { name: /Add Cloud SaaS to cart|Add to cart/ })[0]);
    expect(vi.mocked(props.onToggleErpCart).mock.calls.length + vi.mocked(props.onToggleCart).mock.calls.length).toBeGreaterThan(0);
  });

  it("keeps Both selected after Need both is opened", () => {
    const props = renderDiscover({
      catalog: [sku("invoice", { deploymentMode: "both", trialEligible: true, trialDays: 14 })],
    });
    fireEvent.click(screen.getByRole("button", { name: "Need both?" }));
    expect(screen.getByRole("radio", { name: /Both/ })).toHaveProperty("ariaChecked", "true");
    fireEvent.click(screen.getByRole("button", { name: /Add Both to cart/ }));
    expect(props.onToggleErpCart).toHaveBeenCalledWith(expect.objectContaining({ toolId: "invoice" }), "both");
  });

  it("narrows by category from the rail", () => {
    const props = renderDiscover();
    fireEvent.click(screen.getByRole("button", { name: /Inventory/ }));
    expect(props.onCategory).toHaveBeenCalledWith("Inventory");
  });

  it("renders Details as a sortable table with column headings", () => {
    renderDiscover();
    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Details" }));
    expect(screen.getAllByRole("columnheader", { name: /Name/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("columnheader", { name: /Price/ }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /Name/ })[0]);
    const names = screen.getAllByRole("row").slice(1).map((row) => row.querySelector("strong")?.textContent);
    expect(names.filter(Boolean).length).toBeGreaterThan(1);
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
    onUnlockOnPrem: vi.fn(),
    onAddCloud: vi.fn(),
    onManageOnPrem: vi.fn(),
    unlockBusyId: null,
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

  it("labels annual seats with /yr when unit price matches annual list", () => {
    const paid = [
      sku("invoice", {
        priceInr: 199,
        annualPriceInr: 1990,
        resolvedAnnualPriceInr: 1990,
        licensed: true,
        licenseHeld: true,
      }),
    ];
    render(
      <MyToolsTab
        {...baseProps}
        billingItems={[
          {
            toolId: "invoice",
            name: "Invoice",
            unitPriceInr: 1990,
            quantity: 1,
            status: "active",
            source: "upi",
            externalRef: null,
            periodEnd: "2027-12-01T00:00:00.000Z",
          },
        ]}
        groups={groupMyTools(paid)}
        onBrowse={vi.fn()}
      />,
    );
    expect(screen.getByText(/₹1,990\/yr/)).toBeTruthy();
    expect(screen.queryByText(/₹1,990\/mo/)).toBeNull();
  });
});

// IMS / BOS can be held as Cloud SaaS, On-Premise or both — every state must offer what is still missing.
const erpSku = (erp: ToolCatalogSku["erp"], over: Partial<ToolCatalogSku> = {}): ToolCatalogSku =>
  sku("imsdealer", {
    name: "Inventory Management System",
    category: "Utilities",
    priceInr: 1499,
    licensed: Boolean(erp?.saas.held),
    licenseHeld: Boolean(erp?.saas.held),
    erp,
    ...over,
  });
const hold = (held: boolean, until: string | null = null) => ({ held, until });

describe("IMS / BOS editions in the Tool Market", () => {
  it("nothing held: lets the owner choose Cloud SaaS, On-Premise or both, then add to cart with that mode", () => {
    const item = erpSku({ product: "ims", saas: hold(false), onprem: hold(false) });
    const props = renderDiscover({ catalog: [item] });
    expect(screen.getByRole("radio", { name: "Cloud SaaS" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "On-Premise" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "On-Premise" }));
    fireEvent.click(screen.getByRole("button", { name: /Add On-Premise to cart/ }));
    expect(props.onToggleErpCart).toHaveBeenCalledWith(item, "onprem");
  });

  it("Cloud SaaS held: still offers On-Premise (included) and does not offer a second cloud purchase", () => {
    const item = erpSku({ product: "ims", saas: hold(true, "2027-01-01T00:00:00Z"), onprem: hold(false) });
    const props = renderDiscover({ catalog: [item] });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: /to cart/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Unlock On-Premise/ }));
    expect(props.onUnlockOnPrem).toHaveBeenCalledWith(item);
  });

  it("On-Premise only: Install kit is primary; hybrid Cloud SaaS is additive (mode saas)", () => {
    const item = erpSku({ product: "ims", saas: hold(false), onprem: hold(true, "2027-02-01T00:00:00Z") });
    const props = renderDiscover({ catalog: [item] });
    expect(screen.getByRole("link", { name: "Install kit" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Manage On-Premise" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add Cloud SaaS \(hybrid\)/i }));
    expect(props.onToggleErpCart).toHaveBeenCalledWith(item, "saas");
    expect(screen.getByText(/Optional hybrid/i)).toBeTruthy();
  });

  it("both held: nothing more to buy, but Open and the Install kit are there", () => {
    const item = erpSku({ product: "ims", saas: hold(true), onprem: hold(true) });
    renderDiscover({ catalog: [item] });
    expect(screen.queryByRole("button", { name: /to cart|Add Cloud|Unlock/ })).toBeNull();
    expect(screen.getByText("Install kit")).toBeTruthy();
  });

  it("My Tools On-Premise-only: manage kit primary, hybrid Cloud secondary", () => {
    const item = erpSku({ product: "ims", saas: hold(false), onprem: hold(true, "2027-02-01T00:00:00Z") });
    const onAddCloud = vi.fn();
    const onManageOnPrem = vi.fn();
    render(
      <MyToolsTab
        {...{ ...baseToolsProps(), onAddCloud, onManageOnPrem }}
        groups={groupMyTools([item])}
        onBrowse={vi.fn()}
      />,
    );
    expect(screen.getByText("Inventory Management System")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Install kit/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add Cloud SaaS \(hybrid\)/i }));
    expect(onAddCloud).toHaveBeenCalledWith(item);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull(); // nothing cloud to cancel
  });

  it("My Tools: Cloud SaaS only offers Unlock On-Premise", () => {
    const item = erpSku({ product: "ims", saas: hold(true, "2027-01-01T00:00:00Z"), onprem: hold(false) });
    const onUnlockOnPrem = vi.fn();
    render(<MyToolsTab {...{ ...baseToolsProps(), onUnlockOnPrem }} groups={groupMyTools([item])} onBrowse={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Unlock On-Premise" }));
    expect(onUnlockOnPrem).toHaveBeenCalledWith(item);
  });

  it("My Tools: trial Cloud SaaS does not offer Unlock On-Premise yet", () => {
    const item = erpSku({
      product: "ims",
      saas: hold(true, "2027-01-01T00:00:00Z"),
      onprem: hold(false),
    });
    item.usage = {
      ...(item.usage ?? {
        toolId: item.toolId,
        recordCount: 0,
        limit: null,
        utilizationPct: null,
        nearLimit: false,
        atLimit: false,
        status: "trial",
        isTrial: true,
        daysLeft: 10,
        periodEnd: "2027-01-01T00:00:00Z",
      }),
      isTrial: true,
      status: "trial",
    };
    const onUnlockOnPrem = vi.fn();
    render(<MyToolsTab {...{ ...baseToolsProps(), onUnlockOnPrem }} groups={groupMyTools([item])} onBrowse={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Unlock On-Premise" })).toBeNull();
    expect(screen.getByText(/Unlock On-Premise after converting trial/i)).toBeTruthy();
  });
});

function baseToolsProps() {
  return {
    billingItems: [],
    billingAllowed: true,
    busyToolId: null,
    canCancelAll: false,
    cancellingAll: false,
    onRenew: vi.fn(),
    onCancel: vi.fn(),
    onRemoveFree: vi.fn(),
    onCancelAll: vi.fn(),
    onUnlockOnPrem: vi.fn(),
    onAddCloud: vi.fn(),
    onManageOnPrem: vi.fn(),
    unlockBusyId: null,
  };
}
