"use client";

import type { CSSProperties, ReactNode } from "react";
import { CollectionViewProvider } from "@/components/common/CollectionViewContext";
import { CollectionViewMenu, type CollectionFieldOption } from "@/components/common/CollectionViewMenu";
import { useCollectionView } from "@/hooks/useCollectionView";
import { fieldVisible, type CollectionViewId } from "@/lib/collection-view";

type Props = {
  screen: string;
  defaultView?: CollectionViewId;
  fields?: ReadonlyArray<CollectionFieldOption>;
  /** Extra toolbar content rendered to the left of the View menu. */
  toolbar?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** Applies a persisted Windows-style view to a collection of cards or rows. */
export function CollectionViewSurface({
  screen,
  defaultView = "medium",
  fields,
  toolbar,
  className,
  children,
}: Props) {
  const { view, custom, sort, toggleSort } = useCollectionView(screen, defaultView);
  const hide = (id: string) => (fieldVisible(custom, id, view) ? undefined : "1");

  return (
    <CollectionViewProvider value={{ screen, view, custom, sort, toggleSort }}>
      <div
        className={`cv-surface${className ? ` ${className}` : ""}`}
        data-collection-view={view}
        data-cv-density={custom.density}
        data-cv-hide-icon={hide("icon")}
        data-cv-hide-category={hide("category")}
        data-cv-hide-blurb={hide("blurb")}
        data-cv-hide-plane={hide("plane")}
        data-cv-hide-price={hide("price")}
        data-cv-hide-actions={hide("actions")}
        style={
          view === "custom" && custom.fields.length
            ? ({ "--cv-custom-fields": String(custom.fields.length) } as CSSProperties)
            : undefined
        }
      >
        <div className="cv-toolbar">
          {toolbar ? <div className="cv-toolbar-start">{toolbar}</div> : null}
          <CollectionViewMenu screen={screen} defaultView={defaultView} fields={fields} />
        </div>
        {children}
      </div>
    </CollectionViewProvider>
  );
}

export const MARKET_VIEW_FIELDS: CollectionFieldOption[] = [
  { id: "icon", label: "Icon" },
  { id: "category", label: "Category" },
  { id: "blurb", label: "Description" },
  { id: "plane", label: "Deployment" },
  { id: "price", label: "Price" },
  { id: "actions", label: "Actions" },
];

export const HOME_VIEW_FIELDS: CollectionFieldOption[] = [
  { id: "icon", label: "Icon" },
  { id: "category", label: "Category" },
  { id: "blurb", label: "Description" },
  { id: "actions", label: "Actions" },
];

export const TRACKER_VIEW_FIELDS: CollectionFieldOption[] = [
  { id: "blurb", label: "Details" },
  { id: "price", label: "Meta" },
  { id: "actions", label: "Actions" },
];

export const MARKET_DETAILS_COLUMNS = [
  { key: "name", header: "Name" },
  { key: "category", header: "Category" },
  { key: "status", header: "Status" },
  { key: "price", header: "Price", numeric: true },
  { key: "actions", header: "Actions", sortable: false },
] as const;

export const HOME_DETAILS_COLUMNS = [
  { key: "name", header: "Name" },
  { key: "category", header: "Category" },
  { key: "status", header: "Status" },
  { key: "actions", header: "Actions", sortable: false },
] as const;

export const LAUNCHPAD_DETAILS_COLUMNS = [
  { key: "name", header: "Name" },
  { key: "family", header: "Family" },
  { key: "blurb", header: "Description" },
  { key: "actions", header: "Pin", sortable: false },
] as const;

export const PACK_DETAILS_COLUMNS = [
  { key: "name", header: "Name" },
  { key: "tools", header: "Tools", numeric: true },
  { key: "price", header: "Price", numeric: true },
  { key: "remaining", header: "Still to add", numeric: true },
  { key: "actions", header: "Actions", sortable: false },
] as const;

export const MYTOOLS_DETAILS_COLUMNS = [
  { key: "name", header: "Name" },
  { key: "status", header: "Status" },
  { key: "meta", header: "Licence" },
  { key: "actions", header: "Actions", sortable: false },
] as const;

export const DOC_DETAILS_COLUMNS = [
  { key: "name", header: "Number" },
  { key: "party", header: "Party" },
  { key: "date", header: "Date" },
  { key: "amount", header: "Amount", numeric: true },
  { key: "status", header: "Status" },
  { key: "actions", header: "Actions", sortable: false },
] as const;
