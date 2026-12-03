export type OnPremReleaseInfo = {
  version: string;
  buildSha: string | null;
  publishedAt: string | null;
  releaseNotes: string | null;
  releaseNotesUrl: string | null;
  mandatory: boolean;
};

export type RunningBuildInfo = {
  version: string;
  buildSha: string | null;
  builtAt: string | null;
};

export type UpdatePhase = "idle" | "available" | "countdown" | "updating" | "succeeded" | "failed" | "rolled_back";
export type CountdownReason = "daily_auto" | "admin_scheduled";

export type OnPremUpdatePolicy = {
  autoCheckEnabled: boolean;
  checkIntervalMinutes: number;
  autoForceDailyEnabled: boolean;
  dailyForceTime: string;
  timezone: string;
  countdownMinutes: number;
  allowAdminPostponeMinutes: number;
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

export type OnPremUpdateStatus = {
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
  canManage?: boolean;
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

export const UPDATE_PIPELINE_STAGES = [
  { id: "backup", label: "MySQL Snapshot Backup" },
  { id: "snapshot", label: "Rollback Checkpoint" },
  { id: "pull", label: "Pull Latest Docker Images" },
  { id: "recreate", label: "Restart API & Web" },
  { id: "health", label: "Health & DB Migrations" },
  { id: "complete", label: "Reconnect & Reload" },
] as const;

export function formatCountdown(totalSeconds: number | null | undefined): string {
  const s = Math.max(0, Math.floor(Number(totalSeconds ?? 0)));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatBytesCompact(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v) || v <= 0) return "0 B";
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)} GB`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)} MB`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)} KB`;
  return `${Math.round(v)} B`;
}

export function formatDurationMs(ms: number | null | undefined): string {
  const v = Number(ms ?? 0);
  if (!Number.isFinite(v) || v <= 0) return "—";
  const sec = Math.round(v / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m}m ${s}s` : `${m}m`;
}

export function shortSha(sha: string | null | undefined): string | null {
  if (!sha) return null;
  const clean = sha.trim();
  if (!clean || clean === "dev" || clean === "local") return null;
  return clean.slice(0, 7);
}

export function stageOrderIndex(stageId: string | null | undefined): number {
  if (!stageId) return 0;
  const idx = UPDATE_PIPELINE_STAGES.findIndex((s) => s.id === stageId);
  return idx >= 0 ? idx : 0;
}

export const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
] as const;
