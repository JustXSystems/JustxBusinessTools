"use client";

import {
  useCallback,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type ThHTMLAttributes,
} from "react";
import {
  applyColWidth,
  readStoredColWidths,
  resetColWidth,
  resolvedColWidth,
  tableMinWidthPx,
  writeStoredColWidths,
  type ColWidthMap,
  type ResizableColDef,
} from "@/lib/resizable-table-cols";
import "./resizable-table-cols.css";

export function useResizableTableCols(storageKey: string, cols: readonly ResizableColDef[]) {
  const [widths, setWidths] = useState<ColWidthMap>(() => readStoredColWidths(storageKey, cols));
  const [activeId, setActiveId] = useState<string | null>(null);

  const persist = useCallback(
    (next: ColWidthMap) => {
      setWidths(next);
      writeStoredColWidths(storageKey, next);
    },
    [storageKey],
  );

  const beginResize = useCallback(
    (id: string, event: ReactPointerEvent<HTMLElement>) => {
      const col = cols.find((c) => c.id === id);
      if (!col || col.resizable === false) return;
      event.preventDefault();
      event.stopPropagation();
      const th = event.currentTarget.closest("th");
      const startX = event.clientX;
      const startW = th?.getBoundingClientRect().width ?? resolvedColWidth(col, widths) ?? col.min;
      setActiveId(id);
      document.body.classList.add("is-rtc-resizing");

      const onMove = (ev: PointerEvent) => {
        persist(applyColWidth(cols, widths, id, startW + (ev.clientX - startX)));
      };
      const onUp = () => {
        setActiveId(null);
        document.body.classList.remove("is-rtc-resizing");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [cols, persist, widths],
  );

  const nudge = useCallback(
    (id: string, delta: number, measured?: number) => {
      const col = cols.find((c) => c.id === id);
      if (!col || col.resizable === false) return;
      const measuredWidth = measured && measured > 0 ? measured : undefined;
      const current = widths[id] ?? measuredWidth ?? resolvedColWidth(col, widths) ?? col.min;
      persist(applyColWidth(cols, widths, id, current + delta));
    },
    [cols, persist, widths],
  );

  const reset = useCallback(
    (id: string) => {
      persist(resetColWidth(widths, id));
    },
    [persist, widths],
  );

  const tableStyle = useMemo<CSSProperties>(
    () => ({ minWidth: tableMinWidthPx(cols, widths) }),
    [cols, widths],
  );

  return { widths, activeId, beginResize, nudge, reset, tableStyle };
}

export function ResizableColGroup({
  cols,
  widths,
}: {
  cols: readonly ResizableColDef[];
  widths: ColWidthMap;
}) {
  return (
    <colgroup>
      {cols.map((col) => {
        const width = resolvedColWidth(col, widths);
        return <col key={col.id} style={width != null ? { width } : undefined} />;
      })}
    </colgroup>
  );
}

export function ResizableTh({
  col,
  widths,
  activeId,
  beginResize,
  nudge,
  reset,
  children,
  ...thProps
}: {
  col: ResizableColDef;
  widths: ColWidthMap;
  activeId: string | null;
  beginResize: (id: string, event: ReactPointerEvent<HTMLElement>) => void;
  nudge: (id: string, delta: number, measured?: number) => void;
  reset: (id: string) => void;
  children?: ReactNode;
} & ThHTMLAttributes<HTMLTableCellElement>) {
  const resizable = col.resizable !== false;
  const label = typeof children === "string" ? children : col.id;
  const stored = resolvedColWidth(col, widths);

  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const measured = event.currentTarget.closest("th")?.getBoundingClientRect().width;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      nudge(col.id, 8, measured);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      nudge(col.id, -8, measured);
    } else if (event.key === "Home") {
      event.preventDefault();
      reset(col.id);
    }
  };

  return (
    <th {...thProps}>
      {children}
      {resizable ? (
        <span
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${label} column`}
          aria-valuemin={col.min}
          aria-valuemax={col.max}
          aria-valuenow={stored ?? undefined}
          tabIndex={0}
          title="Drag to resize column. Double-click to reset."
          className={`rtc-handle${activeId === col.id ? " is-active" : ""}`}
          onPointerDown={(event) => beginResize(col.id, event)}
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            reset(col.id);
          }}
          onKeyDown={onKeyDown}
        />
      ) : null}
    </th>
  );
}
