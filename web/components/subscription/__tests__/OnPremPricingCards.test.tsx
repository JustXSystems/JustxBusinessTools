/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ONPREM_PRICING } from "@/lib/types/subscription";
import { OnPremPricingCards } from "../OnPremPricingCards";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OnPremPricingCards", () => {
  it("renders monthly/yearly for available SKUs and hides when pricing is null", () => {
    const { rerender } = render(<OnPremPricingCards pricing={DEFAULT_ONPREM_PRICING} heading="On-Premise list prices" />);
    expect(screen.getByText("On-Premise list prices")).toBeTruthy();
    expect(screen.getByText("IMS On-Premise")).toBeTruthy();
    expect(screen.getByText("BOS On-Premise")).toBeTruthy();
    expect(screen.getByText("IMS + BOS Suite")).toBeTruthy();
    expect(screen.getByText(/On-Premise Support/)).toBeTruthy();

    rerender(<OnPremPricingCards pricing={null} heading="On-Premise list prices" />);
    expect(screen.queryByText("On-Premise list prices")).toBeNull();
  });

  it("shows Custom quote for zero-priced SKUs and skips unavailable ones", () => {
    render(
      <OnPremPricingCards
        pricing={{
          ...DEFAULT_ONPREM_PRICING,
          ims: { ...DEFAULT_ONPREM_PRICING.ims, monthlyInr: 0, yearlyInr: 0 },
          bos: { ...DEFAULT_ONPREM_PRICING.bos, available: false },
          suite: { ...DEFAULT_ONPREM_PRICING.suite, available: false },
          supportAvailable: false,
          servicesAvailable: false,
        }}
      />,
    );
    expect(screen.getByText("Custom quote")).toBeTruthy();
    expect(screen.queryByText("BOS On-Premise")).toBeNull();
    expect(screen.queryByText("IMS + BOS Suite")).toBeNull();
  });

  it("fetches public config when pricing prop is omitted", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ pricing: DEFAULT_ONPREM_PRICING }),
      })),
    );
    render(<OnPremPricingCards heading="On-Premise list prices" />);
    expect(await screen.findByText("On-Premise list prices")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("IMS On-Premise")).toBeTruthy());
  });
});
