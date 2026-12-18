import { describe, expect, it } from "vitest";
import {
  applyToolDeploymentOverrides,
  deploymentsFromMode,
  getToolPackage,
  listOnPremCapablePackages,
  parseToolDeploymentMode,
  resetToolPackageRegistryForTests,
  setToolDeploymentModeOverride,
} from "./index.js";

describe("deployment mode helpers", () => {
  it("parses and maps modes to deployments arrays", () => {
    expect(parseToolDeploymentMode("SaaS")).toBe("saas");
    expect(parseToolDeploymentMode("on-prem")).toBe("onprem");
    expect(parseToolDeploymentMode("")).toBe("both");
    expect(deploymentsFromMode("saas")).toEqual(["saas"]);
    expect(deploymentsFromMode("onprem")).toEqual(["onprem"]);
    expect(deploymentsFromMode("both")).toEqual(["saas", "onprem"]);
  });

  it("admin overrides control On-Prem capability in the package registry", () => {
    resetToolPackageRegistryForTests();
    expect(getToolPackage("invoice")?.deployments).toEqual(["saas", "onprem"]);

    setToolDeploymentModeOverride("invoice", "saas");
    expect(getToolPackage("invoice")?.deployments).toEqual(["saas"]);
    expect(listOnPremCapablePackages().some((p) => p.toolId === "invoice")).toBe(false);

    setToolDeploymentModeOverride("invoice", "onprem");
    expect(getToolPackage("invoice")?.deployments).toEqual(["onprem"]);
    expect(listOnPremCapablePackages().some((p) => p.toolId === "invoice")).toBe(true);

    applyToolDeploymentOverrides(null);
    resetToolPackageRegistryForTests();
    expect(getToolPackage("invoice")?.deployments).toEqual(["saas", "onprem"]);
  });
});
