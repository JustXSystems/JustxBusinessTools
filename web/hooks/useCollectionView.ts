"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  collectionViewStorageKey,
  defaultCollectionViewState,
  parseCollectionViewState,
  writeCollectionViewState,
  toggleCollectionSort,
  type CollectionCustomPrefs,
  type CollectionViewId,
  type CollectionViewState,
} from "@/lib/collection-view";

const listeners = new Map<string, Set<() => void>>();

function emit(screen: string) {
  listeners.get(screen)?.forEach((l) => l());
}

function subscribe(screen: string, onStoreChange: () => void) {
  let set = listeners.get(screen);
  if (!set) {
    set = new Set();
    listeners.set(screen, set);
  }
  set.add(onStoreChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === collectionViewStorageKey(screen) || e.key === null) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    set!.delete(onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCollectionView(screen: string, fallback: CollectionViewId = "medium") {
  const snapshot = useSyncExternalStore(
    (onStoreChange) => subscribe(screen, onStoreChange),
    () => {
      try {
        return window.localStorage.getItem(collectionViewStorageKey(screen)) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );

  const state = useMemo(
    () => parseCollectionViewState(snapshot || null, fallback),
    [snapshot, fallback],
  );

  const setState = useCallback(
    (next: CollectionViewState) => {
      writeCollectionViewState(screen, next);
      emit(screen);
    },
    [screen],
  );

  const setView = useCallback(
    (view: CollectionViewId) => {
      setState({ ...state, view });
    },
    [setState, state],
  );

  const setCustom = useCallback(
    (custom: CollectionCustomPrefs) => {
      setState({ ...state, view: "custom", custom });
    },
    [setState, state],
  );

  const toggleSort = useCallback(
    (key: string) => {
      setState({ ...state, sort: toggleCollectionSort(state.sort, key) });
    },
    [setState, state],
  );

  return {
    ...state,
    setView,
    setCustom,
    setState,
    toggleSort,
    fallbackState: defaultCollectionViewState(fallback),
  };
}
