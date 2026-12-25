"use client";

import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { CollectionViewSurface, DOC_DETAILS_COLUMNS, TRACKER_VIEW_FIELDS } from "@/components/common/CollectionViewSurface";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import type { DocumentConfig } from "@/config/tools.config";
import type { DocumentListItem } from "@/lib/types/document";
import { fmtDate, fmtINR } from "@/lib/format";

type Props = {
  config: DocumentConfig;
  items: DocumentListItem[];
  loading: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  readOnly?: boolean;
};

function DocItem({
  item,
  onOpen,
  onDelete,
  readOnly,
}: {
  item: DocumentListItem;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  readOnly?: boolean;
}) {
  const details = useIsDetailsView();
  const actions = (
    <div className="tracker-actions">
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(item.id)}>
        Open
      </button>
      {!readOnly ? (
        <button type="button" className="btn btn-destructive btn-sm" onClick={() => onDelete(item.id)}>
          Delete
        </button>
      ) : null}
    </div>
  );

  if (details) {
    return (
      <tr>
        <td>
          <strong>{item.docNo}</strong>
        </td>
        <td>{item.partyName}</td>
        <td>{fmtDate(item.docDate)}</td>
        <td className="is-num">₹{fmtINR(item.grandTotal)}</td>
        <td>
          <span className={`pill pill-${item.status === "sent" ? "success" : "neutral"}`}>{item.status}</span>
        </td>
        <td>{actions}</td>
      </tr>
    );
  }

  return (
    <div className="tracker-row">
      <div className="tracker-row-main">
        <div className="tracker-row-title">{item.docNo}</div>
        <div className="tracker-row-sub">
          {item.partyName} · {fmtDate(item.docDate)}
        </div>
      </div>
      <div className="tracker-row-meta">
        <div>
          <span className="m-lbl">Amount</span>
          <span className="m-val">₹{fmtINR(item.grandTotal)}</span>
        </div>
        <div>
          <span className="m-lbl">Status</span>
          <span className={`pill pill-${item.status === "sent" ? "success" : "neutral"}`}>{item.status}</span>
        </div>
      </div>
      {actions}
    </div>
  );
}

export function DocumentSavedList({
  config,
  items,
  loading,
  onOpen,
  onDelete,
  onNew,
  readOnly,
}: Props) {
  if (loading) {
    return (
      <div className="empty-state">
        <div className="es-icon">⏳</div>
        <div className="es-title">Loading…</div>
      </div>
    );
  }

  if (!items.length) {
    return (
      <CollectionViewSurface screen={`docs:${config.docLabel}`} defaultView="details" fields={TRACKER_VIEW_FIELDS}>
        <div className="empty-state">
          <div className="es-icon">📄</div>
          <div className="es-title">Nothing saved yet</div>
          <div className="es-sub">
            Create your first {config.docLabel.toLowerCase()} to see it here.
          </div>
          {!readOnly ? (
            <button type="button" className="btn btn-primary btn-sm mt-16" onClick={onNew}>
              + New
            </button>
          ) : null}
        </div>
      </CollectionViewSurface>
    );
  }

  return (
    <CollectionViewSurface screen={`docs:${config.docLabel}`} defaultView="details" fields={TRACKER_VIEW_FIELDS}>
      <CollectionBody
        className="tracker-list"
        columns={DOC_DETAILS_COLUMNS}
        items={items}
        itemKey={(d) => d.id}
        caption={`Saved ${config.docLabel}`}
        sortValue={(d, key) => {
          if (key === "name") return d.docNo;
          if (key === "party") return d.partyName;
          if (key === "date") return d.docDate;
          if (key === "amount") return d.grandTotal;
          if (key === "status") return d.status;
          return d.docNo;
        }}
        renderItem={(d) => (
          <DocItem key={d.id} item={d} onOpen={onOpen} onDelete={onDelete} readOnly={readOnly} />
        )}
      />
    </CollectionViewSurface>
  );
}
