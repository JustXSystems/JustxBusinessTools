import type { MigrationImportResult } from "./tenant-migration";

/** Printable dry-run migration report (browser Save as PDF). */
export function buildMigrationDryRunHtml(result: MigrationImportResult, opts?: { title?: string }): string {
  const title = opts?.title ?? "Migration dry-run report";
  const rows = Object.entries(result.tableCounts ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([table, count]) =>
        `<tr><td>${escapeHtml(table)}</td><td style="text-align:right">${Number(count).toLocaleString()}</td></tr>`,
    )
    .join("");
  const skipped = (result.skippedTables ?? []).map((t) => `<li>${escapeHtml(t)}</li>`).join("") || "<li>None</li>";
  const dropped = Object.entries(result.droppedColumns ?? {})
    .map(([t, cols]) => `<li><strong>${escapeHtml(t)}</strong>: ${escapeHtml(cols.join(", "))}</li>`)
    .join("") || "<li>None</li>";
  const files = result.filesSkipped?.length
    ? result.filesSkipped.map((f) => `<li>${escapeHtml(f)}</li>`).join("")
    : "<li>None</li>";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: "Segoe UI", system-ui, sans-serif; color: #15202b; margin: 32px; line-height: 1.45; }
    h1 { font-size: 1.35rem; margin: 0 0 4px; }
    .meta { color: #5b6570; font-size: 0.9rem; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px; margin: 16px 0 24px; }
    .k { color: #5b6570; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; }
    .v { font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border-bottom: 1px solid #e6eaef; padding: 6px 8px; font-size: 0.92rem; text-align: left; }
    th { color: #5b6570; font-weight: 600; }
    .warn { color: #9a5b00; }
    .ok { color: #0f7a4c; }
    button { margin-top: 20px; padding: 8px 14px; }
    @media print { button { display: none; } body { margin: 12px; } }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p class="meta">Generated ${escapeHtml(new Date().toISOString())} · dry-run only — no rows written</p>
  <div class="grid">
    <div><div class="k">Scope</div><div class="v">${escapeHtml(result.scope.toUpperCase())}</div></div>
    <div><div class="k">Source → target tenant</div><div class="v">${result.sourceTenantId} → ${result.targetTenantId}</div></div>
    <div><div class="k">Tables / rows</div><div class="v">${result.tablesImported.toLocaleString()} / ${result.totalRows.toLocaleString()}</div></div>
    <div><div class="k">Schema</div><div class="v ${result.schemaMismatch ? "warn" : "ok"}">${result.schemaMismatch ? "Mismatch" : "Match / unknown"}</div></div>
    <div><div class="k">Files</div><div class="v">${(result.filesImported ?? 0).toLocaleString()} imported · ${result.urlsRewritten ?? 0} URLs remapped</div></div>
    <div><div class="k">Fingerprint</div><div class="v" style="font-family:ui-monospace,monospace;font-size:0.8rem">${escapeHtml(result.schemaFingerprint ?? "—")}</div></div>
  </div>
  <h2>Table counts</h2>
  <table><thead><tr><th>Table</th><th style="text-align:right">Rows</th></tr></thead><tbody>${rows || `<tr><td colspan="2">No tables</td></tr>`}</tbody></table>
  <h2>Skipped tables</h2><ul>${skipped}</ul>
  <h2>Dropped columns</h2><ul>${dropped}</ul>
  <h2>Skipped files</h2><ul>${files}</ul>
  ${(result.sharedUpsertOnly ?? []).length ? `<h2>Shared upsert-only</h2><ul>${result.sharedUpsertOnly!.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : ""}
  <button type="button" onclick="window.print()">Print / Save PDF</button>
</body>
</html>`;
}

export function openMigrationDryRunPrint(result: MigrationImportResult): void {
  const html = buildMigrationDryRunHtml(result);
  const win = window.open("", "_blank", "noopener,noreferrer,width=880,height=740");
  if (!win) throw new Error("Pop-up blocked — allow pop-ups to print the dry-run report");
  win.document.open();
  win.document.write(html);
  win.document.close();
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
