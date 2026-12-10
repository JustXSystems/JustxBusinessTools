#!/usr/bin/env node
/**
 * Justxsystems On-Premise Docker Update Agent (Isolated Internal Sidecar)
 *
 * Runs inside the `updater` container on the private Docker Compose network ONLY
 * (zero host ports exposed). Authenticated via HMAC/Bearer token derived from
 * ONPREM_UPDATER_TOKEN or ONPREM_ENCRYPTION_KEY.
 *
 * Executes ONLY the fixed, safe upgrade pipeline for the `api` and `web` services:
 *   1. Pre-upgrade MySQL gzipped backup (verified non-empty, rotates old backups)
 *   2. Snapshot current `api` and `web` image IDs for automatic rollback
 *   3. Optional read-only GHCR login (for private images) + `docker compose pull api web`
 *   4. Rolling recreate: API first, wait healthy, then Web (avoids Compose --no-deps
 *      leaving `web` in Created when it depends_on api service_healthy)
 *   5. Health verification (`API_HEALTH_URL` + `WEB_HEALTH_URL`) with careful auto-heal
 *      if a container is Created/Exited but not running
 *   6. Automatic rollback to prior image IDs if health verification fails
 *
 * Zero external dependencies — pure Node.js 22 built-ins.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";

export const UPDATER_STAGES = [
  { id: "backup", label: "Database Snapshot Backup", pct: 15 },
  { id: "snapshot", label: "Record Rollback Checkpoint", pct: 25 },
  { id: "pull", label: "Pull Latest Container Images", pct: 65 },
  { id: "recreate", label: "Restart API & Web Containers", pct: 82 },
  { id: "health", label: "Verify Health & Migrations", pct: 95 },
  { id: "complete", label: "Finalize Update", pct: 100 },
];

export function deriveUpdaterToken(env = process.env) {
  const explicit = String(env.ONPREM_UPDATER_TOKEN || "").trim();
  if (explicit) return explicit;
  const encKey = String(env.ONPREM_ENCRYPTION_KEY || "").trim();
  if (!encKey) return "";
  return crypto.createHash("sha256").update(`justx-onprem-updater:${encKey}`, "utf8").digest("hex");
}

export function isAuthorizedRequest(authHeader, expectedToken) {
  if (!expectedToken) return false;
  const raw = String(authHeader || "");
  if (!raw.startsWith("Bearer ")) return false;
  const provided = raw.slice(7).trim();
  const a = Buffer.from(expectedToken, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function parseDockerSizeBytes(text) {
  const m = /^([\d.]+)\s*(B|kB|KB|MB|GB)$/i.exec(String(text || "").trim());
  if (!m) return 0;
  const unit = m[2].toUpperCase();
  const mult = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9 }[unit] || 1;
  return Math.round(Number(m[1]) * mult);
}

export function pruneOldBackupNames(fileNames, keep = 10) {
  const backups = fileNames
    .filter((f) => f.endsWith(".sql.gz"))
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); // newest stamp first
  return backups.slice(Math.max(1, keep));
}

/**
 * Compose `--no-deps` + `depends_on: condition: service_healthy` can recreate a dependent
 * service (web) and leave it in Created / Exited without ever starting it. Detect that.
 */
export function containerNeedsStart(statusText) {
  const s = String(statusText || "").trim().toLowerCase();
  if (!s) return true;
  if (/\bup\b/.test(s) || /\brunning\b/.test(s) || /\brestarting\b/.test(s)) return false;
  return /\bcreated\b/.test(s) || /\bexited\b/.test(s) || /\bdead\b/.test(s) || /\bpaused\b/.test(s);
}

/** Safe recreate order: never bring web up before api has a chance to become healthy. */
export function recreateServiceOrder() {
  return ["api", "web"];
}

