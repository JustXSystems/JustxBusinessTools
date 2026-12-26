/** Manual column widths for composer line-item tables. */

export type ResizableColDef = {
  id: string;
  min: number;
  max?: number;
  /** `null` lets the column take leftover table space until the user resizes it. */
  defaultWidth: number | null;
  resizable?: boolean;
};

export type ColWidthMap = Record<string, number>;

export const COL_WIDTH_MAX_DEFAULT = 720;

export const QGV1_LINE_COLS: readonly ResizableColDef[] = [
  { id: "desc", min: 140, max: 640, defaultWidth: null },
  { id: "qty", min: 52, max: 140, defaultWidth: 64 },
  { id: "rate", min: 64, max: 160, defaultWidth: 80 },
  { id: "disc", min: 52, max: 120, defaultWidth: 62 },
  { id: "gst", min: 52, max: 120, defaultWidth: 58 },
  { id: "amt", min: 88, max: 180, defaultWidth: 104 },
  { id: "act", min: 40, max: 56, defaultWidth: 44, resizable: false },
];

export const IMS_QUOTE_LINE_COLS: readonly ResizableColDef[] = [
  { id: "desc", min: 160, max: 640, defaultWidth: null },
  { id: "hsn", min: 64, max: 140, defaultWidth: 80 },
  { id: "unit", min: 52, max: 100, defaultWidth: 64 },
  { id: "qty", min: 52, max: 120, defaultWidth: 64 },
  { id: "rate", min: 72, max: 160, defaultWidth: 92 },
  { id: "disc", min: 52, max: 120, defaultWidth: 64 },
  { id: "gst", min: 52, max: 120, defaultWidth: 64 },
  { id: "act", min: 68, max: 96, defaultWidth: 76, resizable: false },
];

export function colWidthStorageKey(storageKey: string): string {
  return `${storageKey}.cols`;
}

export function clampColWidth(col: ResizableColDef, raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  const max = col.max ?? COL_WIDTH_MAX_DEFAULT;
  if (!Number.isFinite(n)) return col.defaultWidth ?? col.min;
  return Math.min(max, Math.max(col.min, Math.round(n)));
}

export function sanitizeColWidths(
  cols: readonly ResizableColDef[],
  raw: unknown,
): ColWidthMap {
  if (!raw || typeof raw !== "object") return {};
  const src = raw as Record<string, unknown>;
  const next: ColWidthMap = {};
  for (const col of cols) {
    if (col.resizable === false) continue;
    if (!(col.id in src)) continue;
    next[col.id] = clampColWidth(col, src[col.id]);
  }
  return next;
}

export function readStoredColWidths(
  storageKey: string,
  cols: readonly ResizableColDef[],
): ColWidthMap {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(colWidthStorageKey(storageKey));
    if (!raw) return {};
    return sanitizeColWidths(cols, JSON.parse(raw) as unknown);
  } catch {
    return {};
  }
}

export function writeStoredColWidths(storageKey: string, widths: ColWidthMap): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(colWidthStorageKey(storageKey), JSON.stringify(widths));
  } catch {
    /* quota / private mode */
  }
}

export function resolvedColWidth(col: ResizableColDef, stored: ColWidthMap): number | null {
  if (stored[col.id] != null) return clampColWidth(col, stored[col.id]);
  return col.defaultWidth;
}

export function tableMinWidthPx(cols: readonly ResizableColDef[], stored: ColWidthMap): number {
  return cols.reduce((sum, col) => {
    const width = resolvedColWidth(col, stored);
    return sum + (width ?? col.min);
  }, 0);
}

export function applyColWidth(
  cols: readonly ResizableColDef[],
  stored: ColWidthMap,
  id: string,
  nextWidth: number,
): ColWidthMap {
  const col = cols.find((c) => c.id === id);
  if (!col || col.resizable === false) return stored;
  return { ...stored, [id]: clampColWidth(col, nextWidth) };
}

export function resetColWidth(stored: ColWidthMap, id: string): ColWidthMap {
  if (!(id in stored)) return stored;
  const next = { ...stored };
  delete next[id];
  return next;
}
