/**
 * ERP product registry — sellable, launchpad-first tools.
 * Each product is a separately licensed catalog SKU that opens as a standalone app
 * and owns its own Launchpad Settings surface.
 */

export type ErpProductRuntime =
  | { kind: "ims"; /** null = full IMS suite */ modules: ReadonlyArray<string> | null; defaultModule?: string; settingsTabs: ReadonlyArray<string> }
  | { kind: "bos"; /** null = full BOS suite */ workspaces: ReadonlyArray<string> | null; defaultWorkspace?: string; settingsTabs: ReadonlyArray<string> }
  | { kind: "native"; settingsTabs: ReadonlyArray<string> };

export type ErpProductFamily =
  | "suite"
  | "crm"
  | "commerce"
  | "operations"
  | "people"
  | "finance";

export type ErpProductDef = {
  /** Catalog / license / tool id (SKU). */
  id: string;
  name: string;
  shortName: string;
  desc: string;
  icon: string;
  family: ErpProductFamily;
  /** Standalone app path (e.g. /crm). */
  href: string;
  /** Sort on launchpad (lower first). */
  sortOrder: number;
  /** True = hidden until Admin → Placement marks available (and licensed). */
  optIn: boolean;
  /** Monthly list price seed for tool_skus. */
  priceInr: number;
  runtime: ErpProductRuntime;
  /** Accent tone for launchpad tiles. */
  tone: "emerald" | "blue" | "cyan" | "amber" | "lavender" | "rose" | "slate" | "indigo";
};

export type ErpLaunchpadPrefs = {
  /** Product ids pinned to the top of the launchpad. */
  pinnedIds: string[];
  /** Explicit order; missing ids append by registry sortOrder. */
  orderIds: string[];
  /** Soft-hidden on this profile's launchpad (still licensed / catalog-available). */
  hiddenIds: string[];
};

export const ERP_LAUNCHPAD_PREFS_KEY = "jbt.erp.launchpad.prefs.v1";

export const DEFAULT_ERP_LAUNCHPAD_PREFS: ErpLaunchpadPrefs = {
  pinnedIds: [],
  orderIds: [],
  hiddenIds: [],
};
