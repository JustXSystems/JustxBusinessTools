import { ERP_PRODUCTS } from "./registry";

/** IMS-backed modular SKUs unlocked when the On-Prem lease includes IMS (or Suite). */
export const ONPREM_IMS_BUNDLE_TOOL_IDS: ReadonlyArray<string> = [
  "imsdealer",
  ...ERP_PRODUCTS.filter((p) => p.runtime.kind === "ims" && p.id !== "imsdealer").map((p) => p.id),
];

/** BOS-backed modular SKUs unlocked when the On-Prem lease includes BOS (or Suite). */
export const ONPREM_BOS_BUNDLE_TOOL_IDS: ReadonlyArray<string> = [
  "bos",
  ...ERP_PRODUCTS.filter((p) => p.runtime.kind === "bos" && p.id !== "bos").map((p) => p.id),
];

/**
 * Expand On-Prem lease product + optional feature flags into launchpad tool ids.
 * Feature keys `jbt.tool.<toolId>` or `tool.<toolId>` add any extra licensed JBT tools.
 */
export function expandOnPremLicensedToolIds(
  enabledProducts: ReadonlyArray<"ims" | "bos">,
  features?: Record<string, boolean> | null,
): string[] {
  const ids = new Set<string>();
  if (enabledProducts.includes("ims")) {
    for (const id of ONPREM_IMS_BUNDLE_TOOL_IDS) ids.add(id);
  }
  if (enabledProducts.includes("bos")) {
    for (const id of ONPREM_BOS_BUNDLE_TOOL_IDS) ids.add(id);
  }
  for (const [key, on] of Object.entries(features ?? {})) {
    if (!on) continue;
    const m = /^jbt\.tool\.(.+)$/i.exec(key) || /^tool\.(.+)$/i.exec(key);
    if (m?.[1]) ids.add(m[1].trim());
  }
  return [...ids];
}

/** Catalog rows so opt-in ERP/JBT tools appear on the On-Prem launchpad. */
export function onPremCatalogFromLicensedToolIds(
  toolIds: ReadonlyArray<string>,
): Array<{ id: string; groupName: string; sortOrder: number; available: boolean; openStandalone: boolean }> {
  return toolIds.map((id, i) => ({
    id,
    groupName: "ERP Launchpad",
    sortOrder: i * 10,
    available: true,
    openStandalone: true,
  }));
}
