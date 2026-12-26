/** Personal clipped-field preview preference (Profile → Brand & UI). */

export const OVERFLOW_PREVIEW_MODES = ["off", "hover", "edit"] as const;
export type OverflowPreviewMode = (typeof OVERFLOW_PREVIEW_MODES)[number];

/** Hover keeps the composer clear; the full value appears only on pointer hover. */
export const DEFAULT_OVERFLOW_PREVIEW_MODE: OverflowPreviewMode = "hover";

export const OVERFLOW_PREVIEW_STORAGE_KEY = "jbt.overflow-preview";
export const OVERFLOW_PREVIEW_CHANGE_EVENT = "jbt:overflow-preview-change";

export const OVERFLOW_PREVIEW_OPTIONS: ReadonlyArray<{
  id: OverflowPreviewMode;
  label: string;
  hint: string;
}> = [
  {
    id: "hover",
    label: "Hover tooltip",
    hint: "A compact tooltip on hover. Typing stays clear.",
  },
  {
    id: "edit",
    label: "While editing",
    hint: "Show the full value beside the field while typing.",
  },
  {
    id: "off",
    label: "Off",
    hint: "No overlay. Hover still uses the browser tooltip.",
  },
];

export function normalizeOverflowPreviewMode(raw: unknown): OverflowPreviewMode {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (OVERFLOW_PREVIEW_MODES as readonly string[]).includes(v)
    ? (v as OverflowPreviewMode)
    : DEFAULT_OVERFLOW_PREVIEW_MODE;
}

export function overflowPreviewModeLabel(mode: OverflowPreviewMode): string {
  return OVERFLOW_PREVIEW_OPTIONS.find((o) => o.id === mode)?.label ?? "Hover tooltip";
}

export function readOverflowPreviewMode(): OverflowPreviewMode {
  try {
    if (typeof window === "undefined") return DEFAULT_OVERFLOW_PREVIEW_MODE;
    return normalizeOverflowPreviewMode(window.localStorage.getItem(OVERFLOW_PREVIEW_STORAGE_KEY));
  } catch {
    return DEFAULT_OVERFLOW_PREVIEW_MODE;
  }
}

export function writeOverflowPreviewMode(mode: OverflowPreviewMode): void {
  const next = normalizeOverflowPreviewMode(mode);
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OVERFLOW_PREVIEW_STORAGE_KEY, next);
    window.dispatchEvent(new CustomEvent(OVERFLOW_PREVIEW_CHANGE_EVENT, { detail: next }));
  } catch {
    /* storage quota / private mode */
  }
}

export function subscribeOverflowPreviewMode(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === OVERFLOW_PREVIEW_STORAGE_KEY || event.key === null) onStoreChange();
  };
  window.addEventListener(OVERFLOW_PREVIEW_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(OVERFLOW_PREVIEW_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}
