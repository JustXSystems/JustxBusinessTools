import { describe, expect, it } from "vitest";
import {
  formatHostProfileLabel,
  formatProductLabel,
  hostProfileDescription,
  isHostPackageOnly,
} from "@/lib/installer-kit-helpers";

describe("installer-kit Host labels", () => {
  it("detects package-only eligibility", () => {
    expect(
      isHostPackageOnly({ subscribedIms: false, subscribedBos: false, hostPackageEligible: true }),
    ).toBe(true);
    expect(
      isHostPackageOnly({ subscribedIms: true, subscribedBos: false, hostPackageEligible: true }),
    ).toBe(false);
  });

  it("labels package-only ims profile as Justx Host", () => {
    expect(formatHostProfileLabel("ims", { hostOnly: true })).toBe("Justx Host");
    expect(formatHostProfileLabel("ims")).toBe("IMS Dealer ERP");
    expect(formatProductLabel("suite")).toBe("IMS + BOS Suite");
  });

  it("describes Host profiles", () => {
    expect(hostProfileDescription("ims", { hostOnly: true })).toMatch(/licensed tools/i);
    expect(hostProfileDescription("suite")).toMatch(/IMS and BOS/i);
  });
});
