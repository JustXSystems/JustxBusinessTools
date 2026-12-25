/** Windows Explorer–style layout and view options for catalog and list screens. */

export const COLLECTION_VIEWS = [
  "large",
  "medium",
  "small",
  "list",
  "details",
  "tiles",
  "content",
  "custom",
] as const;

export type CollectionViewId = (typeof COLLECTION_VIEWS)[number];

export const COLLECTION_VIEW_LABELS: Record<CollectionViewId, string> = {
  large: "Large",
  medium: "Medium",
  small: "Small",
  list: "List",
  details: "Details",
  tiles: "Tiles",
  content: "Content",
  custom: "Custom",
};

export const COLLECTION_VIEW_GROUPS: ReadonlyArray<ReadonlyArray<CollectionViewId>> = [
  ["large", "medium", "small", "list"],
  ["details", "tiles", "content"],
  ["custom"],
];

export type CollectionCustomPrefs = {
  /** Visible field or column keys. Empty means "show everything the view allows". */
  fields: string[];
  density: "comfortable" | "compact";
};

export type CollectionViewState = {
  view: CollectionViewId;
  custom: CollectionCustomPrefs;
};

export const DEFAULT_COLLECTION_CUSTOM: CollectionCustomPrefs = {
  fields: [],
  density: "comfortable",
};

export const COLLECTION_VIEW_STORAGE_PREFIX = "jbt.collection-view.";

export function isCollectionViewId(value: unknown): value is CollectionViewId {
  return typeof value === "string" && (COLLECTION_VIEWS as readonly string[]).includes(value);
}

export function collectionViewStorageKey(screen: string): string {
  return `${COLLECTION_VIEW_STORAGE_PREFIX}${screen}`;
}

export function defaultCollectionViewState(view: CollectionViewId = "medium"): CollectionViewState {
  return { view, custom: { ...DEFAULT_COLLECTION_CUSTOM, fields: [] } };
}

export function parseCollectionViewState(raw: string | null, fallback: CollectionViewId = "medium"): CollectionViewState {
  const base = defaultCollectionViewState(fallback);
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<CollectionViewState> & { view?: unknown };
    const view = isCollectionViewId(parsed.view) ? parsed.view : fallback;
    const customRaw = parsed.custom && typeof parsed.custom === "object" ? parsed.custom : {};
    const fields = Array.isArray((customRaw as CollectionCustomPrefs).fields)
      ? (customRaw as CollectionCustomPrefs).fields.filter((f): f is string => typeof f === "string")
      : [];
    const density = (customRaw as CollectionCustomPrefs).density === "compact" ? "compact" : "comfortable";
    return { view, custom: { fields, density } };
  } catch {
    if (isCollectionViewId(raw)) return defaultCollectionViewState(raw);
    return base;
  }
}

export function serializeCollectionViewState(state: CollectionViewState): string {
  return JSON.stringify({
    view: state.view,
    custom: {
      fields: state.custom.fields,
      density: state.custom.density,
    },
  });
}

export function readCollectionViewState(screen: string, fallback: CollectionViewId = "medium"): CollectionViewState {
  if (typeof window === "undefined") return defaultCollectionViewState(fallback);
  try {
    return parseCollectionViewState(window.localStorage.getItem(collectionViewStorageKey(screen)), fallback);
  } catch {
    return defaultCollectionViewState(fallback);
  }
}

export function writeCollectionViewState(screen: string, state: CollectionViewState): void {
  try {
    window.localStorage.setItem(collectionViewStorageKey(screen), serializeCollectionViewState(state));
  } catch {
    /* private mode / quota */
  }
}

/** Card-style views that render a grid of items instead of a details table. */
export function isCardCollectionView(view: CollectionViewId): boolean {
  return view !== "details";
}

export function fieldVisible(custom: CollectionCustomPrefs, field: string, view: CollectionViewId): boolean {
  if (view !== "custom") return true;
  if (custom.fields.length === 0) return true;
  return custom.fields.includes(field);
}
