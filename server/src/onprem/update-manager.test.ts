import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import { isReleaseNewer } from "../lib/onprem-release.js";
import { checkGhcrLatestRelease, parseOciImageRef } from "./ghcr-release-check.js";
import type { OnPremLicenseClient } from "./license-client.js";
import {
  DEFAULT_UPDATE_POLICY,
  OnPremUpdateManager,
  deriveUpdaterAuthToken,
  localDateTimeInZone,
  normalizeUpdatePolicy,
  shouldTriggerDailyForceUpdate,
} from "./update-manager.js";

// @ts-expect-error ESM script without .d.ts
import {
  containerNeedsStart,
  createPullProgressTracker,
  deriveUpdaterToken,
  isAuthorizedRequest,
  parseDockerSizeBytes,
  pruneOldBackupNames,
  recreateServiceOrder,
} from "../../scripts/onprem-updater.mjs";

function createFakeUpdateDb() {
  let stateRow: Record<string, unknown> | null = null;
  const history: Array<Record<string, unknown>> = [];
  let nextHistId = 1;

  const query = vi.fn(async (sql: string, params?: Record<string, unknown>) => {
    if (sql.includes("FROM onprem_update_state")) {
      return [stateRow ? [{ ...stateRow }] : [], []];
    }
    if (sql.includes("INSERT INTO onprem_update_state") || sql.includes("INSERT IGNORE INTO onprem_update_state")) {
      stateRow = {
        id: 1,
        policy_json: params?.policyJson ?? JSON.stringify(DEFAULT_UPDATE_POLICY),
        latest_version: params?.latestVersion ?? null,
        latest_sha: params?.latestSha ?? null,
        latest_published_at: params?.latestPublishedAt ?? null,
        latest_release_notes: params?.latestReleaseNotes ?? null,
        latest_release_notes_url: params?.latestReleaseNotesUrl ?? null,
        latest_mandatory: params?.latestMandatory ?? 0,
        phase: params?.phase ?? "idle",
        update_detected_at: params?.updateDetectedAt ?? null,
        countdown_ends_at: params?.countdownEndsAt ?? null,
        countdown_reason: params?.countdownReason ?? null,
        postponed_until: params?.postponedUntil ?? null,
        last_checked_at: params?.lastCheckedAt ?? null,
        last_auto_attempt_date: params?.lastAutoAttemptDate ?? null,
        active_job_json: params?.activeJobJson ?? null,
        active_history_id: params?.activeHistoryId ?? null,
      };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_update_history")) {
      const id = nextHistId++;
      history.unshift({
        id,
        trigger_type: params?.triggerType ?? "manual",
        actor_email: params?.actorEmail ?? null,
        from_version: params?.fromVersion ?? null,
        from_sha: params?.fromSha ?? null,
        to_version: params?.toVersion ?? null,
        to_sha: params?.toSha ?? null,
        status: params?.status ?? "running",
        backup_file: null,
        started_at: new Date(),
        finished_at: null,
        duration_ms: null,
        summary: params?.summary ?? null,
        logs_json: null,
      });
      return [{ insertId: id, affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_update_history SET")) {
      const row = history.find((h) => h.id === params?.id);
      if (row) {
        if (params && "status" in params) row.status = params.status;
        if (params && "backupFile" in params) row.backup_file = params.backupFile;
        if (params && "summary" in params) row.summary = params.summary;
        if (params && "finishedAt" in params) row.finished_at = params.finishedAt;
        if (params && "durationMs" in params) row.duration_ms = params.durationMs;
        if (params && "logsJson" in params) row.logs_json = params.logsJson;
      }
      return [{ affectedRows: row ? 1 : 0 }, []];
    }
    if (sql.includes("FROM onprem_update_history")) {
      return [history.slice(0, 20), []];
    }
    return [[], []];
  });

  return {
    pool: { query } as unknown as Pool,
    history,
    getState: () => stateRow,
  };
}

describe("Release version & SHA comparison (isReleaseNewer)", () => {
  it("detects newer build by 7+ char git SHA prefix even when version strings match", () => {
    expect(
      isReleaseNewer(
        { version: "2026.12.01", buildSha: "aaaa111222333", builtAt: null },
        { version: "2026.12.01", buildSha: "bbbb444555666", publishedAt: null, releaseNotes: null, releaseNotesUrl: null, mandatory: false },
      ),
    ).toBe(true);

    expect(
      isReleaseNewer(
        { version: "2026.12.01", buildSha: "aaaa111222333", builtAt: null },
        { version: "2026.12.01", buildSha: "aaaa111", publishedAt: null, releaseNotes: null, releaseNotesUrl: null, mandatory: false },
      ),
    ).toBe(false);
  });

  it("falls back to version string comparison when running SHA is dev or missing", () => {
    expect(
      isReleaseNewer(
        { version: "1.0.0", buildSha: "dev", builtAt: null },
        { version: "2026.12.03-abc1234", buildSha: "abc1234567890", publishedAt: null, releaseNotes: null, releaseNotesUrl: null, mandatory: false },
      ),
    ).toBe(true);
    expect(
      isReleaseNewer(
        { version: "2026.12.03", buildSha: null, builtAt: null },
        { version: "2026.12.03", buildSha: null, publishedAt: null, releaseNotes: null, releaseNotesUrl: null, mandatory: false },
      ),
    ).toBe(false);
  });
});

describe("Daily once-per-day force update policy & scheduler guard", () => {
  it("normalizes policy bounds safely", () => {
    const p = normalizeUpdatePolicy({
      checkIntervalMinutes: 1,
      dailyForceTime: "23:45",
      timezone: "Invalid/Zone",
      countdownMinutes: 99,
      allowAdminPostponeMinutes: 0,
    });
    expect(p.checkIntervalMinutes).toBe(5);
    expect(p.dailyForceTime).toBe("23:45");
    expect(p.timezone).toBe(DEFAULT_UPDATE_POLICY.timezone);
    expect(p.countdownMinutes).toBe(30);
    expect(p.allowAdminPostponeMinutes).toBe(15);
  });

  it("triggers once per day at/after dailyForceTime and never repeats on the same local date", () => {
    const policy = normalizeUpdatePolicy({
      autoForceDailyEnabled: true,
      dailyForceTime: "23:00",
      timezone: "Asia/Kolkata",
    });

    const baseArgs = {
      policy,
      updateAvailable: true,
      phase: "available" as const,
      lastAutoAttemptDate: null as string | null,
      postponedUntilMs: null as number | null,
      updaterReachable: true,
    };

    // 22:45 IST (17:15 UTC) — before dailyForceTime
    const beforeMs = new Date("2026-12-03T17:15:00Z").getTime();
    expect(localDateTimeInZone(beforeMs, "Asia/Kolkata").time).toBe("22:45");
    expect(shouldTriggerDailyForceUpdate({ ...baseArgs, nowMs: beforeMs }).trigger).toBe(false);

    // 23:05 IST (17:35 UTC) — at/after dailyForceTime -> SHOULD trigger
    const afterMs = new Date("2026-12-03T17:35:00Z").getTime();
    expect(localDateTimeInZone(afterMs, "Asia/Kolkata")).toEqual({ date: "2026-12-03", time: "23:05" });
    expect(shouldTriggerDailyForceUpdate({ ...baseArgs, nowMs: afterMs }).trigger).toBe(true);

    // Already attempted today (2026-12-03) -> MUST NOT trigger again today
    expect(
      shouldTriggerDailyForceUpdate({ ...baseArgs, nowMs: afterMs, lastAutoAttemptDate: "2026-12-03" }).trigger,
    ).toBe(false);

    // Next day at 23:05 IST -> triggers again if still pending
    const nextDayMs = new Date("2026-12-04T17:35:00Z").getTime();
    expect(
      shouldTriggerDailyForceUpdate({ ...baseArgs, nowMs: nextDayMs, lastAutoAttemptDate: "2026-12-03" }).trigger,
    ).toBe(true);

    // Postponed past `afterMs` -> waits until postponement expires
    expect(
      shouldTriggerDailyForceUpdate({
        ...baseArgs,
        nowMs: afterMs,
        postponedUntilMs: new Date("2026-12-03T18:00:00Z").getTime(),
      }).trigger,
    ).toBe(false);

    // Updater unreachable -> does not force a doomed countdown
    expect(shouldTriggerDailyForceUpdate({ ...baseArgs, nowMs: afterMs, updaterReachable: false }).trigger).toBe(false);
  });
});

describe("OnPremUpdateManager end-to-end orchestration", () => {
  it("checks JBT Online, triggers daily Save-Your-Work countdown, allows postpone, and executes atomic Docker update", async () => {
    const db = createFakeUpdateDb();
    let nowMs = new Date("2026-12-03T17:35:00Z").getTime(); // 23:05 IST

    const updaterCalls: Array<{ url: string; method: string; body?: unknown }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      updaterCalls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });

      if (url.endsWith("/api/license/v1/release")) {
        return new Response(
          JSON.stringify({
            ok: true,
            release: {
              version: "2026.12.03-fedcba9",
              buildSha: "fedcba9876543210",
              publishedAt: "2026-12-03T12:00:00Z",
              releaseNotes: "Automated On-Prem updates & IMS Command Center",
              releaseNotesUrl: "https://example.com/releases/2026.12.03",
              mandatory: false,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({ ok: true, dockerReachable: true, dockerVersion: "27.3.1", composeFilePresent: true, project: "jbt" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/apply")) {
        return new Response(
          JSON.stringify({
            ok: true,
            job: {
              id: "job_123",
              status: "running",
              stage: "backup",
              stageLabel: "MySQL Snapshot Backup",
              progressPct: 10,
              pullProgress: null,
              targetVersion: "2026.12.03-fedcba9",
              targetSha: "fedcba9876543210",
              backupFile: null,
              startedAt: new Date(nowMs).toISOString(),
              finishedAt: null,
              error: null,
              rolledBack: false,
              logs: [],
            },
          }),
          { status: 202, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/status")) {
        return new Response(
          JSON.stringify({
            ok: true,
            job: {
              id: "job_123",
              status: "running",
              stage: "pull",
              stageLabel: "Pull Latest Docker Images",
              progressPct: 45,
              pullProgress: { layersDone: 2, layersTotal: 4, bytes: 42_000_000 },
              targetVersion: "2026.12.03-fedcba9",
              targetSha: "fedcba9876543210",
              backupFile: "jbt-pre-update.sql.gz",
              startedAt: new Date(nowMs).toISOString(),
              finishedAt: null,
              error: null,
              rolledBack: false,
              logs: [{ at: new Date(nowMs).toISOString(), level: "info", message: "Pulling api & web" }],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const fakeLicenseClient = {
      ensureInstance: vi.fn(async () => ({
        licenseServerUrl: "https://jbt.justxsystems.com",
        hasLicenseKey: false,
      })),
      verifyForLogin: vi.fn(async () => ({ ok: true })),
      lastRegistryCredentials: null,
    } as unknown as OnPremLicenseClient;

    const mgr = new OnPremUpdateManager({
      db: db.pool,
      licenseClient: fakeLicenseClient,
      updaterToken: "test-updater-token",
      updaterUrl: "http://updater:4090",
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => nowMs,
      runningBuild: { version: "2026.12.01-1111111", buildSha: "1111111222222", builtAt: "2026-12-01T00:00:00Z" },
    });

    await mgr.ensureLoaded();

    // 1. Check detects the newer release & reachable updater
    const checked = await mgr.checkForUpdates();
    expect(checked.updateAvailable).toBe(true);
    expect(checked.phase).toBe("available");
    expect(checked.latest?.version).toBe("2026.12.03-fedcba9");
    expect(checked.updater.reachable).toBe(true);

    // 2. Tick at 23:05 IST starts the daily Save-Your-Work countdown automatically
    await mgr.tick();
    const duringCountdown = await mgr.getStatus();
    expect(duringCountdown.phase).toBe("countdown");
    expect(duringCountdown.countdownReason).toBe("daily_auto");
    expect(duringCountdown.countdownRemainingSec).toBeGreaterThan(200);

    // 3. Admin postpones the countdown by 60 minutes -> returns to `available`
    const postponed = await mgr.postponeCountdown({ minutes: 60, actorEmail: "admin@corp.com" });
    expect(postponed.phase).toBe("available");
    expect(postponed.postponedUntil).toBeTruthy();

    // 4. Admin starts a manual 2-minute countdown
    const manual = await mgr.triggerUpdate({
      mode: "countdown",
      countdownMinutes: 2,
      actorEmail: "admin@corp.com",
      triggerType: "admin_scheduled",
    });
    expect(manual.phase).toBe("countdown");
    expect(manual.countdownReason).toBe("admin_scheduled");

    // 5. Advance clock past the 2-minute countdown -> tick() dispatches POST /apply to updater
    nowMs += 3 * 60_000;
    await mgr.tick();
    expect(updaterCalls.some((c) => c.url.endsWith("/apply") && c.method === "POST")).toBe(true);
    expect((await mgr.getStatus()).phase).toBe("updating");
    expect(db.history).toHaveLength(1);
    expect(db.history[0]?.status).toBe("running");

    // 6. Subsequent tick polls updater /status and surfaces live job progress
    await mgr.tick();
    const live = await mgr.getStatus();
    expect(live.activeJob?.stage).toBe("pull");
    expect(live.activeJob?.progressPct).toBe(45);
  });

  it("allows cancelling an active countdown back to available", async () => {
    const db = createFakeUpdateDb();
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({ ok: true, dockerReachable: true, dockerVersion: "27.3.1", composeFilePresent: true, project: "jbt" }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          release: { version: "2026.12.05", buildSha: "9999999", publishedAt: null, releaseNotes: null, releaseNotesUrl: null, mandatory: false },
        }),
        { status: 200 },
      );
    });
    const fakeLicenseClient = {
      ensureInstance: vi.fn(async () => ({
        licenseServerUrl: "https://jbt.justxsystems.com",
        hasLicenseKey: false,
      })),
      verifyForLogin: vi.fn(async () => ({ ok: true })),
      lastRegistryCredentials: null,
    } as unknown as OnPremLicenseClient;

    const mgr = new OnPremUpdateManager({
      db: db.pool,
      licenseClient: fakeLicenseClient,
      updaterToken: "test-updater-token",
      updaterUrl: "http://updater:4090",
      fetchImpl: fetchMock as unknown as typeof fetch,
      runningBuild: { version: "2026.12.01", buildSha: "1111111", builtAt: null },
    });
    await mgr.checkForUpdates();
    await mgr.triggerUpdate({ mode: "countdown", countdownMinutes: 5, actorEmail: "it@corp.com", triggerType: "admin_scheduled" });
    expect((await mgr.getStatus()).phase).toBe("countdown");

    const cancelled = await mgr.cancelCountdown();
    expect(cancelled.phase).toBe("available");
  });
});

describe("onprem-updater.mjs pure security & progress helpers", () => {
  it("derives identical HMAC token between API server and updater sidecar", () => {
    const env = { ONPREM_ENCRYPTION_KEY: "super-secret-onprem-encryption-key" };
    expect(deriveUpdaterToken(env)).toBe(deriveUpdaterAuthToken(env));
    expect(deriveUpdaterToken({ ONPREM_UPDATER_TOKEN: "explicit-token", ...env })).toBe("explicit-token");
  });

  it("validates Bearer tokens in constant time", () => {
    expect(isAuthorizedRequest("Bearer secret123", "secret123")).toBe(true);
    expect(isAuthorizedRequest("Bearer wrong", "secret123")).toBe(false);
    expect(isAuthorizedRequest("", "secret123")).toBe(false);
    expect(isAuthorizedRequest("Bearer secret123", "")).toBe(false);
  });

  it("parses Docker pull sizes, tracks multi-layer progress, and prunes old backups", () => {
    expect(parseDockerSizeBytes("10MB")).toBe(10_000_000);
    expect(parseDockerSizeBytes("500kB")).toBe(500_000);

    const tracker = createPullProgressTracker();
    expect(tracker.push("api Pulling")).toEqual({ kind: "log", line: "api Pulling" });
    const p1 = tracker.push("a1b2c3d4e5f6 Downloading 50MB");
    expect(p1).toEqual({ kind: "progress", layersDone: 0, layersTotal: 1, bytes: 50_000_000 });
    const p2 = tracker.push("f6e5d4c3b2a1 Pull complete");
    expect(p2).toEqual({ kind: "progress", layersDone: 1, layersTotal: 2, bytes: 50_000_000 });

    const files = [
      "jbt-pre-update-2026-01-01.sql.gz",
      "jbt-pre-update-2026-01-02.sql.gz",
      "jbt-pre-update-2026-01-03.sql.gz",
      "jbt-pre-update-2026-01-04.sql.gz",
      "unrelated.txt",
    ];
    expect(pruneOldBackupNames(files, 2)).toEqual([
      "jbt-pre-update-2026-01-02.sql.gz",
      "jbt-pre-update-2026-01-01.sql.gz",
    ]);
  });

  it("detects Created/Exited containers that need a careful start heal after compose --no-deps", () => {
    expect(containerNeedsStart("created")).toBe(true);
    expect(containerNeedsStart("Created")).toBe(true);
    expect(containerNeedsStart("exited (1)")).toBe(true);
    expect(containerNeedsStart("dead")).toBe(true);
    expect(containerNeedsStart("paused")).toBe(true);
    expect(containerNeedsStart("")).toBe(true);
    expect(containerNeedsStart("running")).toBe(false);
    expect(containerNeedsStart("Up 3 seconds (healthy)")).toBe(false);
    expect(containerNeedsStart("Up 10 seconds (health: starting)")).toBe(false);
    expect(containerNeedsStart("restarting")).toBe(false);
    expect(recreateServiceOrder()).toEqual(["api", "web"]);
  });
});

describe("Direct GHCR / OCI Registry update check (works even when Docker Agent is offline)", () => {
  it("parses OCI image references accurately", () => {
    expect(parseOciImageRef("ghcr.io/justxsystems/justx-onprem-api:latest")).toEqual({
      registry: "ghcr.io",
      repository: "justxsystems/justx-onprem-api",
      tag: "latest",
      raw: "ghcr.io/justxsystems/justx-onprem-api:latest",
    });
    expect(parseOciImageRef("ghcr.io/justxsystems/justx-onprem-api:2026.12.03")).toEqual({
      registry: "ghcr.io",
      repository: "justxsystems/justx-onprem-api",
      tag: "2026.12.03",
      raw: "ghcr.io/justxsystems/justx-onprem-api:2026.12.03",
    });
  });

  it("extracts baked JBT_IMAGE_VERSION & JBT_IMAGE_SHA from GHCR multi-arch manifest + config blob", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("https://ghcr.io/token")) {
        return new Response(JSON.stringify({ token: "anon-ghcr-token" }), { status: 200 });
      }
      if (url.endsWith("/manifests/latest")) {
        return new Response(
          JSON.stringify({
            manifests: [
              { digest: "sha256:amd64manifest", platform: { os: "linux", architecture: "amd64" } },
              { digest: "sha256:arm64manifest", platform: { os: "linux", architecture: "arm64" } },
            ],
          }),
          { status: 200, headers: { "docker-content-digest": "sha256:indexdigest1234567890" } },
        );
      }
      if (url.endsWith("/manifests/sha256%3Aamd64manifest") || url.endsWith("/manifests/sha256%3Aarm64manifest")) {
        return new Response(JSON.stringify({ config: { digest: "sha256:cfgblob123" } }), { status: 200 });
      }
      if (url.endsWith("/blobs/sha256%3Acfgblob123")) {
        return new Response(
          JSON.stringify({
            created: "2026-12-03T11:30:00Z",
            config: {
              Env: [
                "NODE_ENV=production",
                "JBT_IMAGE_VERSION=2026.12.03-073c093",
                "JBT_IMAGE_SHA=073c093abcdef1234567890",
                "JBT_IMAGE_BUILT_AT=2026-12-03T11:30:00Z",
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const res = await checkGhcrLatestRelease({
      imageRef: "ghcr.io/justxsystems/justx-onprem-api:latest",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.release.version).toBe("2026.12.03-073c093");
      expect(res.release.buildSha).toBe("073c093abcdef1234567890");
    }
  });

  it("falls back to GHCR in OnPremUpdateManager.checkForUpdates() even when JBT Online has no release and Docker Agent is offline", async () => {
    const db = createFakeUpdateDb();
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      // Updater sidecar is offline
      if (url.includes(":4090/health")) {
        throw Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } });
      }
      // JBT Online has no release announced yet
      if (url.endsWith("/api/license/v1/release")) {
        return new Response(JSON.stringify({ ok: true, release: null }), { status: 200 });
      }
      // GHCR responds with a newer build!
      if (url.startsWith("https://ghcr.io/token")) {
        return new Response(JSON.stringify({ token: "tok" }), { status: 200 });
      }
      if (url.endsWith("/manifests/latest")) {
        return new Response(JSON.stringify({ config: { digest: "sha256:cfg999" } }), {
          status: 200,
          headers: { "docker-content-digest": "sha256:9999999999999999" },
        });
      }
      if (url.endsWith("/blobs/sha256%3Acfg999")) {
        return new Response(
          JSON.stringify({
            config: { Env: ["JBT_IMAGE_VERSION=2026.12.04-deadbee", "JBT_IMAGE_SHA=deadbeef1234567890"] },
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const fakeLicenseClient = {
      ensureInstance: vi.fn(async () => ({ licenseServerUrl: "https://justxsystems.com", hasLicenseKey: false })),
      verifyForLogin: vi.fn(async () => ({ ok: true })),
      lastRegistryCredentials: null,
    } as unknown as OnPremLicenseClient;

    const mgr = new OnPremUpdateManager({
      db: db.pool,
      licenseClient: fakeLicenseClient,
      updaterToken: "tok",
      updaterUrl: "http://updater:4090",
      fetchImpl: fetchMock as unknown as typeof fetch,
      runningBuild: { version: "2026.12.01-1111111", buildSha: "1111111222222", builtAt: null },
    });

    const status = await mgr.checkForUpdates();
    expect(status.updater.reachable).toBe(false);
    expect(status.updater.error).toContain("ENOTFOUND");
    expect(status.updateAvailable).toBe(true);
    expect(status.lastCheckSource).toBe("ghcr");
    expect(status.latest?.version).toBe("2026.12.04-deadbee");
    expect(status.phase).toBe("available");
  });

  it("restarts and reconnects the updater agent via POST /restart when reachable, or reports host action when stopped", async () => {
    const db = createFakeUpdateDb();
    let restartCalled = false;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/restart") && init?.method === "POST") {
        restartCalled = true;
        return new Response(JSON.stringify({ ok: true, restarting: true }), { status: 202 });
      }
      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({ ok: true, dockerReachable: true, dockerVersion: "29.9.2", composeFilePresent: true, project: "jbt" }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const fakeLicenseClient = {
      ensureInstance: vi.fn(async () => ({ licenseServerUrl: "https://justxsystems.com", hasLicenseKey: false })),
      verifyForLogin: vi.fn(async () => ({ ok: true })),
      lastRegistryCredentials: null,
    } as unknown as OnPremLicenseClient;

    const mgr = new OnPremUpdateManager({
      db: db.pool,
      licenseClient: fakeLicenseClient,
      updaterToken: "tok",
      updaterUrl: "http://updater:4090",
      fetchImpl: fetchMock as unknown as typeof fetch,
      runningBuild: { version: "2026.12.03", buildSha: "1111111", builtAt: null },
    });

    const res = await mgr.reconnectOrRestartUpdater({ requestRestart: true });
    expect(restartCalled).toBe(true);
    expect(res.restarted).toBe(true);
    expect(res.reachable).toBe(true);
    expect(res.hostActionRequired).toBe(false);
  });
});
