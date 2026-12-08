"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/bos";
import "./go-live-checklist.css";

type PhaseId = "prepare" | "move" | "prove" | "rollback";

type Check = {
  id: string;
  title: string;
  hint: string;
};

type Phase = {
  id: PhaseId;
  short: string;
  title: string;
  summary: string;
  ownerHint: string;
  checks: Check[];
};

function phasesFor(surface: "saas" | "onprem"): Phase[] {
  const onPrem = surface === "onprem";
  return [
    {
      id: "prepare",
      short: "Prepare",
      title: "Prepare & backup",
      summary: "Lock a restore point and name who can reverse the cutover before anyone stops posting.",
      ownerHint: "IT / DBA",
      checks: [
        {
          id: "backup-snap",
          title: onPrem ? "Take a server restore point" : "Export a sealed ERP archive",
          hint: onPrem
            ? "Appliance backup under ./backups/ or an approved VM snapshot you can restore tonight."
            : "Use Move ERP data → export for IMS, BOS, or Suite. Keep the password offline.",
        },
        {
          id: "backup-owner",
          title: "Store backup proof with the rollback owner",
          hint: "Passphrase + checksum (or snapshot id) in the change ticket — not only in chat.",
        },
        {
          id: "backup-access",
          title: "Confirm sign-in still works on both sides",
          hint: "License check / SSO / break-glass login from a practice account before freeze.",
        },
      ],
    },
    {
      id: "move",
      short: "Move",
      title: "Move the data",
      summary: "Transfer one product scope at a time. Preview first, then apply only inside the freeze window.",
      ownerHint: "ERP owner + IT",
      checks: [
        {
          id: "move-preview",
          title: "Run a preview import (no writes)",
          hint: "Confirm row counts and warnings look right before any live apply.",
        },
        {
          id: "move-apply",
          title: "Apply the import during the freeze",
          hint: "Announce stop-posting first. Prefer the binary import path for large tenants.",
        },
        {
          id: "move-seal",
          title: "Keep the archive password sealed",
          hint: "Do not reuse this password on another tenant. Open it only if verify fails.",
        },
      ],
    },
    {
      id: "prove",
      short: "Prove",
      title: "Prove it works",
      summary: "Users resume only after health, documents, and two real logins look correct.",
      ownerHint: "ERP owner",
      checks: [
        {
          id: "prove-health",
          title: "Run health check and save the report",
          hint: "Download health JSON into the change ticket before lifting the freeze.",
        },
        {
          id: "prove-docs",
          title: "Spot-check live documents",
          hint: "Parties, one open invoice or payroll doc, and one PDF print per product in scope.",
        },
        {
          id: "prove-users",
          title: "Two named users open the apps",
          hint: onPrem
            ? "SSO plus break-glass if needed; open Home and the products in scope."
            : "Two people sign in on Cloud and open Home / IMS / BOS as needed.",
        },
      ],
    },
    {
      id: "rollback",
      short: "Rollback",
      title: "If it fails — rollback",
      summary: "Plan this before freeze. If prove fails, restore the backup — do not patch forward under pressure.",
      ownerHint: "Named rollback owner",
      checks: [
        {
          id: "rb-freeze",
          title: "Keep posting frozen",
          hint: "Tell the floor freeze remains until restore is verified.",
        },
        {
          id: "rb-restore",
          title: "Restore the prepare-step backup",
          hint: onPrem
            ? "Restore snapshot/dump; re-bind hardware only if the install id changed."
            : "Restore from the sealed archive or prior Cloud backup your ops process defines.",
        },
        {
          id: "rb-record",
          title: "Record the decision and schedule a dry-run",
          hint: "Note outcome in the change ticket; book a practice cutover before the next attempt.",
        },
      ],
    },
  ];
}

type Props = {
  surface: "saas" | "onprem";
  compact?: boolean;
};

type Persisted = {
  owner: string;
  windowNote: string;
  done: Record<string, boolean>;
  active: PhaseId;
};

function storageKey(surface: "saas" | "onprem") {
  return `jbt.golive.checklist.v2.${surface}`;
}

