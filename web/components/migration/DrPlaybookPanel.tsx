"use client";

import { useMemo, useState } from "react";
import "./tenant-migration.css";

type StepId = "backup" | "migrate" | "verify" | "rollback";

type Step = {
  id: StepId;
  title: string;
  summary: string;
  ownerHint: string;
  checks: string[];
};

const STEPS: Step[] = [
  {
    id: "backup",
    title: "1 · Backup",
    summary: "Take a restorable snapshot before any cutover so you can reverse cleanly.",
    ownerHint: "IT / DBA",
    checks: [
      "On-Prem: run the appliance backup (mysqldump under ./backups/) or your approved VM snapshot.",
      "SaaS: export a portable .jbt-tenant.enc archive for the target scope (IMS / BOS / Suite).",
      "Store the passphrase and artifact checksum with the named rollback owner — not only in chat.",
      "Confirm outbound license / SSO firewall rules still allow a dry practice login.",
    ],
  },
  {
    id: "migrate",
    title: "2 · Migrate",
    summary: "Move one scope at a time with dry-run first; prefer async jobs for large tenants.",
    ownerHint: "ERP owner + IT",
    checks: [
      "Run preflight and confirm schema fingerprint (force only with ops approval).",
      "Dry-run import; review table counts and shared party upsert warnings.",
      "Execute the live import (binary import preferred) during the agreed freeze window.",
      "Keep the export passphrase sealed until verify succeeds — do not reuse across tenants.",
    ],
  },
  {
    id: "verify",
    title: "3 · Verify",
    summary: "Prove the destination is healthy before users resume posting.",
    ownerHint: "ERP owner",
    checks: [
      "Run post-import health and download the health JSON for the change ticket.",
      "Spot-check parties, open invoices / payroll docs, and one PDF print per module in scope.",
      "Confirm document series / GSTIN on a fresh draft matches the destination branch.",
      "Have two named users sign in (SSO + break-glass if On-Prem) and open Home / IMS / BOS.",
    ],
  },
  {
    id: "rollback",
    title: "4 · Rollback",
    summary: "If verify fails, restore the pre-cutover backup — do not patch forward under freeze pressure.",
    ownerHint: "Named rollback owner",
    checks: [
      "Stop inbound posting (announce freeze remains in effect).",
      "Restore the backup taken in step 1; re-bind On-Prem hardware only if the install id changed.",
      "Re-run health on the restored system and record the decision in the change ticket.",
      "Schedule a follow-up dry-run before the next cutover attempt.",
    ],
  },
];

type Props = {
  surface: "saas" | "onprem";
  compact?: boolean;
};

/** In-product DR runbook for SaaS ↔ On-Prem cutover (#176). */
export function DrPlaybookPanel({ surface, compact }: Props) {
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [owner, setOwner] = useState("");
  const [windowNote, setWindowNote] = useState("");

  const progress = useMemo(() => {
    const total = STEPS.reduce((n, s) => n + s.checks.length, 0);
    const finished = Object.values(done).filter(Boolean).length;
    return { total, finished, pct: total ? Math.round((finished / total) * 100) : 0 };
  }, [done]);

  const toggle = (key: string) => setDone((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <section className="tmig" data-compact={compact ? "1" : undefined} aria-label="Disaster recovery playbook">
      <header className="tmig-hero" style={{ marginBottom: 12 }}>
        <div>
          <p className="tmig-kicker">Go-live checklist</p>
          <h2 className="tmig-title">Safe cutover playbook</h2>
          <p className="tmig-sub">
            Follow Backup → Move → Verify → Rollback for{" "}
            {surface === "onprem" ? "this On-Premise server" : "Cloud ↔ On-Premise moves"}. Tick each step and name who
            can roll back before you freeze posting.
          </p>
        </div>
        <div className="tmig-progress" aria-label={`Playbook ${progress.pct}% complete`}>
          <strong>{progress.pct}%</strong>
          <span>
            {progress.finished}/{progress.total} checks
          </span>
        </div>
      </header>

      <div className="tmig-panel" style={{ display: "grid", gap: 12, marginBottom: 16 }}>
        <label className="tmig-field">
          <span>Named rollback owner</span>
          <input
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            placeholder="e.g. Priya (IT) — reachable during freeze"
            maxLength={120}
          />
        </label>
        <label className="tmig-field">
          <span>Freeze window / timing notes</span>
          <input
            value={windowNote}
            onChange={(e) => setWindowNote(e.target.value)}
            placeholder="e.g. Sat 22:00–02:00 IST · stop AR posting at T-30m"
            maxLength={200}
          />
        </label>
      </div>

      <ol className="tmig-steps" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 14 }}>
        {STEPS.map((step) => (
          <li key={step.id} className="tmig-panel">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h3 className="tmig-title" style={{ fontSize: "1.05rem", margin: 0 }}>
                  {step.title}
                </h3>
                <p className="tmig-sub" style={{ marginTop: 4 }}>
                  {step.summary}
                </p>
              </div>
              <span className="tmig-kicker" style={{ alignSelf: "start" }}>
                Owner: {step.ownerHint}
              </span>
            </div>
            <ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "grid", gap: 8 }}>
              {step.checks.map((check, idx) => {
                const key = `${step.id}:${idx}`;
                return (
                  <li key={key}>
                    <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
                      <input type="checkbox" checked={Boolean(done[key])} onChange={() => toggle(key)} />
                      <span>{check}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>

      {!owner.trim() ? (
        <p className="tmig-sub" role="status" style={{ marginTop: 12 }}>
          Assign a named rollback owner before starting the freeze window.
        </p>
      ) : null}
    </section>
  );
}
