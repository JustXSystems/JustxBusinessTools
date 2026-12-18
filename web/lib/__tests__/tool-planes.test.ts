import { describe, expect, it } from "vitest";
import {
  hasMissingPlane,
  planeBuyOptions,
  planeCartButtonLabel,
  planeChoiceFromMode,
  planeModeForOption,
  planeScenario,
  toolOffersPlaneUi,
} from "@/lib/tool-planes";
import { isCartPayableSku } from "@/lib/market-helpers";
import type { ToolCatalogSku } from "@/lib/types/subscription";

function sku(partial: Partial<ToolCatalogSku>): ToolCatalogSku {
  return {
    toolId: "invoice",
    name: "Invoice",
    category: "Sales",
    priceInr: 199,
    billingInterval: "month",
    includedFree: false,
    licensed: false,
    deploymentMode: "both",
    ...partial,
  };
}

describe("tool-planes", () => {
  it("offers SaaS / On-Prem / Both when nothing is held", () => {
    const opts = planeBuyOptions("none", "both");
    expect(opts.map((o) => o.id)).toEqual(["buy_saas", "buy_onprem", "buy_both"]);
  });

  it("lets SaaS-only owners add On-Prem later", () => {
    const opts = planeBuyOptions("saas_only", "both");
    expect(opts.map((o) => o.id)).toEqual(["add_onprem"]);
    expect(opts[0]?.label).toBe("On-Premise");
    expect(planeModeForOption("add_onprem")).toBe("onprem");
    expect(planeCartButtonLabel(opts[0])).toBe("Add On-Premise to cart");
    expect(planeChoiceFromMode("onprem", opts)).toBe("add_onprem");
  });

  it("lets On-Prem-only owners add Cloud SaaS later", () => {
    const opts = planeBuyOptions("onprem_only", "both");
    expect(opts.map((o) => o.id)).toEqual(["add_saas"]);
    expect(opts[0]?.label).toBe("Cloud SaaS");
    expect(planeModeForOption("add_saas")).toBe("saas");
    expect(planeCartButtonLabel(opts[0])).toBe("Add Cloud SaaS to cart");
  });

  it("respects Admin SaaS-only capability", () => {
    expect(planeBuyOptions("none", "saas").map((o) => o.id)).toEqual(["buy_saas"]);
    expect(planeBuyOptions("saas_only", "saas")).toEqual([]);
  });

  it("detects missing plane from editions", () => {
    const s = sku({
      deploymentMode: "both",
      editions: {
        saas: { held: true, until: null },
        onprem: { held: false, until: null },
      },
      licenseHeld: true,
      licensed: true,
      canConvertOrRenew: false,
    });
    expect(planeScenario({ saas: s.editions!.saas, onprem: s.editions!.onprem })).toBe("saas_only");
    expect(hasMissingPlane(s)).toBe(true);
    expect(toolOffersPlaneUi(s)).toBe(true);
    expect(isCartPayableSku(s)).toBe(true);
  });

  it("keeps fully licensed tools out of the cart unless renewing", () => {
    const s = sku({
      deploymentMode: "both",
      editions: {
        saas: { held: true, until: null },
        onprem: { held: true, until: null },
      },
      licensed: true,
      licenseHeld: true,
      canConvertOrRenew: false,
    });
    expect(isCartPayableSku(s)).toBe(false);
  });

  it("does not invent a missing On-Prem plane without edition payload", () => {
    const s = sku({ licensed: true, licenseHeld: true, deploymentMode: undefined });
    expect(hasMissingPlane(s)).toBe(false);
    expect(toolOffersPlaneUi(s)).toBe(false);
  });
});
