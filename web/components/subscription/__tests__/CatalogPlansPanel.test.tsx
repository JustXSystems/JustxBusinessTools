/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CatalogPlansPanel } from "@/components/subscription/CatalogPlansPanel";
import type { SubscriptionPlan } from "@/lib/types/subscription";

afterEach(cleanup);

const plans: SubscriptionPlan[] = [
  {
    id: "free",
    name: "Freemium",
    tagline: "Try with a record cap",
    recordLimit: 28,
    priceInr: 0,
    accessMode: "limited",
    features: ["Per-tool freemium"],
    trialDays: 0,
    tierLabel: "Starter",
  },
  {
    id: "pro",
    name: "All Tools Pack",
    tagline: "Every paid tool",
    recordLimit: null,
    priceInr: 4999,
    accessMode: "unlimited",
    features: ["All paid SKUs"],
    trialDays: 14,
    tierLabel: "Growth",
  },
];

describe("CatalogPlansPanel", () => {
  it("renders admin catalog plan names, prices, and features", () => {
    render(<CatalogPlansPanel plans={plans} currentAccessMode="limited" />);
    expect(screen.getByRole("heading", { name: "Freemium" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "All Tools Pack" })).toBeTruthy();
    expect(screen.getByText(/₹4,999/)).toBeTruthy();
    expect(screen.getByText("Up to 28 records per tool on Freemium")).toBeTruthy();
    expect(screen.getByText("14-day trial available when your admin assigns this plan")).toBeTruthy();
    expect(screen.getByText("Per-tool freemium")).toBeTruthy();
  });

  it("annualizes list price when yearly cycle is selected", () => {
    render(
      <CatalogPlansPanel
        plans={plans}
        billingCycle="year"
        annualMonths={10}
        currentAccessMode="limited"
      />,
    );
    expect(screen.getByText(/₹49,990/)).toBeTruthy();
    expect(screen.getByText("Listed price /yr")).toBeTruthy();
  });

  it("shows plan description from admin catalog", () => {
    const withDesc = [
      { ...plans[0], description: "Soft-cap freemium for exploration" },
      plans[1],
    ];
    render(<CatalogPlansPanel plans={withDesc} />);
    expect(screen.getByText("Soft-cap freemium for exploration")).toBeTruthy();
  });
});
