import type { ToolCatalogSku } from "@/lib/types/subscription";

export type ErpDeploymentMode = "saas" | "onprem" | "both";

export const ERP_SAAS_TOOL_IDS = ["imsdealer", "bos"] as const;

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
export function erpStoreHint(sku: Pick<ToolCatalogSku, "toolId" | "licensed" | "name">): string | null {
  if (!isErpSaasToolId(sku.toolId)) return null;
  if (sku.licensed) {
    return "Licensed — open Installation Kit for Self-hosted ERP, or continue in Cloud SaaS.";
  }
  return "Includes Cloud SaaS access. On-Premise Slim Kit unlocks after purchase or trial.";
}
