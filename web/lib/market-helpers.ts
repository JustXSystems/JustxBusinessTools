import { getToolDefinition } from "@/config/tools.config";
import type { ToolCatalogSku, UserCategory, WorkspaceUsageSummary } from "@/lib/types/subscription";
import type { CatalogScope } from "@/lib/subscription-store-helpers";
import { hasMissingPlane, planeHolds } from "@/lib/tool-planes";

/** The Tool Market is organised around the owner's four questions. */
export type MarketTab = "discover" | "packs" | "mytools" | "billing";

export const MARKET_TABS: ReadonlyArray<{ id: MarketTab; label: string; hint: string }> = [
  { id: "discover", label: "Discover", hint: "Find & add tools" },
  { id: "packs", label: "Packs", hint: "Bundles that save money" },
  { id: "mytools", label: "My Tools", hint: "What your organization owns" },
  { id: "billing", label: "Billing", hint: "Payments, install, plans" },
];

/** Read `?tab=` (accepts a few friendly aliases); anything unknown falls back to Discover. */
export function parseMarketTab(raw: string | null | undefined): MarketTab {
  const v = (raw ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (v === "packs" || v === "bundles") return "packs";
  if (v === "mytools" || v === "my" || v === "owned") return "mytools";
  if (v === "billing" || v === "deployment" || v === "invoices") return "billing";
  return "discover";
}

/** The organization holds a licence for this tool: paid, trial, or a free tool it has added. */
export function isMyTool(
  sku: Pick<ToolCatalogSku, "licensed" | "includedFree" | "licenseHeld" | "editions" | "erp" | "deploymentMode">,
): boolean {
  const holds = planeHolds(sku);
  if (holds.onprem.held || holds.saas.held) return true;
  return sku.licenseHeld === true || (sku.licensed && !sku.includedFree);
}

/** One of the two editions (Cloud SaaS / On-Premise) is still not held, so there is more to license. */
export function hasMissingErpEdition(
  sku: Pick<ToolCatalogSku, "deploymentMode" | "editions" | "erp" | "licenseHeld" | "licensed" | "includedFree">,
): boolean {
  return hasMissingPlane(sku);
}

/**
 * May sit in the Tool Market cart / quote: unpaid SKUs, renewals/converts, or a missing plane
 * (e.g. Cloud held → still buying On-Premise).
 */
export function isCartPayableSku(
  sku: Pick<
    ToolCatalogSku,
    "includedFree" | "priceInr" | "licensed" | "canConvertOrRenew" | "deploymentMode" | "editions" | "erp" | "licenseHeld"
  >,
): boolean {
  if (sku.includedFree || !(Number(sku.priceInr) > 0)) return false;
  if (!sku.licensed) return true;
  if (sku.canConvertOrRenew) return true;
  return hasMissingPlane(sku);
}

/** Something is still left to add: a tool not owned yet, or a product missing one of its planes. */
export function isAvailableToAdd(
  sku: Pick<ToolCatalogSku, "licensed" | "includedFree" | "licenseHeld" | "editions" | "erp" | "deploymentMode">,
): boolean {
  return !isMyTool(sku) || hasMissingErpEdition(sku);
}

/** Needs the owner's attention: licence/trial ending soon, or a usage cap close to / at its limit. */
export function needsAttention(sku: Pick<ToolCatalogSku, "usage">): boolean {
  const s = sku.usage?.status;
  return s === "expiring_soon" || s === "near_limit" || s === "at_limit";
}

export type MarketStats = {
  /** Tools the organization holds a licence for (paid + trial + added free). */
  owned: number;
  paid: number;
  trials: number;
  freeAdded: number;
  /** Tools it could still add. */
  available: number;
  availableFree: number;
  trialReady: number;
  attention: number;
};

export function buildMarketStats(
  catalog: ReadonlyArray<ToolCatalogSku>,
  summary?: Pick<WorkspaceUsageSummary, "trialCount"> | null,
): MarketStats {
  const mine = catalog.filter(isMyTool);
  const trialsFromCatalog = mine.filter((s) => s.usage?.isTrial).length;
  const trials = Math.max(summary?.trialCount ?? 0, trialsFromCatalog);
  const freeAdded = mine.filter((s) => s.includedFree).length;
  const rest = catalog.filter((s) => !isMyTool(s));
  return {
    owned: mine.length,
    paid: mine.length - freeAdded,
    trials,
    freeAdded,
    available: catalog.filter(isAvailableToAdd).length,
    availableFree: rest.filter((s) => s.includedFree).length,
    trialReady: rest.filter((s) => s.trialEligible).length,
    attention: mine.filter(needsAttention).length,
  };
}

export type MyToolGroups = {
  attention: ToolCatalogSku[];
  active: ToolCatalogSku[];
  free: ToolCatalogSku[];
};

/** My Tools, grouped the way an owner thinks: act on these first, then what is running, then free tools. */
export function groupMyTools(catalog: ReadonlyArray<ToolCatalogSku>): MyToolGroups {
  const out: MyToolGroups = { attention: [], active: [], free: [] };
  for (const sku of catalog) {
    if (!isMyTool(sku)) continue;
    if (needsAttention(sku)) out.attention.push(sku);
    else if (sku.includedFree) out.free.push(sku);
    else out.active.push(sku);
  }
  return out;
}

export type DiscoverFilter = "all" | "available" | "free" | "trial" | "paid";

export const DISCOVER_FILTERS: ReadonlyArray<{ id: DiscoverFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "available", label: "Not added yet" },
  { id: "free", label: "Free" },
  { id: "trial", label: "Free trial" },
  { id: "paid", label: "Paid" },
];

