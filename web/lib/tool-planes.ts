import type { ErpDeploymentMode } from "@/lib/erp-deployment";
import type { ToolCatalogSku } from "@/lib/types/subscription";

export type ToolDeploymentCapability = "saas" | "onprem" | "both";
export type PlaneScenario = "none" | "saas_only" | "onprem_only" | "both";

export type PlaneHold = { held: boolean; until: string | null };

export type PlaneOptionId = "buy_saas" | "buy_onprem" | "buy_both" | "add_onprem" | "add_saas";

export type PlaneOption = { id: PlaneOptionId; label: string; hint: string; advanced?: boolean };

/** Admin capability for the SKU (defaults to both when omitted — matches Host registry). */
export function toolDeploymentCapability(
  sku: Pick<ToolCatalogSku, "deploymentMode"> | null | undefined,
): ToolDeploymentCapability {
  const m = sku?.deploymentMode;
  if (m === "saas" || m === "onprem" || m === "both") return m;
  return "both";
}

type PlaneHoldSku = Pick<ToolCatalogSku, "editions" | "erp"> &
  Partial<Pick<ToolCatalogSku, "licenseHeld" | "licensed">>;

export function planeHolds(sku: PlaneHoldSku): { saas: PlaneHold; onprem: PlaneHold } {
  if (sku.editions) return { saas: sku.editions.saas, onprem: sku.editions.onprem };
  if (sku.erp) return { saas: sku.erp.saas, onprem: sku.erp.onprem };
  const saasHeld = Boolean(sku.licenseHeld ?? sku.licensed);
  return {
    saas: { held: saasHeld, until: null },
    onprem: { held: false, until: null },
  };
}

export function planeScenario(holds: { saas: PlaneHold; onprem: PlaneHold }): PlaneScenario {
  const saas = holds.saas.held;
  const onprem = holds.onprem.held;
  if (saas && onprem) return "both";
  if (saas) return "saas_only";
  if (onprem) return "onprem_only";
  return "none";
}

export function planeScenarioForSku(sku: PlaneHoldSku): PlaneScenario {
  return planeScenario(planeHolds(sku));
}

/** True when the product can still be licensed on at least one plane. */
export function hasMissingPlane(
  sku: Pick<ToolCatalogSku, "deploymentMode" | "editions" | "erp" | "licenseHeld" | "licensed" | "includedFree">,
): boolean {
  if (sku.includedFree) return false;
  const cap = toolDeploymentCapability(sku);
  const holds = planeHolds(sku);
  if (cap === "saas") return !holds.saas.held;
  if (cap === "onprem") return !holds.onprem.held;
  // Both planes: without server edition payload, don't invent a missing On-Prem hold.
  if (!sku.editions && !sku.erp) return !holds.saas.held;
  return !holds.saas.held || !holds.onprem.held;
}

/**
 * What the buyer can still choose. Capability (Admin) filters planes;
 * held editions remove already-owned options so the other plane stays buyable later.
 */
export function planeBuyOptions(
  scenario: PlaneScenario,
  capability: ToolDeploymentCapability = "both",
): PlaneOption[] {
  const allowSaas = capability === "saas" || capability === "both";
  const allowOnprem = capability === "onprem" || capability === "both";

  switch (scenario) {
    case "none": {
      const opts: PlaneOption[] = [];
      if (allowSaas) {
        opts.push({
          id: "buy_saas",
          label: "Cloud SaaS",
          hint: "Runs in your Justxsystems cloud workspace right away",
        });
      }
      if (allowOnprem) {
        opts.push({
          id: "buy_onprem",
          label: "On-Premise",
          hint: "Install on your Host; licence syncs with Justxsystems Online",
        });
      }
      if (allowSaas && allowOnprem) {
        opts.push({
          id: "buy_both",
          label: "Both",
          hint: "Cloud seat plus On-Prem Host package in one purchase",
          advanced: true,
        });
      }
      return opts;
    }
    case "saas_only":
      return allowOnprem
        ? [
            {
              id: "add_onprem",
              // Keep label plane-only — CTAs prepend "Add … to cart" themselves.
              label: "On-Premise",
              hint: "You already have Cloud SaaS — license On-Prem for your Host",
            },
          ]
        : [];
    case "onprem_only":
      return allowSaas
        ? [
            {
              id: "add_saas",
              label: "Cloud SaaS",
              hint: "You already have On-Prem — add a cloud workspace seat",
            },
          ]
        : [];
    default:
      return [];
  }
}

export function planeModeForOption(id: PlaneOptionId): ErpDeploymentMode | null {
  if (id === "buy_saas" || id === "add_saas") return "saas";
  if (id === "buy_onprem" || id === "add_onprem") return "onprem";
  if (id === "buy_both") return "both";
  return null;
}

/** Preferred radio id for a remembered cart/global mode given the options still on offer. */
export function planeChoiceFromMode(
  mode: ErpDeploymentMode,
  available?: ReadonlyArray<Pick<PlaneOption, "id">>,
): PlaneOptionId {
  const prefer: PlaneOptionId[] =
    mode === "onprem"
      ? ["buy_onprem", "add_onprem"]
      : mode === "both"
        ? ["buy_both"]
        : ["buy_saas", "add_saas"];
  if (available?.length) {
    for (const id of prefer) {
      if (available.some((o) => o.id === id)) return id;
    }
    return available[0]!.id;
  }
  return prefer[0]!;
}

/** Cart CTA copy — never doubles "Add" when the option label already implies purchase. */
export function planeCartButtonLabel(option: Pick<PlaneOption, "id" | "label"> | null | undefined): string {
  if (!option) return "Add to cart";
  return `Add ${option.label} to cart`;
}

/** Show the SaaS / On-Prem / Both picker (or add-missing-plane actions). */
export function toolOffersPlaneUi(
  sku: Pick<ToolCatalogSku, "deploymentMode" | "editions" | "erp" | "includedFree" | "toolId">,
): boolean {
  if (sku.includedFree) return false;
  const cap = toolDeploymentCapability(sku);
  if (cap === "saas") return false; // SaaS-only SKU — no plane UI
  // Prefer explicit Admin mode or edition payload; default "both" with editions from API.
  if (sku.deploymentMode == null && !sku.editions && !sku.erp) return false;
  return planeBuyOptions(planeScenarioForSku(sku), cap).length > 0;
}
