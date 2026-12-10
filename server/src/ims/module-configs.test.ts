import { describe, expect, it } from "vitest";
import {
  billAutoApproves,
  creditLimitBreached,
  DEFAULT_IMS_MODULE_CONFIGS,
  exceedingDiscountPct,
  mergeModuleConfigs,
  ModuleConfigsInput,
  normalizeModuleConfigs,
  stockCheckAutoApproves,
} from "./module-configs.js";

describe("IMS module configs", () => {
  it("returns full defaults for null/empty/invalid input", () => {
    expect(normalizeModuleConfigs(null)).toEqual(DEFAULT_IMS_MODULE_CONFIGS);
    expect(normalizeModuleConfigs(undefined)).toEqual(DEFAULT_IMS_MODULE_CONFIGS);
    expect(normalizeModuleConfigs("{bad json")).toEqual(DEFAULT_IMS_MODULE_CONFIGS);
    expect(normalizeModuleConfigs([])).toEqual(DEFAULT_IMS_MODULE_CONFIGS);
  });

  it("deep-merges partial module patches without clobbering sibling modules", () => {
    const first = mergeModuleConfigs(DEFAULT_IMS_MODULE_CONFIGS, {
      inventory: { defaultUnit: "nos", stockCheckAutoApproveMax: 2500, requireSerialsOnOut: true },
      sales: { creditLimitAction: "block", maxDiscountPct: 15 },
    });
    expect(first.inventory).toEqual({ defaultUnit: "nos", stockCheckAutoApproveMax: 2500, requireSerialsOnOut: true });
    expect(first.sales.creditLimitAction).toBe("block");
    expect(first.sales.maxDiscountPct).toBe(15);
    expect(first.sales.posDefaultCustomer).toBe("Walk-in Customer");
    expect(first.closing).toEqual(DEFAULT_IMS_MODULE_CONFIGS.closing);
    expect(first.crm).toEqual(DEFAULT_IMS_MODULE_CONFIGS.crm);

    const second = mergeModuleConfigs(first, {
      closing: { varianceNoteThreshold: 10, varianceAlertThreshold: 500 },
      field: { maxAccuracyM: 120, minStepM: 30, maxSpeedKmh: 110, requireGpsOnCheckin: true },
      helpdesk: { defaultCategory: "sales", defaultPriority: "high", slaHours: 12, defaultAssigneeUserId: 7 },
    });
    expect(second.inventory.defaultUnit).toBe("nos");
    expect(second.sales.creditLimitAction).toBe("block");
    expect(second.closing).toEqual({ varianceNoteThreshold: 10, varianceAlertThreshold: 500 });
    expect(second.field.maxAccuracyM).toBe(120);
    expect(second.field.requireGpsOnCheckin).toBe(true);
    expect(second.helpdesk).toEqual({
      defaultCategory: "sales",
      defaultPriority: "high",
      slaHours: 12,
      defaultAssigneeUserId: 7,
    });

    const crmPatched = mergeModuleConfigs(second, {
      crm: {
        requireBuyingCommitteeOnHighValue: true,
        highValueWonContactInr: 250_000,
        showAutomation: false,
        hotDealProbability: 75,
        atRiskAfterOverdueDays: 45,
        forecastHorizonMonths: 6,
      },
    });
    expect(second.crm.dealIntelligenceEnabled).toBe(true);
    expect(crmPatched.crm.dealIntelligenceEnabled).toBe(true);
    expect(crmPatched.crm.forecastHorizonMonths).toBe(6);
    expect(crmPatched.crm.dealScoreWeightActivity).toBe(25);
    expect(crmPatched.crm.requireBuyingCommitteeOnHighValue).toBe(true);
    expect(crmPatched.crm.highValueWonContactInr).toBe(250_000);
    expect(crmPatched.crm.digestPushEnabled).toBe(true);
    expect(crmPatched.crm.enabled).toBe(true);
    expect(crmPatched.crm.showAutomation).toBe(false);
    expect(crmPatched.crm.hotDealProbability).toBe(75);
    expect(crmPatched.crm.atRiskAfterOverdueDays).toBe(45);
  });

  it("validates and clamps bounds safely", () => {
    const parsed = ModuleConfigsInput.parse({
      purchasing: { billApprovalLimit: 10000, poAutoCreateBill: false, defaultCreditLimit: 50000 },
      bom: { defaultMarginPct: 12.5, defaultTaxPct: 18, defaultValidityDays: 30, defaultConvertMode: "explode_lines" },
    });
    const norm = normalizeModuleConfigs(parsed);
    expect(norm.purchasing).toEqual({ billApprovalLimit: 10000, poAutoCreateBill: false, defaultCreditLimit: 50000 });
    expect(norm.bom.defaultMarginPct).toBe(12.5);
    expect(norm.bom.defaultTaxPct).toBe(18);
    expect(norm.bom.defaultValidityDays).toBe(30);
    expect(norm.bom.defaultConvertMode).toBe("explode_lines");

    const clamped = normalizeModuleConfigs({
      field: { maxAccuracyM: 1, minStepM: 99999, maxSpeedKmh: 9999 },
      helpdesk: { slaHours: 0, defaultCategory: "nonexistent" },
      sales: { creditLimitAction: "invalid", maxDiscountPct: 250 },
    });
    expect(clamped.field.maxAccuracyM).toBe(10);
    expect(clamped.field.minStepM).toBe(1000);
    expect(clamped.field.maxSpeedKmh).toBe(500);
    expect(clamped.helpdesk.slaHours).toBe(1);
    expect(clamped.helpdesk.defaultCategory).toBe("general");
    expect(clamped.sales.creditLimitAction).toBe("warn");
    expect(clamped.sales.maxDiscountPct).toBe(100);
  });

  it("evaluates bill auto-approval, stock check auto-approval, discount cap, and credit limit breach", () => {
    expect(billAutoApproves(5000, 0)).toBe(false);
    expect(billAutoApproves(4999.99, 5000)).toBe(true);
    expect(billAutoApproves(5000, 5000)).toBe(false);

    expect(stockCheckAutoApproves(0, 0)).toBe(false);
    expect(stockCheckAutoApproves(-250, 500)).toBe(true);
    expect(stockCheckAutoApproves(500.01, 500)).toBe(false);

    expect(exceedingDiscountPct([{ discountPct: 5 }, { discountPct: 12 }], 15)).toBeNull();
    expect(exceedingDiscountPct([{ discountPct: 5 }, { discountPct: 22.5 }], 15)).toBe(22.5);
    expect(exceedingDiscountPct([{ discountPct: 99 }], 100)).toBeNull();

    expect(creditLimitBreached("warn", 10000, 9000, 5000)).toBe(false);
    expect(creditLimitBreached("off", 10000, 9000, 5000)).toBe(false);
    expect(creditLimitBreached("block", null, 9000, 5000)).toBe(false);
    expect(creditLimitBreached("block", 0, 9000, 5000)).toBe(false);
    expect(creditLimitBreached("block", 10000, 4000, 6000)).toBe(false);
    expect(creditLimitBreached("block", 10000, 4000, 6001)).toBe(true);
  });
});
