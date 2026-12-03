import crypto from "node:crypto";
import fs from "node:fs";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import {
  isReleaseNewer,
  normalizeOnPremRelease,
  type OnPremReleaseInfo,
  type RunningBuildInfo,
} from "../lib/onprem-release.js";
import { checkGhcrLatestRelease } from "./ghcr-release-check.js";
import type { OnPremLicenseClient, RegistryPullCredentials } from "./license-client.js";

export type UpdatePhase = "idle" | "available" | "countdown" | "updating" | "succeeded" | "failed" | "rolled_back";
export type CountdownReason = "daily_auto" | "admin_scheduled";

export type OnPremUpdatePolicy = {
  /** Periodically check JBT Online for new Docker releases. */
  autoCheckEnabled: boolean;
  /** Interval between automatic checks (minutes, 5..1440). */
  checkIntervalMinutes: number;
  /** If an update is available and nobody manually updates, force a Save-Your-Work countdown & restart once daily. */
  autoForceDailyEnabled: boolean;
  /** Daily local time (HH:MM, 24h) when the mandatory update window opens. */
  dailyForceTime: string;
  /** IANA timezone used for `dailyForceTime` (e.g. Asia/Kolkata, UTC). */
  timezone: string;
  /** Countdown window given to active users to save work before containers restart (1..30 minutes). */
  countdownMinutes: number;
  /** How long an IT admin can postpone an active countdown in an emergency (15..240 minutes). */
  allowAdminPostponeMinutes: number;
  /** Always run a verified gzipped MySQL backup before pulling & restarting containers. */
  autoBackupBeforeUpdate: boolean;
};

export type UpdaterJobSnapshot = {
  id: string | null;
  status: "idle" | "running" | "succeeded" | "failed" | "rolled_back";
  stage: string | null;
  stageLabel: string | null;
  progressPct: number;
  pullProgress: { layersDone: number; layersTotal: number; bytes: number } | null;
  targetVersion: string | null;
  targetSha: string | null;
  backupFile: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  rolledBack: boolean;
  logs: Array<{ at: string; level: string; message: string }>;
};

export type UpdaterAgentHealth = {
  reachable: boolean;
  dockerReachable: boolean;
  dockerVersion: string | null;
  composeFilePresent: boolean;
  project: string | null;
  checkedAt: string | null;
  error: string | null;
};

export type OnPremUpdateHistoryRow = {
  id: number;
  triggerType: string;
  actorEmail: string | null;
  fromVersion: string | null;
  fromSha: string | null;
  toVersion: string | null;
  toSha: string | null;
  status: string;
  backupFile: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  summary: string | null;
  logs: Array<{ at: string; level: string; message: string }>;
};

export type OnPremUpdateStatusSnapshot = {
  current: RunningBuildInfo;
  latest: OnPremReleaseInfo | null;
  updateAvailable: boolean;
  phase: UpdatePhase;
  updateDetectedAt: string | null;
  countdownEndsAt: string | null;
  countdownRemainingSec: number | null;
  countdownReason: CountdownReason | null;
  postponedUntil: string | null;
  lastCheckedAt: string | null;
  lastCheckSource?: "jbt_online" | "ghcr" | null;
  lastCheckError?: string | null;
  checkedImageRef?: string | null;
  lastAutoAttemptDate: string | null;
  nextDailyForceLabel: string | null;
  policy: OnPremUpdatePolicy;
  updater: UpdaterAgentHealth;
  activeJob: UpdaterJobSnapshot | null;
};

export const DEFAULT_UPDATE_POLICY: OnPremUpdatePolicy = {
  autoCheckEnabled: true,
  checkIntervalMinutes: 30,
  autoForceDailyEnabled: true,
  dailyForceTime: "23:00",
  timezone: "Asia/Kolkata",
  countdownMinutes: 5,
  allowAdminPostponeMinutes: 60,
  autoBackupBeforeUpdate: true,
};

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeUpdatePolicy(raw: unknown): OnPremUpdatePolicy {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const timeRaw = typeof r.dailyForceTime === "string" ? r.dailyForceTime.trim() : "";
  const timeMatch = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(timeRaw);
  const dailyForceTime = timeMatch
    ? `${timeMatch[1].padStart(2, "0")}:${timeMatch[2]}`
    : DEFAULT_UPDATE_POLICY.dailyForceTime;
  const tzCandidate = typeof r.timezone === "string" ? r.timezone.trim() : "";
  const timezone = tzCandidate && isValidTimeZone(tzCandidate) ? tzCandidate : DEFAULT_UPDATE_POLICY.timezone;
  return {
    autoCheckEnabled: r.autoCheckEnabled === undefined ? DEFAULT_UPDATE_POLICY.autoCheckEnabled : Boolean(r.autoCheckEnabled),
    checkIntervalMinutes: clampInt(r.checkIntervalMinutes, DEFAULT_UPDATE_POLICY.checkIntervalMinutes, 5, 1440),
    autoForceDailyEnabled:
      r.autoForceDailyEnabled === undefined ? DEFAULT_UPDATE_POLICY.autoForceDailyEnabled : Boolean(r.autoForceDailyEnabled),
    dailyForceTime,
    timezone,
    countdownMinutes: clampInt(r.countdownMinutes, DEFAULT_UPDATE_POLICY.countdownMinutes, 1, 30),
    allowAdminPostponeMinutes: clampInt(
      r.allowAdminPostponeMinutes,
      DEFAULT_UPDATE_POLICY.allowAdminPostponeMinutes,
      15,
      240,
    ),
    autoBackupBeforeUpdate:
      r.autoBackupBeforeUpdate === undefined ? DEFAULT_UPDATE_POLICY.autoBackupBeforeUpdate : Boolean(r.autoBackupBeforeUpdate),
  };
}

