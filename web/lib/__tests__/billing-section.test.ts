import { describe, expect, it } from "vitest";
import { parseBillingSection, resolveBillingNextStep } from "../billing-section";

describe("billing-section helpers", () => {
  it("parses section aliases", () => {
    expect(parseBillingSection("payments")).toBe("payments");
    expect(parseBillingSection("install")).toBe("install");
    expect(parseBillingSection("migration")).toBe("install");
    expect(parseBillingSection("deploy")).toBe("deploy");
    expect(parseBillingSection("tiers")).toBe("plans");
    expect(parseBillingSection("")).toBe("payments");
  });

  it("prioritizes pending payment next step", () => {
    const step = resolveBillingNextStep({
      hasPendingPayment: true,
      hasPaymentHistory: false,
      hasErpTools: true,
      hasOnPremLicense: false,
      hasCloudErpLicense: false,
      billingAllowed: true,
    });
    expect(step.action).toEqual({ kind: "tab", tab: "checkout" });
    expect(step.tone).toBe("warn");
  });

  it("suggests browse when no history", () => {
    const step = resolveBillingNextStep({
      hasPendingPayment: false,
      hasPaymentHistory: false,
      hasErpTools: false,
      hasOnPremLicense: false,
      hasCloudErpLicense: false,
      billingAllowed: true,
    });
    expect(step.action).toEqual({ kind: "tab", tab: "discover" });
  });
});
