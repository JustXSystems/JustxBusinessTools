"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  COLLECTION_VIEW_GROUPS,
  COLLECTION_VIEW_LABELS,
  type CollectionViewId,
} from "@/lib/collection-view";
import { useCollectionView } from "@/hooks/useCollectionView";

export type CollectionFieldOption = { id: string; label: string };

type Props = {
  screen: string;
  defaultView?: CollectionViewId;
  fields?: ReadonlyArray<CollectionFieldOption>;
};

function ViewGlyph({ view }: { view: CollectionViewId }) {
  const common = { viewBox: "0 0 16 16", width: 14, height: 14, "aria-hidden": true as const, fill: "none", stroke: "currentColor", strokeWidth: 1.4 };
  switch (view) {
    case "large":
      return (
        <svg {...common}>
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" />
          <rect x="9" y="9" width="5" height="5" rx="1" />
        </svg>
      );
    case "medium":
      return (
        <svg {...common}>
          <rect x="1.5" y="1.5" width="3.6" height="3.6" rx="0.6" />
          <rect x="6.2" y="1.5" width="3.6" height="3.6" rx="0.6" />
          <rect x="10.9" y="1.5" width="3.6" height="3.6" rx="0.6" />
          <rect x="1.5" y="6.2" width="3.6" height="3.6" rx="0.6" />
          <rect x="6.2" y="6.2" width="3.6" height="3.6" rx="0.6" />
          <rect x="10.9" y="6.2" width="3.6" height="3.6" rx="0.6" />
          <rect x="1.5" y="10.9" width="3.6" height="3.6" rx="0.6" />
          <rect x="6.2" y="10.9" width="3.6" height="3.6" rx="0.6" />
          <rect x="10.9" y="10.9" width="3.6" height="3.6" rx="0.6" />
        </svg>
      );
    case "small":
      return (
        <svg {...common}>
          <path d="M2 3h5M2 6.5h5M2 10h5M2 13.5h5M9 3h5M9 6.5h5M9 10h5M9 13.5h5" />
        </svg>
      );
    case "list":
      return (
        <svg {...common}>
          <path d="M3 4h10M3 8h10M3 12h10" />
        </svg>
      );
    case "details":
      return (
        <svg {...common}>
          <rect x="2" y="2.5" width="12" height="11" rx="1" />
          <path d="M2 6h12M6 6v7.5" />
        </svg>
      );
    case "tiles":
      return (
        <svg {...common}>
          <rect x="2" y="3" width="4" height="4" rx="0.7" />
          <path d="M8 4h6M8 6.5h4" />
          <rect x="2" y="9" width="4" height="4" rx="0.7" />
          <path d="M8 10h6M8 12.5h4" />
        </svg>
      );
    case "content":
      return (
        <svg {...common}>
          <rect x="2" y="2" width="12" height="5" rx="0.8" />
          <rect x="2" y="9" width="12" height="5" rx="0.8" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 5.2v3.2l2 1.2" />
        </svg>
      );
  }
}

/** Windows-style Layout and view menu: Large, Medium, Small, List, Details, Tiles, Content, Custom. */
export function CollectionViewMenu({ screen, defaultView = "medium", fields }: Props) {
  const { view, custom, setView, setCustom } = useCollectionView(screen, defaultView);
  const [open, setOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectedFields = custom.fields.length ? custom.fields : (fields?.map((f) => f.id) ?? []);

  function toggleField(id: string) {
    const current = selectedFields;
    const next = current.includes(id) ? current.filter((f) => f !== id) : [...current, id];
    setCustom({ ...custom, fields: next.length ? next : current });
  }

  return (
    <div className="cv-menu" ref={rootRef}>
      <button
        type="button"
        className="cv-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`View: ${COLLECTION_VIEW_LABELS[view]}`}
        title={`View: ${COLLECTION_VIEW_LABELS[view]}`}
        onClick={() => setOpen((v) => !v)}
      >
        <ViewGlyph view={view} />
        <span className="fit-txt">View</span>
        <em className="fit-txt">{COLLECTION_VIEW_LABELS[view]}</em>
      </button>
      {open ? (
        <div className="cv-menu-panel" role="menu" id={menuId} aria-label="Layout and view">
          {COLLECTION_VIEW_GROUPS.map((group, i) => (
            <div key={group.join("-")} className="cv-menu-group">
              {i > 0 ? <hr /> : null}
              {group.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={view === id}
                  className={view === id ? "is-active" : ""}
                  onClick={() => {
                    setView(id);
                    if (id === "custom") setCustomOpen(true);
                    else {
                      setCustomOpen(false);
                      setOpen(false);
                    }
                  }}
                >
                  <span className="cv-menu-check" aria-hidden>
                    {view === id ? "●" : ""}
                  </span>
                  <ViewGlyph view={id} />
                  {COLLECTION_VIEW_LABELS[id]}
                </button>
              ))}
            </div>
          ))}
          {(view === "custom" || customOpen) && fields && fields.length > 0 ? (
            <div className="cv-custom" role="group" aria-label="Custom fields">
              <p>Choose details</p>
              {fields.map((f) => (
                <label key={f.id}>
                  <input
                    type="checkbox"
                    checked={selectedFields.includes(f.id)}
                    onChange={() => toggleField(f.id)}
                  />
                  {f.label}
                </label>
              ))}
              <label className="cv-custom-density">
                Density
                <select
                  value={custom.density}
                  onChange={(e) =>
                    setCustom({
                      ...custom,
                      density: e.target.value === "compact" ? "compact" : "comfortable",
                    })
                  }
                >
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </select>
              </label>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
