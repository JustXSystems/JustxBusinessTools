"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, Field, Input } from "@/components/bos";
import { openMigrationDryRunPrint } from "@/lib/migration-dry-run-report";
import {
  MIGRATION_MIN_PASSPHRASE,
  downloadBlob,
  downloadMigrationAuditCsv,
  enqueueMigrationExportJob,
  exportMigrationArchive,
  fetchMigrationPreflight,
  importMigrationArchiveBinary,
  inspectMigrationArchive,
  migrationApiBase,
  pollMigrationJob,
  shortFingerprint,
  type MigrationHealthReport,
  type MigrationImportResult,
  type MigrationInspectSummary,
  type MigrationPreflight,
  type MigrationScope,
  type MigrationSurface,
} from "@/lib/tenant-migration";
import { apiUrl } from "@/lib/api-base";
import "./tenant-migration.css";

type StepId = "direction" | "scope" | "secure" | "review" | "apply";
type Direction = "export" | "import";

type Props = {
  surface: MigrationSurface;
  tenantId?: number;
  compact?: boolean;
};

const SCOPE_COPY: Record<MigrationScope, { title: string; desc: string }> = {
  suite: {
    title: "IMS + BOS (Suite)",
    desc: "Move both products together, including shared customers and suppliers.",
  },
  ims: {
    title: "IMS only",
    desc: "Inventory, sales, and dealers. Shared parties update safely; BOS data stays as-is.",
  },
  bos: {
    title: "BOS only",
    desc: "Operations and HR. Shared parties update safely; IMS data stays as-is.",
  },
};

function stepsFor(direction: Direction): Array<{ id: StepId; label: string }> {
  if (direction === "export") {
    return [
      { id: "direction", label: "Direction" },
      { id: "scope", label: "Product" },
      { id: "secure", label: "Secure" },
      { id: "apply", label: "Done" },
    ];
  }
  return [
    { id: "direction", label: "Direction" },
    { id: "secure", label: "Archive" },
    { id: "review", label: "Verify" },
    { id: "apply", label: "Apply" },
  ];
}

