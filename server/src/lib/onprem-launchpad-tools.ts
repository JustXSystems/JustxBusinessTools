/**
 * Keep in sync with web/lib/erp-products/onprem-tools.ts —
 * On-Prem launchpad entitlement (separate from SaaS tool licences).
 */

const SUITE_CORE: Record<"ims" | "bos", readonly string[]> = {
  ims: ["imsdealer"],
  bos: ["bos"],
};

/** Legacy modular bundle when org has no a-la-carte On-Prem tool rows. Never includes Quotation V1. */
const IMS_LEGACY_BUNDLE = [
  "imsdealer",
  "erp-crm",
  "erp-bom",
  "erp-inventory",
  "erp-purchasing",
  "erp-sales",
  "erp-field",
] as const;

const BOS_LEGACY_BUNDLE = ["bos", "erp-hrms"] as const;

export function expandOnPremLicensedToolIds(
  enabledProducts: ReadonlyArray<"ims" | "bos">,
  opts?: {
    onPremToolIds?: ReadonlyArray<string> | null;
    features?: Record<string, boolean> | null;
    legacyBundleIfEmpty?: boolean;
  },
): string[] {
  const ids = new Set<string>();
  const aLaCarte = [...new Set((opts?.onPremToolIds ?? []).map((x) => String(x).trim()).filter(Boolean))];
  const legacy = opts?.legacyBundleIfEmpty !== false && aLaCarte.length === 0;

  for (const product of enabledProducts) {
    for (const id of SUITE_CORE[product] ?? []) ids.add(id);
    if (legacy) {
      const bundle = product === "ims" ? IMS_LEGACY_BUNDLE : BOS_LEGACY_BUNDLE;
      for (const id of bundle) ids.add(id);
    }
  }

  for (const id of aLaCarte) ids.add(id);

  for (const [key, on] of Object.entries(opts?.features ?? {})) {
    if (!on) continue;
    const m = /^jbt\.tool\.(.+)$/i.exec(key) || /^tool\.(.+)$/i.exec(key);
    if (m?.[1]) ids.add(m[1].trim());
  }

  ids.delete("erp-quotation");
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
