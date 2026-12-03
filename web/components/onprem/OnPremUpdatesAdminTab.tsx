"use client";

import "./onprem-updates.css";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  FormGrid,
  Grid,
  Input,
  KpiCard,
  Select,
  Switch,
  type BosBadgeTone,
} from "@/components/bos";
import { api } from "@/lib/api";
import {
  COMMON_TIMEZONES,
  formatCountdown,
  formatDurationMs,
  shortSha,
  type OnPremUpdateHistoryRow,
  type OnPremUpdatePolicy,
  type OnPremUpdateStatus,
} from "@/lib/onprem-updates";

function statusTone(s: string): BosBadgeTone {
  if (s === "succeeded") return "emerald";
  if (s === "rolled_back" || s === "running") return "amber";
  if (s === "failed") return "coral";
  return "neutral";
}

function triggerLabel(t: string): string {
  if (t === "daily_auto") return "Daily Auto-Force";
  if (t === "admin_scheduled") return "Admin Countdown";
  return "Manual";
}

/**
 * On-Premise IT Admin Console → "Updates & Auto-Restart" tab.
 * Controls automated Docker image checks against Justxsystems JBT, daily mandatory
 * Save-Your-Work countdown + force-restart schedule, and displays upgrade history.
 */
export function OnPremUpdatesAdminTab({
  onNotice,
}: {
  onNotice: (n: { tone: "emerald" | "coral"; title: string; text?: string } | null) => void;
}) {
  const [status, setStatus] = useState<OnPremUpdateStatus | null>(null);
  const [history, setHistory] = useState<OnPremUpdateHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  // Policy form draft
  const [autoCheckEnabled, setAutoCheckEnabled] = useState(true);
  const [checkIntervalMinutes, setCheckIntervalMinutes] = useState("30");
  const [autoForceDailyEnabled, setAutoForceDailyEnabled] = useState(true);
  const [dailyForceTime, setDailyForceTime] = useState("23:00");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [countdownMinutes, setCountdownMinutes] = useState("5");
  const [allowAdminPostponeMinutes, setAllowAdminPostponeMinutes] = useState("60");
  const [autoBackupBeforeUpdate, setAutoBackupBeforeUpdate] = useState(true);

  const hydratePolicy = (p: OnPremUpdatePolicy) => {
    setAutoCheckEnabled(p.autoCheckEnabled);
    setCheckIntervalMinutes(String(p.checkIntervalMinutes));
    setAutoForceDailyEnabled(p.autoForceDailyEnabled);
    setDailyForceTime(p.dailyForceTime);
    setTimezone(p.timezone);
    setCountdownMinutes(String(p.countdownMinutes));
    setAllowAdminPostponeMinutes(String(p.allowAdminPostponeMinutes));
    setAutoBackupBeforeUpdate(p.autoBackupBeforeUpdate);
  };

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await api<{ status: OnPremUpdateStatus; history: OnPremUpdateHistoryRow[] }>(
        "/onprem/admin/updates",
      );
      setStatus(res.status);
      setHistory(res.history || []);
      hydratePolicy(res.status.policy);
    } catch (err) {
      onNotice({
        tone: "coral",
        title: "Could not load update status",
        text: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const res = await api<{ status: OnPremUpdateStatus; history: OnPremUpdateHistoryRow[] }>(
          "/onprem/admin/updates",
        );
        if (!active) return;
        setStatus(res.status);
        setHistory(res.history || []);
        hydratePolicy(res.status.policy);
      } catch (err) {
        if (!active) return;
        onNotice({
          tone: "coral",
          title: "Could not load update status",
          text: err instanceof Error ? err.message : undefined,
        });
      } finally {
        if (active) setLoading(false);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [onNotice]);

  const checkNow = async () => {
    setBusy("check");
    onNotice(null);
    try {
      const res = await api<{ status: OnPremUpdateStatus; history: OnPremUpdateHistoryRow[] }>(
        "/onprem/admin/updates/check",
        { method: "POST" },
      );
      setStatus(res.status);
      setHistory(res.history || []);
      const srcLabel =
        res.status.lastCheckSource === "ghcr"
          ? "GHCR Docker Registry"
          : res.status.lastCheckSource === "jbt_online"
            ? "JBT Online"
            : null;
      if (res.status.lastCheckError && !res.status.latest) {
        onNotice({
          tone: "coral",
          title: "Could not reach online release servers",
          text: res.status.lastCheckError,
        });
      } else {
        onNotice({
          tone: "emerald",
          title: res.status.updateAvailable
            ? `Update available: v${res.status.latest?.version}${srcLabel ? ` (via ${srcLabel})` : ""}`
            : `Up to date — running v${res.status.current.version}${srcLabel ? ` (verified via ${srcLabel})` : ""}`,
          text: res.status.updateAvailable && !res.status.updater.reachable
            ? "Docker Agent is offline — enable the updater sidecar for 1-click restarts, or run `docker compose pull && docker compose up -d` on the host."
            : undefined,
        });
      }
    } catch (err) {
      onNotice({
        tone: "coral",
        title: "Update check failed",
        text: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(null);
    }
  };

  const savePolicy = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("policy");
    onNotice(null);
    try {
      const res = await api<{ policy: OnPremUpdatePolicy; status: OnPremUpdateStatus }>(
        "/onprem/admin/updates/policy",
        {
          method: "PUT",
          body: JSON.stringify({
            autoCheckEnabled,
            checkIntervalMinutes: Number(checkIntervalMinutes) || 30,
            autoForceDailyEnabled,
            dailyForceTime,
            timezone,
            countdownMinutes: Number(countdownMinutes) || 5,
            allowAdminPostponeMinutes: Number(allowAdminPostponeMinutes) || 60,
            autoBackupBeforeUpdate,
          }),
        },
      );
      setStatus(res.status);
      hydratePolicy(res.policy);
      onNotice({
        tone: "emerald",
        title: "Automated update policy saved.",
        text: res.policy.autoForceDailyEnabled
          ? `Pending updates will warn users (${res.policy.countdownMinutes}m countdown) and auto-update daily at ${res.policy.dailyForceTime} (${res.policy.timezone}).`
          : "Daily automatic force-updates are paused; manual 1-click updates remain available.",
      });
    } catch (err) {
      onNotice({
        tone: "coral",
        title: "Could not save update policy",
        text: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(null);
    }
  };

  const triggerUpdate = async (mode: "countdown" | "immediate") => {
    setBusy(mode);
    onNotice(null);
    try {
      const res = await api<{ status: OnPremUpdateStatus }>("/onprem/admin/updates/apply", {
        method: "POST",
        body: JSON.stringify({ mode, countdownMinutes: Number(countdownMinutes) || 5 }),
      });
      setStatus(res.status);
      onNotice({
        tone: "emerald",
        title:
          mode === "immediate"
            ? "Docker update & restart initiated."
            : `Save-Your-Work countdown started (${Number(countdownMinutes) || 5} min).`,
      });
    } catch (err) {
      onNotice({
        tone: "coral",
        title: "Could not trigger update",
        text: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(null);
    }
  };

  const cancelCountdown = async () => {
    setBusy("cancel");
    try {
      const res = await api<{ status: OnPremUpdateStatus }>("/onprem/admin/updates/cancel", { method: "POST" });
      setStatus(res.status);
      onNotice({ tone: "emerald", title: "Scheduled update countdown cancelled." });
    } catch (err) {
      onNotice({ tone: "coral", title: "Could not cancel countdown", text: err instanceof Error ? err.message : undefined });
    } finally {
      setBusy(null);
    }
  };

  const restartOrReconnectAgent = async () => {
    setBusy("agent");
    onNotice(null);
    try {
      const res = await api<{
        ok: boolean;
        restarted: boolean;
        reachable: boolean;
        hostActionRequired: boolean;
        message: string;
        status: OnPremUpdateStatus;
      }>("/onprem/admin/updates/agent/restart", {
        method: "POST",
        body: JSON.stringify({ restart: true }),
      });
      setStatus(res.status);
      onNotice({
        tone: res.reachable ? "emerald" : "coral",
        title: res.reachable ? "Docker Agent Connected" : "Host Docker Command Required",
        text: res.message,
      });
    } catch (err) {
      onNotice({
        tone: "coral",
        title: "Could not reach updater agent",
        text: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(null);
    }
  };

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      onNotice({ tone: "emerald", title: "Copied Docker command to clipboard" });
    } catch {
      onNotice({ tone: "coral", title: "Copy failed — select and copy the command manually" });
    }
  };

  if (loading && !status) {
    return (
      <Card>
        <p className="bos-text-muted" style={{ margin: 0 }}>
          Loading automated update status…
        </p>
      </Card>
    );
  }

  if (!status) return null;

  const curSha = shortSha(status.current.buildSha);
  const latSha = shortSha(status.latest?.buildSha);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Futuristic Command Deck Header */}
      <div className="jbt-upd-deck">
        <div style={{ display: "grid", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="jbt-upd-kicker">
              {status.phase === "countdown"
                ? `Countdown Active · ${formatCountdown(status.countdownRemainingSec)}`
                : status.updateAvailable
                  ? "New Release Ready"
                  : "Up to Date"}
            </span>
            <span
              className="jbt-upd-schedule-pill"
              style={{
                borderColor: status.updater.reachable ? "rgba(52,211,153,0.45)" : "rgba(251,191,36,0.45)",
                color: status.updater.reachable ? "#a7f3d0" : "#fde68a",
              }}
            >
              {status.updater.reachable
                ? `Docker Agent Online · v${status.updater.dockerVersion || "Docker"}`
                : "Docker Agent Offline"}
            </span>
          </div>
          <h2 style={{ margin: "4px 0 0", fontSize: 20, fontWeight: 750 }}>
            {status.updateAvailable && status.latest
              ? `v${status.current.version} → v${status.latest.version}${latSha ? ` (${latSha})` : ""}`
              : `Running v${status.current.version}${curSha ? ` (${curSha})` : ""}`}
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: "rgba(226,236,255,0.78)" }}>
            {status.latest?.releaseNotes
              ? status.latest.releaseNotes
              : "Connected to Justxsystems JBT Online release authority for automatic Docker image updates."}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="jbt-upd-btn"
            disabled={busy !== null}
            onClick={() => void checkNow()}
            title="Check JBT Online and GHCR Docker Registry for newer releases (works even if Docker Agent is offline)"
          >
            {busy === "check" ? "Checking…" : "Check for Updates Now"}
          </button>
          <button
            type="button"
            className="jbt-upd-btn"
            disabled={busy !== null}
            onClick={() => void restartOrReconnectAgent()}
            title="Restart the isolated Docker updater sidecar (if reachable) and re-verify Docker connection"
          >
            {busy === "agent"
              ? "Reconnecting…"
              : status.updater.reachable
                ? "Restart Agent"
                : "Reconnect / Restart Agent"}
          </button>
          {status.phase === "countdown" ? (
            <button
              type="button"
              className="jbt-upd-btn jbt-upd-btn-warn"
              disabled={busy !== null}
              onClick={() => void cancelCountdown()}
            >
              Cancel Countdown
            </button>
          ) : null}
          <button
            type="button"
            className="jbt-upd-btn jbt-upd-btn-primary"
            disabled={busy !== null || !status.updater.reachable}
            onClick={() => void triggerUpdate("countdown")}
            title="Warn active users to save their work, then backup, pull latest image, and restart"
          >
            {busy === "countdown" ? "Starting…" : `Notify & Update (${countdownMinutes}m)`}
          </button>
          <button
            type="button"
            className="jbt-upd-btn jbt-upd-btn-danger"
            disabled={busy !== null || !status.updater.reachable}
            onClick={() => void triggerUpdate("immediate")}
            title="Immediately backup MySQL, pull latest Docker images, and restart API & Web"
          >
            {busy === "immediate" ? "Updating…" : "Force Update Now"}
          </button>
        </div>
      </div>

      {!status.updater.reachable ? (
        <Alert
          tone="amber"
          title="Docker Agent Offline — Checking Updates Still Works; Enable Sidecar for 1-Click Auto-Restart"
          actions={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button size="sm" variant="primary" disabled={busy !== null} onClick={() => void restartOrReconnectAgent()}>
                {busy === "agent" ? "Reconnecting…" : "Retry / Restart Agent"}
              </Button>
              <Button size="sm" onClick={() => void copyCommand("docker compose pull && docker compose up -d")}>
                Copy Host Command
              </Button>
            </div>
          }
        >
          <div style={{ display: "grid", gap: 8 }}>
            <div>
              You can click <strong>Check for Updates Now</strong> anytime to detect new releases directly from JBT Online
              and GHCR (no Docker Agent needed). To enable 1-click &amp; daily automatic container restarts from this
              dashboard, ensure the <code>updater</code> service from <code>deploy/onprem/docker-compose.yml</code> is
              started on your host
              {status.updater.error ? ` (Current probe: ${status.updater.error})` : ""}.
            </div>
            <div style={{ fontFamily: "monospace", fontSize: 12, padding: "8px 10px", borderRadius: 8, background: "rgba(15,23,42,0.08)" }}>
              docker compose pull &amp;&amp; docker compose up -d
            </div>
          </div>
        </Alert>
      ) : null}

      <Grid cols={4}>
        <KpiCard
          label="Running Build"
          value={`v${status.current.version}`}
          delta={curSha ? `SHA ${curSha}` : "Local / dev build"}
        />
        <KpiCard
          label={status.lastCheckSource === "ghcr" ? "Latest on GHCR" : "Latest Online"}
          value={status.latest ? `v${status.latest.version}` : "Click Check Now"}
          delta={
            latSha
              ? `SHA ${latSha}${status.lastCheckSource === "ghcr" ? " · GHCR" : status.lastCheckSource === "jbt_online" ? " · JBT" : ""}`
              : status.lastCheckedAt
                ? `Checked ${new Date(status.lastCheckedAt).toLocaleTimeString()}`
                : "Never checked"
          }
        />
        <KpiCard
          label="Daily Force Window"
          value={status.policy.autoForceDailyEnabled ? status.policy.dailyForceTime : "Paused"}
          delta={status.nextDailyForceLabel ?? status.policy.timezone}
        />
        <KpiCard
          label="Updater Sidecar"
          value={
            <Badge tone={status.updater.reachable ? "emerald" : "amber"} auto>
              {status.updater.reachable ? "Connected" : "Not Connected"}
            </Badge>
          }
          delta={status.updater.project ? `Compose project: ${status.updater.project}` : "Requires updater container"}
        />
      </Grid>

      {/* Policy Configuration Card */}
      <Card style={{ display: "grid", gap: 14 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16 }}>Daily Automated Update &amp; Save-Your-Work Policy</h3>
          <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
            When a new release is available in Justxsystems JBT Online, admins are notified immediately to update and
            restart. If no action is taken, the server automatically warns every active user to save their work and
            performs a verified backup + Docker update + restart once per day at your chosen window.
          </p>
        </div>

        <form onSubmit={savePolicy} style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <span style={{ fontSize: 13 }}>
                <strong>Automatic online update checks</strong> — periodically query Justxsystems JBT for new releases
              </span>
              <Switch checked={autoCheckEnabled} onChange={setAutoCheckEnabled} aria-label="Automatic online update checks" />
            </label>

            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <span style={{ fontSize: 13 }}>
                <strong>Daily mandatory force update &amp; restart</strong> — if an update is pending and untouched,
                warn all users to save work and auto-update once every day
              </span>
              <Switch
                checked={autoForceDailyEnabled}
                onChange={setAutoForceDailyEnabled}
                aria-label="Daily mandatory force update"
              />
            </label>

            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <span style={{ fontSize: 13 }}>
                <strong>Pre-update MySQL backup &amp; rollback checkpoint</strong> — dump &amp; gzip database before
                restarting containers (recommended)
              </span>
              <Switch
                checked={autoBackupBeforeUpdate}
                onChange={setAutoBackupBeforeUpdate}
                aria-label="Pre-update MySQL backup"
              />
            </label>
          </div>

          <FormGrid>
            <Field label="Daily Force Update Time (24h HH:MM)">
              {({ id }) => (
                <Input
                  id={id}
                  type="time"
                  value={dailyForceTime}
                  onChange={(e) => setDailyForceTime(e.target.value)}
                  required
                />
              )}
            </Field>

            <Field label="Schedule Timezone">
              {({ id }) => (
                <Select id={id} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                  {!COMMON_TIMEZONES.includes(timezone as (typeof COMMON_TIMEZONES)[number]) ? (
                    <option value={timezone}>{timezone}</option>
                  ) : null}
                </Select>
              )}
            </Field>

            <Field label="Save-Your-Work Countdown (Minutes)">
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={30}
                  value={countdownMinutes}
                  onChange={(e) => setCountdownMinutes(e.target.value)}
                  required
                />
              )}
            </Field>

            <Field label="Check Interval (Minutes)">
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={5}
                  max={1440}
                  value={checkIntervalMinutes}
                  onChange={(e) => setCheckIntervalMinutes(e.target.value)}
                  required
                />
              )}
            </Field>

            <Field label="Admin Emergency Postpone Window (Minutes)">
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={15}
                  max={240}
                  value={allowAdminPostponeMinutes}
                  onChange={(e) => setAllowAdminPostponeMinutes(e.target.value)}
                  required
                />
              )}
            </Field>
          </FormGrid>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Button type="submit" variant="primary" disabled={busy !== null}>
              {busy === "policy" ? "Saving…" : "Save Update Policy"}
            </Button>
          </div>
        </form>
      </Card>

      {/* Update History & Rollback Audit Log */}
      <Card style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Update &amp; Restart History</h3>
          <Button size="sm" onClick={() => void load()} disabled={loading}>
            Refresh
          </Button>
        </div>
        {history.length === 0 ? (
          <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
            No automated updates have been executed on this server yet.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e2e8f0)" }}>
                  <th style={{ padding: "8px 10px" }}>Started</th>
                  <th style={{ padding: "8px 10px" }}>Trigger</th>
                  <th style={{ padding: "8px 10px" }}>Version</th>
                  <th style={{ padding: "8px 10px" }}>Status</th>
                  <th style={{ padding: "8px 10px" }}>Duration</th>
                  <th style={{ padding: "8px 10px" }}>Backup / Summary</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id} style={{ borderBottom: "1px solid var(--bos-border-soft, #f1f5f9)" }}>
                    <td style={{ padding: "8px 10px", whiteSpace: "nowrap" }}>
                      {new Date(h.startedAt).toLocaleString()}
                    </td>
                    <td style={{ padding: "8px 10px" }}>
                      <strong>{triggerLabel(h.triggerType)}</strong>
                      {h.actorEmail ? <div className="bos-text-muted" style={{ fontSize: 11 }}>{h.actorEmail}</div> : null}
                    </td>
                    <td style={{ padding: "8px 10px", fontFamily: "monospace", fontSize: 11.5 }}>
                      v{h.fromVersion || "—"} → v{h.toVersion || "latest"}
                    </td>
                    <td style={{ padding: "8px 10px" }}>
                      <Badge tone={statusTone(h.status)} auto>
                        {h.status}
                      </Badge>
                    </td>
                    <td style={{ padding: "8px 10px" }}>{formatDurationMs(h.durationMs)}</td>
                    <td style={{ padding: "8px 10px", fontSize: 12 }}>
                      {h.backupFile ? <div><code>{h.backupFile}</code></div> : null}
                      {h.summary ? <div className="bos-text-muted">{h.summary}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
