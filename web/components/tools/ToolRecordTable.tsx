"use client";

import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { FitButton } from "@/components/common/FitButton";
import type { TrackerConfig } from "@/config/tools.config";
import type { TrackerRow } from "@/lib/types/tool-record";
import { displayMetaValue } from "@/lib/format";

type Props = {
  config: TrackerConfig;
  rows: TrackerRow[];
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  readOnly?: boolean;
};

function TrackerItem({
  config,
  row,
  onEdit,
  onDelete,
  readOnly,
}: {
  config: TrackerConfig;
  row: TrackerRow;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  readOnly?: boolean;
}) {
  const details = useIsDetailsView();
  const title = String(row[config.titleField] ?? "Untitled");
  const sub = config.subtitleFields
    .map((f) => row[f])
    .filter(Boolean)
    .join(" · ");
  const statusVal = config.statusField ? row[config.statusField] : null;
  const statusClass =
    statusVal && config.statusColors?.[String(statusVal)]
      ? config.statusColors[String(statusVal)]
      : "neutral";
  const actions = !readOnly ? (
    <div className="tracker-actions">
      <FitButton label="Edit" className="btn btn-secondary btn-sm" onClick={() => onEdit(row.id)} />
      <FitButton label="Delete" className="btn btn-destructive btn-sm" onClick={() => onDelete(row.id)} />
    </div>
  ) : null;

  if (details) {
    return (
      <tr>
        <td>
          <strong>{title}</strong>
          {sub ? <div className="cv-cell-muted">{sub}</div> : null}
        </td>
        {config.metaFields.map((m) => (
          <td key={m.key}>{displayMetaValue(row[m.key], m)}</td>
        ))}
        {config.statusField ? (
          <td>{statusVal ? <span className={`pill pill-${statusClass}`}>{String(statusVal)}</span> : "—"}</td>
        ) : null}
        <td>{actions}</td>
      </tr>
    );
  }

  const metas = config.metaFields.map((m) => (
    <div key={m.key}>
      <span className="m-lbl">{m.label}</span>
      <span className="m-val">{displayMetaValue(row[m.key], m)}</span>
    </div>
  ));

  return (
    <div className="tracker-row">
      <div className="tracker-row-main">
        <div className="tracker-row-title">{title}</div>
        {sub ? <div className="tracker-row-sub">{sub}</div> : null}
      </div>
      <div className="tracker-row-meta">
        {metas}
        {statusVal ? (
          <div>
            <span className={`pill pill-${statusClass}`}>{String(statusVal)}</span>
          </div>
        ) : null}
      </div>
      {actions}
    </div>
  );
}

export function ToolRecordTable({ config, rows, onEdit, onDelete, readOnly }: Props) {
  const columns = [
    { key: "name", header: "Name" },
    ...config.metaFields.map((m) => ({ key: m.key, header: m.label })),
    ...(config.statusField ? [{ key: "status", header: "Status" }] : []),
    { key: "actions", header: "Actions", sortable: false },
  ];

  return (
    <CollectionBody
      className="tracker-list"
      columns={columns}
      items={rows}
      itemKey={(row) => row.id}
      caption={config.title}
      sortValue={(row, key) => {
        if (key === "name") return row[config.titleField];
        if (key === "status") return config.statusField ? row[config.statusField] : "";
        return row[key];
      }}
      renderItem={(row) => (
        <TrackerItem
          key={row.id}
          config={config}
          row={row}
          onEdit={onEdit}
          onDelete={onDelete}
          readOnly={readOnly}
        />
      )}
    />
  );
}
