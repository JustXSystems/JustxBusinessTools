/**
 * On-Prem launchpad entitlement (separate from SaaS tool licences).
 * Expansion is driven by the Universal Tool Runtime package registry.
 */

import { expandEntitledToolIds, suiteLegacyBundle } from "./tool-packages/index.js";

/** @deprecated Prefer suiteLegacyBundle from tool-packages — kept for callers/tests. */
export const IMS_LEGACY_BUNDLE = suiteLegacyBundle("ims");

/** @deprecated Prefer suiteLegacyBundle from tool-packages — kept for callers/tests. */
export const BOS_LEGACY_BUNDLE = suiteLegacyBundle("bos");

export function expandOnPremLicensedToolIds(
  enabledProducts: ReadonlyArray<"ims" | "bos">,
  opts?: {
    onPremToolIds?: ReadonlyArray<string> | null;
    features?: Record<string, boolean> | null;
    legacyBundleIfEmpty?: boolean;
  },
): string[] {
  return expandEntitledToolIds({
    enabledProducts,
    toolIds: opts?.onPremToolIds,
    features: opts?.features,
    legacyBundleIfEmpty: opts?.legacyBundleIfEmpty,
  });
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
