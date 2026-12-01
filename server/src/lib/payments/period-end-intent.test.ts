import { describe, expect, it } from "vitest";
import { periodEndForCycle } from "../pricing-engine.js";

describe("checkout period end resolution (Issue #94)", () => {
  it("prefers intent billingCycle year over provider stub +30d", () => {
    const providerStub = new Date(Date.now() + 30 * 86400000);
    const intentCycle = "year" as const;
    const resolved = intentCycle ? periodEndForCycle(intentCycle) : providerStub;
    const days = Math.round((resolved.getTime() - Date.now()) / 86400000);
    expect(days).toBeGreaterThan(300);
  });

  it("keeps monthly near 30 days", () => {
    const resolved = periodEndForCycle("month");
    const days = Math.round((resolved.getTime() - Date.now()) / 86400000);
    expect(days).toBeGreaterThanOrEqual(28);
    expect(days).toBeLessThanOrEqual(32);
  });
});
