import { describe, expect, it } from "vitest";
import {
  ERP_PRODUCTS,
  ERP_PRODUCT_IDS,
  getErpProduct,
  imsModulesForProduct,
  isErpProductId,
  orderErpProductsForLaunchpad,
  settingsTabsForProduct,
} from "./index";

describe("ERP product registry", () => {
  it("registers suites plus modular sellable products", () => {
    expect(ERP_PRODUCT_IDS).toContain("imsdealer");
    expect(ERP_PRODUCT_IDS).toContain("bos");
    expect(ERP_PRODUCT_IDS).toContain("erp-crm");
    expect(ERP_PRODUCT_IDS).toContain("erp-bom");
    expect(ERP_PRODUCT_IDS).toContain("erp-quotation");
    expect(ERP_PRODUCT_IDS).toContain("erp-inventory");
    expect(ERP_PRODUCT_IDS).toContain("erp-hrms");
    expect(new Set(ERP_PRODUCT_IDS).size).toBe(ERP_PRODUCTS.length);
  });

  it("scopes CRM / BOM / Quotation to IMS module allowlists", () => {
    const crm = imsModulesForProduct("erp-crm");
    expect(crm?.has("accounts")).toBe(true);
    expect(crm?.has("bom")).toBe(false);

    const bom = imsModulesForProduct("erp-bom");
    expect(bom?.has("bom")).toBe(true);
    expect(bom?.has("accounts")).toBe(false);

    const quote = imsModulesForProduct("erp-quotation");
    expect(quote?.has("quotations")).toBe(true);

    expect(imsModulesForProduct("imsdealer")).toBeNull();
  });

  it("exposes launchpad settings tabs per product", () => {
    expect(settingsTabsForProduct("erp-crm")).toContain("crm");
    expect(settingsTabsForProduct("erp-bom")).toContain("bom");
    expect(settingsTabsForProduct("erp-hrms")).toContain("hrpolicy");
    expect(getErpProduct("erp-hrms")?.runtime.kind).toBe("bos");
    expect(isErpProductId("erp-field")).toBe(true);
    expect(isErpProductId("gstcalc")).toBe(false);
  });

  it("orders launchpad with pins and hides", () => {
    const ordered = orderErpProductsForLaunchpad(ERP_PRODUCTS, {
      pinnedIds: ["erp-crm"],
      orderIds: ["erp-bom"],
      hiddenIds: ["erp-field"],
    });
    expect(ordered[0]?.id).toBe("erp-crm");
    expect(ordered.some((p) => p.id === "erp-field")).toBe(false);
    expect(ordered.findIndex((p) => p.id === "erp-bom")).toBeLessThan(
      ordered.findIndex((p) => p.id === "imsdealer"),
    );
  });
});
