import { describe, expect, it } from "vitest";
import { computeWorkspaceNavState } from "./ErpWorkspaceBar";

const TWO_BRANCHES = [
  { id: 1, businessName: "HQ Bangalore", gstin: "29AAA1111A1Z1", isDefault: true },
  { id: 2, businessName: "Pune Plant", gstin: "27AAA1111A1Z2", isDefault: false },
];

describe("computeWorkspaceNavState (SaaS + On-Prem App & Branch Switcher)", () => {
  it("shows IMS <-> BOS switcher, JBT Home, and branch dropdown in SaaS when both tools are live", () => {
    const nav = computeWorkspaceNavState({
      currentApp: "ims",
      catalog: [
        { id: "imsdealer", available: true },
        { id: "bos", available: true },
      ],
      licensedToolIds: ["imsdealer", "bos"],
      user: {
        deploymentMode: "saas",
        branches: TWO_BRANCHES,
      },
    });
    expect(nav.visible).toBe(true);
    expect(nav.showIms).toBe(true);
    expect(nav.showBos).toBe(true);
    expect(nav.showHome).toBe(true);
    expect(nav.homeLabel).toBe("JBT Home");
    expect(nav.showBranchSwitcher).toBe(true);
    expect(nav.showOnPremAdmin).toBe(false);
  });

  it("hides BOS pill in SaaS when only IMS is live", () => {
    const nav = computeWorkspaceNavState({
      currentApp: "ims",
      catalog: [
        { id: "imsdealer", available: true },
        { id: "bos", available: false },
      ],
      user: {
        deploymentMode: "saas",
        branches: [TWO_BRANCHES[0]],
      },
    });
    expect(nav.showIms).toBe(true);
    expect(nav.showBos).toBe(false);
    expect(nav.showHome).toBe(true);
    expect(nav.showBranchSwitcher).toBe(false);
  });

  describe("SaaS licensing of the other app", () => {
    const LIVE = [
      { id: "imsdealer", available: true },
      { id: "bos", available: true },
    ];
    const saas = { deploymentMode: "saas" as const, branches: [TWO_BRANCHES[0]] };

    it("hides BOS in IMS when BOS is live but not licensed for this business profile", () => {
      const nav = computeWorkspaceNavState({ currentApp: "ims", catalog: LIVE, licensedToolIds: ["imsdealer"], user: saas });
      expect(nav.showIms).toBe(true);
      expect(nav.showBos).toBe(false);
    });

    it("hides IMS in BOS when IMS is live but not licensed", () => {
      const nav = computeWorkspaceNavState({ currentApp: "bos", catalog: LIVE, licensedToolIds: ["bos"], user: saas });
      expect(nav.showBos).toBe(true);
      expect(nav.showIms).toBe(false);
    });

    it("treats missing licence info as not licensed (the current app always stays)", () => {
      const nav = computeWorkspaceNavState({ currentApp: "ims", catalog: LIVE, user: saas });
      expect(nav.showIms).toBe(true);
      expect(nav.showBos).toBe(false);
    });

    it("lets platform admins switch regardless of licences", () => {
      const nav = computeWorkspaceNavState({ currentApp: "ims", catalog: LIVE, licensedToolIds: [], user: { ...saas, isPlatformAdmin: true } });
      expect(nav.showIms).toBe(true);
      expect(nav.showBos).toBe(true);
    });
  });

  it("shows IMS <-> BOS switcher + Suite Home + IT Admin in On-Prem Suite mode", () => {
    const env = { NEXT_PUBLIC_DEPLOYMENT_MODE: "onprem", NEXT_PUBLIC_APP_PRODUCT: "auto" };
    const nav = computeWorkspaceNavState({
      currentApp: "bos",
      env,
      user: {
        deploymentMode: "onprem",
        product: "suite",
        license: { status: "active", mode: "online", validUntil: null, graceRemainingHours: null, maxUsers: 20, maxBranches: 5, product: "suite" },
        isOnPremAdmin: true,
        branches: TWO_BRANCHES,
      },
    });
    expect(nav.visible).toBe(true);
    expect(nav.showIms).toBe(true);
    expect(nav.showBos).toBe(true);
    expect(nav.showHome).toBe(true);
    expect(nav.homeLabel).toBe("Suite Home");
    expect(nav.showOnPremAdmin).toBe(true);
    expect(nav.showBranchSwitcher).toBe(true);
  });

  it("respects per-user allowedProducts restriction in On-Prem Suite mode", () => {
    const env = { NEXT_PUBLIC_DEPLOYMENT_MODE: "onprem", NEXT_PUBLIC_APP_PRODUCT: "auto" };
    const nav = computeWorkspaceNavState({
      currentApp: "ims",
      env,
      user: {
        deploymentMode: "onprem",
        product: "suite",
        allowedProducts: ["ims"],
        isOnPremAdmin: false,
        branches: [TWO_BRANCHES[0]],
      },
    });
    expect(nav.showIms).toBe(true);
    expect(nav.showBos).toBe(false);
    expect(nav.showHome).toBe(false);
    expect(nav.visible).toBe(false);
  });

  it("hides switcher bar completely for single-branch single-product non-admin On-Prem user", () => {
    const env = { NEXT_PUBLIC_DEPLOYMENT_MODE: "onprem", NEXT_PUBLIC_APP_PRODUCT: "ims" };
    const nav = computeWorkspaceNavState({
      currentApp: "ims",
      env,
      user: {
        deploymentMode: "onprem",
        product: "ims",
        isOnPremAdmin: false,
        branches: [TWO_BRANCHES[0]],
      },
    });
    expect(nav.visible).toBe(false);
  });
});
