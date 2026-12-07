import { isErpSaasToolId, type ErpDeploymentMode } from "@/lib/erp-deployment";
import type { BillingCycle } from "@/lib/types/subscription";

const KEY = "jbt.tool-cart";
const PACK_KEY = "jbt.active-pack";
const CYCLE_KEY = "jbt.billing-cycle";
const ERP_MODES_KEY = "jbt.cart-erp-modes";

export type CartErpModesMap = Record<string, ErpDeploymentMode>;

function isErpMode(value: unknown): value is ErpDeploymentMode {
  return value === "saas" || value === "onprem" || value === "both";
}

function persistErpModes(map: CartErpModesMap): void {
  if (typeof window === "undefined") return;
  if (Object.keys(map).length === 0) sessionStorage.removeItem(ERP_MODES_KEY);
  else sessionStorage.setItem(ERP_MODES_KEY, JSON.stringify(map));
}

export function readCartErpModes(): CartErpModesMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = sessionStorage.getItem(ERP_MODES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: CartErpModesMap = {};
    for (const [id, mode] of Object.entries(parsed as Record<string, unknown>)) {
      if (id && isErpMode(mode)) out[id] = mode;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCartErpModes(map: CartErpModesMap): void {
  if (typeof window === "undefined") return;
  const cleaned: CartErpModesMap = {};
  for (const [id, mode] of Object.entries(map)) {
    if (id && isErpMode(mode)) cleaned[id] = mode;
  }
  persistErpModes(cleaned);
  window.dispatchEvent(new Event("jbt-cart-change"));
}

export function setCartErpMode(toolId: string, mode: ErpDeploymentMode): CartErpModesMap {
  const id = String(toolId || "").trim();
  if (!id || !isErpMode(mode)) return readCartErpModes();
  const next = { ...readCartErpModes(), [id]: mode };
  writeCartErpModes(next);
  return next;
}

/**
 * Stamp missing per-tool ERP modes so pricing never inherits a stale global Hybrid mode.
 * Existing explicit modes are left untouched.
 */
export function ensureDefaultCartErpModes(
  toolIds: string[],
  defaultMode: ErpDeploymentMode = "saas",
): CartErpModesMap {
  const mode = isErpMode(defaultMode) ? defaultMode : "saas";
  const current = readCartErpModes();
  let changed = false;
  const next: CartErpModesMap = { ...current };
  for (const raw of toolIds) {
    const id = String(raw || "").trim();
    if (!id || !isErpSaasToolId(id) || next[id]) continue;
    next[id] = mode;
    changed = true;
  }
  if (changed) writeCartErpModes(next);
  return changed ? next : current;
}

/** Serialize per-tool modes for API query/body (`imsdealer:onprem,bos:saas`). */
export function serializeCartErpModes(map: CartErpModesMap = readCartErpModes()): string {
  return Object.entries(map)
    .filter(([, m]) => isErpMode(m))
    .map(([id, m]) => `${id}:${m}`)
    .sort()
    .join(",");
}

export function readToolCart(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map((x) => String(x)))];
  } catch {
    return [];
  }
}

export function writeToolCart(ids: string[]): void {
  if (typeof window === "undefined") return;
  const prev = new Set(readToolCart());
  const next = [...new Set(ids)];
  const nextSet = new Set(next);
  sessionStorage.setItem(KEY, JSON.stringify(next));
  if (next.length === 0) {
    persistErpModes({});
  } else {
    const modes = readCartErpModes();
    const pruned: CartErpModesMap = {};
    for (const [id, mode] of Object.entries(modes)) {
      // Drop mode only when the tool was removed from the cart. Keep modes set
      // ahead of add (tool not yet in prev) so setCartErpMode → add still works.
      if (nextSet.has(id) || !prev.has(id)) pruned[id] = mode;
    }
    if (Object.keys(pruned).length !== Object.keys(modes).length) {
      persistErpModes(pruned);
    }
  }
  window.dispatchEvent(new Event("jbt-cart-change"));
}

export function readBillingCycle(): BillingCycle {
  if (typeof window === "undefined") return "month";
  try {
    const raw = sessionStorage.getItem(CYCLE_KEY);
    return raw === "year" ? "year" : "month";
  } catch {
    return "month";
  }
}

export function writeBillingCycle(cycle: BillingCycle): BillingCycle {
  const next: BillingCycle = cycle === "year" ? "year" : "month";
  if (typeof window !== "undefined") {
    sessionStorage.setItem(CYCLE_KEY, next);
    window.dispatchEvent(new Event("jbt-cart-change"));
  }
  return next;
}

export function addToToolCart(id: string): string[] {
  clearActivePack();
  const next = [...readToolCart().filter((x) => x !== id), id];
  writeToolCart(next);
  return next;
}

export function addManyToToolCart(ids: string[]): string[] {
  clearActivePack();
  const next = [...new Set([...readToolCart(), ...ids.map(String)])];
  writeToolCart(next);
  return next;
}

/** Replace cart with pack tools and keep pack id for discounted checkout. */
export function setPackCart(packId: string, toolIds: string[]): string[] {
  if (typeof window === "undefined") return [];
  const next = [...new Set(toolIds.map(String).filter(Boolean))];
  sessionStorage.setItem(PACK_KEY, packId);
  writeToolCart(next);
  return next;
}

export function readActivePack(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(PACK_KEY);
}

export function clearActivePack(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(PACK_KEY);
}

export function removeFromToolCart(id: string): string[] {
  clearActivePack();
  const next = readToolCart().filter((x) => x !== id);
  writeToolCart(next);
  return next;
}

export function clearToolCart(): void {
  clearActivePack();
  writeToolCart([]);
}