/** Return local calendar date (`YYYY-MM-DD`) and local 24h clock (`HH:MM`) in the given IANA timezone. */
export function localDateTimeInZone(nowMs: number, timeZone: string): { date: string; time: string } {
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${hour}:${get("minute")}`,
  };
}

/**
 * Decide whether the daily mandatory update window should start its Save-Your-Work countdown right now.
 * Guarantees at most ONE forced attempt per calendar day (`lastAutoAttemptDate !== today`).
 */
export function shouldTriggerDailyForceUpdate(args: {
  nowMs: number;
  policy: OnPremUpdatePolicy;
  updateAvailable: boolean;
  phase: UpdatePhase;
  lastAutoAttemptDate: string | null;
  postponedUntilMs: number | null;
  updaterReachable: boolean;
}): { trigger: boolean; localDate: string; localTime: string } {
  const { date: localDate, time: localTime } = localDateTimeInZone(args.nowMs, args.policy.timezone);
  if (!args.policy.autoForceDailyEnabled) return { trigger: false, localDate, localTime };
  if (!args.updateAvailable) return { trigger: false, localDate, localTime };
  if (args.phase !== "available") return { trigger: false, localDate, localTime };
  if (!args.updaterReachable) return { trigger: false, localDate, localTime };
  if (args.lastAutoAttemptDate === localDate) return { trigger: false, localDate, localTime };
  if (args.postponedUntilMs && args.nowMs < args.postponedUntilMs) return { trigger: false, localDate, localTime };
  return { trigger: localTime >= args.policy.dailyForceTime, localDate, localTime };
}

export function formatNextDailyForceLabel(args: {
  nowMs: number;
  policy: OnPremUpdatePolicy;
  lastAutoAttemptDate: string | null;
  postponedUntilMs: number | null;
}): string | null {
  if (!args.policy.autoForceDailyEnabled) return null;
  if (args.postponedUntilMs && args.postponedUntilMs > args.nowMs) {
    const { time } = localDateTimeInZone(args.postponedUntilMs, args.policy.timezone);
    return `Postponed until ${time} (${args.policy.timezone})`;
  }
  const { date, time } = localDateTimeInZone(args.nowMs, args.policy.timezone);
  const alreadyRanToday = args.lastAutoAttemptDate === date || time >= args.policy.dailyForceTime;
  const dayWord = alreadyRanToday ? "Tomorrow" : "Today";
  return `${dayWord} at ${args.policy.dailyForceTime} (${args.policy.timezone})`;
}

/** Read baked container build identity from `/app/build-info.json` (never shadowed by stale `.env` APP_VERSION). */
export function readRunningBuildInfo(env: NodeJS.ProcessEnv = process.env): RunningBuildInfo {
  const candidates = [env.ONPREM_BUILD_INFO_PATH, "/app/build-info.json"].filter(Boolean) as string[];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
        const version = typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : null;
        const buildSha = typeof parsed.buildSha === "string" && parsed.buildSha.trim() ? parsed.buildSha.trim() : null;
        const builtAt = typeof parsed.builtAt === "string" && parsed.builtAt.trim() ? parsed.builtAt.trim() : null;
        if (version || buildSha) {
          return {
            version: version || env.APP_VERSION?.trim() || "2026.12.0",
            buildSha: buildSha && buildSha !== "dev" ? buildSha : null,
            builtAt,
          };
        }
      }
    } catch {
      /* ignore unreadable build-info */
    }
  }
  const sha = (env.JBT_IMAGE_SHA || env.BUILD_SHA || "").trim();
  return {
    version: (env.JBT_IMAGE_VERSION || env.APP_VERSION || "2026.12.0").trim(),
    buildSha: sha && sha !== "dev" && sha !== "local" ? sha : null,
    builtAt: (env.JBT_IMAGE_BUILT_AT || "").trim() || null,
  };
}

export function deriveUpdaterAuthToken(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.ONPREM_UPDATER_TOKEN || "").trim();
  if (explicit) return explicit;
  const encKey = (env.ONPREM_ENCRYPTION_KEY || "").trim();
  if (!encKey) return "";
  return crypto.createHash("sha256").update(`justx-onprem-updater:${encKey}`, "utf8").digest("hex");
}

function iso(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseJson<T>(v: unknown): T | null {
  if (!v) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}

export type OnPremUpdateManagerOptions = {
  db?: Pool;
  licenseClient: OnPremLicenseClient;
  updaterUrl?: string;
  updaterToken?: string;
  runningBuild?: RunningBuildInfo;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

type StateMemory = {
  loaded: boolean;
  policy: OnPremUpdatePolicy;
  latest: OnPremReleaseInfo | null;
  phase: UpdatePhase;
  updateDetectedAt: string | null;
  countdownEndsAt: string | null;
  countdownReason: CountdownReason | null;
  postponedUntil: string | null;
  lastCheckedAt: string | null;
  lastAutoAttemptDate: string | null;
  activeJob: UpdaterJobSnapshot | null;
  activeHistoryId: number | null;
  updater: UpdaterAgentHealth;
};

export class OnPremUpdateManager {
  private readonly db: Pool;
  private readonly licenseClient: OnPremLicenseClient;
  private updaterUrl: string;
  private readonly explicitUpdaterUrl: boolean;
  private readonly updaterToken: string;
  private readonly runningBuild: RunningBuildInfo;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private registryCreds: RegistryPullCredentials | null = null;
  private lastCheckSource: "jbt_online" | "ghcr" | null = null;
  private lastCheckError: string | null = null;
  private checkedImageRef: string | null = null;
  private state: StateMemory;
  private tickTimer: NodeJS.Timeout | null = null;
  private lastOnlineCheckMs = 0;
  private lastUpdaterProbeMs = 0;
  private executing = false;

  constructor(opts: OnPremUpdateManagerOptions) {
    this.db = opts.db ?? pool;
    this.licenseClient = opts.licenseClient;
    this.explicitUpdaterUrl = Boolean(opts.updaterUrl || process.env.ONPREM_UPDATER_URL?.trim());
    this.updaterUrl = (opts.updaterUrl ?? process.env.ONPREM_UPDATER_URL ?? "http://updater:4090").replace(/\/+$/, "");
    this.updaterToken = opts.updaterToken ?? deriveUpdaterAuthToken();
    this.runningBuild = opts.runningBuild ?? readRunningBuildInfo();
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? (() => Date.now());
    this.state = {
      loaded: false,
      policy: { ...DEFAULT_UPDATE_POLICY },
      latest: null,
      phase: "idle",
      updateDetectedAt: null,
      countdownEndsAt: null,
      countdownReason: null,
      postponedUntil: null,
      lastCheckedAt: null,
      lastAutoAttemptDate: null,
      activeJob: null,
      activeHistoryId: null,
      updater: {
        reachable: false,
        dockerReachable: false,
        dockerVersion: null,
        composeFilePresent: false,
        project: null,
        checkedAt: null,
        error: null,
      },
    };
  }

  get buildInfo(): RunningBuildInfo {
    return this.runningBuild;
  }

  async ensureLoaded(): Promise<void> {
    if (this.state.loaded) return;
    try {
      const [rows] = await this.db.query<RowDataPacket[]>(`SELECT * FROM onprem_update_state WHERE id = 1 LIMIT 1`);
      const row = Array.isArray(rows) ? rows[0] : null;
      if (row) {
        this.state.policy = normalizeUpdatePolicy(parseJson(row.policy_json));
        this.state.latest = normalizeOnPremRelease(parseJson(row.latest_release_json));
        this.state.phase = (String(row.phase || "idle") as UpdatePhase) || "idle";
        this.state.updateDetectedAt = iso(row.update_detected_at);
        this.state.countdownEndsAt = iso(row.countdown_ends_at);
        this.state.countdownReason = (row.countdown_reason as CountdownReason | null) ?? null;
        this.state.postponedUntil = iso(row.postponed_until);
        this.state.lastCheckedAt = iso(row.last_checked_at);
        this.state.lastAutoAttemptDate = row.last_auto_attempt_date ? String(row.last_auto_attempt_date) : null;
        this.state.activeJob = parseJson<UpdaterJobSnapshot>(row.active_job_json);
      } else {
        await this.persistState();
      }

      // Boot reconciliation: if the previous container restarted cleanly during an `updating` run, close out history!
      if (this.state.phase === "updating") {
        await this.reconcileAfterBoot();
      } else if (this.state.latest && !isReleaseNewer(this.runningBuild, this.state.latest)) {
        // Running build now matches latest release (e.g., manual `./upgrade.sh` completed)
        this.state.phase = "idle";
        this.state.countdownEndsAt = null;
        this.state.countdownReason = null;
        this.state.postponedUntil = null;
        await this.persistState();
      }
    } catch {
      /* table may not exist in isolated unit tests */
    }
    this.state.loaded = true;
  }

  private async reconcileAfterBoot(): Promise<void> {
    const job = await this.fetchUpdaterJobStatus().catch(() => null);
    const nowIso = new Date(this.now()).toISOString();
    const stillBehind = isReleaseNewer(this.runningBuild, this.state.latest);
    const finalStatus =
      job?.status === "rolled_back"
        ? "rolled_back"
        : job?.status === "failed"
          ? "failed"
          : !stillBehind || job?.status === "succeeded"
            ? "succeeded"
            : "succeeded";

    this.state.activeJob = job;
    this.state.phase = stillBehind ? "available" : "idle";
    this.state.countdownEndsAt = null;
    this.state.countdownReason = null;
    this.state.postponedUntil = null;

    await this.db
      .query(
        `UPDATE onprem_update_history
         SET status = :status,
             to_version = COALESCE(to_version, :toVer),
             to_sha = COALESCE(to_sha, :toSha),
             backup_file = COALESCE(:backupFile, backup_file),
             finished_at = COALESCE(finished_at, CURRENT_TIMESTAMP),
             duration_ms = COALESCE(duration_ms, TIMESTAMPDIFF(SECOND, started_at, CURRENT_TIMESTAMP) * 1000),
             summary = :summary,
             logs_json = :logs
         WHERE status = 'running'
         ORDER BY id DESC LIMIT 1`,
        {
          status: finalStatus,
          toVer: this.runningBuild.version,
          toSha: this.runningBuild.buildSha,
          backupFile: job?.backupFile ?? null,
          summary:
            finalStatus === "succeeded"
              ? `Updated cleanly to v${this.runningBuild.version}${this.runningBuild.buildSha ? ` (${this.runningBuild.buildSha.slice(0, 7)})` : ""}`
              : job?.error || `Finished with status ${finalStatus} at ${nowIso}`,
          logs: job?.logs ? JSON.stringify(job.logs.slice(-60)) : null,
        },
      )
      .catch(() => undefined);

    await this.persistState();
  }

  private async persistState(): Promise<void> {
    await this.db
      .query(
        `INSERT INTO onprem_update_state
           (id, policy_json, latest_release_json, phase, update_detected_at, countdown_ends_at,
            countdown_reason, postponed_until, last_checked_at, last_auto_attempt_date, active_job_json)
         VALUES
           (1, CAST(:policy AS JSON), :latest, :phase, :detectedAt, :countdownEndsAt,
            :countdownReason, :postponedUntil, :lastCheckedAt, :lastAutoDate, :activeJob)
         ON DUPLICATE KEY UPDATE
           policy_json = VALUES(policy_json),
           latest_release_json = VALUES(latest_release_json),
           phase = VALUES(phase),
           update_detected_at = VALUES(update_detected_at),
           countdown_ends_at = VALUES(countdown_ends_at),
           countdown_reason = VALUES(countdown_reason),
           postponed_until = VALUES(postponed_until),
           last_checked_at = VALUES(last_checked_at),
           last_auto_attempt_date = VALUES(last_auto_attempt_date),
           active_job_json = VALUES(active_job_json)`,
        {
          policy: JSON.stringify(this.state.policy),
          latest: this.state.latest ? JSON.stringify(this.state.latest) : null,
          phase: this.state.phase,
          detectedAt: this.state.updateDetectedAt ? new Date(this.state.updateDetectedAt) : null,
          countdownEndsAt: this.state.countdownEndsAt ? new Date(this.state.countdownEndsAt) : null,
          countdownReason: this.state.countdownReason,
          postponedUntil: this.state.postponedUntil ? new Date(this.state.postponedUntil) : null,
          lastCheckedAt: this.state.lastCheckedAt ? new Date(this.state.lastCheckedAt) : null,
          lastAutoDate: this.state.lastAutoAttemptDate,
          activeJob: this.state.activeJob ? JSON.stringify(this.state.activeJob) : null,
        },
      )
      .catch(() => undefined);
  }

  /** Called by `OnPremLicenseClient` whenever a license check returns release / registry info. */
  async ingestOnlineRelease(
    release: OnPremReleaseInfo | null,
    registry?: RegistryPullCredentials | null,
  ): Promise<void> {
    await this.ensureLoaded();
    if (registry) this.registryCreds = registry;
    this.state.lastCheckedAt = new Date(this.now()).toISOString();
    this.lastOnlineCheckMs = this.now();

    if (release) {
      const changed =
        !this.state.latest ||
        this.state.latest.version !== release.version ||
        this.state.latest.buildSha !== release.buildSha;
      this.state.latest = release;

      const available = isReleaseNewer(this.runningBuild, release);
      if (available) {
        if (!this.state.updateDetectedAt || changed) {
          this.state.updateDetectedAt = new Date(this.now()).toISOString();
        }
        if (this.state.phase === "idle" || this.state.phase === "succeeded") {
          this.state.phase = "available";
        }
      } else if (this.state.phase === "available") {
        this.state.phase = "idle";
      }
    }
    await this.persistState();
  }

  async probeUpdaterHealth(): Promise<UpdaterAgentHealth> {
    this.lastUpdaterProbeMs = this.now();
    const checkedAt = new Date(this.now()).toISOString();
    if (!this.updaterToken) {
      this.state.updater = {
        reachable: false,
        dockerReachable: false,
        dockerVersion: null,
        composeFilePresent: false,
        project: null,
        checkedAt,
        error: "ONPREM_ENCRYPTION_KEY or ONPREM_UPDATER_TOKEN is missing",
      };
      return this.state.updater;
    }

    const candidates = [this.updaterUrl];
    if (!this.explicitUpdaterUrl) {
      for (const fallback of ["http://updater:4090", "http://host.docker.internal:4090", "http://127.0.0.1:4090"]) {
        if (!candidates.includes(fallback)) candidates.push(fallback);
      }
    }

    let lastErrMsg = "Updater sidecar unreachable";
    for (const candidateUrl of candidates) {
      try {
        const res = await this.fetchImpl(`${candidateUrl}/health`, {
          headers: { Authorization: `Bearer ${this.updaterToken}` },
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as Record<string, unknown>;
        this.updaterUrl = candidateUrl;
        this.state.updater = {
          reachable: Boolean(data.ok),
          dockerReachable: Boolean(data.dockerReachable),
          dockerVersion: typeof data.dockerVersion === "string" ? data.dockerVersion : null,
          composeFilePresent: Boolean(data.composeFilePresent),
          project: typeof data.project === "string" ? data.project : null,
          checkedAt,
          error: data.ok ? null : "Docker daemon or compose file unavailable on updater sidecar",
        };
        return this.state.updater;
      } catch (err) {
        const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
        const code = cause?.code ? ` (${cause.code})` : "";
        lastErrMsg = `${err instanceof Error ? err.message : "Updater sidecar unreachable"}${code}`;
      }
    }

    this.state.updater = {
      reachable: false,
      dockerReachable: false,
      dockerVersion: null,
      composeFilePresent: false,
      project: null,
      checkedAt,
      error: lastErrMsg,
    };
    return this.state.updater;
  }

  /**
   * Ask the updater sidecar to uninstall this ERP (containers, volumes, install folder; DB backup kept in `backups/`).
   * The sidecar starts a detached helper container because the uninstall removes the sidecar itself.
   */
  async requestUninstall(input: { mode: "purge" | "keep-data" }): Promise<{ ok: true; helper: string; backupFolder: string | null }> {
    if (!this.updaterToken) {
      throw Object.assign(new Error("Updater sidecar is not configured (ONPREM_ENCRYPTION_KEY missing)."), { status: 503 });
    }
    const candidates = [this.updaterUrl];
    if (!this.explicitUpdaterUrl) {
      for (const fallback of ["http://updater:4090", "http://host.docker.internal:4090", "http://127.0.0.1:4090"]) {
        if (!candidates.includes(fallback)) candidates.push(fallback);
      }
    }
    let lastError = "Updater sidecar unreachable";
    for (const base of candidates) {
      try {
        const res = await this.fetchImpl(`${base}/uninstall`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.updaterToken}` },
          body: JSON.stringify({ mode: input.mode, confirm: "UNINSTALL" }),
          signal: AbortSignal.timeout(20_000),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; helper?: string; backupFolder?: string };
        if (!res.ok) {
          throw Object.assign(new Error(data.error || `Updater rejected the uninstall request (HTTP ${res.status})`), { status: res.status === 501 ? 501 : 502 });
        }
        this.updaterUrl = base;
        return { ok: true, helper: String(data.helper ?? ""), backupFolder: data.backupFolder ?? null };
      } catch (err) {
        if ((err as { status?: number }).status) throw err;
        lastError = err instanceof Error ? err.message : lastError;
      }
    }
    throw Object.assign(
      new Error(`${lastError}. Run "Uninstall Justxsystems ERP" from your install folder instead.`),
      { status: 502 },
    );
  }

  /**
   * Attempt to restart the isolated updater sidecar (if reachable on HTTP) and re-probe health.
   * When the updater container is completely stopped or missing from `docker-compose.yml`, the unprivileged
   * API container intentionally has no Docker socket access and returns clear host-level remediation.
   */
  async reconnectOrRestartUpdater(opts?: { requestRestart?: boolean }): Promise<{
    restarted: boolean;
    reachable: boolean;
    hostActionRequired: boolean;
    message: string;
    status: OnPremUpdateStatusSnapshot;
  }> {
    await this.ensureLoaded();
    let restarted = false;

    if (opts?.requestRestart !== false && this.updaterToken) {
      const candidates = [this.updaterUrl];
      if (!this.explicitUpdaterUrl) {
        for (const fallback of ["http://updater:4090", "http://host.docker.internal:4090", "http://127.0.0.1:4090"]) {
          if (!candidates.includes(fallback)) candidates.push(fallback);
        }
      }
      for (const candidateUrl of candidates) {
        try {
          const res = await this.fetchImpl(`${candidateUrl}/restart`, {
            method: "POST",
            headers: { Authorization: `Bearer ${this.updaterToken}` },
            signal: AbortSignal.timeout(2500),
          });
          if (res.ok || res.status === 202) {
            this.updaterUrl = candidateUrl;
            restarted = true;
            break;
          }
          if (res.status === 409) {
            const status = await this.getStatus();
            return {
              restarted: false,
              reachable: true,
              hostActionRequired: false,
              message: "An update job is currently running; updater cannot restart right now.",
              status,
            };
          }
        } catch {
          /* try next candidate */
        }
      }
    }

    // If we triggered a container restart, give Docker ~2s and retry health probes a few times
    const attempts = restarted ? 4 : 1;
    let health = await this.probeUpdaterHealth();
    for (let i = 1; i < attempts && !health.reachable; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      health = await this.probeUpdaterHealth();
    }

    const status = await this.getStatus();
    if (health.reachable) {
      return {
        restarted,
        reachable: true,
        hostActionRequired: false,
        message: restarted
          ? `Docker Agent restarted and reconnected cleanly (Docker v${health.dockerVersion || "OK"}).`
          : `Docker Agent is online and connected (Docker v${health.dockerVersion || "OK"}).`,
        status,
      };
    }

    return {
      restarted,
      reachable: false,
      hostActionRequired: true,
      message:
        "Updater container is stopped or not present in docker-compose.yml. Because the API container has no host Docker socket access (security isolation), run `docker compose up -d updater` once on the host.",
      status,
    };
  }

  private async fetchUpdaterJobStatus(): Promise<UpdaterJobSnapshot | null> {
    if (!this.updaterToken) return null;
    try {
      const res = await this.fetchImpl(`${this.updaterUrl}/status`, {
        headers: { Authorization: `Bearer ${this.updaterToken}` },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { job?: UpdaterJobSnapshot };
      return data.job ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Actively query JBT Online (and automatically fall back to live GHCR OCI registry inspection)
   * to detect whether a newer On-Premise Docker image is available — works even when Docker Agent is offline.
   */
  async checkForUpdates(): Promise<OnPremUpdateStatusSnapshot> {
    await this.ensureLoaded();
    await this.probeUpdaterHealth();

    // 1. Trigger a fresh license heartbeat if activated (also refreshes registry pull credentials)
    const inst = await this.licenseClient.ensureInstance().catch(() => null);
    if (inst?.hasLicenseKey) {
      await this.licenseClient.verifyForLogin("heartbeat").catch(() => undefined);
    }

    // 2. Fetch `/api/license/v1/release` from JBT Online
    const serverUrl = (inst?.licenseServerUrl || process.env.JBT_LICENSE_SERVER_URL || "https://justxsystems.com").replace(
      /\/+$/,
      "",
    );
    let jbtRelease: OnPremReleaseInfo | null = null;
    let jbtError: string | null = null;
    try {
      const res = await this.fetchImpl(`${serverUrl}/api/license/v1/release`, {
        headers: { Accept: "application/json", "User-Agent": `JBT-OnPrem/${this.runningBuild.version}` },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { release?: unknown };
        jbtRelease = normalizeOnPremRelease(body.release);
      } else {
        jbtError = `JBT Online returned HTTP ${res.status}`;
      }
    } catch (err) {
      jbtError = err instanceof Error ? err.message : "JBT Online unreachable";
    }

    if (jbtRelease) {
      this.lastCheckSource = "jbt_online";
      this.lastCheckError = null;
      await this.ingestOnlineRelease(jbtRelease, this.licenseClient.lastRegistryCredentials);
    } else {
      // 3. Automatic Fallback: Inspect live GHCR / OCI image manifest directly over HTTPS (no Docker socket needed!)
      const ghcrRes = await checkGhcrLatestRelease({
        registryCreds: this.licenseClient.lastRegistryCredentials ?? this.registryCreds,
        fetchImpl: this.fetchImpl,
      });
      this.checkedImageRef = ghcrRes.imageRef;
      if (ghcrRes.ok) {
        this.lastCheckSource = "ghcr";
        this.lastCheckError = null;
        await this.ingestOnlineRelease(ghcrRes.release, this.licenseClient.lastRegistryCredentials);
      } else {
        this.lastCheckError = jbtError ? `${jbtError}; GHCR: ${ghcrRes.error}` : ghcrRes.error;
      }
    }

    this.state.lastCheckedAt = new Date(this.now()).toISOString();
    this.lastOnlineCheckMs = this.now();
    await this.persistState();
    return this.getStatus();
  }

  async updatePolicy(patch: Partial<OnPremUpdatePolicy>): Promise<OnPremUpdatePolicy> {
    await this.ensureLoaded();
    this.state.policy = normalizeUpdatePolicy({ ...this.state.policy, ...patch });
    await this.persistState();
    return this.state.policy;
  }

  /** Start either a Save-Your-Work countdown or an immediate Docker update & restart. */
  async triggerUpdate(input: {
    mode: "countdown" | "immediate";
    countdownMinutes?: number;
    actorEmail?: string | null;
    triggerType?: "manual" | "daily_auto" | "admin_scheduled";
  }): Promise<OnPremUpdateStatusSnapshot> {
    await this.ensureLoaded();
    if (this.state.phase === "updating") {
      return this.getStatus();
    }
    const health = await this.probeUpdaterHealth();
    if (!health.reachable) {
      throw Object.assign(
        new Error(
          `Automated Docker updater sidecar is not reachable (${health.error || "check updater container"}). Run ./upgrade.sh on the host or enable the updater service in docker-compose.yml.`,
        ),
        { status: 503 },
      );
    }

    if (input.mode === "countdown") {
      const mins = clampInt(input.countdownMinutes, this.state.policy.countdownMinutes, 1, 30);
      this.state.phase = "countdown";
      this.state.countdownEndsAt = new Date(this.now() + mins * 60_000).toISOString();
      this.state.countdownReason = input.triggerType === "daily_auto" ? "daily_auto" : "admin_scheduled";
      this.state.postponedUntil = null;
      await this.persistState();
      return this.getStatus();
    }

    await this.executeUpdate({
      triggerType: input.triggerType ?? "manual",
      actorEmail: input.actorEmail ?? null,
    });
    return this.getStatus();
  }

  async postponeCountdown(input: { minutes?: number; actorEmail?: string | null }): Promise<OnPremUpdateStatusSnapshot> {
    await this.ensureLoaded();
    const mins = clampInt(input.minutes, this.state.policy.allowAdminPostponeMinutes, 15, 240);
    this.state.postponedUntil = new Date(this.now() + mins * 60_000).toISOString();
    this.state.countdownEndsAt = null;
    this.state.countdownReason = null;
    this.state.phase = isReleaseNewer(this.runningBuild, this.state.latest) ? "available" : "idle";
    await this.persistState();
    return this.getStatus();
  }

  async cancelCountdown(): Promise<OnPremUpdateStatusSnapshot> {
    await this.ensureLoaded();
    if (this.state.phase === "countdown") {
      this.state.countdownEndsAt = null;
      this.state.countdownReason = null;
      this.state.phase = isReleaseNewer(this.runningBuild, this.state.latest) ? "available" : "idle";
      await this.persistState();
    }
    return this.getStatus();
  }

  async executeUpdate(meta: { triggerType: "manual" | "daily_auto" | "admin_scheduled"; actorEmail?: string | null }): Promise<void> {
    await this.ensureLoaded();
    if (this.executing || this.state.phase === "updating") return;
    this.executing = true;

    const startedAtMs = this.now();
    this.state.phase = "updating";
    this.state.countdownEndsAt = null;
    this.state.countdownReason = null;
    this.state.activeJob = {
      id: null,
      status: "running",
      stage: "backup",
      stageLabel: "Initializing automated update…",
      progressPct: 4,
      pullProgress: null,
      targetVersion: this.state.latest?.version ?? null,
      targetSha: this.state.latest?.buildSha ?? null,
      backupFile: null,
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: null,
      error: null,
      rolledBack: false,
      logs: [{ at: new Date(startedAtMs).toISOString(), level: "info", message: "Dispatching update to Docker updater agent…" }],
    };

    let historyId: number | null = null;
    try {
      const [res] = await this.db.query(
        `INSERT INTO onprem_update_history
           (trigger_type, actor_email, from_version, from_sha, to_version, to_sha, status)
         VALUES
           (:triggerType, :actorEmail, :fromVer, :fromSha, :toVer, :toSha, 'running')`,
        {
          triggerType: meta.triggerType,
          actorEmail: meta.actorEmail ?? null,
          fromVer: this.runningBuild.version,
          fromSha: this.runningBuild.buildSha,
          toVer: this.state.latest?.version ?? null,
          toSha: this.state.latest?.buildSha ?? null,
        },
      );
      historyId = Number((res as { insertId?: number }).insertId || 0) || null;
      this.state.activeHistoryId = historyId;
    } catch {
      /* history table optional in unit tests */
    }
    await this.persistState();

    try {
      const res = await this.fetchImpl(`${this.updaterUrl}/apply`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.updaterToken}`,
        },
        body: JSON.stringify({
          targetVersion: this.state.latest?.version ?? null,
          targetSha: this.state.latest?.buildSha ?? null,
          autoBackup: this.state.policy.autoBackupBeforeUpdate,
          registry: this.registryCreds ?? this.licenseClient.lastRegistryCredentials ?? null,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Updater rejected request (HTTP ${res.status})`);
      }
      const data = (await res.json().catch(() => ({}))) as { job?: UpdaterJobSnapshot };
      if (data.job) {
        this.state.activeJob = data.job;
        await this.persistState();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to dispatch update";
      this.state.phase = "failed";
      this.state.activeJob = {
        ...(this.state.activeJob as UpdaterJobSnapshot),
        status: "failed",
        finishedAt: new Date(this.now()).toISOString(),
        error: msg,
      };
      if (historyId) {
        await this.db
          .query(
            `UPDATE onprem_update_history
             SET status = 'failed', finished_at = CURRENT_TIMESTAMP, duration_ms = :dur, summary = :msg
             WHERE id = :id`,
            { id: historyId, dur: Math.max(0, this.now() - startedAtMs), msg: msg.slice(0, 500) },
          )
          .catch(() => undefined);
      }
      await this.persistState();
      this.executing = false;
      throw Object.assign(new Error(msg), { status: 502 });
    }
  }

  /** Periodic evaluation tick (runs every 15s): live updater progress, countdown expiry, daily force schedule, periodic online checks. */
  async tick(): Promise<void> {
    await this.ensureLoaded();
    const nowMs = this.now();

    // 1. Poll live job progress while updating
    if (this.state.phase === "updating") {
      const job = await this.fetchUpdaterJobStatus();
      if (job) {
        this.state.activeJob = job;
        if (job.status === "succeeded" || job.status === "failed" || job.status === "rolled_back") {
          this.executing = false;
          const stillBehind = isReleaseNewer(this.runningBuild, this.state.latest);
          this.state.phase =
            job.status === "succeeded" ? (stillBehind ? "succeeded" : "idle") : (job.status as UpdatePhase);
          if (this.state.activeHistoryId) {
            await this.db
              .query(
                `UPDATE onprem_update_history
                 SET status = :status, backup_file = COALESCE(:backupFile, backup_file),
                     finished_at = CURRENT_TIMESTAMP,
                     duration_ms = TIMESTAMPDIFF(SECOND, started_at, CURRENT_TIMESTAMP) * 1000,
                     summary = :summary, logs_json = :logs
                 WHERE id = :id`,
                {
                  id: this.state.activeHistoryId,
                  status: job.status,
                  backupFile: job.backupFile ?? null,
                  summary: (job.error || `Completed (${job.status})`).slice(0, 500),
                  logs: JSON.stringify(job.logs.slice(-60)),
                },
              )
              .catch(() => undefined);
            this.state.activeHistoryId = null;
          }
          await this.persistState();
        }
      }
      return;
    }

    // 2. Refresh updater health every 5 minutes (or if never probed)
    if (nowMs - this.lastUpdaterProbeMs >= 5 * 60_000) {
      await this.probeUpdaterHealth().catch(() => undefined);
    }

    // 3. Periodic check against JBT Online
    const checkIntervalMs = Math.max(5, this.state.policy.checkIntervalMinutes) * 60_000;
    if (this.state.policy.autoCheckEnabled && nowMs - this.lastOnlineCheckMs >= checkIntervalMs) {
      await this.checkForUpdates().catch(() => undefined);
    }

    // 4. Countdown reached zero → execute force update & restart!
    if (this.state.phase === "countdown" && this.state.countdownEndsAt) {
      const endsMs = new Date(this.state.countdownEndsAt).getTime();
      if (!Number.isNaN(endsMs) && nowMs >= endsMs) {
        const triggerType = this.state.countdownReason === "daily_auto" ? "daily_auto" : "admin_scheduled";
        await this.executeUpdate({ triggerType, actorEmail: "system@auto-updater" }).catch(() => undefined);
        return;
      }
    }

    // 5. Daily mandatory save-work + force-update trigger (at most once per day)
    const updateAvailable = isReleaseNewer(this.runningBuild, this.state.latest);
    const decision = shouldTriggerDailyForceUpdate({
      nowMs,
      policy: this.state.policy,
      updateAvailable,
      phase: this.state.phase,
      lastAutoAttemptDate: this.state.lastAutoAttemptDate,
      postponedUntilMs: this.state.postponedUntil ? new Date(this.state.postponedUntil).getTime() : null,
      updaterReachable: this.state.updater.reachable,
    });
    if (decision.trigger) {
      this.state.lastAutoAttemptDate = decision.localDate;
      this.state.phase = "countdown";
      this.state.countdownReason = "daily_auto";
      this.state.countdownEndsAt = new Date(nowMs + this.state.policy.countdownMinutes * 60_000).toISOString();
      this.state.postponedUntil = null;
      await this.persistState();
      console.log(
        `[onprem-update] daily mandatory update countdown started (${this.state.policy.countdownMinutes}m) for v${this.state.latest?.version}`,
      );
    }
  }

  async getStatus(): Promise<OnPremUpdateStatusSnapshot> {
    await this.ensureLoaded();
    const nowMs = this.now();
    const updateAvailable = isReleaseNewer(this.runningBuild, this.state.latest);
    const countdownMs = this.state.countdownEndsAt ? new Date(this.state.countdownEndsAt).getTime() : null;
    const countdownRemainingSec =
      this.state.phase === "countdown" && countdownMs !== null && !Number.isNaN(countdownMs)
        ? Math.max(0, Math.ceil((countdownMs - nowMs) / 1000))
        : null;
    const postponedUntilMs = this.state.postponedUntil ? new Date(this.state.postponedUntil).getTime() : null;

    return {
      current: this.runningBuild,
      latest: this.state.latest,
      updateAvailable,
      phase: updateAvailable && this.state.phase === "idle" ? "available" : this.state.phase,
      updateDetectedAt: this.state.updateDetectedAt,
      countdownEndsAt: this.state.countdownEndsAt,
      countdownRemainingSec,
      countdownReason: this.state.countdownReason,
      postponedUntil: this.state.postponedUntil,
      lastCheckedAt: this.state.lastCheckedAt,
      lastCheckSource: this.lastCheckSource,
      lastCheckError: this.lastCheckError,
      checkedImageRef: this.checkedImageRef,
      lastAutoAttemptDate: this.state.lastAutoAttemptDate,
      nextDailyForceLabel: updateAvailable
        ? formatNextDailyForceLabel({
            nowMs,
            policy: this.state.policy,
            lastAutoAttemptDate: this.state.lastAutoAttemptDate,
            postponedUntilMs,
          })
        : null,
      policy: this.state.policy,
      updater: this.state.updater,
      activeJob: this.state.activeJob,
    };
  }

  async listHistory(limit = 20): Promise<OnPremUpdateHistoryRow[]> {
    try {
      const [rows] = await this.db.query<RowDataPacket[]>(
        `SELECT * FROM onprem_update_history ORDER BY id DESC LIMIT :limit`,
        { limit: Math.max(1, Math.min(100, limit)) },
      );
      return (Array.isArray(rows) ? rows : []).map((r) => ({
        id: Number(r.id),
        triggerType: String(r.trigger_type || "manual"),
        actorEmail: r.actor_email ? String(r.actor_email) : null,
        fromVersion: r.from_version ? String(r.from_version) : null,
        fromSha: r.from_sha ? String(r.from_sha) : null,
        toVersion: r.to_version ? String(r.to_version) : null,
        toSha: r.to_sha ? String(r.to_sha) : null,
        status: String(r.status || "unknown"),
        backupFile: r.backup_file ? String(r.backup_file) : null,
        startedAt: iso(r.started_at) ?? new Date().toISOString(),
        finishedAt: iso(r.finished_at),
        durationMs: r.duration_ms == null ? null : Number(r.duration_ms),
        summary: r.summary ? String(r.summary) : null,
        logs: parseJson<Array<{ at: string; level: string; message: string }>>(r.logs_json) ?? [],
      }));
    } catch {
      return [];
    }
  }

  startScheduler(): NodeJS.Timeout {
    if (this.tickTimer) return this.tickTimer;
    // Initial check shortly after boot so DB & network are settled
    const bootTimer = setTimeout(() => {
      void this.checkForUpdates().catch(() => undefined);
    }, 12_000);
    bootTimer.unref?.();

    this.tickTimer = setInterval(() => {
      void this.tick().catch((err) => {
        console.warn("[onprem-update] scheduler tick error:", err instanceof Error ? err.message : err);
      });
    }, 15_000);
    this.tickTimer.unref?.();
    return this.tickTimer;
  }

  stopScheduler(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }
}
