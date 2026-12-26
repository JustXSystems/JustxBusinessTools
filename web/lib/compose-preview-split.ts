/** Composer / PDF preview split — persisted width, exclusive minimize, mobile tab. */

export type ComposePreviewMinimized = "compose" | "preview" | null;
export type ComposePreviewMobileTab = "compose" | "preview";

export const COMPOSE_PREVIEW_DEFAULT_PCT = 50;
export const COMPOSE_PREVIEW_MIN_PCT = 18;
export const COMPOSE_PREVIEW_MAX_PCT = 82;
export const COMPOSE_PREVIEW_MIN_AVAIL_PX = 280;

/** Remaining viewport under the split, stopping above fixed chrome such as the footer bar. */
export function composePreviewAvailHeight(opts: {
  rootTop: number;
  viewportHeight: number;
  obstacleTops?: ReadonlyArray<number>;
  gutter?: number;
}): number {
  const gutter = opts.gutter ?? 10;
  let bottom = opts.viewportHeight;
  for (const top of opts.obstacleTops ?? []) {
    if (Number.isFinite(top) && top > opts.rootTop + 40 && top < bottom) bottom = top;
  }
  const avail = Math.max(0, Math.floor(bottom - opts.rootTop - gutter));
  return avail > 0 ? avail : COMPOSE_PREVIEW_MIN_AVAIL_PX;
}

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

export function composeTabStorageKey(storageKey: string): string {
  return `${storageKey}.tab`;
}

function readRaw(key: string): string | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string | null): void {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* quota / private mode */
  }
}

export function readStoredComposePct(storageKey: string, legacyPctKey?: string): number {
  const primary = readRaw(composePctStorageKey(storageKey));
  if (primary != null && primary !== "") return clampComposePct(primary);
  if (legacyPctKey) {
    const legacy = readRaw(legacyPctKey);
    if (legacy != null && legacy !== "") {
      const pct = clampComposePct(legacy);
      writeRaw(composePctStorageKey(storageKey), String(pct));
      return pct;
    }
  }
  return COMPOSE_PREVIEW_DEFAULT_PCT;
}

export function writeStoredComposePct(storageKey: string, pct: number): void {
  writeRaw(composePctStorageKey(storageKey), String(clampComposePct(pct)));
}

export function readStoredMinimized(storageKey: string, legacyMinKey?: string): ComposePreviewMinimized {
  const primary = readRaw(composeMinStorageKey(storageKey));
  if (primary === "compose" || primary === "preview") return primary;
  if (legacyMinKey) {
    const legacy = readRaw(legacyMinKey);
    if (legacy === "compose" || legacy === "preview") {
      writeRaw(composeMinStorageKey(storageKey), legacy);
      return legacy;
    }
  }
  return null;
}

export function writeStoredMinimized(storageKey: string, value: ComposePreviewMinimized): void {
  writeRaw(composeMinStorageKey(storageKey), value);
}

export function readStoredMobileTab(storageKey: string, legacyTabKey?: string): ComposePreviewMobileTab {
  const primary = readRaw(composeTabStorageKey(storageKey));
  if (primary === "preview") return "preview";
  if (primary === "compose") return "compose";
  if (legacyTabKey && readRaw(legacyTabKey) === "preview") {
    writeRaw(composeTabStorageKey(storageKey), "preview");
    return "preview";
  }
  return "compose";
}

export function writeStoredMobileTab(storageKey: string, tab: ComposePreviewMobileTab): void {
  writeRaw(composeTabStorageKey(storageKey), tab);
}