export function createPullProgressTracker() {
  const layers = new Map();
  return {
    push(rawLine) {
      const line = String(rawLine).replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim();
      if (!line) return null;
      const m =
        /^([0-9a-f]{12})\s+(Pulling fs layer|Waiting|Downloading|Download complete|Verifying Checksum|Extracting|Pull complete|Already exists)(?:\s+([\d.]+\s?[kKMG]?B))?$/i.exec(
          line,
        );
      if (m) {
        const [, id, status, size] = m;
        const prev = layers.get(id);
        if (!prev || (prev.status !== "Pull complete" && prev.status !== "Already exists")) {
          layers.set(id, {
            status,
            bytes: size ? Math.max(prev?.bytes ?? 0, parseDockerSizeBytes(size)) : (prev?.bytes ?? 0),
          });
        }
        let done = 0;
        let bytes = 0;
        for (const l of layers.values()) {
          if (l.status === "Pull complete" || l.status === "Already exists") done += 1;
          bytes += l.bytes;
        }
        return { kind: "progress", layersDone: done, layersTotal: layers.size, bytes };
      }
      if (/^Image\s+\S+/i.test(line) || /Pulling|Pulled|Digest:|Status:|error|denied/i.test(line)) {
        return { kind: "log", line };
      }
      return null;
    },
  };
}

