/** Composer / PDF preview split — persisted width and exclusive minimize. */

export type ComposePreviewMinimized = "compose" | "preview" | null;

export const COMPOSE_PREVIEW_DEFAULT_PCT = 50;
export const COMPOSE_PREVIEW_MIN_PCT = 18;
export const COMPOSE_PREVIEW_MAX_PCT = 82;

export function clampComposePct(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return COMPOSE_PREVIEW_DEFAULT_PCT;
  return Math.min(COMPOSE_PREVIEW_MAX_PCT, Math.max(COMPOSE_PREVIEW_MIN_PCT, Math.round(n)));
}

export function composePctStorageKey(storageKey: string): string {
  return `${storageKey}.pct`;
}

export function composeMinStorageKey(storageKey: string): string {
  return `${storageKey}.min`;
}

export function readStoredComposePct(storageKey: string): number {
  try {
    if (typeof window === "undefined") return COMPOSE_PREVIEW_DEFAULT_PCT;
    const raw = window.localStorage.getItem(composePctStorageKey(storageKey));
    if (raw == null || raw === "") return COMPOSE_PREVIEW_DEFAULT_PCT;
    return clampComposePct(raw);
  } catch {
    return COMPOSE_PREVIEW_DEFAULT_PCT;
  }
}

export function writeStoredComposePct(storageKey: string, pct: number): void {
  try {
    window.localStorage.setItem(composePctStorageKey(storageKey), String(clampComposePct(pct)));
  } catch {
    /* quota / private mode */
  }
}

export function readStoredMinimized(storageKey: string): ComposePreviewMinimized {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(composeMinStorageKey(storageKey));
    return raw === "compose" || raw === "preview" ? raw : null;
  } catch {
    return null;
  }
}

export function writeStoredMinimized(storageKey: string, value: ComposePreviewMinimized): void {
  try {
    if (!value) window.localStorage.removeItem(composeMinStorageKey(storageKey));
    else window.localStorage.setItem(composeMinStorageKey(storageKey), value);
  } catch {
    /* quota / private mode */
  }
}
