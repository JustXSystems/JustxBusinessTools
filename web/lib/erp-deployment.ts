import type { ToolCatalogSku } from "@/lib/types/subscription";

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