function loadPersisted(surface: "saas" | "onprem"): Persisted | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(storageKey(surface));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Persisted;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Corporate go-live cutover board for SaaS ↔ On-Prem (#244, formerly #176). */
export function DrPlaybookPanel({ surface, compact }: Props) {
  const phases = useMemo(() => phasesFor(surface), [surface]);
  const [active, setActive] = useState<PhaseId>("prepare");
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [owner, setOwner] = useState("");
  const [windowNote, setWindowNote] = useState("");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const saved = loadPersisted(surface);
    if (saved) {
      setOwner(saved.owner ?? "");
      setWindowNote(saved.windowNote ?? "");
      setDone(saved.done ?? {});
      if (saved.active) setActive(saved.active);
    }
    setHydrated(true);
  }, [surface]);

  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    const payload: Persisted = { owner, windowNote, done, active };
    try {
      localStorage.setItem(storageKey(surface), JSON.stringify(payload));
    } catch {
      /* ignore */
    }
  }, [hydrated, surface, owner, windowNote, done, active]);

  const phaseProgress = useMemo(() => {
    const map: Record<PhaseId, { finished: number; total: number; complete: boolean }> = {
      prepare: { finished: 0, total: 0, complete: false },
      move: { finished: 0, total: 0, complete: false },
      prove: { finished: 0, total: 0, complete: false },
      rollback: { finished: 0, total: 0, complete: false },
    };
    for (const phase of phases) {
      const total = phase.checks.length;
      const finished = phase.checks.filter((c) => done[c.id]).length;
      map[phase.id] = { finished, total, complete: total > 0 && finished === total };
    }
    return map;
  }, [phases, done]);

  const overall = useMemo(() => {
    const total = phases.reduce((n, p) => n + p.checks.length, 0);
    const finished = Object.values(done).filter(Boolean).length;
    return { total, finished, pct: total ? Math.round((finished / total) * 100) : 0 };
  }, [phases, done]);

  const activePhase = phases.find((p) => p.id === active) ?? phases[0];
  const ownerReady = owner.trim().length >= 2;
  const readinessTone = !ownerReady ? "is-blocked" : overall.pct === 100 ? "is-ready" : "is-run";
  const readinessLabel = !ownerReady ? "Name a rollback owner" : overall.pct === 100 ? "Checklist complete" : "In progress";

  function toggle(id: string) {
    setDone((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function markPhase(phase: Phase, value: boolean) {
    setDone((prev) => {
      const next = { ...prev };
      for (const check of phase.checks) next[check.id] = value;
      return next;
    });
  }

  function copySummary() {
    const lines = [
      `Go-live checklist (${surface === "onprem" ? "On-Premise" : "Cloud ↔ On-Premise"})`,
      `Rollback owner: ${owner.trim() || "(not set)"}`,
      `Freeze window: ${windowNote.trim() || "(not set)"}`,
      `Progress: ${overall.finished}/${overall.total} (${overall.pct}%)`,
      "",
    ];
    for (const phase of phases) {
      lines.push(`${phase.title} — ${phaseProgress[phase.id].finished}/${phaseProgress[phase.id].total}`);
      for (const check of phase.checks) {
        lines.push(`  [${done[check.id] ? "x" : " "}] ${check.title}`);
      }
      lines.push("");
    }
    void navigator.clipboard.writeText(lines.join("\n")).catch(() => undefined);
  }

  return (
    <section className="glc" data-compact={compact ? "1" : undefined} aria-label="Go-live cutover checklist">
      <header className="glc-hero">
        <div>
          <p className="glc-kicker">Go-live control</p>
          <h2 className="glc-title">Cutover checklist</h2>
          <p className="glc-sub">
            Four gates for{" "}
            {surface === "onprem" ? "this On-Premise server" : "Cloud ↔ On-Premise moves"}: prepare a restore
            point, move data, prove the destination, and keep a rollback path ready before freeze.
          </p>
        </div>
        <div className="glc-readiness" aria-label={`Checklist ${overall.pct}% complete`}>
          <strong>{overall.pct}%</strong>
          <span>ready</span>
        </div>
      </header>

      <div className="glc-mission">
        <label className="glc-field">
          <span>Rollback owner (required)</span>
          <input
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            placeholder="e.g. Priya (IT) — phone reachable in freeze"
            maxLength={120}
            aria-required
          />
        </label>
        <label className="glc-field">
          <span>Freeze window</span>
          <input
            value={windowNote}
            onChange={(e) => setWindowNote(e.target.value)}
            placeholder="e.g. Sat 22:00–02:00 IST · stop posting at T-30m"
            maxLength={200}
          />
        </label>
      </div>

      <div className="glc-status">
        <span className={`glc-chip ${readinessTone}`}>{readinessLabel}</span>
        <strong>
          {overall.finished}/{overall.total} checks
        </strong>
        <span>
          {ownerReady
            ? windowNote.trim()
              ? `Freeze noted · owner ${owner.trim()}`
              : `Owner ${owner.trim()} · add freeze timing when known`
            : "Assign a rollback owner before you start the freeze."}
        </span>
      </div>

      <div className="glc-phases" role="tablist" aria-label="Cutover phases">
        {phases.map((phase, idx) => {
          const prog = phaseProgress[phase.id];
          return (
            <button
              key={phase.id}
              type="button"
              role="tab"
              aria-selected={active === phase.id}
              className={`glc-phase-tab${active === phase.id ? " is-active" : ""}${prog.complete ? " is-done" : ""}`}
              onClick={() => setActive(phase.id)}
            >
              <span className="glc-phase-idx">0{idx + 1}</span>
              <span className="glc-phase-name">{phase.short}</span>
              <span className="glc-phase-meta">
                {prog.complete ? "Done" : `${prog.finished}/${prog.total}`}
              </span>
            </button>
          );
        })}
      </div>

      {activePhase ? (
        <article className="glc-board" role="tabpanel" aria-label={activePhase.title}>
          <div className="glc-board-head">
            <div>
              <h3>{activePhase.title}</h3>
              <p>{activePhase.summary}</p>
            </div>
            <span className="glc-owner-pill">Usually: {activePhase.ownerHint}</span>
          </div>

          <ul className="glc-checks">
            {activePhase.checks.map((check) => {
              const on = Boolean(done[check.id]);
              return (
                <li key={check.id}>
                  <label className={`glc-check${on ? " is-on" : ""}`}>
                    <input type="checkbox" checked={on} onChange={() => toggle(check.id)} />
                    <span>
                      <span className="glc-check-title">{check.title}</span>
                      <span className="glc-check-hint">{check.hint}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>

          <div className="glc-actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => markPhase(activePhase, true)}
              disabled={phaseProgress[activePhase.id].complete}
            >
              Mark phase done
            </Button>
            <Button variant="ghost" size="sm" onClick={() => markPhase(activePhase, false)}>
              Clear phase
            </Button>
            <Button variant="ghost" size="sm" onClick={() => copySummary()}>
              Copy summary
            </Button>
          </div>
        </article>
      ) : null}

      {!ownerReady ? (
        <p className="glc-footnote" role="status">
          Tip: name the person who can restore the backup during freeze — then work the phases in order. Rollback stays
          ready even if prove succeeds.
        </p>
      ) : (
        <p className="glc-footnote">
          Progress is saved in this browser. Copy the summary into your change ticket when the freeze starts.
        </p>
      )}
    </section>
  );
}
