import { describe, expect, it } from "vitest";
import {
  erpBuyChoiceFromMode,
  erpCloudLineLabel,
  erpEditionLabel,
  erpHybridAddSaasCopy,
  erpModeForOption,
  erpOptions,
  erpSafeCloudCartMode,
  erpScenario,
} from "@/lib/erp-deployment";
import { hasMissingErpEdition, isAvailableToAdd, isMyTool } from "@/lib/market-helpers";

const hold = (held: boolean, until: string | null = null) => ({ held, until });
const erp = (saas: boolean, onprem: boolean) => ({ product: "ims" as const, saas: hold(saas), onprem: hold(onprem) });

describe("ERP edition scenarios", () => {
  it("classifies the four states", () => {
    expect(erpScenario(erp(false, false))).toBe("none");
    expect(erpScenario(erp(true, false))).toBe("saas_only");
    expect(erpScenario(erp(false, true))).toBe("onprem_only");
    expect(erpScenario(erp(true, true))).toBe("both");
    expect(erpScenario(undefined)).toBe("none");
  });

  it("always offers whatever edition is missing; hybrid is advanced on first buy", () => {
    const none = erpOptions("none");
    expect(none.map((o) => o.id)).toEqual(["buy_saas", "buy_onprem", "buy_both"]);
    expect(none.find((o) => o.id === "buy_both")?.advanced).toBe(true);
    expect(erpOptions("saas_only").map((o) => o.id)).toEqual(["unlock_onprem"]);
    expect(erpOptions("onprem_only").map((o) => o.id)).toEqual(["add_saas"]);
    expect(erpOptions("onprem_only")[0]?.advanced).toBe(true);
    expect(erpOptions("both")).toEqual([]);
  });

  it("maps options to the purchase deployment mode", () => {
    expect(erpModeForOption("buy_saas")).toBe("saas");
    expect(erpModeForOption("buy_onprem")).toBe("onprem");
    expect(erpModeForOption("buy_both")).toBe("both");
    // Additive Cloud on existing On-Prem: charge SaaS seat only
    expect(erpModeForOption("add_saas")).toBe("saas");
    expect(erpModeForOption("unlock_onprem")).toBeNull(); // no purchase: included with Cloud SaaS
  });

  it("defaults buy choice to single edition, not hybrid", () => {
    expect(erpBuyChoiceFromMode("saas")).toBe("buy_saas");
    expect(erpBuyChoiceFromMode("onprem")).toBe("buy_onprem");
    expect(erpBuyChoiceFromMode("both")).toBe("buy_both");
  });

  it("frames hybrid add-SaaS as optional value", () => {
    const copy = erpHybridAddSaasCopy();
    expect(copy.cta).toMatch(/hybrid/i);
    expect(copy.blurb.toLowerCase()).toMatch(/not incomplete|optional|keep your on-premise/);
  });

  it("labels an edition", () => {
    expect(erpEditionLabel(hold(false))).toBe("Not added");
    expect(erpEditionLabel(hold(true))).toBe("Active");
    expect(erpEditionLabel(hold(true, "2027-02-01T00:00:00.000Z"))).toBe("Active until 2027-02-01");
  });

  it("renew/add cloud never re-bills held On-Prem (stays saas even if preferred both)", () => {
    expect(erpSafeCloudCartMode(erp(false, true), "both")).toBe("saas");
    expect(erpSafeCloudCartMode(erp(true, true), "both")).toBe("saas");
    expect(erpSafeCloudCartMode(erp(false, false), "both")).toBe("both");
    expect(erpSafeCloudCartMode(erp(false, false), "onprem")).toBe("onprem");
    expect(erpCloudLineLabel("BOS", true)).toBe("BOS (Cloud SaaS seat)");
    expect(erpCloudLineLabel("BOS", false)).toBe("BOS (Cloud SaaS)");
  });
});

describe("ERP ownership in the market", () => {
  const base = { licensed: false, includedFree: false, licenseHeld: false };

  it("an On-Premise licence alone means the organization owns the product", () => {
    expect(isMyTool({ ...base, erp: erp(false, true) })).toBe(true);
    expect(isMyTool({ ...base, erp: erp(false, false) })).toBe(false);
  });

  it("a product missing one edition is still available to add", () => {
    const saasOnly = { ...base, licensed: true, licenseHeld: true, erp: erp(true, false) };
    expect(hasMissingErpEdition(saasOnly)).toBe(true);
    expect(isAvailableToAdd(saasOnly)).toBe(true);
    const both = { ...saasOnly, erp: erp(true, true) };
    expect(isAvailableToAdd(both)).toBe(false);
    expect(isAvailableToAdd({ ...base })).toBe(true); // an ordinary unowned tool
  });
});
