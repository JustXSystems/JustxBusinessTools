import type { Queryable } from "./db.js";
import { one } from "./db.js";
import { round2 } from "./logic.js";

export type PriceResolveInput = {
  tenantId: number;
  itemId: string;
  /** Party-assigned or explicit price list. */
  priceListId?: string | null;
  /** Catalogue fallback (ims_items.selling_price). */
  sellingPrice?: number | null;
};

export type PriceResolveResult = {
  rate: number;
  source: "price_list" | "item" | "zero";
  priceListId: string | null;
};

/**
 * Prefer active price-list line rate for the item; else item selling price; else 0.
 */
export async function resolveItemRate(db: Queryable, input: PriceResolveInput): Promise<PriceResolveResult> {
  const listId = input.priceListId?.trim() || null;
  if (listId) {
    const row = await one<{ rate: string | number }>(
      db,
      `SELECT l.rate
       FROM ims_price_list_lines l
       JOIN ims_price_lists p ON p.tenant_id = l.tenant_id AND p.id = l.price_list_id
       WHERE l.tenant_id = :tenantId
         AND l.price_list_id = :listId
         AND l.item_id = :itemId
         AND l.active = 1
         AND p.active = 1
       LIMIT 1`,
      { tenantId: input.tenantId, listId, itemId: input.itemId },
    );
    if (row) {
      return { rate: round2(Number(row.rate) || 0), source: "price_list", priceListId: listId };
    }
  }
  if (input.sellingPrice != null && Number.isFinite(Number(input.sellingPrice))) {
    return { rate: round2(Number(input.sellingPrice) || 0), source: "item", priceListId: listId };
  }
  const item = await one<{ selling_price: string | number }>(
    db,
    `SELECT selling_price FROM ims_items WHERE tenant_id = :tenantId AND id = :itemId LIMIT 1`,
    { tenantId: input.tenantId, itemId: input.itemId },
  );
  if (item) {
    return { rate: round2(Number(item.selling_price) || 0), source: "item", priceListId: listId };
  }
  return { rate: 0, source: "zero", priceListId: listId };
}

/** Pure helper for unit tests without DB. */
export function pickResolvedRate(opts: {
  listRate: number | null | undefined;
  sellingPrice: number | null | undefined;
}): PriceResolveResult {
  if (opts.listRate != null && Number.isFinite(Number(opts.listRate))) {
    return { rate: round2(Number(opts.listRate)), source: "price_list", priceListId: null };
  }
  if (opts.sellingPrice != null && Number.isFinite(Number(opts.sellingPrice))) {
    return { rate: round2(Number(opts.sellingPrice)), source: "item", priceListId: null };
  }
  return { rate: 0, source: "zero", priceListId: null };
}