function execCmd(bin, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.env || {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let bufOut = "";
    let bufErr = "";

    const flushLines = (chunk, isErr) => {
      const str = chunk.toString("utf8");
      if (isErr) {
        stderr += str;
        bufErr += str;
      } else {
        stdout += str;
        bufOut += str;
      }
      if (opts.onLine) {
        const buf = isErr ? bufErr : bufOut;
        const parts = buf.split(/\r?\n/);
        const rem = parts.pop() ?? "";
        if (isErr) bufErr = rem;
        else bufOut = rem;
        for (const p of parts) {
          if (p.trim()) opts.onLine(p, isErr ? "stderr" : "stdout");
        }
      }
    };

    child.stdout.on("data", (c) => flushLines(c, false));
    child.stderr.on("data", (c) => flushLines(c, true));

    if (opts.input !== undefined) {
      child.stdin.write(opts.input);
    }
    child.stdin.end();

    child.on("error", (err) => {
      resolve({ code: -1, stdout, stderr: `${stderr}\n${err.message}`.trim() });
    });
    child.on("close", (code) => {
      if (opts.onLine) {
        if (bufOut.trim()) opts.onLine(bufOut, "stdout");
        if (bufErr.trim()) opts.onLine(bufErr, "stderr");
      }
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

async function detectComposeProject(explicitProject) {
  if (explicitProject) return explicitProject;
  const hostId = os.hostname();
  const res = await execCmd("docker", [
    "inspect",
    "--format",
    "{{index .Config.Labels \"com.docker.compose.project\"}}",
    hostId,
  ]);
  const detected = res.stdout.trim();
  if (res.code === 0 && detected && detected !== "<no value>") {
    return detected;
  }
  // Fallback: inspect any container labelled with service=api
  const ps = await execCmd("docker", [
    "ps",
    "--filter",
    "label=com.docker.compose.service=api",
    "--format",
    "{{.Label \"com.docker.compose.project\"}}",
  ]);
  const first = ps.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean);
  return first || "onprem";
}

async function inspectServiceImage(project, service) {
  const idRes = await execCmd("docker", [
    "ps",
    "-q",
    "--filter",
    `label=com.docker.compose.project=${project}`,
    "--filter",
    `label=com.docker.compose.service=${service}`,
  ]);
  const cid = idRes.stdout.trim().split(/\r?\n/)[0];
  if (!cid) return null;
  const infoRes = await execCmd("docker", ["inspect", "--format", "{{.Image}}|{{.Config.Image}}", cid]);
  if (infoRes.code !== 0) return null;
  const [imageId, imageRef] = infoRes.stdout.trim().split("|");
  return imageId ? { containerId: cid, imageId, imageRef: imageRef || "" } : null;
}

/** Includes stopped containers so we can detect Created/Exited after a bad compose up. */
async function inspectServiceStatus(project, service) {
  const idRes = await execCmd("docker", [
    "ps",
    "-aq",
    "--filter",
    `label=com.docker.compose.project=${project}`,
    "--filter",
    `label=com.docker.compose.service=${service}`,
  ]);
  const cid = idRes.stdout.trim().split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  if (!cid) return { containerId: null, status: "", running: false, needsStart: true };
  const infoRes = await execCmd("docker", [
    "inspect",
    "--format",
    "{{.State.Status}}|{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}",
    cid,
  ]);
  if (infoRes.code !== 0) return { containerId: cid, status: "", running: false, needsStart: true };
  const [stateStatus, runningFlag, health] = infoRes.stdout.trim().split("|");
  const status = [stateStatus, health].filter(Boolean).join(" ");
  const running = String(runningFlag).toLowerCase() === "true";
  return {
    containerId: cid,
    status,
    running,
    needsStart: !running || containerNeedsStart(stateStatus),
  };
}

/**
 * Careful heal: only `compose start` / `up -d --no-deps` when the container exists but is not running.
 * Never force-recreates healthy running containers.
 */
async function ensureServiceRunning(composeArgs, project, service, onLog, opts = {}) {
  const status = await inspectServiceStatus(project, service);
  if (status.running && !status.needsStart) {
    return { healed: false, ...status };
  }
  const maxAttempts = Math.max(1, Number(opts.maxAttempts || 2));
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    onLog(
      `Auto-heal: ${service} is ${status.status || "missing"} — starting (attempt ${attempt}/${maxAttempts})…`,
      "warn",
    );
    // Prefer `start` for Created/Exited containers (no recreate). Fall back to up --no-deps.
    let res = await execCmd("docker", [...composeArgs, "start", service]);
    if (res.code !== 0) {
      res = await execCmd("docker", [...composeArgs, "up", "-d", "--no-deps", "--no-recreate", service]);
    }
    if (res.code !== 0) {
      res = await execCmd("docker", [...composeArgs, "up", "-d", "--no-deps", service]);
    }
    if (res.code !== 0) {
      onLog(`Auto-heal start for ${service} failed: ${(res.stderr || res.stdout).slice(0, 200)}`, "warn");
    }
    await new Promise((r) => setTimeout(r, opts.pauseMs ?? 1500));
    const again = await inspectServiceStatus(project, service);
    if (again.running) {
      onLog(`Auto-heal: ${service} is running again`, "ok");
      return { healed: true, ...again };
    }
    Object.assign(status, again);
  }
  return { healed: false, ...status };
}

async function recreateApiThenWeb(composeArgs, project, apiHealthUrl, onLog, { noPull = false } = {}) {
  const pullFlag = noPull ? ["--no-pull"] : [];
  onLog("Recreating API container first (MySQL stays online)…");
  const apiUp = await execCmd(
    "docker",
    [...composeArgs, "up", "-d", "--no-deps", "--remove-orphans", ...pullFlag, "api"],
    { onLine: (line) => onLog(line, "info") },
  );
  if (apiUp.code !== 0) {
    throw new Error(`docker compose up api failed (exit ${apiUp.code}): ${apiUp.stderr.slice(0, 300)}`);
  }

  // Wait until API reports healthy over HTTP before touching web — Compose --no-deps will not.
  onLog("Waiting for API to become healthy before starting Web…");
  const apiReadyDeadline = Date.now() + 120_000;
  let apiReady = false;
  while (Date.now() < apiReadyDeadline) {
    const st = await inspectServiceStatus(project, "api");
    if (st.needsStart) {
      await ensureServiceRunning(composeArgs, project, "api", onLog, { maxAttempts: 1 });
    }
    try {
      const res = await fetch(apiHealthUrl, { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data?.ok === true) {
          apiReady = true;
          break;
        }
      }
    } catch {
      /* still booting / migrating */
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  if (!apiReady) {
    throw new Error("API did not become healthy after recreate; leaving Web untouched for safer rollback.");
  }
  onLog("API is healthy — recreating Web container…", "ok");

  const webUp = await execCmd(
    "docker",
    [...composeArgs, "up", "-d", "--no-deps", "--remove-orphans", ...pullFlag, "web"],
    { onLine: (line) => onLog(line, "info") },
  );
  if (webUp.code !== 0) {
    // Some Compose builds still exit non-zero after creating web when depends_on health is skipped.
    // Heal carefully instead of failing immediately.
    onLog(`docker compose up web exited ${webUp.code}; attempting auto-heal…`, "warn");
  }
  const web = await ensureServiceRunning(composeArgs, project, "web", onLog, { maxAttempts: 3 });
  if (!web.running) {
    throw new Error(
      `Web container failed to start after recreate (status=${web.status || "unknown"}): ${(webUp.stderr || "").slice(0, 200)}`,
    );
  }
}

async function runMySqlBackup({ composeArgs, backupDir, dbName, dbUser, dbPassword, maxBackups, onLog }) {
  await fsp.mkdir(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const fileName = `${dbName}-${stamp}.sql.gz`;
  const filePath = path.join(backupDir, fileName);

  onLog(`Backing up MySQL database "${dbName}" -> ${fileName}`);
  await new Promise((resolve, reject) => {
    const dumpArgs = [
      ...composeArgs,
      "exec",
      "-T",
      "-e",
      `MYSQL_PWD=${dbPassword}`,
      "mysql",
      "mysqldump",
      `-u${dbUser}`,
      "--single-transaction",
      "--routines",
      "--triggers",
      dbName,
    ];
    const child = spawn("docker", dumpArgs, { stdio: ["ignore", "pipe", "pipe"] });
    const gzip = createGzip({ level: 6 });
    const out = fs.createWriteStream(filePath);
    let errText = "";
    child.stderr.on("data", (d) => {
      errText += d.toString("utf8");
    });
    child.stdout.pipe(gzip).pipe(out);

    let exitCode = null;
    let streamDone = false;
    const maybeFinish = () => {
      if (exitCode === null || !streamDone) return;
      if (exitCode !== 0) {
        reject(new Error(`mysqldump exited with code ${exitCode}: ${errText.trim().slice(0, 300)}`));
      } else {
        resolve();
      }
    };
    child.on("error", reject);
    out.on("error", reject);
    gzip.on("error", reject);
    child.on("close", (code) => {
      exitCode = code ?? -1;
      maybeFinish();
    });
    out.on("finish", () => {
      streamDone = true;
      maybeFinish();
    });
  });

  const stat = await fsp.stat(filePath).catch(() => null);
  if (!stat || stat.size < 64) {
    await fsp.unlink(filePath).catch(() => undefined);
    throw new Error("Pre-upgrade MySQL backup file was empty; aborting upgrade safely.");
  }

  // Rotate older backups so disk doesn't fill up over months of daily updates
  const existing = await fsp.readdir(backupDir).catch(() => []);
  const toDelete = pruneOldBackupNames(existing, maxBackups);
  for (const old of toDelete) {
    await fsp.unlink(path.join(backupDir, old)).catch(() => undefined);
  }
  onLog(`Backup verified (${Math.round(stat.size / 1024)} KB)`);
  return { fileName, filePath, sizeBytes: stat.size };
}

async function waitForHealth(apiHealthUrl, webHealthUrl, timeoutMs, onLog, heal) {
  const deadline = Date.now() + timeoutMs;
  let apiOk = false;
  let webOk = false;
  let lastApiVersion = null;
  let lastApiSha = null;
  let lastHealAt = 0;

  while (Date.now() < deadline) {
    if (!apiOk) {
      try {
        const res = await fetch(apiHealthUrl, { signal: AbortSignal.timeout(4000) });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data?.ok === true) {
            apiOk = true;
            lastApiVersion = data?.appVersion || null;
            lastApiSha = data?.buildSha || null;
            onLog(`API health check passed${lastApiVersion ? ` (v${lastApiVersion})` : ""}`);
          }
        }
      } catch {
        /* still booting */
      }
    }
    if (apiOk && !webOk) {
      try {
        const res = await fetch(webHealthUrl, { signal: AbortSignal.timeout(4000) });
        if (res.status < 500) {
          webOk = true;
          onLog("Web frontend health check passed");
        }
      } catch {
        /* still booting — often means web container was Created but never started */
      }
    }
    if (apiOk && webOk) {
      return { ok: true, apiVersion: lastApiVersion, apiSha: lastApiSha };
    }
    // Careful auto-heal at most every 12s while waiting (Created/Exited containers only).
    if (typeof heal === "function" && Date.now() - lastHealAt > 12_000) {
      lastHealAt = Date.now();
      try {
        await heal({ apiOk, webOk });
      } catch {
        /* heal is best-effort; health loop continues */
      }
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  return { ok: false, apiOk, webOk };
}

export function createUpdaterServer(opts = {}) {
  const env = opts.env || process.env;
  const token = opts.token ?? deriveUpdaterToken(env);
  const composeFile = env.COMPOSE_FILE || "/workspace/docker-compose.yml";
  const envFile = env.ENV_FILE || "/workspace/.env";
  const backupDir = env.BACKUP_DIR || "/workspace/backups";
  const dbName = env.DB_NAME || "justx_onprem";
  const dbUser = env.DB_USER || "justx_erp";
  const dbPassword = env.DB_PASSWORD || "";
  const apiHealthUrl = env.API_HEALTH_URL || "http://api:4000/api/health";
  const webHealthUrl = env.WEB_HEALTH_URL || "http://web:3000/login";
  const healthTimeoutMs = Math.max(15_000, Number(env.UPDATER_HEALTH_TIMEOUT_MS || 120_000));
  const maxBackups = Math.max(3, Number(env.UPDATER_MAX_BACKUPS || 10));
  const explicitProject = String(env.COMPOSE_PROJECT_NAME || "").trim() || null;

  let currentJob = {
    id: null,
    status: "idle", // idle | running | succeeded | failed | rolled_back
    stage: null,
    stageLabel: null,
    progressPct: 0,
    pullProgress: null,
    targetVersion: null,
    targetSha: null,
    backupFile: null,
    startedAt: null,
    finishedAt: null,
    error: null,
    rolledBack: false,
    logs: [],
  };

  const pushLog = (message, level = "info") => {
    const entry = { at: new Date().toISOString(), level, message: String(message).slice(0, 400) };
    currentJob.logs = [...currentJob.logs.slice(-119), entry];
    console.log(`[onprem-updater] [${level}] ${entry.message}`);
  };

  const setStage = (stageId, pctOverride) => {
    const def = UPDATER_STAGES.find((s) => s.id === stageId);
    currentJob.stage = stageId;
    currentJob.stageLabel = def?.label || stageId;
    currentJob.progressPct = pctOverride ?? def?.pct ?? currentJob.progressPct;
  };

  async function runUpgradeJob(payload) {
    const jobId = `upd-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
    currentJob = {
      id: jobId,
      status: "running",
      stage: "backup",
      stageLabel: "Database Snapshot Backup",
      progressPct: 5,
      pullProgress: null,
      targetVersion: payload.targetVersion || null,
      targetSha: payload.targetSha || null,
      backupFile: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      rolledBack: false,
      logs: [],
    };

    const project = await detectComposeProject(explicitProject);
    const composeArgs = ["compose", "-p", project, "-f", composeFile, "--env-file", envFile];
    pushLog(`Starting automated Docker update (project=${project}, target=${payload.targetVersion || "latest"})`);

    let prevApi = null;
    let prevWeb = null;
    let loggedInRegistry = null;

    try {
      // 1. Pre-upgrade backup
      if (payload.autoBackup !== false && dbPassword) {
        setStage("backup", 10);
        const backup = await runMySqlBackup({
          composeArgs,
          backupDir,
          dbName,
          dbUser,
          dbPassword,
          maxBackups,
          onLog: (m) => pushLog(m, "info"),
        });
        currentJob.backupFile = backup.fileName;
        setStage("backup", 18);
      } else {
        pushLog("Skipping pre-upgrade MySQL dump (disabled or DB_PASSWORD unavailable)", "warn");
      }

      // 2. Snapshot current image IDs for automatic rollback
      setStage("snapshot", 24);
      prevApi = await inspectServiceImage(project, "api");
      prevWeb = await inspectServiceImage(project, "web");
      pushLog(
        `Rollback checkpoint saved (api=${prevApi?.imageId?.slice(7, 19) || "none"}, web=${prevWeb?.imageId?.slice(7, 19) || "none"})`,
      );

      // 3. Optional registry login + docker compose pull api web
      setStage("pull", 30);
      const reg = payload.registry;
      if (reg && reg.server && reg.username && reg.token) {
        const loginRes = await execCmd("docker", ["login", reg.server, "-u", reg.username, "--password-stdin"], {
          input: reg.token,
        });
        if (loginRes.code !== 0) {
          throw new Error(`Registry login to ${reg.server} failed: ${loginRes.stderr.slice(0, 200)}`);
        }
        loggedInRegistry = reg.server;
        pushLog(`Authenticated to container registry ${reg.server}`, "ok");
      }

      const tracker = createPullProgressTracker();
      pushLog("Pulling latest API and Web container images…");
      const pullRes = await execCmd("docker", [...composeArgs, "pull", "api", "web"], {
        onLine: (line) => {
          const ev = tracker.push(line);
          if (!ev) return;
          if (ev.kind === "progress") {
            currentJob.pullProgress = ev;
            if (ev.layersTotal > 0) {
              const frac = ev.layersDone / ev.layersTotal;
              currentJob.progressPct = Math.min(68, Math.round(30 + frac * 38));
            }
          } else if (ev.kind === "log") {
            pushLog(ev.line, "info");
          }
        },
      });
      if (pullRes.code !== 0) {
        throw new Error(`docker compose pull failed (exit ${pullRes.code}): ${pullRes.stderr.slice(0, 300)}`);
      }
      setStage("pull", 70);
      pushLog("Latest images downloaded successfully", "ok");

      // 4. Recreate API first, then Web (mysql + updater stay online).
      // Combined `up --no-deps api web` can leave web Created when depends_on requires api healthy.
      setStage("recreate", 76);
      pushLog("Recreating API then Web containers (MySQL stays online)…");
      await recreateApiThenWeb(composeArgs, project, apiHealthUrl, (m, level) => pushLog(m, level || "info"));
      setStage("recreate", 84);

      // 5. Health verification + careful auto-heal if a service is Created/Exited
      setStage("health", 88);
      pushLog("Waiting for API DB migrations & Web readiness…");
      const health = await waitForHealth(
        apiHealthUrl,
        webHealthUrl,
        healthTimeoutMs,
        (m) => pushLog(m, "ok"),
        async ({ apiOk, webOk }) => {
          if (!apiOk) {
            await ensureServiceRunning(composeArgs, project, "api", (m, level) => pushLog(m, level || "warn"), {
              maxAttempts: 1,
            });
          }
          if (apiOk && !webOk) {
            await ensureServiceRunning(composeArgs, project, "web", (m, level) => pushLog(m, level || "warn"), {
              maxAttempts: 1,
            });
          }
        },
      );
      if (!health.ok) {
        const apiSt = await inspectServiceStatus(project, "api");
        const webSt = await inspectServiceStatus(project, "web");
        throw new Error(
          `Post-update health check timed out (apiOk=${health.apiOk}, webOk=${health.webOk}; api=${apiSt.status || "?"}, web=${webSt.status || "?"})`,
        );
      }

      // 6. Complete
      setStage("complete", 100);
      currentJob.status = "succeeded";
      currentJob.finishedAt = new Date().toISOString();
      pushLog("On-Premise update completed and verified cleanly!", "ok");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      currentJob.error = msg;
      pushLog(`Update failed: ${msg}`, "error");

      // Attempt automatic rollback if we had already started recreating containers
      if ((currentJob.stage === "recreate" || currentJob.stage === "health") && (prevApi || prevWeb)) {
        pushLog("Initiating automatic rollback to previous verified container images…", "warn");
        try {
          if (prevApi?.imageId && prevApi?.imageRef) {
            await execCmd("docker", ["tag", prevApi.imageId, prevApi.imageRef]);
          }
          if (prevWeb?.imageId && prevWeb?.imageRef) {
            await execCmd("docker", ["tag", prevWeb.imageId, prevWeb.imageRef]);
          }
          await recreateApiThenWeb(composeArgs, project, apiHealthUrl, (m, level) => pushLog(m, level || "warn"), {
            noPull: true,
          });
          currentJob.rolledBack = true;
          currentJob.status = "rolled_back";
          pushLog("Automatic rollback succeeded — previous version restored.", "warn");
        } catch (rbErr) {
          currentJob.status = "failed";
          pushLog(`Rollback error: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`, "error");
        }
      } else {
        currentJob.status = "failed";
      }
      currentJob.finishedAt = new Date().toISOString();
    } finally {
      if (loggedInRegistry) {
        await execCmd("docker", ["logout", loggedInRegistry]).catch(() => undefined);
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    const sendJson = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };

    const url = new URL(req.url || "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/ping") {
      return sendJson(200, { ok: true });
    }

    if (!isAuthorizedRequest(req.headers.authorization, token)) {
      return sendJson(401, { error: "Unauthorized" });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      const dockerRes = await execCmd("docker", ["version", "--format", "{{.Server.Version}}"]);
      const project = dockerRes.code === 0 ? await detectComposeProject(explicitProject) : null;
      const composeExists = fs.existsSync(composeFile);
      return sendJson(200, {
        ok: dockerRes.code === 0 && composeExists,
        dockerReachable: dockerRes.code === 0,
        dockerVersion: dockerRes.code === 0 ? dockerRes.stdout.trim() : null,
        composeFilePresent: composeExists,
        project,
        jobStatus: currentJob.status,
      });
    }

    if (req.method === "GET" && url.pathname === "/status") {
      return sendJson(200, { job: currentJob, stages: UPDATER_STAGES });
    }

    if (req.method === "POST" && url.pathname === "/apply") {
      if (currentJob.status === "running") {
        return sendJson(409, { error: "An update is already in progress", job: currentJob });
      }
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 64_000) return sendJson(413, { error: "Payload too large" });
      }
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return sendJson(400, { error: "Invalid JSON" });
      }
      // Run asynchronously so the API responds immediately and can broadcast live progress
      void runUpgradeJob(body);
      return sendJson(202, { ok: true, accepted: true, job: currentJob });
    }

    if (req.method === "POST" && url.pathname === "/uninstall") {
      if (currentJob.status === "running") {
        return sendJson(409, { error: "An update is in progress; try again when it has finished." });
      }
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8_000) return sendJson(413, { error: "Payload too large" });
      }
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return sendJson(400, { error: "Invalid JSON" });
      }
      if (body.confirm !== "UNINSTALL") return sendJson(400, { error: 'Confirmation text "UNINSTALL" is required.' });
      const mode = body.mode === "keep-data" ? "keep-data" : "purge";
      const here = path.dirname(fileURLToPath(import.meta.url));
      const helperPath = path.join(here, "onprem-uninstall-helper.mjs");
      const enginePath = [path.resolve(here, "../../installer/engine.mjs"), "/app/installer/engine.mjs"].find((p) => fs.existsSync(p));
      if (!fs.existsSync(helperPath) || !enginePath) {
        return sendJson(501, { error: "This ERP image does not include the uninstaller yet. Update to the latest version, or run the Uninstall icon in your install folder." });
      }
      const project = await detectComposeProject(explicitProject);
      const self = await execCmd("docker", [
        "inspect",
        "--format",
        '{{.Config.Image}}|{{range .Mounts}}{{if eq .Destination "/workspace"}}{{.Source}}{{end}}{{end}}',
        os.hostname(),
      ]);
      const [image, hostWorkspace] = self.stdout.trim().split("|");
      if (self.code !== 0 || !image || !hostWorkspace) {
        return sendJson(500, { error: `Could not resolve the install folder on the Docker host (${self.stderr.trim().slice(0, 160)}).` });
      }
      const name = `justx-uninstaller-${crypto.randomBytes(3).toString("hex")}`;
      const run = await execCmd("docker", [
        "run", "-d", "--rm", "--name", name, "--user", "0:0",
        "-v", "/var/run/docker.sock:/var/run/docker.sock",
        "-v", `${hostWorkspace}:/workspace`,
        "-e", `UNINSTALL_MODE=${mode}`,
        "-e", `COMPOSE_PROJECT_NAME=${project}`,
        "-e", `HOST_WORKSPACE=${hostWorkspace}`,
        "--entrypoint", "node",
        image,
        "/app/server/scripts/onprem-uninstall-helper.mjs",
      ]);
      if (run.code !== 0) {
        return sendJson(500, { error: `Could not start the uninstall helper: ${run.stderr.trim().slice(0, 200)}` });
      }
      pushLog(`Uninstall helper ${name} started (mode=${mode}, project=${project})`, "warn");
      return sendJson(202, { ok: true, accepted: true, mode, helper: name, backupFolder: `${hostWorkspace}/backups` });
    }

    if (req.method === "POST" && url.pathname === "/restart") {
      if (currentJob.status === "running") {
        return sendJson(409, { error: "Cannot restart updater while an update job is running", job: currentJob });
      }
      sendJson(202, { ok: true, restarting: true });
      // Docker `restart: unless-stopped` relaunches the container cleanly in ~1-2s
      setTimeout(() => process.exit(1), 250).unref?.();
      return;
    }

    return sendJson(404, { error: "Not found" });
  });

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.UPDATER_PORT || 4090);
  const server = createUpdaterServer();
  server.listen(port, "0.0.0.0", () => {
    console.log(`[onprem-updater] isolated update agent listening on 0.0.0.0:${port}`);
  });
}
