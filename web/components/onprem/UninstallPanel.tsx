"use client";

import { useState } from "react";
import { Alert, Button, Card, Checkbox, Field, Input } from "@/components/bos";
import { apiUrl } from "@/lib/api-base";

type Props = {
  /** `/api/onprem/setup/uninstall` (setup wizard, before first activation) or `/api/onprem/admin/uninstall` (signed-in admin). */
  endpoint: string;
  /** Admin console can also offer "keep my data". The setup wizard has no data yet, so it always removes everything. */
  allowKeepData?: boolean;
};

type Result = { ok: boolean; backupFolder?: string | null; mode?: string };

/**
 * One-click uninstall from the browser. The ERP's `updater` sidecar starts a detached helper that backs up the
 * database, releases the license, runs `docker compose down -v`, and cleans the install folder (the `backups`
 * folder is kept). The host-side "Uninstall Justxsystems ERP" icon in the install folder does the same + removes
 * the folder itself.
 */
export function UninstallPanel({ endpoint, allowKeepData = false }: Props) {
  const [open, setOpen] = useState(false);
  const [keepData, setKeepData] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  async function run() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl(endpoint), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm, mode: keepData ? "keep-data" : "purge" }),
      });
      const data = (await res.json().catch(() => ({}))) as Result & { error?: string };
      if (!res.ok) {
        setError(data.error || `Uninstall could not be started (HTTP ${res.status}).`);
        return;
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the ERP server.");
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <Alert tone="emerald" title="Uninstall started">
        The ERP is backing up, releasing your license and removing itself. This page will stop responding within a minute - that is expected.
        {result.backupFolder ? (
          <>
            {" "}
            Your database backup is kept in <code>{result.backupFolder}</code>.
          </>
        ) : null}{" "}
        You can delete the install folder afterwards and run a fresh install any time.
      </Alert>
    );
  }

  return (
    <Card style={{ display: "grid", gap: 12 }}>
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Uninstall Justxsystems ERP</h2>
      <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
        Safely removes this ERP from the computer: saves a database backup, releases your license so it can be installed again, then runs{" "}
        <code>docker compose down -v</code> and cleans up. Prefer the desktop? Double-click <strong>Uninstall Justxsystems ERP</strong> in your install folder.
      </p>
      {!open ? (
        <div>
          <Button variant="destructive" onClick={() => setOpen(true)}>
            Uninstall…
          </Button>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {error ? (
            <Alert tone="coral" title="Uninstall not started">
              {error}
            </Alert>
          ) : null}
          {allowKeepData ? (
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
              <Checkbox
                checked={keepData}
                onChange={setKeepData}
                aria-label="Keep my data (database and files) — only remove the app"
              />
              Keep my data (database &amp; files) — only remove the app
            </label>
          ) : null}
          <Field label='Type "UNINSTALL" to confirm'>
            {({ id }) => <Input id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />}
          </Field>
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="destructive" disabled={busy || confirm !== "UNINSTALL"} onClick={run}>
              {busy ? "Starting…" : keepData ? "Uninstall (keep data)" : "Uninstall and remove everything"}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
