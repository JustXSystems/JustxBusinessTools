"use client";

import "./onprem-updates.css";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { api } from "@/lib/api";
import { apiUrl } from "@/lib/api-base";
import {
  UPDATE_PIPELINE_STAGES,
  formatBytesCompact,
  formatCountdown,
  shortSha,
  stageOrderIndex,
  type OnPremUpdateStatus,
} from "@/lib/onprem-updates";

const DISMISS_KEY = "jbt.onprem.update_dismissed_ver";

/**
 * Global On-Premise Update & Save-Your-Work Force-Restart Guard.
 * Renders nothing in JBT SaaS mode or for unauthenticated visitors.
 *
 * Lifecycle:
 *  - `available`: Futuristic top HUD bar announcing the new release + "Update & Restart" for admins
 *  - `countdown`: Mandatory Save-Your-Work modal with glowing radial timer (can minimize while saving; auto-reopens at <=20s)
 *  - `updating` / reconnecting: Full-screen mission-control progress overlay that automatically reloads once the new build is healthy
 */
export function OnPremUpdateGuard() {
  const { user } = useAuth();
  const isOnPrem = Boolean(user && user.deploymentMode === "onprem");
  const isAdmin = Boolean(user?.isOnPremAdmin);

  const [status, setStatus] = useState<OnPremUpdateStatus | null>(null);
  const [dismissedVer, setDismissedVer] = useState<string | null>(null);
  const [minimizedCountdown, setMinimizedCountdown] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [tickNow, setTickNow] = useState(() => Date.now());

  const baselineBuildRef = useRef<string | null>(null);
  const sawUpdatingRef = useRef(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(apiUrl("/api/onprem/updates/status"), {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        if (sawUpdatingRef.current) setReconnecting(true);
        return;
      }
      const data = (await res.json()) as OnPremUpdateStatus;
      const sig = `${data.current.version}|${data.current.buildSha ?? ""}`;
      if (!baselineBuildRef.current) baselineBuildRef.current = sig;

      if (data.phase === "updating") {
        sawUpdatingRef.current = true;
        setReconnecting(false);
      } else if (sawUpdatingRef.current) {
        // Container came back up after update! Reload cleanly to pick up the fresh Web + API build.
        setReconnecting(false);
        setReloading(true);
        window.setTimeout(() => window.location.reload(), 1600);
      } else if (baselineBuildRef.current && sig !== baselineBuildRef.current) {
        setReloading(true);
        window.setTimeout(() => window.location.reload(), 1200);
      }
      setStatus(data);
    } catch {
      if (sawUpdatingRef.current) {
        setReconnecting(true);
      }
    }
  }, []);

  // Poll status: 30s idle/available, 3s countdown, 2s updating/reconnecting
  useEffect(() => {
    if (!isOnPrem) return;
    let alive = true;
    const poll = () => {
      if (alive) void fetchStatus();
    };
    poll();
    const intervalMs =
      reconnecting || status?.phase === "updating" ? 2000 : status?.phase === "countdown" ? 3000 : 30_000;
    const id = window.setInterval(poll, intervalMs);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [isOnPrem, fetchStatus, status?.phase, reconnecting]);

  // 1-second smooth local countdown tick while in `countdown` phase
  useEffect(() => {
    if (status?.phase !== "countdown") return;
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [status?.phase]);

  // Probe `/api/health` while API is restarting so we reload the instant it comes back
  useEffect(() => {
    if (!reconnecting) return;
    const id = window.setInterval(async () => {
      try {
        const res = await fetch(apiUrl("/api/health"), { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
          if (data?.ok) {
            setReconnecting(false);
            setReloading(true);
            window.setTimeout(() => window.location.reload(), 1500);
          }
        }
      } catch {
        /* still restarting */
      }
    }, 2200);
    return () => window.clearInterval(id);
  }, [reconnecting]);

  if (!isOnPrem || !status) return null;

  const latestKey = status.latest ? `${status.latest.version}:${status.latest.buildSha ?? ""}` : "";
  const storedDismiss =
    typeof window !== "undefined" ? window.sessionStorage.getItem(DISMISS_KEY) : null;
  const isDismissed = Boolean(latestKey && (dismissedVer === latestKey || storedDismiss === latestKey));

  const remainingSec =
    status.phase === "countdown" && status.countdownEndsAt
      ? Math.max(0, Math.ceil((new Date(status.countdownEndsAt).getTime() - tickNow) / 1000))
      : (status.countdownRemainingSec ?? 0);

  const urgent = status.phase === "countdown" && remainingSec <= 60;
  const forceOpenModal = status.phase === "countdown" && (!minimizedCountdown || remainingSec <= 20);

  const triggerUpdate = async (mode: "countdown" | "immediate", countdownMinutes?: number) => {
    setBusyAction(mode);
    setActionError(null);
    try {
      const res = await api<{ status: OnPremUpdateStatus }>("/onprem/admin/updates/apply", {
        method: "POST",
        body: JSON.stringify({ mode, countdownMinutes }),
      });
      setStatus(res.status);
      setConfirmOpen(false);
      setMinimizedCountdown(false);
      if (mode === "immediate") sawUpdatingRef.current = true;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not start update");
    } finally {
      setBusyAction(null);
    }
  };

  const postpone = async () => {
    setBusyAction("postpone");
    setActionError(null);
    try {
      const res = await api<{ status: OnPremUpdateStatus }>("/onprem/admin/updates/postpone", {
        method: "POST",
        body: JSON.stringify({ minutes: status.policy.allowAdminPostponeMinutes }),
      });
      setStatus(res.status);
      setMinimizedCountdown(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not postpone update");
    } finally {
      setBusyAction(null);
    }
  };

  const dismissBanner = () => {
    if (!latestKey) return;
    setDismissedVer(latestKey);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, latestKey);
    } catch {
      /* ignore */
    }
  };

  // ── 1. Live Upgrading / Reconnecting / Reloading Mission-Control Overlay ──────────────
  if (status.phase === "updating" || reconnecting || reloading) {
    const job = status.activeJob;
    const pct = reloading ? 100 : reconnecting ? 92 : Math.max(6, job?.progressPct ?? 12);
    const activeIdx = reloading ? UPDATE_PIPELINE_STAGES.length : reconnecting ? 4 : stageOrderIndex(job?.stage);
    const pull = job?.pullProgress;

    return (
      <div className="jbt-upd-backdrop" role="dialog" aria-modal="true" aria-labelledby="jbt-upd-live-title">
        <div className="jbt-upd-card">
          <div className="jbt-upd-orb-head">
            <div className="jbt-upd-spinner" aria-hidden="true" />
            <div>
              <span className="jbt-upd-kicker">
                {reloading ? "Update Complete" : reconnecting ? "Containers Restarting" : "Automated Docker Update"}
              </span>
              <h2 id="jbt-upd-live-title" className="jbt-upd-title" style={{ marginTop: 8 }}>
                {reloading
                  ? "System Updated — Reloading Workspace…"
                  : reconnecting
                    ? "Restarting Services & Reconnecting…"
                    : `Upgrading to v${status.latest?.version ?? job?.targetVersion ?? "latest"}`}
              </h2>
            </div>
          </div>

          <p className="jbt-upd-sub">
            {reloading
              ? "Health checks and database migrations passed. Your browser will automatically refresh into the latest version."
              : reconnecting
                ? "The API and Web containers are restarting with the latest verified images. Please keep this tab open — it will reconnect automatically."
                : job?.stageLabel || "Running automated backup, image pull, and zero-loss restart…"}
          </p>

          <div className="jbt-upd-progress-bar" aria-label={`Upgrade progress ${pct}%`}>
            <div className="jbt-upd-progress-fill" style={{ width: `${pct}%` }} />
          </div>

          {pull && pull.layersTotal > 0 && !reconnecting && !reloading ? (
            <div style={{ fontSize: 12, color: "#7eefff", marginBottom: 12, fontFamily: "monospace" }}>
              Docker pull: {pull.layersDone}/{pull.layersTotal} layers · {formatBytesCompact(pull.bytes)}
            </div>
          ) : null}

          <div className="jbt-upd-stages">
            {UPDATE_PIPELINE_STAGES.map((st, idx) => {
              const done = idx < activeIdx;
              const active = idx === activeIdx;
              return (
                <div key={st.id} className={`jbt-upd-stage${done ? " is-done" : active ? " is-active" : ""}`}>
                  <span className="jbt-upd-stage-dot" aria-hidden="true">
                    {done ? "✓" : idx + 1}
                  </span>
                  <span>{st.label}</span>
                </div>
              );
            })}
          </div>

          {job?.logs && job.logs.length > 0 ? (
            <div>
              <button
                type="button"
                className="jbt-upd-btn"
                style={{ marginBottom: showLogs ? 8 : 0 }}
                onClick={() => setShowLogs((v) => !v)}
              >
                {showLogs ? "Hide Live Logs" : `View Live Logs (${job.logs.length})`}
              </button>
              {showLogs ? (
                <div className="jbt-upd-logs">
                  {job.logs.slice(-25).map((l, i) => (
                    <div key={`${l.at}-${i}`}>
                      <span style={{ opacity: 0.55 }}>{l.at.slice(11, 19)}</span> {l.message}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // ── 2. Mandatory Save-Your-Work Countdown Modal + Minimized Top Ribbon ───────────────
  if (status.phase === "countdown") {
    const totalWindowSec = Math.max(60, status.policy.countdownMinutes * 60);
    const r = 46;
    const circ = 2 * Math.PI * r;
    const ratio = Math.max(0, Math.min(1, remainingSec / totalWindowSec));
    const dashOffset = circ * (1 - ratio);

    return (
      <>
        <div className={`jbt-upd-bar is-countdown${urgent ? " is-urgent" : ""}`} role="alert">
          <div className="jbt-upd-bar-left">
            <span className="jbt-upd-beacon" aria-hidden="true" />
            <strong>
              SAVE YOUR WORK — Auto-Update &amp; Restart in {formatCountdown(remainingSec)}
            </strong>
            <span className="jbt-upd-ver-pill">v{status.latest?.version ?? "latest"}</span>
          </div>
          <div className="jbt-upd-bar-actions">
            <button type="button" className="jbt-upd-btn jbt-upd-btn-warn" onClick={() => setMinimizedCountdown(false)}>
              Show Countdown Details
            </button>
            {isAdmin ? (
              <button
                type="button"
                className="jbt-upd-btn"
                disabled={busyAction !== null}
                onClick={() => void postpone()}
              >
                Postpone {status.policy.allowAdminPostponeMinutes}m
              </button>
            ) : null}
          </div>
        </div>

        {forceOpenModal ? (
          <div className="jbt-upd-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="jbt-upd-cd-title">
            <div className={`jbt-upd-card is-countdown${urgent ? " is-urgent" : ""}`}>
              <span className="jbt-upd-kicker">
                {status.countdownReason === "daily_auto" ? "Daily Automated Update" : "Scheduled System Update"}
              </span>
              <h2 id="jbt-upd-cd-title" className="jbt-upd-title">
                Save Your Work Now — Restarting in {formatCountdown(remainingSec)}
              </h2>
              <p className="jbt-upd-sub">
                A newer Justxsystems On-Premise ERP release (<strong>v{status.latest?.version}</strong>
                {shortSha(status.latest?.buildSha) ? ` · ${shortSha(status.latest?.buildSha)}` : ""}) is ready.
                When the timer reaches zero, the server will automatically take a MySQL backup, pull the latest Docker
                images, and restart.
              </p>

              <div className="jbt-upd-ring-wrap">
                <div className="jbt-upd-ring" aria-label={`${formatCountdown(remainingSec)} remaining`}>
                  <svg viewBox="0 0 112 112" aria-hidden="true">
                    <circle className="jbt-upd-ring-track" cx="56" cy="56" r={r} />
                    <circle
                      className="jbt-upd-ring-fill"
                      cx="56"
                      cy="56"
                      r={r}
                      strokeDasharray={circ}
                      strokeDashoffset={dashOffset}
                    />
                  </svg>
                  <div className="jbt-upd-ring-text">
                    <b>{formatCountdown(remainingSec)}</b>
                    <small>{urgent ? "Final sec" : "Remaining"}</small>
                  </div>
                </div>
                <ul className="jbt-upd-checklist">
                  <li>
                    <span aria-hidden="true">💾</span>
                    <span>Save any open invoices, BOMs, purchase orders, or draft forms immediately.</span>
                  </li>
                  <li>
                    <span aria-hidden="true">🛡️</span>
                    <span>An automatic database backup &amp; rollback checkpoint runs before containers restart.</span>
                  </li>
                  <li>
                    <span aria-hidden="true">🔄</span>
                    <span>Your browser will reconnect and reload automatically once the new version is live (~30–60s).</span>
                  </li>
                </ul>
              </div>

              {actionError ? (
                <div style={{ color: "#fca5a5", fontSize: 12.5, marginTop: 8 }}>{actionError}</div>
              ) : null}

              <div className="jbt-upd-modal-actions">
                {remainingSec > 20 ? (
                  <button
                    type="button"
                    className="jbt-upd-btn jbt-upd-btn-warn"
                    onClick={() => setMinimizedCountdown(true)}
                  >
                    I&apos;m Saving My Work (Minimize Timer)
                  </button>
                ) : null}
                {isAdmin ? (
                  <>
                    <button
                      type="button"
                      className="jbt-upd-btn"
                      disabled={busyAction !== null}
                      onClick={() => void postpone()}
                    >
                      {busyAction === "postpone"
                        ? "Postponing…"
                        : `Postpone ${status.policy.allowAdminPostponeMinutes} min`}
                    </button>
                    <button
                      type="button"
                      className="jbt-upd-btn jbt-upd-btn-danger"
                      disabled={busyAction !== null}
                      onClick={() => void triggerUpdate("immediate")}
                    >
                      {busyAction === "immediate" ? "Starting…" : "Update & Restart Now"}
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  // ── 3. Update Available HUD Bar (+ Admin Update & Restart Confirmation Modal) ────────
  if (!status.updateAvailable || !status.latest || isDismissed) return null;

  const curVer = status.current.version;
  const latVer = status.latest.version;
  const latSha = shortSha(status.latest.buildSha);

  return (
    <>
      <div className="jbt-upd-bar" role="status" aria-label="On-premise update available">
        <div className="jbt-upd-bar-left">
          <span className="jbt-upd-beacon" aria-hidden="true" />
          <strong>Justxsystems Update Available</strong>
          <span className="jbt-upd-ver-pill">
            v{curVer} → v{latVer}
            {latSha ? ` (${latSha})` : ""}
          </span>
          {status.latest.releaseNotes ? (
            <span className="jbt-upd-notes" title={status.latest.releaseNotes}>
              {status.latest.releaseNotes}
            </span>
          ) : null}
          {status.nextDailyForceLabel ? (
            <span className="jbt-upd-schedule-pill">
              Auto-update: {status.nextDailyForceLabel}
            </span>
          ) : null}
        </div>
        <div className="jbt-upd-bar-actions">
          {isAdmin ? (
            <>
              <button
                type="button"
                className="jbt-upd-btn jbt-upd-btn-primary"
                onClick={() => {
                  setActionError(null);
                  setConfirmOpen(true);
                }}
              >
                Update &amp; Restart
              </button>
              <Link href="/onprem-admin?tab=updates" className="jbt-upd-btn">
                Schedule
              </Link>
            </>
          ) : (
            <span style={{ fontSize: 11.5, opacity: 0.8 }}>
              Save work before scheduled restart
            </span>
          )}
          {!status.latest.mandatory ? (
            <button
              type="button"
              className="jbt-upd-dismiss"
              onClick={dismissBanner}
              aria-label="Dismiss update notice for this session"
              title="Dismiss for this session"
            >
              ×
            </button>
          ) : null}
        </div>
      </div>

      {confirmOpen && isAdmin ? (
        <div className="jbt-upd-backdrop" role="dialog" aria-modal="true" aria-labelledby="jbt-upd-confirm-title">
          <div className="jbt-upd-card">
            <span className="jbt-upd-kicker">Docker Image Update</span>
            <h2 id="jbt-upd-confirm-title" className="jbt-upd-title">
              Update &amp; Restart to v{latVer}?
            </h2>
            <p className="jbt-upd-sub">
              The isolated updater agent will take a verified MySQL backup, pull the latest Docker images, restart API
              &amp; Web containers, and automatically roll back if health checks fail.
            </p>

            {status.latest.releaseNotes ? (
              <div
                style={{
                  marginTop: 14,
                  padding: "10px 14px",
                  borderRadius: 12,
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  fontSize: 12.5,
                  color: "#dbeafe",
                }}
              >
                <strong>What&apos;s new:</strong> {status.latest.releaseNotes}
              </div>
            ) : null}

            {!status.updater.reachable ? (
              <div
                style={{
                  marginTop: 14,
                  padding: "12px 14px",
                  borderRadius: 12,
                  background: "rgba(245, 158, 11, 0.16)",
                  border: "1px solid rgba(251, 191, 36, 0.4)",
                  fontSize: 12.5,
                  color: "#fef3c7",
                }}
              >
                <strong>Docker updater sidecar not detected.</strong> Enable the <code>updater</code> service in{" "}
                <code>deploy/onprem/docker-compose.yml</code> (<code>docker compose up -d updater</code>) for 1-click
                automated updates, or run <code>./upgrade.sh</code> on your server.
              </div>
            ) : (
              <div className="jbt-upd-choice-grid">
                <button
                  type="button"
                  className="jbt-upd-choice"
                  disabled={busyAction !== null}
                  onClick={() => void triggerUpdate("countdown", status.policy.countdownMinutes)}
                >
                  <strong>Notify Users &amp; Update ({status.policy.countdownMinutes}m)</strong>
                  <span>
                    Recommended. Shows all active users a Save-Your-Work countdown timer before restarting.
                  </span>
                </button>
                <button
                  type="button"
                  className="jbt-upd-choice"
                  disabled={busyAction !== null}
                  onClick={() => void triggerUpdate("immediate")}
                >
                  <strong>Force Update &amp; Restart Now</strong>
                  <span>
                    Starts backup, Docker pull, and restart immediately. Active screens switch to the upgrade monitor.
                  </span>
                </button>
              </div>
            )}

            {actionError ? (
              <div style={{ color: "#fca5a5", fontSize: 12.5, marginTop: 12 }}>{actionError}</div>
            ) : null}

            <div className="jbt-upd-modal-actions">
              <Link
                href="/onprem-admin?tab=updates"
                className="jbt-upd-btn"
                onClick={() => setConfirmOpen(false)}
              >
                Open Update Settings
              </Link>
              <button type="button" className="jbt-upd-btn" onClick={() => setConfirmOpen(false)}>
                Not Now
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