export function filterDiscover(
  catalog: ReadonlyArray<ToolCatalogSku>,
  opts: {
    query: string;
    filter: DiscoverFilter;
    /** `null` = every category. */
    category: string | null;
    userCategory?: UserCategory;
    scope: CatalogScope;
  },
): ToolCatalogSku[] {
  const q = opts.query.trim().toLowerCase();
  const restrictPersonal = opts.userCategory === "individual" && opts.scope === "personal";
  const filtered = catalog.filter((sku) => {
    // Personal scope: hide business-only tools. Prefer scope "all" (page default) to browse Live SKUs.
    if (restrictPersonal && sku.personalUsage === false) return false;
    if (opts.category && (sku.category || "General") !== opts.category) return false;
    if (q) {
      const hay = `${sku.name} ${sku.category} ${sku.tagline ?? ""} ${sku.toolId}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    switch (opts.filter) {
      case "available":
        return isAvailableToAdd(sku);
      case "free":
        return sku.includedFree;
      case "trial":
        return Boolean(sku.trialEligible);
      case "paid":
        return !sku.includedFree && sku.priceInr > 0;
      default:
        return true;
    }
  });
  return sortFeaturedFirst(filtered);
}

/** Short card copy: admin tagline, then built-in tool desc, then SKU description. */
export function marketCardBlurb(
  sku: Pick<ToolCatalogSku, "toolId" | "tagline" | "description">,
): string {
  const tagline = sku.tagline?.trim();
  if (tagline) return tagline;
  const builtin = getToolDefinition(sku.toolId)?.desc?.trim();
  if (builtin) return builtin;
  return sku.description?.trim() || "";
}

/** Featured SKUs (admin flag) float to the top while preserving relative order. */
export function sortFeaturedFirst<T extends { featured?: boolean }>(items: ReadonlyArray<T>): T[] {
  return [...items].sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
}

/** Category list for the Discover side rail, in first-seen order (the server already orders the catalog). */
export function categoryCounts(catalog: ReadonlyArray<ToolCatalogSku>): Array<{ category: string; count: number }> {
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const sku of catalog) {
    const c = sku.category || "General";
    if (!counts.has(c)) order.push(c);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return order.map((category) => ({ category, count: counts.get(category) ?? 0 }));
}

/** What a tool card should offer. One state ⇒ one obvious primary action. */
export type MarketCardState =
  | "locked" // personal account, business-only tool
  | "free_available"
  | "free_added"
  | "paid_available"
  | "paid_licensed"
  | "paid_renewable";

export function marketCardState(
  sku: Pick<
    ToolCatalogSku,
    | "licensed"
    | "includedFree"
    | "licenseHeld"
    | "canConvertOrRenew"
    | "editions"
    | "erp"
    | "deploymentMode"
  >,
  opts: { businessLocked: boolean },
): MarketCardState {
  if (opts.businessLocked) return "locked";
  if (sku.includedFree) return sku.licenseHeld ? "free_added" : "free_available";
  const holds = planeHolds(sku);
  const anyHeld = holds.saas.held || holds.onprem.held;
  // Missing the other plane → treat as available so Add On-Prem / Add Cloud stays buyable.
  if (anyHeld && hasMissingPlane(sku)) return "paid_available";
  if (sku.licensed || anyHeld) return sku.canConvertOrRenew ? "paid_renewable" : "paid_licensed";
  return "paid_available";
}
