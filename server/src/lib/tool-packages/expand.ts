import { getToolPackage, suiteCoreToolId, suiteLegacyBundle } from "./registry.js";

/**
 * Expand entitled tool ids for SaaS grants or On-Prem leases.
 * Suites expand via package `expandsTo`; leaf tools pass through; feature keys add tools.
 */
export function expandEntitledToolIds(input: {
  /** Direct tool ids (a-la-carte or cart). */
  toolIds?: ReadonlyArray<string> | null;
  /** On-Prem product shells that imply suite packages. */
  enabledProducts?: ReadonlyArray<"ims" | "bos"> | null;
  /** Lease / org feature flags (`jbt.tool.*` or `tool.*`). */
  features?: Record<string, boolean> | null;
  /** When no a-la-carte ids, expand suite `expandsTo` (legacy appliance behavior). */
  legacyBundleIfEmpty?: boolean;
}): string[] {
  const ids = new Set<string>();
  const aLaCarte = [...new Set((input.toolIds ?? []).map((x) => String(x).trim()).filter(Boolean))];
  const legacy = input.legacyBundleIfEmpty !== false && aLaCarte.length === 0;

  for (const product of input.enabledProducts ?? []) {
    ids.add(suiteCoreToolId(product));
    if (legacy) {
      for (const id of suiteLegacyBundle(product)) ids.add(id);
    }
  }

  for (const id of aLaCarte) ids.add(id);

  for (const [key, on] of Object.entries(input.features ?? {})) {
    if (!on) continue;
    const m = /^jbt\.tool\.(.+)$/i.exec(key) || /^tool\.(.+)$/i.exec(key);
    if (m?.[1]) ids.add(m[1].trim());
  }

  ids.delete("erp-quotation");
  return [...ids];
}

/**
 * Expand a suite purchase into its default package set (Host install + lease).
 */
export function expandSuitePurchase(suiteToolId: string): string[] {
  const pkg = getToolPackage(suiteToolId);
  if (!pkg?.expandsTo?.length) return [suiteToolId];
  return [...pkg.expandsTo];
}