export function TenantMigrationWizard({ surface, tenantId, compact }: Props) {
  const [step, setStep] = useState<StepId>("direction");
  const [direction, setDirection] = useState<Direction>("export");
  const [scope, setScope] = useState<MigrationScope>("suite");
  const [passphrase, setPassphrase] = useState("");
  const [passphrase2, setPassphrase2] = useState("");
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preflight, setPreflight] = useState<MigrationPreflight | null>(null);
  const [targetFingerprint, setTargetFingerprint] = useState<string | null>(null);
  const [summary, setSummary] = useState<MigrationInspectSummary | null>(null);
  const [dryResult, setDryResult] = useState<MigrationImportResult | null>(null);
  const [liveResult, setLiveResult] = useState<MigrationImportResult | null>(null);
  const [health, setHealth] = useState<MigrationHealthReport | null>(null);
  const [exportedMeta, setExportedMeta] = useState<{
    filename: string;
    sha256: string;
    schema: string;
    scope: MigrationScope;
    rows: number;
  } | null>(null);

  const peerLabel = surface === "saas" ? "On-Premise" : "Cloud SaaS";
  const hereLabel = surface === "saas" ? "Cloud SaaS" : "On-Premise";
  const steps = stepsFor(direction);
  const activeIdx = Math.max(
    0,
    steps.findIndex((s) => s.id === step),
  );

  const passphraseOk =
    passphrase.length >= MIGRATION_MIN_PASSPHRASE &&
    (direction === "import" || passphrase === passphrase2);

  const canApplyReplace = !replaceExisting || confirmReplace === "REPLACE";

  const loadPreflight = useCallback(
    async (s: MigrationScope) => {
      setBusy(true);
      setError("");
      try {
        const res = await fetchMigrationPreflight(surface, s, tenantId);
        setPreflight(res.preflight);
        setTargetFingerprint(res.preflight.schemaFingerprint);
        return res.preflight;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Preflight failed");
        setPreflight(null);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [surface, tenantId],
  );

  useEffect(() => {
    if (direction === "export" && (step === "scope" || step === "secure")) {
      void loadPreflight(scope);
    }
  }, [direction, step, scope, loadPreflight]);

  const topTables = useMemo(() => {
    const counts = (direction === "import" ? summary?.tableCounts : preflight?.tableCounts) ?? {};
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
  }, [direction, preflight, summary]);

  function resetResults() {
    setExportedMeta(null);
    setSummary(null);
    setDryResult(null);
    setLiveResult(null);
    setHealth(null);
    setFile(null);
    setPassphrase("");
    setPassphrase2("");
    setConfirmReplace("");
    setReplaceExisting(false);
    setError("");
    setPreflight(null);
    setTargetFingerprint(null);
  }

  async function runExport() {
    setBusy(true);
    setError("");
    try {
      if (preflight?.empty) {
        setError("Nothing to export for this product scope (0 rows). Pick another scope or add ERP data first.");
        return;
      }
      // Large tenants use async jobs so the browser request cannot time out.
      if ((preflight?.totalRows ?? 0) > 10_000) {
        const { jobId } = await enqueueMigrationExportJob(surface, { scope, passphrase, tenantId });
        for (let i = 0; i < 180; i++) {
          await new Promise((r) => setTimeout(r, 2000));
          const snap = await pollMigrationJob(surface, jobId);
          if (snap.status === "failed") throw new Error(snap.error || "Export job failed");
          if (snap.status === "succeeded" && snap.artifactReady) {
            const dl = await fetch(apiUrl(`${snap.downloadUrl || `${migrationApiBase(surface)}/jobs/${jobId}/download`}`), {
              credentials: "include",
              cache: "no-store",
            });
            if (!dl.ok) throw new Error("Could not download export artifact");
            const blob = await dl.blob();
            const filename = `jbt-tenant-job-${jobId}.jbt-tenant.enc`;
            downloadBlob(blob, filename);
            setExportedMeta({
              filename,
              sha256: "",
              schema: "",
              scope,
              rows: preflight?.totalRows ?? 0,
            });
            setStep("apply");
            return;
          }
        }
        throw new Error("Export job timed out — check job status and retry download later");
      }
      const res = await exportMigrationArchive(surface, { scope, passphrase, tenantId });
      downloadBlob(res.blob, res.filename);
      setExportedMeta({
        filename: res.filename,
        sha256: res.sha256,
        schema: res.schema,
        scope,
        rows: preflight?.totalRows ?? 0,
      });
      setStep("apply");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(false);
    }
  }

  async function runInspect() {
    if (!file) {
      setError("Choose a .jbt-tenant.enc archive first");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await inspectMigrationArchive(surface, { passphrase, file });
      setSummary(res.summary);
      setDryResult(null);
      setLiveResult(null);
      // Fingerprint the *archive* scope on this target — not a user-selected product.
      const target = await fetchMigrationPreflight(surface, res.summary.scope, tenantId);
      setTargetFingerprint(target.preflight.schemaFingerprint);
      setPreflight(target.preflight);
      if (res.summary.empty) {
        setError("Archive verified but contains 0 business rows.");
      }
      setStep("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Inspect failed");
    } finally {
      setBusy(false);
    }
  }

  async function runDryImport() {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const res = await importMigrationArchiveBinary(surface, {
        passphrase,
        file,
        dryRun: true,
        replaceExisting,
        tenantId,
      });
      setDryResult(res.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dry-run failed");
    } finally {
      setBusy(false);
    }
  }

  async function runLiveImport() {
    if (!file || !canApplyReplace || !dryResult) return;
    setBusy(true);
    setError("");
    try {
      const res = await importMigrationArchiveBinary(surface, {
        passphrase,
        file,
        dryRun: false,
        replaceExisting,
        tenantId,
      });
      setLiveResult(res.result);
      setHealth(res.health ?? null);
      setStep("apply");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  const schemaMatch =
    summary?.schemaFingerprint && targetFingerprint
      ? summary.schemaFingerprint === targetFingerprint
      : null;

  const stepHelp =
    step === "direction"
      ? "Pick whether you are sending data out or bringing an archive in."
      : step === "scope"
        ? "Choose which product data to include, then continue when row counts look right."
        : step === "secure"
          ? direction === "export"
            ? "Set a strong password you will share only for this move, then download the archive."
            : "Enter the archive password and choose the file, then preview before anything is written."
          : step === "review"
            ? "Preview first. Apply only when the preview looks correct — replace mode can clear matching tables."
            : "Transfer finished. Verify the destination, then start another move only if needed.";

  function confirmApplyImport() {
    const wipeNote = replaceExisting
      ? " Matching tables on this workspace will be cleared first."
      : " Existing rows are kept; incoming rows are added or updated.";
    return window.confirm(
      `Apply this import to ${hereLabel} now?${wipeNote}\n\nUsers, seats, billing, and licenses will not move. This cannot be undone from this screen — use your backup if you need to reverse.`,
    );
  }

  return (
    <section className="tmig" data-compact={compact ? "1" : undefined} aria-label="ERP data migration wizard">
      <header className="tmig-head">
        <p className="tmig-kicker">Secure one-time transfer</p>
        <h2 className="tmig-title">Move ERP data</h2>
        <p className="tmig-sub">
          Transfer <strong>IMS</strong>, <strong>BOS</strong>, or <strong>Suite</strong> business data between{" "}
          <strong>{hereLabel}</strong> and <strong>{peerLabel}</strong>. Users, seats, billing, and licenses stay where
          they are. This is a one-time move — not live Hybrid sync.
        </p>
        <div style={{ marginTop: 10 }}>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              void downloadMigrationAuditCsv(surface, { tenantId }).catch((err) =>
                setError(
                  err instanceof Error
                    ? err.message
                    : "Could not download the audit log. Try again or ask an admin.",
                ),
              );
            }}
          >
            <span className="tm-cta-full">Download audit log (CSV)</span>
            <span className="tm-cta-short">Audit CSV</span>
          </Button>
        </div>
      </header>

      <div className="tmig-sticky-help" aria-live="polite">
        <strong>
          You are here · Step {activeIdx + 1} of {steps.length}
          {steps[activeIdx] ? ` — ${steps[activeIdx].label}` : ""}
        </strong>
        <span>{stepHelp}</span>
      </div>

      <nav className="tmig-steps" aria-label="Migration steps">
        {steps.map((s, i) => (
          <div
            key={s.id}
            className={`tmig-step${i === activeIdx ? " is-active" : ""}${i < activeIdx ? " is-done" : ""}`}
          >
            <span className="tmig-step-idx">0{i + 1}</span>
            <span className="tmig-step-label">{s.label}</span>
          </div>
        ))}
      </nav>

      {error ? (
        <Alert tone="coral" title="We could not continue">
          <p style={{ margin: 0 }}>{error}</p>
          <details className="tmig-error-details">
            <summary>What you can try</summary>
            <ul>
              <li>Check the password and that you picked the correct archive file.</li>
              <li>Confirm both sides are on a compatible product version.</li>
              <li>If this keeps failing, download the audit log and share it with support.</li>
            </ul>
          </details>
        </Alert>
      ) : null}

      {step === "direction" ? (
        <div className="tmig-panel" key="direction">
          <div className="tmig-choices" role="radiogroup" aria-label="Migration direction">
            <button
              type="button"
              className={`tmig-choice${direction === "export" ? " is-selected" : ""}`}
              onClick={() => {
                setDirection("export");
                resetResults();
              }}
            >
              <span className="tmig-choice-title">Export from {hereLabel}</span>
              <span className="tmig-choice-desc">
                Create a password-protected archive to take to {peerLabel}.
              </span>
            </button>
            <button
              type="button"
              className={`tmig-choice${direction === "import" ? " is-selected" : ""}`}
              onClick={() => {
                setDirection("import");
                resetResults();
              }}
            >
              <span className="tmig-choice-title">Import into {hereLabel}</span>
              <span className="tmig-choice-desc">
                Open an archive from {peerLabel}, preview the changes, then apply them here.
              </span>
            </button>
          </div>
          <div className="tmig-actions">
            <Button
              variant="primary"
              onClick={() => setStep(direction === "export" ? "scope" : "secure")}
            >
              Continue
            </Button>
          </div>
        </div>
      ) : null}

      {step === "scope" && direction === "export" ? (
        <div className="tmig-panel" key="scope">
          <div className="tmig-choices" role="radiogroup" aria-label="Product scope">
            {(Object.keys(SCOPE_COPY) as MigrationScope[]).map((key) => (
              <button
                key={key}
                type="button"
                className={`tmig-choice${scope === key ? " is-selected" : ""}`}
                onClick={() => setScope(key)}
              >
                <span className="tmig-choice-title">{SCOPE_COPY[key].title}</span>
                <span className="tmig-choice-desc">{SCOPE_COPY[key].desc}</span>
              </button>
            ))}
          </div>

          {preflight ? (
            <>
              <div className="tmig-kpis">
                <div className="tmig-kpi">
                  <span className="tmig-kpi-label">Tables</span>
                  <span className="tmig-kpi-value">{preflight.tableCount}</span>
                </div>
                <div className="tmig-kpi">
                  <span className="tmig-kpi-label">Rows</span>
                  <span className="tmig-kpi-value">{preflight.totalRows.toLocaleString()}</span>
                </div>
                <div className="tmig-kpi">
                  <span className="tmig-kpi-label">Schema</span>
                  <span className="tmig-kpi-value tmig-mono" style={{ fontSize: 12 }}>
                    {shortFingerprint(preflight.schemaFingerprint)}
                  </span>
                </div>
              </div>
              {preflight.empty ? (
                <Alert tone="amber" title="Empty scope">
                  No portable rows for <strong>{scope.toUpperCase()}</strong> on this tenant. Export would create an
                  empty sealed archive.
                </Alert>
              ) : null}
            </>
          ) : (
            <p className="tmig-sub">{busy ? "Counting rows for this product…" : "Choose a product to see row counts."}</p>
          )}

          <div className="tmig-actions">
            <Button variant="ghost" onClick={() => setStep("direction")} disabled={busy}>
              Back
            </Button>
            <Button variant="secondary" onClick={() => void loadPreflight(scope)} disabled={busy}>
              <span className="tm-cta-full">Refresh row counts</span>
              <span className="tm-cta-short">Refresh</span>
            </Button>
            <Button variant="primary" onClick={() => setStep("secure")} disabled={busy || !preflight}>
              Continue
            </Button>
          </div>
        </div>
      ) : null}

      {step === "secure" ? (
        <div className="tmig-panel" key="secure">
          <div className="tmig-field-row">
            <Field label={`Archive password (at least ${MIGRATION_MIN_PASSPHRASE} characters)`}>
              {({ id }) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="new-password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Choose a strong password you will share only for this move"
                />
              )}
            </Field>
            {direction === "export" ? (
              <Field label="Confirm password">
                {({ id }) => (
                  <Input
                    id={id}
                    type="password"
                    autoComplete="new-password"
                    value={passphrase2}
                    onChange={(e) => setPassphrase2(e.target.value)}
                  />
                )}
              </Field>
            ) : (
              <div className="tmig-file">
                <strong style={{ fontSize: 13 }}>Choose the encrypted archive (.jbt-tenant.enc)</strong>
                <input
                  type="file"
                  accept=".enc,.jbt-tenant.enc,application/octet-stream"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
                {file ? (
                  <span className="tmig-sub">
                    {file.name} · {(file.size / 1024).toFixed(1)} KB
                  </span>
                ) : null}
              </div>
            )}
          </div>

          {direction === "import" ? (
            <>
              <label className="tmig-check">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => {
                    const next = e.target.checked;
                    if (
                      next &&
                      !window.confirm(
                        "Clear matching tables before import?\n\nRows in the same tables on this workspace will be removed first. IMS-only / BOS-only never wipe the other product. Shared customers and suppliers are still updated in place unless the archive is Suite.",
                      )
                    ) {
                      return;
                    }
                    setReplaceExisting(next);
                  }}
                />
                <span>
                  Clear matching tables on this workspace before importing. IMS-only or BOS-only never deletes the other
                  product. Shared customers/suppliers are updated in place (not wiped) unless the archive is Suite.
                </span>
              </label>
              {replaceExisting ? (
                <Alert tone="amber" title="Replace mode is on">
                  Preview the import first. You will be asked again before anything is written.
                </Alert>
              ) : null}
            </>
          ) : null}

          {!passphraseOk && passphrase.length > 0 ? (
            <p className="tmig-sub">
              {passphrase.length < MIGRATION_MIN_PASSPHRASE
                ? `Password needs ${MIGRATION_MIN_PASSPHRASE - passphrase.length} more character(s).`
                : "Passwords do not match."}
            </p>
          ) : null}

          <div className="tmig-actions">
            <Button
              variant="ghost"
              onClick={() => setStep(direction === "export" ? "scope" : "direction")}
              disabled={busy}
            >
              Back
            </Button>
            {direction === "export" ? (
              <Button variant="primary" disabled={busy || !passphraseOk} onClick={() => void runExport()}>
                {busy ? (
                  "Creating archive…"
                ) : (
                  <>
                    <span className="tm-cta-full">Download {scope.toUpperCase()} archive</span>
                    <span className="tm-cta-short">Download</span>
                  </>
                )}
              </Button>
            ) : (
              <Button variant="primary" disabled={busy || !passphraseOk || !file} onClick={() => void runInspect()}>
                {busy ? (
                  "Opening archive…"
                ) : (
                  <>
                    <span className="tm-cta-full">Open &amp; preview archive</span>
                    <span className="tm-cta-short">Preview</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {step === "review" && direction === "import" && summary ? (
        <div className="tmig-panel" key="review">
          <div className="tmig-kpis">
            <div className="tmig-kpi">
              <span className="tmig-kpi-label">Archive scope</span>
              <span className="tmig-kpi-value" style={{ fontSize: 14 }}>
                {summary.scope.toUpperCase()}
              </span>
            </div>
            <div className="tmig-kpi">
              <span className="tmig-kpi-label">Source tenant</span>
              <span className="tmig-kpi-value">{summary.sourceTenantId}</span>
            </div>
            <div className="tmig-kpi">
              <span className="tmig-kpi-label">Rows</span>
              <span className="tmig-kpi-value">{summary.totalRows.toLocaleString()}</span>
            </div>
            <div className="tmig-kpi">
              <span className="tmig-kpi-label">Exported</span>
              <span className="tmig-kpi-value" style={{ fontSize: 13 }}>
                {summary.exportedAt.slice(0, 19).replace("T", " ")} UTC
              </span>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className="tmig-badge ok">Checksum verified</span>
            {schemaMatch === true ? <span className="tmig-badge ok">Schema fingerprint match</span> : null}
            {schemaMatch === false ? (
              <span className="tmig-badge warn">Schema fingerprint differs — upgrade both sides first</span>
            ) : null}
            <span className="tmig-badge ok">
              Direction {peerLabel} → {hereLabel}
            </span>
          </div>

          <p className="tmig-mono tmig-sub">SHA-256 {summary.sha256}</p>

          {topTables.length ? (
            <div className="tmig-table-scroll">
              <table className="tmig-table">
                <thead>
                  <tr>
                    <th>Table</th>
                    <th>Rows</th>
                  </tr>
                </thead>
                <tbody>
                  {topTables.map(([name, count]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>{count.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {dryResult ? (
            <Alert tone="blue" title="Dry-run complete — no rows written">
              Would import {dryResult.tablesImported} tables / {dryResult.totalRows.toLocaleString()} rows
              {dryResult.skippedTables.length
                ? ` · skipped ${dryResult.skippedTables.length}`
                : ""}
              {Object.keys(dryResult.droppedColumns ?? {}).length
                ? ` · some columns missing on target (safe skip)`
                : ""}
              {(dryResult.sharedUpsertOnly ?? []).length
                ? ` · shared parties upsert-only (protects the other product)`
                : ""}
              {dryResult.schemaMismatch ? " · schema mismatch flagged" : ""}.
              <div style={{ marginTop: 8 }}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    try {
                      openMigrationDryRunPrint(dryResult);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not open print report");
                    }
                  }}
                >
                  Print / Save PDF report
                </Button>
              </div>
            </Alert>
          ) : null}

          {replaceExisting ? (
            <Field label='Type "REPLACE" to confirm destructive replace on matching tables'>
              {({ id }) => (
                <Input id={id} value={confirmReplace} onChange={(e) => setConfirmReplace(e.target.value)} />
              )}
            </Field>
          ) : null}

          <div className="tmig-actions">
            <Button variant="ghost" onClick={() => setStep("secure")} disabled={busy}>
              Back
            </Button>
            <Button variant="secondary" disabled={busy || summary.empty} onClick={() => void runDryImport()}>
              {busy && !dryResult ? (
                "Previewing…"
              ) : (
                <>
                  <span className="tm-cta-full">Preview import (no changes)</span>
                  <span className="tm-cta-short">Preview</span>
                </>
              )}
            </Button>
            <Button
              variant="primary"
              disabled={busy || !dryResult || !canApplyReplace || Boolean(summary.empty)}
              onClick={() => {
                if (!confirmApplyImport()) return;
                void runLiveImport();
              }}
            >
              {busy && dryResult ? (
                "Importing…"
              ) : (
                <>
                  <span className="tm-cta-full">Apply import now</span>
                  <span className="tm-cta-short">Apply</span>
                </>
              )}
            </Button>
          </div>
        </div>
      ) : null}

      {step === "apply" ? (
        <div className="tmig-panel" key="apply">
          {direction === "export" && exportedMeta ? (
            <Alert tone="emerald" title={`${exportedMeta.scope.toUpperCase()} archive ready`}>
              Downloaded <strong>{exportedMeta.filename}</strong> ({exportedMeta.rows.toLocaleString()} rows). Keep the
              passphrase offline. Import on {peerLabel}
              {surface === "saas"
                ? " → On-Prem Admin → Data Migration"
                : " → Subscription → Billing → Move ERP data"}
              .
              <div style={{ marginTop: 8 }} className="tmig-mono">
                sha256 {exportedMeta.sha256 || "—"}
              </div>
            </Alert>
          ) : null}
          {direction === "import" && liveResult ? (
            <Alert tone="emerald" title={`${liveResult.scope.toUpperCase()} import applied`}>
              Loaded {liveResult.tablesImported} tables / {liveResult.totalRows.toLocaleString()} rows into tenant{" "}
              {liveResult.targetTenantId}
              {liveResult.filesImported ? ` · ${liveResult.filesImported} file blob(s)` : ""}. Verify{" "}
              {liveResult.scope === "bos" ? "BOS" : liveResult.scope === "ims" ? "IMS" : "IMS & BOS"} data, then
              retire the source when ready.
              {(liveResult.sharedUpsertOnly ?? []).length ? (
                <> Shared party tables were upserted without a wipe to protect the sibling product.</>
              ) : null}
            </Alert>
          ) : null}
          {health ? (
            <Alert tone={health.ok ? "emerald" : "amber"} title={health.ok ? "Health check passed" : "Health check has warnings"}>
              Expected {health.expectedRows.toLocaleString()} rows · found {health.actualRows.toLocaleString()}
              {health.issues.length
                ? ` · ${health.issues
                    .slice(0, 4)
                    .map((i) => i.message)
                    .join("; ")}`
                : ""}
              .
              <div style={{ marginTop: 8 }}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const blob = new Blob([JSON.stringify(health, null, 2)], { type: "application/json" });
                    downloadBlob(blob, `migration-health-${health.tenantId}.json`);
                  }}
                >
                  Download health JSON
                </Button>
              </div>
            </Alert>
          ) : null}
          <div className="tmig-actions">
            <Button
              variant="secondary"
              onClick={() => {
                resetResults();
                setStep("direction");
              }}
            >
              Start another transfer
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
