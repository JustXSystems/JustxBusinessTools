"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { CollectionCustomPrefs, CollectionSort, CollectionViewId } from "@/lib/collection-view";

export type CollectionViewLayoutValue = {
  screen: string;
  view: CollectionViewId;
  custom: CollectionCustomPrefs;
  sort: CollectionSort | null;
  toggleSort: (key: string) => void;
};

export const CollectionViewContext = createContext<CollectionViewLayoutValue | null>(null);

export function CollectionViewProvider({
  value,
  children,
}: {
  value: CollectionViewLayoutValue;
  children: ReactNode;
}) {
  return <CollectionViewContext.Provider value={value}>{children}</CollectionViewContext.Provider>;
}

export function useCollectionViewLayout(): CollectionViewLayoutValue | null {
  return useContext(CollectionViewContext);
}

export function useIsDetailsView(): boolean {
  return useCollectionViewLayout()?.view === "details";
}
