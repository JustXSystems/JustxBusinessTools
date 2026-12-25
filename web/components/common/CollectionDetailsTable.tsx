"use client";

import type { ReactNode } from "react";
import { useCollectionViewLayout } from "@/components/common/CollectionViewContext";
import { sortCollectionItems, type CollectionSort } from "@/lib/collection-view";

export type CollectionHeader = {
  key: string;
  header: string;
  numeric?: boolean;
  sortable?: boolean;
};

type TableProps<T> = {
  columns: ReadonlyArray<CollectionHeader>;
  rows: readonly T[];
  rowKey: (row: T) => string;
  renderRow: (row: T) => ReactNode;
  sortValue?: (row: T, key: string) => unknown;
  caption?: string;
  empty?: ReactNode;
};

function ariaSort(sort: CollectionSort | null, key: string): "ascending" | "descending" | "none" {
  if (!sort || sort.key !== key) return "none";
  return sort.dir === "asc" ? "ascending" : "descending";
}

/** Real Details table with BOS chrome, column headings, and click-to-sort. */
export function CollectionDetailsTable<T>({
  columns,
  rows,
  rowKey,
  renderRow,
  sortValue,
  caption,
  empty = "Nothing to show yet.",
}: TableProps<T>) {
  const layout = useCollectionViewLayout();
  const sort = layout?.sort ?? null;
  const sorted = sortValue ? sortCollectionItems(rows, sort, sortValue) : [...rows];

  return (
    <div className="cv-table-wrap">
      <div className="cv-table-scroll">
        <table className="cv-table">
          {caption ? <caption className="cv-table-caption">{caption}</caption> : null}
          <thead>
            <tr>
              {columns.map((col) => {
                const sortable = col.sortable !== false && Boolean(layout);
                const active = sort?.key === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={col.numeric ? "is-num" : undefined}
                    aria-sort={sortable ? ariaSort(sort, col.key) : undefined}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        className={`cv-sort${active ? " is-active" : ""}`}
                        onClick={() => layout?.toggleSort(col.key)}
                      >
                        <span>{col.header}</span>
                        <span className="cv-sort-mark" aria-hidden>
                          {active ? (sort?.dir === "desc" ? "▼" : "▲") : "↕"}
                        </span>
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="cv-table-empty">
                  {empty}
                </td>
              </tr>
            ) : (
              sorted.map((row) => renderRow(row) ?? <tr key={rowKey(row)} />)
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type BodyProps<T> = {
  className: string;
  columns: ReadonlyArray<CollectionHeader>;
  items: readonly T[];
  itemKey: (item: T) => string;
  sortValue?: (item: T, key: string) => unknown;
  renderItem: (item: T) => ReactNode;
  caption?: string;
  as?: "div" | "ul";
};

/** Card/list collection that switches to a sortable Details table. */
export function CollectionBody<T>({
  className,
  columns,
  items,
  itemKey,
  sortValue,
  renderItem,
  caption,
  as = "div",
}: BodyProps<T>) {
  const layout = useCollectionViewLayout();
  const sorted = sortValue ? sortCollectionItems(items, layout?.sort ?? null, sortValue) : [...items];

  if (layout?.view === "details") {
    return (
      <CollectionDetailsTable
        columns={columns}
        rows={sorted}
        rowKey={itemKey}
        renderRow={renderItem}
        caption={caption}
      />
    );
  }

  if (as === "ul") {
    return <ul className={className}>{sorted.map((item) => renderItem(item))}</ul>;
  }
  return <div className={className}>{sorted.map((item) => renderItem(item))}</div>;
}
