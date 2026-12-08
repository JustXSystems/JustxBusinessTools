import { del, get, post, put } from "./api";

export type PriceListLine = {
  id?: string;
  priceListId?: string;
  itemId: string;
  sku?: string | null;
  rate: number;
  active?: boolean;
  itemName?: string | null;
};

export type PriceList = {
  id: string;
  code: string | null;
  name: string;
  currency: string;
  active: boolean;
  notes: string | null;
  lineCount: number;
  lines?: PriceListLine[];
  createdAt?: string;
  updatedAt?: string;
};

export type PriceListInput = {
  code?: string | null;
  name: string;
  currency?: string;
  active?: boolean;
  notes?: string | null;
  lines?: Array<{ itemId: string; sku?: string | null; rate: number; active?: boolean }>;
};

export type ResolvedRate = {
  rate: number;
  source: "price_list" | "item" | "zero";
  priceListId: string | null;
};

export const priceLists = {
  list: () => get<{ priceLists: PriceList[] }>("/price-lists"),
  get: (id: string) => get<{ priceList: PriceList }>(`/price-lists/${encodeURIComponent(id)}`),
  create: (input: PriceListInput) => post<{ priceList: PriceList }>("/price-lists", input),
  update: (id: string, input: PriceListInput) => put<{ priceList: PriceList }>(`/price-lists/${encodeURIComponent(id)}`, input),
  remove: (id: string) => del(`/price-lists/${encodeURIComponent(id)}`),
  rate: (listId: string, itemId: string) =>
    get<{ rate: ResolvedRate }>(`/price-lists/${encodeURIComponent(listId)}/rate`, { itemId }),
};
