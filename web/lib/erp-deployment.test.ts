import { describe, expect, it } from "vitest";
import {
  erpDeploymentCopy,
  erpProductFromToolId,
  erpStoreHint,
  isErpSaasToolId,
} from "./erp-deployment";

describe("erp-deployment helpers (Issue #89)", () => {
  it("maps IMS/BOS SaaS tool ids", () => {
    expect(isErpSaasToolId("imsdealer")).toBe(true);
    expect(isErpSaasToolId("bos")).toBe(true);
    expect(isErpSaasToolId("invoice")).toBe(false);
    expect(erpProductFromToolId("imsdealer")).toBe("ims");
    expect(erpProductFromToolId("bos")).toBe("bos");
  });

  it("returns store hints for licensed and unlicensed ERP SKUs", () => {
    expect(erpStoreHint({ toolId: "imsdealer", licensed: false, name: "IMS" }, "both")).toContain(
      "On-Premise",
    );
    expect(erpStoreHint({ toolId: "imsdealer", licensed: false, name: "IMS" }, "onprem")).toContain(
      "Self-hosted",
    );
    expect(erpStoreHint({ toolId: "bos", licensed: true, name: "BOS" })).toContain("Installation Kit");
    expect(erpStoreHint({ toolId: "invoice", licensed: false, name: "Invoice" })).toBeNull();
  });

  it("describes deployment modes", () => {
    expect(erpDeploymentCopy("saas").title).toContain("Cloud");
    expect(erpDeploymentCopy("onprem").title).toContain("On-Premise");
    expect(erpDeploymentCopy("both").title).toContain("Cloud");
  });
});
