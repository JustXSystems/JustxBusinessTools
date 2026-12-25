"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Alert, Button, Field, Input, Select } from "@/components/bos";
import { useToast } from "@/components/common/ToastProvider";
import {
  TOOL_MIGRATION_MIN_PASSPHRASE,
  downloadBase64File,
  exportToolMigrationPack,
  fetchSupportedToolMigrations,
  fetchToolMigrationPreflight,
  importToolMigrationPack,
  requestToolMigration,
  type ToolMigrationImportResult,
  type ToolMigrationPreflight,
  type ToolMigrationSupported,
  type ToolMigrationSurface,
} from "@/lib/tool-migration";
import "./tenant-migration.css";

type Props = {
  surface: ToolMigrationSurface;
  /** Optional deep-link tool id (e.g. quotationv1). */
  initialToolId?: string;
};

/**
 * Per-tool SaaS → On-Prem data migration (Quotation V1 first).
 * Export encrypted packs on Online; import on the Host with heal + per-tool rollback.
 */
export function ToolMigrationPanel({ surface, initialToolId }: Props) {
  const { showToast } = useToast();
  const [tools, setTools] = useState<ToolMigrationSupported[]>([]);
  const [toolId, setToolId] = useState(initialToolId || "quotationv1");
  const [passphrase, setPassphrase] = useState("");
  const [preflight, setPreflight] = useState<ToolMigrationPreflight | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ToolMigrationImportResult | null>(null);
  const [requestMsg, setRequestMsg] = useState<string | null>(null);
  const [archiveName, setArchiveName] = useState<string | null>(null);
  const [archiveBase64, setArchiveBase64] = useState<string | null>(null);

  useEffect(() => {
    void fetchSupportedToolMigrations(surface)
      .then((d) => {
        setTools(d.tools);
        if (!initialToolId && d.tools[0]) setToolId(d.tools[0].toolId);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load tools"));
  }, [surface, initialToolId]);

  const refreshPreflight = useCallback(async () => {
    if (!toolId) return;
    setBusy("preflight");
    setError(null);
    try {
      const { preflight: pf } = await fetchToolMigrationPreflight(surface, toolId);
      setPreflight(pf);
    } catch (err) {
      setPreflight(null);
      setError(err instanceof Error ? err.message : "Preflight failed");
    } finally {
      setBusy(null);
    }
  }, [surface, toolId]);

  useEffect(() => {
    void refreshPreflight();
  }, [refreshPreflight]);

  async function onExport() {
    if (passphrase.length < TOOL_MIGRATION_MIN_PASSPHRASE) {
      setError(`Passphrase must be at least ${TOOL_MIGRATION_MIN_PASSPHRASE} characters`);
      return;
    }
    setBusy("export");
    setError(null);
    try {
      const pack = await exportToolMigrationPack(surface, toolId, passphrase);
      downloadBase64File(pack.filename, pack.archiveBase64);
      showToast(`${pack.toolId} pack downloaded (${pack.bytes} bytes)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  async function onRequest() {
    setBusy("request");
    setError(null);
    try {
      const r = await requestToolMigration(surface, toolId);
      setRequestMsg(r.message);
      showToast(r.status === "ready_to_export" ? "Follow the Online export steps" : r.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setBusy(null);
    }
  }

  async function onImport(dryRun: boolean) {
    if (!archiveBase64) {
      setError("Choose a .jbtmig archive first");
      return;
    }
    if (passphrase.length < TOOL_MIGRATION_MIN_PASSPHRASE) {
      setError(`Passphrase must be at least ${TOOL_MIGRATION_MIN_PASSPHRASE} characters`);
      return;
    }
    setBusy(dryRun ? "dryrun" : "import");
    setError(null);
    setLastResult(null);
    try {
      const { result } = await importToolMigrationPack(surface, {
        toolId,
        passphrase,
        archiveBase64,
        dryRun,
        replaceExisting: true,
      });
      setLastResult(result);
      if (result.rolledBack) {
        showToast(`${result.toolId}: import rolled back after health failure`);
      } else if (result.health.ok) {
        showToast(dryRun ? "Dry-run OK" : `${result.toolId} imported — tabs should match SaaS`);
      } else {
        showToast(`${result.toolId}: import finished with health issues`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(null);
    }
  }

  function onFilePicked(file: File | null) {
    if (!file) return;
    setArchiveName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const b64 = dataUrl.includes(",") ? dataUrl.split(",")[1]! : dataUrl;
      setArchiveBase64(b64);
    };
    reader.readAsDataURL(file);
  }

  const toolLabel = tools.find((t) => t.toolId === toolId)?.name ?? toolId;

  return (
    <section className="toolmig-panel" aria-label="Per-tool data migration">
      <header className="toolmig-head">
        <div>
          <p className="toolmig-kicker">Tool data pack</p>
          <h3 className="toolmig-title">Migrate a licensed tool to On-Premise</h3>
          <p className="toolmig-sub">
            Start with Quotation: export an encrypted pack from Online, import on the Host. Failed imports auto-heal once,
            then roll back that tool only so other tools can continue.
          </p>
        </div>
      </header>

      {error ? (
        <Alert tone="coral" title="Migration error">
          {error}
        </Alert>
      ) : null}
      {requestMsg ? (
        <Alert tone="blue" title="Request accepted">
          {requestMsg}
          {surface === "onprem" ? (
            <>
              {" "}
              <Link href="/subscription?tab=billing&section=migrate&tool=quotationv1">Open Online export</Link>
            </>
          ) : null}
        </Alert>
      ) : null}

      <div className="toolmig-grid">
        <Field label="Tool">
          {({ id }) => (
            <Select
              id={id}
              className="toolmig-select"
              value={toolId}
              onChange={(e) => setToolId(e.target.value)}
              disabled={Boolean(busy)}
            >
              {tools.map((t) => (
                <option key={t.toolId} value={t.toolId}>
                  {t.name} ({t.toolId})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={`Passphrase (min ${TOOL_MIGRATION_MIN_PASSPHRASE})`}>
          {({ id }) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              disabled={Boolean(busy)}
            />
          )}
        </Field>
      </div>

      {preflight ? (
        <div className="toolmig-preflight" aria-live="polite">
          <strong>{preflight.toolName}</strong>
          <span>
            {preflight.totalRows} row(s) across {Object.keys(preflight.sliceCounts).length} slice(s)
            {preflight.empty ? " · empty" : ""}
          </span>
          <ul>
            {Object.entries(preflight.sliceCounts).map(([k, v]) => (
              <li key={k}>
                {k}: {v}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="toolmig-actions">
        {surface === "saas" ? (
          <Button type="button" disabled={Boolean(busy)} onClick={() => void onExport()}>
            {busy === "export" ? "Exporting…" : `Export ${toolLabel} pack`}
          </Button>
        ) : (
          <>
            <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={() => void onRequest()}>
              {busy === "request" ? "Requesting…" : "Request pack from Online"}
            </Button>
            <label className="toolmig-file">
              <span>{archiveName ?? "Choose .jbtmig file"}</span>
              <input
                type="file"
                accept=".jbtmig,.enc,application/octet-stream"
                disabled={Boolean(busy)}
                onChange={(e) => onFilePicked(e.target.files?.[0] ?? null)}
              />
            </label>
            <Button type="button" variant="secondary" disabled={Boolean(busy) || !archiveBase64} onClick={() => void onImport(true)}>
              {busy === "dryrun" ? "Checking…" : "Dry-run import"}
            </Button>
            <Button type="button" disabled={Boolean(busy) || !archiveBase64} onClick={() => void onImport(false)}>
              {busy === "import" ? "Importing…" : "Import & replace tool data"}
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" disabled={Boolean(busy)} onClick={() => void refreshPreflight()}>
          Refresh preflight
        </Button>
      </div>

      {lastResult ? (
        <div className={`toolmig-result${lastResult.health.ok ? " is-ok" : " is-bad"}`}>
          <strong>
            {lastResult.toolId}: {lastResult.dryRun ? "dry-run" : lastResult.rolledBack ? "rolled back" : "applied"}
            {lastResult.healed ? " · healed" : ""}
          </strong>
          <p>
            {lastResult.totalRows} rows · health {lastResult.health.ok ? "OK" : "failed"}
          </p>
          {lastResult.health.issues.length ? (
            <ul>
              {lastResult.health.issues.map((i, idx) => (
                <li key={`${i.code}-${idx}`}>
                  [{i.severity}] {i.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
