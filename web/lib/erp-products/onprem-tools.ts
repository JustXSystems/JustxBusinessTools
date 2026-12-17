import { ERP_PRODUCTS } from "./registry";

/**
 * Suite cores unlocked by the On-Prem product SKU (IMS / BOS / Suite).
 * Modular tools and Quotation V1 are licensed separately via `onprem_tool_licenses`
 * (distinct from SaaS `profile_tool_licenses` / `org_tool_licenses`).
 */
export const ONPREM_SUITE_CORE_TOOL_IDS: Readonly<Record<"ims" | "bos", ReadonlyArray<string>>> = {
  ims: ["imsdealer"],
  bos: ["bos"],
};

/** Legacy bundle when an org has no a-la-carte On-Prem tool rows yet (compat). Never includes Quotation V1. */
export const ONPREM_IMS_LEGACY_BUNDLE_TOOL_IDS: ReadonlyArray<string> = [
  "imsdealer",
  ...ERP_PRODUCTS.filter((p) => p.runtime.kind === "ims" && p.id !== "imsdealer").map((p) => p.id),
];

export const ONPREM_BOS_LEGACY_BUNDLE_TOOL_IDS: ReadonlyArray<string> = [
  "bos",
  ...ERP_PRODUCTS.filter((p) => p.runtime.kind === "bos" && p.id !== "bos").map((p) => p.id),
];

/**
 * Expand On-Prem lease product + explicit On-Prem tool licences + optional feature flags.
 * SaaS licences are never mixed in — only On-Prem sources.
 */
export function expandOnPremLicensedToolIds(
  enabledProducts: ReadonlyArray<"ims" | "bos">,
  opts?: {
    /** Explicit a-la-carte On-Prem tool ids (from `onprem_tool_licenses` / lease). */
    onPremToolIds?: ReadonlyArray<string> | null;
    features?: Record<string, boolean> | null;
    /** When true (default), if no a-la-carte tools exist, grant the legacy modular bundle. */
    legacyBundleIfEmpty?: boolean;
  },
): string[] {
  const ids = new Set<string>();
  const aLaCarte = [...new Set((opts?.onPremToolIds ?? []).map((x) => String(x).trim()).filter(Boolean))];
  const legacy = opts?.legacyBundleIfEmpty !== false && aLaCarte.length === 0;

  for (const product of enabledProducts) {
    for (const id of ONPREM_SUITE_CORE_TOOL_IDS[product] ?? []) ids.add(id);
    if (legacy) {
      const bundle =
        product === "ims" ? ONPREM_IMS_LEGACY_BUNDLE_TOOL_IDS : ONPREM_BOS_LEGACY_BUNDLE_TOOL_IDS;
      for (const id of bundle) ids.add(id);
    }
  }

  for (const id of aLaCarte) ids.add(id);

  for (const [key, on] of Object.entries(opts?.features ?? {})) {
    if (!on) continue;
    const m = /^jbt\.tool\.(.+)$/i.exec(key) || /^tool\.(.+)$/i.exec(key);
    if (m?.[1]) ids.add(m[1].trim());
  }

  // Quotation is Quotation V1 only — never resurrect the IMS duplicate SKU.
  ids.delete("erp-quotation");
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
