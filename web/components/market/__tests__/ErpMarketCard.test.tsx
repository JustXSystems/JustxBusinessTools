// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErpMarketCard } from "@/components/market/ErpMarketCard";
import { DEFAULT_ONPREM_PRICING, type ToolCatalogSku } from "@/lib/types/subscription";

vi.mock("@/components/common/ToolIconMark", () => ({ ToolIconMark: () => null }));
vi.mock("@/components/market/OpenToolButton", () => ({
  OpenToolButton: () => null,
}));
vi.mock("@/config/tools.config", () => ({
  getToolDefinition: () => ({ icon: "📦" }),
}));

afterEach(cleanup);

const sku: ToolCatalogSku = {
  toolId: "imsdealer",
  name: "IMS",
  category: "ERP",
  priceInr: 3_000,
  billingInterval: "month",
  includedFree: false,
  licensed: false,
  trialEligible: true,
  trialDays: 14,
  erp: {
    product: "ims",
    saas: { held: false, until: null },
    onprem: { held: false, until: null },
  },
};

describe("ErpMarketCard", () => {
  it("shows On-Prem list price when On-Premise is selected", () => {
    render(
      <ErpMarketCard
        sku={sku}
        cycle="month"
        inCart={false}
        billingAllowed
        businessLocked={false}
        erpMode="onprem"
        onpremPricing={DEFAULT_ONPREM_PRICING}
        trialBusy={false}
        unlockBusy={false}
        onTrial={vi.fn()}
        onToggleCart={vi.fn()}
        onUnlockOnPrem={vi.fn()}
      />,
    );
    expect(screen.getByText(/5,000|₹5,000/)).toBeTruthy();
    expect(screen.getByText(/On-Premise list price/i)).toBeTruthy();
  });

  it("shows Suite deal note under On-Prem price when suite is cheaper than IMS+BOS", () => {
    render(
      <ErpMarketCard
        sku={sku}
        cycle="month"
        inCart={false}
        billingAllowed
        businessLocked={false}
        erpMode="onprem"
        onpremPricing={DEFAULT_ONPREM_PRICING}
        trialBusy={false}
        unlockBusy={false}
        onTrial={vi.fn()}
        onToggleCart={vi.fn()}
        onUnlockOnPrem={vi.fn()}
      />,
    );
    expect(screen.getByText(/Suite deal/i)).toBeTruthy();
    expect(screen.getByText(/IMS\+BOS/i)).toBeTruthy();
  });

  it("shows Custom quote when list price is hidden or zero", () => {
    render(
      <ErpMarketCard
        sku={sku}
        cycle="month"
        inCart={false}
        billingAllowed
        businessLocked={false}
        erpMode="onprem"
        onpremPricing={null}
        trialBusy={false}
        unlockBusy={false}
        onTrial={vi.fn()}
        onToggleCart={vi.fn()}
        onUnlockOnPrem={vi.fn()}
      />,
    );
    expect(screen.getByText("Custom quote")).toBeTruthy();
  });

  it("adds the chosen deployment mode to the cart", () => {
    const onToggleCart = vi.fn();
    render(
      <ErpMarketCard
        sku={sku}
        cycle="month"
        inCart={false}
        billingAllowed
        businessLocked={false}
        erpMode="saas"
        onpremPricing={DEFAULT_ONPREM_PRICING}
        trialBusy={false}
        unlockBusy={false}
        onTrial={vi.fn()}
        onToggleCart={onToggleCart}
        onUnlockOnPrem={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "On-Premise" }));
    fireEvent.click(screen.getByRole("button", { name: /Add On-Premise to cart/i }));
    expect(onToggleCart).toHaveBeenCalledWith("onprem");
  });

  it("Renew with On-Prem held uses saas (does not re-bill appliance)", () => {
    const onToggleCart = vi.fn();
    render(
      <ErpMarketCard
        sku={{
          ...sku,
          licensed: true,
          canConvertOrRenew: true,
          erp: {
            product: "ims",
            saas: { held: true, until: "2027-01-01T00:00:00Z" },
            onprem: { held: true, until: "2027-12-07T00:00:00Z" },
          },
        }}
        cycle="month"
        inCart={false}
        billingAllowed
        businessLocked={false}
        erpMode="both"
        onpremPricing={DEFAULT_ONPREM_PRICING}
        trialBusy={false}
        unlockBusy={false}
        onTrial={vi.fn()}
        onToggleCart={onToggleCart}
        onUnlockOnPrem={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Renew" }));
    expect(onToggleCart).toHaveBeenCalledWith("saas");
  });

  it("disables On-Premise unlock while Cloud SaaS is still on trial", () => {
    const onUnlockOnPrem = vi.fn();
    render(
      <ErpMarketCard
        sku={{
          ...sku,
          licensed: true,
          usage: {
            toolId: "imsdealer",
            recordCount: 0,
            limit: null,
            utilizationPct: null,
            nearLimit: false,
            atLimit: false,
            status: "trial",
            isTrial: true,
            daysLeft: 10,
            periodEnd: "2027-01-01T00:00:00Z",
          },
          erp: {
            product: "ims",
            saas: { held: true, until: "2027-01-01T00:00:00Z" },
            onprem: { held: false, until: null },
          },
        }}
        cycle="year"
        inCart={false}
        billingAllowed
        businessLocked={false}
        erpMode="saas"
        onpremPricing={DEFAULT_ONPREM_PRICING}
        trialBusy={false}
        unlockBusy={false}
        onTrial={vi.fn()}
        onToggleCart={vi.fn()}
        onUnlockOnPrem={onUnlockOnPrem}
      />,
    );
    const unlock = screen.getByRole("button", { name: /Unlock On-Premise after converting trial/i });
    expect(unlock).toHaveProperty("disabled", true);
    fireEvent.click(unlock);
    expect(onUnlockOnPrem).not.toHaveBeenCalled();
  });
});
