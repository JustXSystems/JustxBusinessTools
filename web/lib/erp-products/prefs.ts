import { ERP_PRODUCTS } from "./registry";
import {
  DEFAULT_ERP_LAUNCHPAD_PREFS,
  ERP_LAUNCHPAD_PREFS_KEY,
  type ErpLaunchpadPrefs,
  type ErpProductDef,
} from "./types";

function sanitize(raw: unknown): ErpLaunchpadPrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_ERP_LAUNCHPAD_PREFS };
  const o = raw as Record<string, unknown>;
  const arr = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : [];
  return {
    pinnedIds: arr(o.pinnedIds),
    orderIds: arr(o.orderIds),
    hiddenIds: arr(o.hiddenIds),
  };
}

export function readErpLaunchpadPrefs(): ErpLaunchpadPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_ERP_LAUNCHPAD_PREFS };
  try {
    const raw = window.localStorage.getItem(ERP_LAUNCHPAD_PREFS_KEY);
    if (!raw) return { ...DEFAULT_ERP_LAUNCHPAD_PREFS };
    return sanitize(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_ERP_LAUNCHPAD_PREFS };
  }
}

export function writeErpLaunchpadPrefs(prefs: ErpLaunchpadPrefs): ErpLaunchpadPrefs {
  const next = sanitize(prefs);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(ERP_LAUNCHPAD_PREFS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }
  return next;
}

/**
 * Order licensed/available products for the launchpad: pinned first, then custom order, then registry sort.
 */
export function orderErpProductsForLaunchpad(
  products: ReadonlyArray<ErpProductDef>,
  prefs: ErpLaunchpadPrefs = DEFAULT_ERP_LAUNCHPAD_PREFS,
): ErpProductDef[] {
  const hidden = new Set(prefs.hiddenIds);
  const visible = products.filter((p) => !hidden.has(p.id));
  const byId = new Map(visible.map((p) => [p.id, p]));
  const pinned: ErpProductDef[] = [];
  for (const id of prefs.pinnedIds) {
    const p = byId.get(id);
    if (p) {
      pinned.push(p);
      byId.delete(id);
    }
  }
  const ordered: ErpProductDef[] = [];
  for (const id of prefs.orderIds) {
    const p = byId.get(id);
    if (p) {
      ordered.push(p);
      byId.delete(id);
    }
  }
  const rest = [...byId.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return [...pinned, ...ordered, ...rest];
}

export function allErpProducts(): ReadonlyArray<ErpProductDef> {
  return ERP_PRODUCTS;
}
