"use client";

import type { CSSProperties, ReactNode } from "react";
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
  const { view, custom } = useCollectionView(screen, defaultView);
  const hide = (id: string) => (fieldVisible(custom, id, view) ? undefined : "1");

  return (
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
