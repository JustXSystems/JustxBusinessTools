import type { ErpEditions, ToolCatalogSku } from "@/lib/types/subscription";
import { ERP_PRODUCT_IDS, ERP_SUITE_PRODUCT_IDS, getErpProduct } from "@/lib/erp-products";

export type ErpDeploymentMode = "saas" | "onprem" | "both";

/** Suite SKUs (IMS / BOS) that unlock installation kit + hybrid editions. */
export const ERP_SAAS_TOOL_IDS = ["imsdealer", "bos"] as const;

/** Every sellable ERP launchpad product (suites + modular tools). */
export const ERP_LAUNCHPAD_TOOL_IDS = ERP_PRODUCT_IDS;

export const ERP_DEPLOYMENT_STORAGE_KEY = "jbt.erp.deploymentMode.v1";

export function isErpSaasToolId(toolId: string): boolean {
  return (ERP_SAAS_TOOL_IDS as readonly string[]).includes(toolId);
}

export function isErpLaunchpadToolId(toolId: string): boolean {
  return (ERP_LAUNCHPAD_TOOL_IDS as readonly string[]).includes(toolId);
}

export function erpProductFromToolId(toolId: string): "ims" | "bos" | null {
  if (toolId === "imsdealer" || toolId === "ims") return "ims";
  if (toolId === "bos") return "bos";
  const p = getErpProduct(toolId);
  if (!p) return null;
  if (p.runtime.kind === "ims") return "ims";
  if (p.runtime.kind === "bos") return "bos";
  return null;
}

export function isErpSuiteToolId(toolId: string): boolean {
  return ERP_SUITE_PRODUCT_IDS.has(toolId);
}

export function erpDeploymentCopy(mode: ErpDeploymentMode): { title: string; blurb: string } {
  if (mode === "onprem") {
    return {
      title: "Self-hosted On-Premise",
      blurb:
        "Install on your own VPS or server with the Installation Kit. The license still checks in online with Justxsystems.",
    };
  }
  if (mode === "both") {
    return {
      title: "Hybrid (Cloud + On-Premise)",
      blurb:
        "Advanced: Cloud for HQ or remote teams, plus a server for plant or private network. Most teams choose one edition first.",
    };
  }
  return {
    title: "Cloud SaaS",
    blurb: "Use IMS and BOS in your Justxsystems cloud workspace right after payment — no server to install.",
  };
}

/**
 * Value proposition when On-Premise is already active and Cloud SaaS is optional.
 * Hybrid is capable but niche — never framed as required.
 */
export function erpHybridAddSaasCopy(): { title: string; blurb: string; cta: string } {
  return {
    title: "Optional hybrid — Cloud SaaS",
    blurb:
      "Keep your On-Premise appliance. Add Cloud SaaS only if HQ or remote teams need a managed workspace (updates, browser access). You are not incomplete without it.",
    cta: "Add Cloud SaaS (hybrid)",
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
    return "Cloud SaaS workspace only — On-Premise kit can be unlocked later (included with paid Cloud).";
  }
  return "Hybrid: Cloud workspace now plus On-Premise kit — for HQ + plant / migration. Most buyers pick one edition.";
}

/**
 * Default for new sessions: single-edition Cloud SaaS.
 * Hybrid ("both") stays available as an explicit advanced choice — never the silent default.
 */
export function readErpDeploymentMode(): ErpDeploymentMode {
  if (typeof window === "undefined") return "saas";
  try {
    const raw = localStorage.getItem(ERP_DEPLOYMENT_STORAGE_KEY);
    if (raw === "saas" || raw === "onprem" || raw === "both") return raw;
  } catch {
    /* ignore */
  }
  return "saas";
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

export type ErpOption = { id: ErpOptionId; label: string; hint: string; advanced?: boolean };

/**
 * What can still be licensed. First purchase offers single editions first; hybrid is advanced.
 * On-Prem-only → optional additive Cloud SaaS (priced as cloud seat only).
 */
export function erpOptions(scenario: ErpScenario): ErpOption[] {
  switch (scenario) {
    case "none":
      return [
        { id: "buy_saas", label: "Cloud SaaS", hint: "Runs in your Justxsystems cloud workspace right away" },
        { id: "buy_onprem", label: "On-Premise", hint: "Install on your own server; no cloud workspace seat" },
        {
          id: "buy_both",
          label: "Hybrid",
          hint: "Advanced: cloud for HQ/remote + appliance for plant/private network. Most orgs pick one first.",
          advanced: true,
        },
      ];
    case "saas_only":
      return [
        {
          id: "unlock_onprem",
          label: "Unlock On-Premise",
          hint: "Included with your Cloud SaaS licence — no extra payment",
        },
      ];
    case "onprem_only":
      return [
        {
          id: "add_saas",
          label: "Add Cloud SaaS (hybrid)",
          hint: erpHybridAddSaasCopy().blurb,
          advanced: true,
        },
      ];
    default:
      return [];
  }
}

/**
 * Purchase deployment mode for an option.
 * add_saas → "saas" so checkout charges only the cloud seat (On-Prem already held stays as-is).
 * buy_both → "both" for first-time hybrid purchase (cloud + On-Prem list).
 */
export function erpModeForOption(id: ErpOptionId): ErpDeploymentMode | null {
  if (id === "buy_saas" || id === "add_saas") return "saas";
  if (id === "buy_onprem") return "onprem";
  if (id === "buy_both") return "both";
  return null;
}

/** Map remembered erpMode to a first-purchase radio option (hybrid only when explicitly stored). */
export function erpBuyChoiceFromMode(mode: ErpDeploymentMode): ErpOptionId {
  if (mode === "onprem") return "buy_onprem";
  if (mode === "both") return "buy_both";
  return "buy_saas";
}

export function erpEditionLabel(hold: ErpEditions["saas"]): string {
  if (!hold.held) return "Not added";
  return hold.until ? `Active until ${hold.until.slice(0, 10)}` : "Active";
}

/**
 * Cart/quote mode for adding or renewing a Cloud seat.
 * If On-Premise is already held, always use "saas" so we never re-bill the appliance
 * (Hybrid "both" is only for first-time dual purchase).
 */
export function erpSafeCloudCartMode(
  erp: Pick<ErpEditions, "onprem"> | null | undefined,
  preferred: ErpDeploymentMode = "saas",
): ErpDeploymentMode {
  if (erp?.onprem?.held) return "saas";
  if (preferred === "onprem" || preferred === "both" || preferred === "saas") return preferred;
  return "saas";
}

/** Display name suffix for checkout/cart when mode is cloud-only. */
export function erpCloudLineLabel(baseName: string, onpremHeld: boolean): string {
  if (/cloud|on-prem|hybrid/i.test(baseName)) return baseName;
  return onpremHeld ? `${baseName} (Cloud SaaS seat)` : `${baseName} (Cloud SaaS)`;
}
