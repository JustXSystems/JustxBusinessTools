import { describe, expect, it } from "vitest";
import {
  defaultOnPremLandingPath,
  formatLicenseErrorMessage,
  getAppProduct,
  getDeploymentMode,
  isBlockedOnPremPath,
  isOnPremDeployment,
  isProductEnabled,
  resolveEffectiveOnPremProduct,
} from "./deployment-mode";

describe("deployment-mode helpers (SaaS vs On-Premise)", () => {
  it("defaults to SaaS mode with zero blocked paths", () => {
    const env = {};
    expect(getDeploymentMode(env)).toBe("saas");
    expect(isOnPremDeployment(env)).toBe(false);
    expect(getAppProduct(env)).toBe("jbt");
    expect(isProductEnabled("ims", env)).toBe(true);
    expect(isProductEnabled("bos", env)).toBe(true);
    expect(isBlockedOnPremPath("/admin", env)).toBe(false);
    expect(isBlockedOnPremPath("/subscription", env)).toBe(false);
  });

  it("gates SaaS-only and non-installed product routes in On-Premise mode", () => {
    const imsEnv = { NEXT_PUBLIC_DEPLOYMENT_MODE: "onprem", NEXT_PUBLIC_APP_PRODUCT: "ims" };
    expect(isOnPremDeployment(imsEnv)).toBe(true);
    expect(isProductEnabled("ims", imsEnv)).toBe(true);
    expect(isProductEnabled("bos", imsEnv)).toBe(false);
    expect(defaultOnPremLandingPath(getAppProduct(imsEnv))).toBe("/");
    expect(isBlockedOnPremPath("/admin", imsEnv)).toBe(true);
    expect(isBlockedOnPremPath("/subscription", imsEnv)).toBe(true);
    expect(isBlockedOnPremPath("/register", imsEnv)).toBe(true);
    expect(isBlockedOnPremPath("/bos", imsEnv)).toBe(true);
    expect(isBlockedOnPremPath("/hrms", imsEnv)).toBe(true);
    expect(isBlockedOnPremPath("/ims", imsEnv)).toBe(false);
    expect(isBlockedOnPremPath("/crm", imsEnv)).toBe(false);
    expect(isBlockedOnPremPath("/tools/quotationv1", imsEnv)).toBe(false);
    expect(isBlockedOnPremPath("/setup", imsEnv)).toBe(false);
    expect(isBlockedOnPremPath("/onprem-admin", imsEnv)).toBe(false);

    const bosEnv = { NEXT_PUBLIC_DEPLOYMENT_MODE: "onprem", NEXT_PUBLIC_APP_PRODUCT: "bos" };
    expect(isProductEnabled("bos", bosEnv)).toBe(true);
    expect(isProductEnabled("ims", bosEnv)).toBe(false);
    expect(defaultOnPremLandingPath(getAppProduct(bosEnv))).toBe("/");
    expect(isBlockedOnPremPath("/ims", bosEnv)).toBe(true);
    expect(isBlockedOnPremPath("/crm", bosEnv)).toBe(true);
    expect(isBlockedOnPremPath("/bos", bosEnv)).toBe(false);
    expect(isBlockedOnPremPath("/hrms", bosEnv)).toBe(false);

    const suiteEnv = { NEXT_PUBLIC_DEPLOYMENT_MODE: "onprem", NEXT_PUBLIC_APP_PRODUCT: "suite" };
    expect(isProductEnabled("ims", suiteEnv)).toBe(true);
    expect(isProductEnabled("bos", suiteEnv)).toBe(true);
    expect(defaultOnPremLandingPath(getAppProduct(suiteEnv))).toBe("/");
    expect(isBlockedOnPremPath("/ims", suiteEnv)).toBe(false);
    expect(isBlockedOnPremPath("/bos", suiteEnv)).toBe(false);
    expect(isBlockedOnPremPath("/admin", suiteEnv)).toBe(true);
  });

  it("resolves dynamic licensed product cleanly when NEXT_PUBLIC_APP_PRODUCT=auto", () => {
    const autoEnv = { NEXT_PUBLIC_DEPLOYMENT_MODE: "onprem", NEXT_PUBLIC_APP_PRODUCT: "auto" };
    expect(getAppProduct(autoEnv)).toBe("auto");
    expect(resolveEffectiveOnPremProduct("ims", autoEnv)).toBe("ims");
    expect(isProductEnabled("ims", autoEnv, "ims")).toBe(true);
    expect(isProductEnabled("bos", autoEnv, "ims")).toBe(false);
    expect(isBlockedOnPremPath("/bos", autoEnv, "ims")).toBe(true);
    expect(defaultOnPremLandingPath(resolveEffectiveOnPremProduct("ims", autoEnv))).toBe("/");

    expect(resolveEffectiveOnPremProduct("suite", autoEnv)).toBe("suite");
    expect(isProductEnabled("ims", autoEnv, "suite")).toBe(true);
    expect(isProductEnabled("bos", autoEnv, "suite")).toBe(true);
    expect(isBlockedOnPremPath("/bos", autoEnv, "suite")).toBe(false);
    expect(defaultOnPremLandingPath(resolveEffectiveOnPremProduct("suite", autoEnv))).toBe("/");
  });

  it("reads literal process.env.NEXT_PUBLIC_* when env arg is omitted (required for Next.js client inlining)", () => {
    const prevMode = process.env.NEXT_PUBLIC_DEPLOYMENT_MODE;
    const prevProd = process.env.NEXT_PUBLIC_APP_PRODUCT;
    try {
      process.env.NEXT_PUBLIC_DEPLOYMENT_MODE = "onprem";
      process.env.NEXT_PUBLIC_APP_PRODUCT = "suite";
      expect(getDeploymentMode()).toBe("onprem");
      expect(isOnPremDeployment()).toBe(true);
      expect(getAppProduct()).toBe("suite");
      expect(isProductEnabled("ims")).toBe(true);
      expect(isProductEnabled("bos")).toBe(true);
    } finally {
      if (prevMode === undefined) delete process.env.NEXT_PUBLIC_DEPLOYMENT_MODE;
      else process.env.NEXT_PUBLIC_DEPLOYMENT_MODE = prevMode;
      if (prevProd === undefined) delete process.env.NEXT_PUBLIC_APP_PRODUCT;
      else process.env.NEXT_PUBLIC_APP_PRODUCT = prevProd;
    }
  });

  it("formats actionable license and SSO error codes", () => {
    expect(formatLicenseErrorMessage("LICENSE_EXPIRED")).toContain("expired");
    expect(formatLicenseErrorMessage("LICENSE_REVOKED")).toContain("revoked");
    expect(formatLicenseErrorMessage("CLOCK_TAMPER_DETECTED")).toContain("NTP");
    expect(formatLicenseErrorMessage("SSO_REQUIRED")).toContain("Corporate SSO");
  });
});
