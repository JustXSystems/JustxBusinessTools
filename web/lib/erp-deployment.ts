import type { ErpEditions, ToolCatalogSku } from "@/lib/types/subscription";

export type ErpDeploymentMode = "saas" | "onprem" | "both";

export const ERP_SAAS_TOOL_IDS = ["imsdealer", "bos"] as const;
export const ERP_DEPLOYMENT_STORAGE_KEY = "jbt.erp.deploymentMode.v1";

export function isErpSaasToolId(toolId: string): boolean {
  return (ERP_SAAS_TOOL_IDS as readonly string[]).includes(toolId);
}

export function erpProductFromToolId(toolId: string): "ims" | "bos" | null {
  if (toolId === "imsdealer" || toolId === "ims") return "ims";
  if (toolId === "bos") return "bos";
  return null;
}

export function erpDeploymentCopy(mode: ErpDeploymentMode): { title: string; blurb: string } {
  if (mode === "onprem") {
    return {
      title: "Self-hosted On-Premise",
      blurb: "Deploy on your VPS/server with the Slim Installation Kit. License verifies online against JBT.",
    };
  }
  if (mode === "both") {
    return {
      title: "Cloud SaaS + On-Premise",
      blurb: "Use the cloud workspace now and unlock the Slim Online Installation Kit for your own server.",
    };
  }
  return {
    title: "Cloud SaaS",
    blurb: "Run IMS/BOS in your Justxsystems cloud workspace immediately after activation.",
  };
}

/** Highlight ERP SKUs in the store with deployment choices after purchase/license. */
export function erpStoreHint(
  sku: Pick<ToolCatalogSku, "toolId" | "licensed" | "name">,
  mode?: ErpDeploymentMode | null,
): string | null {
  if (!isErpSaasToolId(sku.toolId)) return null;
  if (sku.licensed) {
    return "Licensed — open Installation Kit for Self-hosted ERP, or continue in Cloud SaaS.";
  }
  if (mode === "onprem") {
    return "Self-hosted On-Premise appliance — Slim Kit unlocks after payment (no cloud workspace seat).";
  }
  if (mode === "saas") {
    return "Cloud SaaS workspace only — On-Premise kit can be unlocked later if you switch to Both.";
  }
  return "Cloud SaaS + On-Premise Slim Kit unlock after purchase or trial.";
}

export function readErpDeploymentMode(): ErpDeploymentMode {
  if (typeof window === "undefined") return "both";
  try {
    const raw = localStorage.getItem(ERP_DEPLOYMENT_STORAGE_KEY);
    if (raw === "saas" || raw === "onprem" || raw === "both") return raw;
  } catch {
    /* ignore */
  }
  return "both";
}

export function writeErpDeploymentMode(mode: ErpDeploymentMode): ErpDeploymentMode {
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(ERP_DEPLOYMENT_STORAGE_KEY, mode);
    } catch {
      /* ignore */
    }
  }
  return mode;
}

/** Where an organization stands for one ERP product (IMS / BOS). */
export type ErpScenario = "none" | "saas_only" | "onprem_only" | "both";

export function erpScenario(erp: Pick<ErpEditions, "saas" | "onprem"> | null | undefined): ErpScenario {
  const saas = Boolean(erp?.saas.held);
  const onprem = Boolean(erp?.onprem.held);
  if (saas && onprem) return "both";
  if (saas) return "saas_only";
  if (onprem) return "onprem_only";
  return "none";
}

export type ErpOptionId = "buy_saas" | "buy_onprem" | "buy_both" | "unlock_onprem" | "add_saas";

export type ErpOption = { id: ErpOptionId; label: string; hint: string };

/**
 * What can still be licensed, whatever the current state — the market and My Tools always offer the missing
 * edition(s). Nothing left to add when both are held (renewal is handled by the normal renew flow).
 */
export function erpOptions(scenario: ErpScenario): ErpOption[] {
  switch (scenario) {
    case "none":
      return [
        { id: "buy_saas", label: "Cloud SaaS", hint: "Runs in your Justxsystems cloud workspace right away" },
        { id: "buy_onprem", label: "On-Premise", hint: "Install on your own server; no cloud workspace seat" },
        { id: "buy_both", label: "Cloud + On-Premise", hint: "Cloud workspace now, plus the kit for your own server" },
      ];
    case "saas_only":
      return [{ id: "unlock_onprem", label: "Unlock On-Premise", hint: "Included with your Cloud SaaS licence — no extra payment" }];
    case "onprem_only":
      return [{ id: "add_saas", label: "Add Cloud SaaS", hint: "Adds the cloud workspace; your On-Premise licence is kept" }];
    default:
      return [];
  }
}

/** Deployment mode the purchase flow should use for an option (the server grants the matching editions). */
export function erpModeForOption(id: ErpOptionId): ErpDeploymentMode | null {
  if (id === "buy_saas") return "saas";
  if (id === "buy_onprem") return "onprem";
  if (id === "buy_both" || id === "add_saas") return "both";
  return null;
}

export function erpEditionLabel(hold: ErpEditions["saas"]): string {
  if (!hold.held) return "Not added";
  return hold.until ? `Active until ${hold.until.slice(0, 10)}` : "Active";
}