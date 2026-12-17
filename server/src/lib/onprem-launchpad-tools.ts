/** Keep in sync with web/lib/erp-products/onprem-tools.ts — On-Prem launchpad entitlement expansion. */

const IMS_BUNDLE = [
  "imsdealer",
  "erp-crm",
  "erp-quotation",
  "erp-bom",
  "erp-inventory",
  "erp-purchasing",
  "erp-sales",
  "erp-field",
] as const;

const BOS_BUNDLE = ["bos", "erp-hrms"] as const;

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
    for (const id of IMS_BUNDLE) ids.add(id);
  }
  if (enabledProducts.includes("bos")) {
    for (const id of BOS_BUNDLE) ids.add(id);
  }
  for (const [key, on] of Object.entries(features ?? {})) {
    if (!on) continue;
    const m = /^jbt\.tool\.(.+)$/i.exec(key) || /^tool\.(.+)$/i.exec(key);
    if (m?.[1]) ids.add(m[1].trim());
  }
  return [...ids];
}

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
