import { describe, expect, it } from "vitest";
import {
  ERP_PRODUCTS,
  ERP_PRODUCT_IDS,
  getErpProduct,
  withErpProductDisplayNames,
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
    expect(ERP_PRODUCT_IDS).toContain("quotationv1");
    expect(ERP_PRODUCT_IDS).not.toContain("erp-quotation");
    expect(ERP_PRODUCT_IDS).toContain("erp-inventory");
    expect(ERP_PRODUCT_IDS).toContain("erp-hrms");
    expect(new Set(ERP_PRODUCT_IDS).size).toBe(ERP_PRODUCTS.length);
  });

  it("scopes CRM / BOM to IMS modules; Quotation is Quotation V1 (native)", () => {
    const crm = imsModulesForProduct("erp-crm");
    expect(crm?.has("accounts")).toBe(true);
    expect(crm?.has("bom")).toBe(false);

    const bom = imsModulesForProduct("erp-bom");
    expect(bom?.has("bom")).toBe(true);
    expect(bom?.has("bomDc")).toBe(true);
    expect(bom?.has("accounts")).toBe(false);

    expect(getErpProduct("quotationv1")?.runtime.kind).toBe("native");
    expect(imsModulesForProduct("quotationv1")).toBeNull();
    expect(imsModulesForProduct("imsdealer")).toBeNull();
  });

  it("exposes launchpad settings tabs per product", () => {
    expect(settingsTabsForProduct("erp-crm")).toContain("crm");
    expect(settingsTabsForProduct("erp-bom")).toContain("bom");
    expect(settingsTabsForProduct("quotationv1")).toContain("company");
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

  it("overlays admin SKU product names onto launchpad labels", () => {
    const named = withErpProductDisplayNames(ERP_PRODUCTS, {
      quotationv1: "Quotation Creator",
      imsdealer: "Dealer IMS",
    });
    expect(named.find((p) => p.id === "quotationv1")?.name).toBe("Quotation Creator");
    expect(named.find((p) => p.id === "quotationv1")?.shortName).toBe("Quotation Creator");
    expect(named.find((p) => p.id === "imsdealer")?.name).toBe("Dealer IMS");
    expect(named.find((p) => p.id === "bos")?.name).toBe(getErpProduct("bos")?.name);
  });
});
