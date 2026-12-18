#!/usr/bin/env node
/**
 * Justxsystems ERP — Futuristic Slim Online Interactive Installation Engine
 * Zero external dependencies (pure Node.js >= 18).
 *
 * Downloaded on-demand & SHA-256 verified by the slim OS launcher kit.
 * Orchestrates:
 *   1. Signed Release Manifest fetch & Ed25519 signature verification
 *   2. Live Host Preflight + Docker self-heal (detect / install / upgrade / start / verify)
 *   3. SHA-256 Verified Deployment Bundle Download
 *   4. Cryptographic Secret Generation & .env Provisioning (APP_PRODUCT=auto)
 *   5. Docker Compose Pull & Stack Bringup with Live SSE Log Streaming
 *   6. Local ERP Health Readiness Probe
 *   7. Zero-Touch License Auto-Activation (/api/onprem/setup)
 *   8. OS Shortcuts Registration & Real-Time JBT Telemetry Sync
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import http from "node:http";
import readline from "node:readline/promises";
import zlib from "node:zlib";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const INSTALLER_ENGINE_VERSION = "1.2.0";

/** Written next to .env so Host package pins survive offline and `packages` CLI can inspect them. */
export const HOST_PACKAGE_PINS_FILE = "host-package-pins.json";

/** Persist signed-manifest package pins for the Justx Host runtime. */
export async function writeHostPackagePinsFile(installDir, packagePins) {
  const pins = Array.isArray(packagePins) ? packagePins : [];
  const payload = {
    version: 1,
    writtenAt: new Date().toISOString(),
    pins: pins
      .map((p) => ({
        toolId: String(p?.toolId || "").trim(),
        version: String(p?.version || "1.0.0").trim() || "1.0.0",
      }))
      .filter((p) => p.toolId),
  };
  const file = path.join(installDir, HOST_PACKAGE_PINS_FILE);
  await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  return { file, count: payload.pins.length };
}

/**
 * Host package manager CLI against a running appliance admin API.
 * Actions: list | install | disable | uninstall
 */
export async function runHostPackageAction(params) {
  const {
    apiBaseUrl,
    action,
    toolId = "",
    cookie = "",
    fetchImpl = fetch,
  } = params;
  const base = String(apiBaseUrl || "").replace(/\/+$/, "");
  if (!base) throw new Error("apiBaseUrl is required");
  const headers = { Accept: "application/json", Connection: "close" };
  if (cookie) headers.Cookie = cookie;

  if (action === "list" || action === "status") {
    const res = await fetchImpl(`${base}/api/onprem/admin/packages`, { headers });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Package list failed (HTTP ${res.status})`);
    return body;
  }

  const id = String(toolId || "").trim();
  if (!id) throw new Error("toolId is required for install/disable/uninstall");
  if (!["install", "disable", "uninstall"].includes(action)) {
    throw new Error(`Unknown packages action: ${action}`);
  }
  const res = await fetchImpl(`${base}/api/onprem/admin/packages/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "{}",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Package ${action} failed (HTTP ${res.status})`);
  return body;
}

/** Minimum Docker Engine / Desktop version required for the on-prem stack (Compose V2 plugin also required). */
export const MIN_DOCKER_VERSION = "24.0.0";

export const PIPELINE_STAGES = [
  { id: "manifest", label: "Verify JBT Subscription & Manifest", pct: 12 },
  { id: "preflight", label: "System & Docker Preflight Check", pct: 22 },
  { id: "download", label: "Download Verified Deployment Bundle", pct: 38 },
  { id: "configure", label: "Generate Secrets & ERP Configuration", pct: 50 },
  { id: "pull", label: "Pull Container Runtime Images", pct: 70 },
  { id: "bringup", label: "Start Database, API & Web Stack", pct: 84 },
  { id: "health", label: "Verify ERP Server Health", pct: 92 },
  { id: "activate", label: "Auto-Activate License & Shortcuts", pct: 100 },
];

export function defaultInstallDir() {
  if (process.platform === "win32") {
    return path.join(os.homedir(), "Justxsystems-ERP");
  }
  return path.join(os.homedir(), "justxsystems-erp");
}

export function verifyManifestEd25519(manifest) {
  try {
    if (!manifest || !manifest.signature || !manifest.publicKeyPem) return false;
    const { signature, ...unsigned } = manifest;
    const pub = crypto.createPublicKey(manifest.publicKeyPem);
    return crypto.verify(
      null,
      Buffer.from(JSON.stringify(unsigned), "utf8"),
      pub,
      Buffer.from(String(signature), "base64url"),
    );
  } catch {
    return false;
  }
}

function parseDockerSize(text) {
  const m = /^([\d.]+)\s*(B|kB|KB|MB|GB)$/.exec(String(text || "").trim());
  if (!m) return 0;
  const mult = { B: 1, kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9 }[m[2]] || 1;
  return Math.round(Number(m[1]) * mult);
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)} kB`;
  return `${n} B`;
}

/**
 * Turns the firehose of `docker compose pull` output (hundreds of per-layer progress lines) into a
 * readable log: image-level milestones + one throttled live "layers / bytes" progress event, and
 * collapses registry "denied" noise into a single actionable error.
 *
 * @param {{ log: (line: string, level?: string) => void, progress: (p: object) => void, now?: () => number }} sink
 */
export function isTransientDockerPullFailure(text) {
  const detail = String(text || "");
  if (/denied|unauthorized|forbidden|manifest unknown|not found|pull access denied/i.test(detail) && !/timeout|timed out|connection attempt failed|dial tcp|TLS handshake/i.test(detail)) {
    return false;
  }
  return /timeout|timed out|connection attempt failed|failed to respond|dial tcp|connectex|TLS handshake|connection reset|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|temporary failure|toomanyrequests|too many requests|429|502|503|504|EOF|i\/o timeout|network is unreachable|no such host|server misbehaving|unexpected EOF|failed to copy|failed to do request/i.test(
    detail,
  );
}

function dockerFailureDetail(result) {
  return `${result?.stderr || ""}\n${result?.stdout || ""}`.trim();
}

function summarizeDockerFailure(result) {
  const lines = dockerFailureDetail(result)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /fail|error|timeout|denied|unauthorized/i.test(line));
  return (lines.slice(-4).join(" | ") || dockerFailureDetail(result).slice(-400)).slice(0, 700);
}

/**
 * Pull compose images, retrying transient registry/network failures. A later attempt resumes
 * layers Docker already downloaded. If the registry stays unreachable, continue only when every
 * required image is already present locally.
 */
export async function pullComposeImages(params) {
  const {
    execCommand,
    composeArgsBase,
    installDir,
    onLine,
    log = () => {},
    attempts = 5,
    retryDelayMs = 4000,
  } = params;

  let last = { code: 1, stdout: "", stderr: "docker compose pull did not run" };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    last = await execCommand("docker", [...composeArgsBase, "pull"], {
      cwd: installDir,
      onLine,
    });
    if (last.code === 0) return { ok: true, result: last, attempts: attempt };
    const detail = dockerFailureDetail(last);
    if (!isTransientDockerPullFailure(detail) || attempt === attempts) break;
    log(`Image pull self-heal retry ${attempt}/${attempts - 1}: ${summarizeDockerFailure(last)}`, "warn");
    if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs * attempt));

    const listed = await execCommand("docker", [...composeArgsBase, "config", "--images"], { cwd: installDir }).catch(() => null);
    const images = String(listed?.stdout || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const image of images) {
      const one = await execCommand("docker", ["pull", image], { cwd: installDir, onLine });
      if (one.code !== 0 && !isTransientDockerPullFailure(dockerFailureDetail(one))) {
        last = one;
        break;
      }
    }
  }

  const listed = await execCommand("docker", [...composeArgsBase, "config", "--images"], { cwd: installDir }).catch(() => null);
  const images = String(listed?.stdout || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (images.length > 0) {
    let allPresent = true;
    for (const image of images) {
      const inspected = await execCommand("docker", ["image", "inspect", image]).catch(() => null);
      if (!inspected || inspected.code !== 0) {
        allPresent = false;
        break;
      }
    }
    if (allPresent) {
      log("Registry pull did not finish, but every required image is already present locally.", "warn");
      return { ok: true, result: last, attempts, usedLocalImages: true };
    }
  }
  return { ok: false, result: last, attempts };
}

export function createDockerPullFilter(sink) {
  const now = sink.now || (() => Date.now());
  const layers = new Map(); // id -> { status, bytes }
  const seenLines = new Set();
  const deniedImages = new Set();
  let lastProgressAt = 0;

  const snapshot = () => {
    let done = 0;
    let bytes = 0;
    for (const l of layers.values()) {
      if (l.status === "Pull complete" || l.status === "Already exists") done++;
      bytes += l.bytes;
    }
    return { layersDone: done, layersTotal: layers.size, bytes, bytesLabel: formatBytes(bytes) };
  };

  const emitProgress = (force = false) => {
    const t = now();
    if (!force && t - lastProgressAt < 400) return;
    lastProgressAt = t;
    sink.progress(snapshot());
  };

  const logOnce = (line, level) => {
    if (seenLines.has(line)) return;
    seenLines.add(line);
    sink.log(line, level);
  };

  return {
    deniedImages,
    push(rawLine) {
      const line = String(rawLine).replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim();
      if (!line) return;

      // Per-layer progress: "33862e5ceb08 Downloading 2.097MB"
      const layer = /^([0-9a-f]{12})\s+(Pulling fs layer|Waiting|Downloading|Download complete|Verifying Checksum|Extracting|Pull complete|Already exists)(?:\s+([\d.]+\s?[kKMG]?B))?$/.exec(line);
      if (layer) {
        const [, id, status, size] = layer;
        const prev = layers.get(id) || { status, bytes: 0 };
        if (prev.status === "Pull complete" || prev.status === "Already exists") return; // never regress
        const bytes = size ? Math.max(prev.bytes, parseDockerSize(size)) : prev.bytes;
        layers.set(id, { status, bytes });
        emitProgress(status === "Pull complete");
        return;
      }

      // Image-level: "Image ghcr.io/x/y:latest Pulling | Pulled | error from registry: denied"
      const image = /^Image\s+(\S+)\s+(.*)$/.exec(line);
      if (image) {
        const [, name, state] = image;
        if (/^Pulling$/.test(state)) return logOnce(`Pulling image ${name}`, "info");
        if (/^Pulled$/.test(state)) return logOnce(`Image ready: ${name}`, "ok");
        if (/denied|unauthorized|forbidden/i.test(state)) {
          deniedImages.add(name);
          return logOnce(`Registry denied access to ${name}`, "error");
        }
        if (/error/i.test(state)) return logOnce(`Image ${name}: ${state}`, "error");
        return;
      }

      if (/^(Error response from daemon: )?(error from registry: )?denied$/i.test(line) || /^denied$/i.test(line)) return;
      if (/Error response from daemon: error from registry: denied/i.test(line)) return;

      const warn = /level=warning msg="(.*)"$/.exec(line);
      if (warn) return logOnce(`Notice: ${warn[1].replace(/[\\]n/g, " ")}`, "warn");

      if (/error|failed|unauthorized/i.test(line)) return logOnce(line, "error");
      logOnce(line, "info");
    },
    flush() {
      emitProgress(true);
      const s = snapshot();
      if (s.layersTotal > 0) {
        sink.log(`Image layers: ${s.layersDone}/${s.layersTotal} ready - ${s.bytesLabel} downloaded`, s.layersDone === s.layersTotal ? "ok" : "warn");
      }
    },
  };
}

export async function isPortFree(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, host);
  });
}

export async function runCommand(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.env || {}) },
      shell: false,
      windowsHide: true,
    });
    if (opts.input !== undefined) {
      child.stdin?.on("error", () => {});
      child.stdin?.end(String(opts.input));
    }
    let stdout = "";
    let stderr = "";
    // Optional: stream stdout straight to a file (optionally gzipped) instead of buffering it (DB dumps).
    let fileOut = null;
    let sink = null;
    if (opts.stdoutFile) {
      fileOut = createWriteStream(opts.stdoutFile);
      fileOut.on("error", () => {});
      if (opts.gzip) {
        sink = zlib.createGzip();
        sink.pipe(fileOut);
      } else {
        sink = fileOut;
      }
    }
    child.stdout?.on("data", (chunk) => {
      if (sink) {
        sink.write(chunk);
        return;
      }
      const text = chunk.toString("utf8");
      stdout += text;
      if (opts.onLine) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) opts.onLine(line, "stdout");
        }
      }
    });
    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      stderr += text;
      if (opts.onLine) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) opts.onLine(line, "stderr");
        }
      }
    });
    const closeSink = () =>
      new Promise((done) => {
        if (!sink) return done();
        fileOut.once("close", done);
        fileOut.once("error", done);
        sink.end();
      });
    child.on("error", (err) => {
      closeSink().then(() => resolve({ code: -1, stdout, stderr: err.message }));
    });
    child.on("close", (code) => {
      closeSink().then(() => resolve({ code: code ?? 1, stdout, stderr }));
    });
  });
}

export async function runPreflightChecks(opts = {}) {
  const webPort = Number(opts.webPort || 3000);
  const apiPort = Number(opts.apiPort || 4000);
  const dbPort = Number(opts.dbPort || 3306);
  const installDir = opts.installDir || defaultInstallDir();
  const cmdRunner = opts.execCommand || runCommand;
  const minVersion = opts.minDockerVersion || MIN_DOCKER_VERSION;

  const cpus = os.cpus()?.length || 1;
  const totalMemGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const freeMemGb = Number((os.freemem() / 1024 ** 3).toFixed(1));

  let freeDiskGb = null;
  try {
    const parent = path.dirname(installDir);
    const stat = await fs.statfs(parent);
    freeDiskGb = Number(((Number(stat.bavail) * Number(stat.bsize)) / 1024 ** 3).toFixed(1));
  } catch {
    freeDiskGb = null;
  }

  const [webFree, apiFree, dbFree] = await Promise.all([
    isPortFree(webPort),
    isPortFree(apiPort),
    isPortFree(dbPort),
  ]);
  const dockerProbe = await probeDockerRuntime({ execCommand: cmdRunner, minVersion });

  const checks = [
    {
      id: "os",
      label: "Operating System",
      status: "ok",
      detail: `${os.platform()} ${os.arch()} (${os.release()})`,
    },
    {
      id: "hardware",
      label: "Compute & Memory",
      status: totalMemGb >= 3.5 ? "ok" : "warn",
      detail: `${cpus} vCPU · ${totalMemGb} GB RAM (${freeMemGb} GB free)`,
    },
    {
      id: "disk",
      label: "Storage Capacity",
      status: freeDiskGb === null ? "ok" : freeDiskGb >= 5 ? "ok" : "warn",
      detail: freeDiskGb === null ? installDir : `${freeDiskGb} GB free at ${installDir}`,
    },
    {
      id: "ports",
      label: "Network Ports",
      status: webFree && apiFree ? "ok" : "warn",
      detail: `Web :${webPort} (${webFree ? "free" : "in use"}) · API :${apiPort} (${apiFree ? "free" : "in use"}) · DB :${dbPort} (${dbFree ? "free" : "in use"})`,
    },
    {
      id: "docker",
      label: "Docker Engine & Compose",
      status: dockerProbe.ready ? "ok" : dockerProbe.installed ? "warn" : "error",
      detail: dockerProbe.detail,
    },
  ];

  const ready = checks.every((c) => c.status !== "error");
  return {
    ready,
    platform: os.platform(),
    arch: os.arch(),
    hostname: os.hostname(),
    dockerAvailable: dockerProbe.ready,
    docker: dockerProbe,
    checks,
  };
}

/** Parse a dotenv file into a plain key/value map (surrounding quotes stripped). */
export function parseEnvText(text) {
  const out = {};
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

/**
 * Builds the install `.env`. When an existing `.env` is supplied its secrets (DB passwords, encryption key,
 * host id) are REUSED so a retry/re-run never desynchronises them from the already-initialised MySQL volume
 * or from data encrypted with the old ONPREM_ENCRYPTION_KEY.
 */
export function generateEnvFile(manifest, config, existingEnvText = "") {
  const prev = parseEnvText(existingEnvText);
  const encKey = prev.ONPREM_ENCRYPTION_KEY || crypto.randomBytes(32).toString("hex");
  const dbPass = prev.DB_PASSWORD || crypto.randomBytes(18).toString("base64url");
  const rootPass = prev.MYSQL_ROOT_PASSWORD || crypto.randomBytes(18).toString("base64url");
  const hostId = prev.ONPREM_HOST_ID || `onprem-${crypto.randomBytes(8).toString("hex")}`;
  const pubPemOneLine = String(manifest.publicKeyPem || "").trim().replace(/\r?\n/g, "\\n");
  const webPort = Number(config.webPort || 3000);
  const apiPort = Number(config.apiPort || 4000);
  const publicUrl = config.domain
    ? `https://${config.domain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`
    : `http://127.0.0.1:${webPort}`;

  const lines = [
    "# Auto-generated by Justxsystems ERP Interactive Installer Kit",
    `# Generated at ${new Date().toISOString()}`,
    `APP_DEPLOYMENT_MODE=onprem`,
    `APP_PRODUCT=auto`,
    `ONPREM_HOST_ID=${hostId}`,
    `ONPREM_ENCRYPTION_KEY=${encKey}`,
    `JBT_LICENSE_SERVER_URL=${manifest.licenseServerUrl}`,
    `JBT_LICENSE_PUBLIC_KEY_PEM="${pubPemOneLine}"`,
    `WEB_PORT=${webPort}`,
    `API_PORT=${apiPort}`,
    `DB_PORT=${Number(config.dbPort || 3306)}`,
    `DB_NAME=justx_erp`,
    `DB_USER=justx_erp`,
    `DB_PASSWORD=${dbPass}`,
    `MYSQL_ROOT_PASSWORD=${rootPass}`,
    `ONPREM_PUBLIC_URL=${publicUrl}`,
    `PUBLIC_URL=${publicUrl}`,
    `ONPREM_API_IMAGE=${manifest.dockerImages?.api || "ghcr.io/justxsystems/justx-onprem-api:latest"}`,
    `ONPREM_WEB_IMAGE=${manifest.dockerImages?.web || "ghcr.io/justxsystems/justx-onprem-web:latest"}`,
  ];
  if (config.domain) {
    lines.push(`ONPREM_DOMAIN=${config.domain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`);
  }
  return `${lines.join("\n")}\n`;
}

export async function createOsLaunchShortcut(installDir, appUrl, productLabel) {
  try {
    if (process.platform === "win32") {
      const urlContent = `[InternetShortcut]\r\nURL=${appUrl}\r\nIconIndex=0\r\n`;
      const target = path.join(installDir, `Launch Justxsystems ${productLabel}.url`);
      await fs.writeFile(target, urlContent, "utf8");
      const desktop = path.join(os.homedir(), "Desktop");
      await fs.writeFile(path.join(desktop, `Justxsystems ${productLabel}.url`), urlContent, "utf8").catch(() => {});
      return target;
    }
    const script = `#!/usr/bin/env bash\n(command -v xdg-open >/dev/null && xdg-open "${appUrl}") || (command -v open >/dev/null && open "${appUrl}") || echo "Open ${appUrl}"\n`;
    const target = path.join(installDir, "launch-erp.sh");
    await fs.writeFile(target, script, { mode: 0o755 });
    return target;
  } catch {
    return null;
  }
}

export async function sendTelemetry(telemetryUrl, token, payload, fetchImpl = fetch) {
  if (!telemetryUrl || !token) return;
  try {
    await fetchImpl(telemetryUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Connection: "close" },
      body: JSON.stringify({
        token,
        os: os.platform(),
        arch: os.arch(),
        hostname: os.hostname(),
        ...payload,
      }),
    });
  } catch {
    /* non-fatal telemetry failure */
  }
}

export async function waitForErpHealth(apiBaseUrl, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const maxAttempts = Number(opts.maxAttempts ?? 45);
  const intervalMs = Number(opts.intervalMs ?? 2000);
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      const res = await fetchImpl(`${apiBaseUrl}/api/health`, {
        headers: { Connection: "close" },
      });
      if (res.ok) return { ok: true, attempts: i };
    } catch {
      /* keep polling */
    }
    if (opts.onPoll) opts.onPoll(i, maxAttempts);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { ok: false, attempts: maxAttempts };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Uninstaller
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export const UNINSTALL_STEPS = [
  "detect",
  "license",
  "backup",
  "stop",
  "sweep",
  "images",
  "shortcuts",
  "files",
];

/** Docker Compose project name derived from the install folder (what `docker compose` uses by default). */
export function resolveComposeProject(installDir) {
  return path.basename(path.resolve(installDir)).toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

/** Never allow the uninstaller to delete a drive root, the home directory, or its parent. */
export function assertSafeUninstallDir(installDir, homeDir = os.homedir()) {
  const resolved = path.resolve(installDir);
  const home = path.resolve(homeDir);
  const root = path.parse(resolved).root;
  if (resolved === root || resolved === home || resolved === path.dirname(home)) {
    throw new Error(`Refusing to uninstall from unsafe directory: ${resolved}`);
  }
  return resolved;
}

function isInsideDir(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function pathExists(p) {
  return fs.access(p).then(() => true, () => false);
}

function defaultRuntimeDirs(homeDir = os.homedir()) {
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    return [path.join(local, "Justxsystems", "installer-runtime")];
  }
  return [path.join(homeDir, ".local", "share", "justxsystems-installer")];
}

/** Error that must abort the uninstall (nothing destructive happens before it is thrown). */
class FatalUninstallError extends Error {}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Best-effort: launch Docker Desktop / the Docker service when it is installed but not running. */
export async function tryStartDocker() {
  try {
    if (process.platform === "win32") {
      const candidates = [
        path.join(process.env.ProgramFiles || "C:\\Program Files", "Docker", "Docker", "Docker Desktop.exe"),
        path.join(process.env.LOCALAPPDATA || "", "Programs", "Docker", "Docker", "Docker Desktop.exe"),
      ];
      for (const exe of candidates) {
        if (await pathExists(exe)) {
          const child = spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: true });
          child.on("error", () => {});
          child.unref();
          return true;
        }
      }
    } else if (process.platform === "darwin") {
      const child = spawn("open", ["-a", "Docker"], { detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
      return true;
    } else {
      const child = spawn("systemctl", ["start", "docker"], { detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

/** Extract the first x.y.z semver from Docker / Compose version output. */
export function parseSemver(text) {
  const m = String(text || "").match(/v?(\d+)\.(\d+)\.(\d+)/i);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), raw: `${m[1]}.${m[2]}.${m[3]}` };
}

/** Compare two parsed semver objects (or strings). Returns -1 / 0 / 1. */
export function compareSemver(a, b) {
  const left = typeof a === "string" ? parseSemver(a) : a;
  const right = typeof b === "string" ? parseSemver(b) : b;
  if (!left || !right) return !left && !right ? 0 : !left ? -1 : 1;
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  return 0;
}

/**
 * Probe Docker CLI, Compose V2 plugin, daemon readiness, and minimum version.
 * Pure diagnostics — does not install or start anything.
 */
export async function probeDockerRuntime(opts = {}) {
  const cmdRunner = opts.execCommand || runCommand;
  const minVersion = opts.minVersion || MIN_DOCKER_VERSION;

  const dockerVer = await cmdRunner("docker", ["--version"]).catch((e) => ({
    code: -1,
    stdout: "",
    stderr: String(e?.message || e),
  }));
  const composeVer = await cmdRunner("docker", ["compose", "version"]).catch((e) => ({
    code: -1,
    stdout: "",
    stderr: String(e?.message || e),
  }));

  const installed = dockerVer.code === 0;
  const composeOk = composeVer.code === 0;
  let daemonOk = false;
  let serverVersion = null;
  if (installed) {
    const server = await cmdRunner("docker", ["version", "--format", "{{.Server.Version}}"]).catch((e) => ({
      code: -1,
      stdout: "",
      stderr: String(e?.message || e),
    }));
    daemonOk = server.code === 0 && Boolean(String(server.stdout || "").trim());
    serverVersion = parseSemver(server.stdout);
  }

  const clientVersion = parseSemver(dockerVer.stdout);
  const version = serverVersion || clientVersion;
  const versionOk = Boolean(version && compareSemver(version, minVersion) >= 0);
  const composeVersion = parseSemver(composeVer.stdout);
  const ready = installed && composeOk && daemonOk && versionOk;

  let detail;
  if (ready) {
    detail = `Docker ${version.raw} · Compose ${composeVersion?.raw || "V2"} ready (min ${minVersion})`;
  } else if (!installed) {
    detail = "Docker Desktop / Docker Engine not detected — will auto-install";
  } else if (!composeOk) {
    detail = "Docker found but Compose V2 plugin missing — will repair/upgrade";
  } else if (!versionOk) {
    detail = `Docker ${version?.raw || "unknown"} is below required ${minVersion} — will upgrade`;
  } else if (!daemonOk) {
    detail = "Docker installed but daemon is not running — will start Docker Desktop / dockerd";
  } else {
    detail = "Docker prerequisite not ready";
  }

  return {
    installed,
    composeOk,
    daemonOk,
    versionOk,
    version: version?.raw || null,
    composeVersion: composeVersion?.raw || null,
    minVersion,
    ready,
    needsInstall: !installed || !composeOk,
    needsUpgrade: installed && composeOk && !versionOk,
    needsStart: installed && !daemonOk,
    detail,
    clientOutput: String(dockerVer.stdout || "").trim(),
    composeOutput: String(composeVer.stdout || "").trim(),
  };
}

async function commandAvailable(execCommand, cmd) {
  const probe =
    process.platform === "win32"
      ? await execCommand("cmd", ["/c", `where ${cmd}`]).catch(() => ({ code: 1 }))
      : await execCommand("sh", ["-c", `command -v ${cmd}`]).catch(() => ({ code: 1 }));
  return probe.code === 0;
}

/**
 * Install or upgrade Docker Engine / Desktop + Compose V2 for the current OS.
 * Uses winget (Windows), Homebrew (macOS), or get.docker.com (Linux). Requires admin/sudo.
 */
export async function installOrUpgradeDocker(opts = {}) {
  const platform = opts.platform || process.platform;
  const arch = opts.arch || os.arch();
  const execCommand = opts.execCommand || runCommand;
  const log = opts.log || (() => {});
  const mode = opts.mode === "upgrade" ? "upgrade" : "install";
  const onLine = (line) => log(`[docker-${mode}] ${line}`, "info");

  if (platform === "win32") {
    if (await commandAvailable(execCommand, "winget")) {
      log("Installing/upgrading Docker Desktop via winget (admin approval may be required)...", "info");
      const r = await execCommand(
        "winget",
        [
          "install",
          "-e",
          "--id",
          "Docker.DockerDesktop",
          "--accept-package-agreements",
          "--accept-source-agreements",
          "--disable-interactivity",
        ],
        { onLine },
      );
      // winget returns 0 on success; -1978335189 (already installed) is also fine for upgrades.
      if (r.code === 0 || /already installed|no available upgrade|no newer package/i.test(`${r.stdout}\n${r.stderr}`)) {
        return { ok: true, method: "winget", code: r.code };
      }
      throw new Error(`winget Docker Desktop install failed (exit ${r.code}): ${summarizeDockerFailure(r)}`);
    }

    log("winget not found — downloading Docker Desktop installer...", "info");
    const installerUrl = "https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe";
    const ps = [
      "$ErrorActionPreference='Stop'",
      `$out = Join-Path $env:TEMP 'DockerDesktopInstaller.exe'`,
      `Invoke-WebRequest -Uri '${installerUrl}' -OutFile $out -UseBasicParsing`,
      `Start-Process -FilePath $out -ArgumentList 'install --quiet --accept-license' -Wait -Verb RunAs`,
    ].join("; ");
    const r = await execCommand("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], { onLine });
    if (r.code !== 0) {
      throw new Error(`Docker Desktop installer failed (exit ${r.code}): ${summarizeDockerFailure(r)}`);
    }
    return { ok: true, method: "installer-exe", code: r.code };
  }

  if (platform === "darwin") {
    if (await commandAvailable(execCommand, "brew")) {
      log("Installing/upgrading Docker Desktop via Homebrew...", "info");
      const r = await execCommand("brew", ["install", "--cask", "docker"], { onLine });
      if (r.code !== 0 && !/already installed|already up-to-date/i.test(`${r.stdout}\n${r.stderr}`)) {
        throw new Error(`Homebrew Docker install failed (exit ${r.code}): ${summarizeDockerFailure(r)}`);
      }
      return { ok: true, method: "brew-cask", code: r.code };
    }

    const dmgArch = arch === "arm64" ? "arm64" : "amd64";
    const dmgUrl = `https://desktop.docker.com/mac/main/${dmgArch}/Docker.dmg`;
    log(`Homebrew not found — downloading Docker Desktop (${dmgArch})...`, "info");
    const script = [
      "set -e",
      `DMG="$TMPDIR/Docker.dmg"`,
      `curl -fsSL "${dmgUrl}" -o "$DMG"`,
      'hdiutil attach "$DMG" -nobrowse -quiet',
      'VOL=$(ls /Volumes | grep -i "^Docker" | head -1)',
      'test -n "$VOL"',
      'ditto "/Volumes/$VOL/Docker.app" /Applications/Docker.app',
      'hdiutil detach "/Volumes/$VOL" -quiet || true',
      'rm -f "$DMG"',
      'open -a Docker',
    ].join("; ");
    const r = await execCommand("sh", ["-c", script], { onLine });
    if (r.code !== 0) {
      throw new Error(`Docker Desktop DMG install failed (exit ${r.code}): ${summarizeDockerFailure(r)}`);
    }
    return { ok: true, method: "dmg", code: r.code };
  }

  // Linux: official convenience script installs Engine + Compose plugin.
  log("Installing/upgrading Docker Engine + Compose via get.docker.com (sudo required)...", "info");
  const script = [
    "set -e",
    "if command -v sudo >/dev/null 2>&1 && [ \"$(id -u)\" -ne 0 ]; then SUDO=sudo; else SUDO=; fi",
    "curl -fsSL https://get.docker.com | $SUDO sh",
    "$SUDO systemctl enable --now docker 2>/dev/null || $SUDO service docker start 2>/dev/null || true",
    // Allow the installing user to talk to the daemon without a full re-login when possible.
    "if [ \"$(id -u)\" -ne 0 ] && command -v sudo >/dev/null 2>&1; then $SUDO usermod -aG docker \"$USER\" 2>/dev/null || true; fi",
  ].join("; ");
  const r = await execCommand("sh", ["-c", script], { onLine });
  if (r.code !== 0) {
    throw new Error(
      `Docker Engine install failed (exit ${r.code}). Re-run the installer with sudo/root, or install Docker >= ${MIN_DOCKER_VERSION} manually. ${summarizeDockerFailure(r)}`,
    );
  }
  return { ok: true, method: "get.docker.com", code: r.code };
}

/**
 * Ensure Docker is installed, Compose V2 is present, version meets the minimum, and the daemon is running.
 * Self-heals by installing/upgrading and starting Docker before the on-prem pipeline continues.
 */
export async function ensureDockerRuntime(opts = {}) {
  const execCommand = opts.execCommand || runCommand;
  const log = opts.log || (() => {});
  const startDocker = opts.startDocker || tryStartDocker;
  const installDocker = opts.installDocker || installOrUpgradeDocker;
  const minVersion = opts.minVersion || MIN_DOCKER_VERSION;
  const waitMs = Number.isFinite(opts.waitMs) ? opts.waitMs : 300_000;
  const pollMs = Number.isFinite(opts.pollMs) ? opts.pollMs : 3_000;
  const platform = opts.platform || process.platform;
  const arch = opts.arch || os.arch();

  let probe = await probeDockerRuntime({ execCommand, minVersion });
  if (probe.ready) {
    log(`Docker prerequisite OK: ${probe.detail}`, "ok");
    return probe;
  }

  log(`Docker prerequisite not ready: ${probe.detail}`, "warn");

  if (probe.needsInstall || probe.needsUpgrade) {
    log(
      probe.needsUpgrade
        ? `Upgrading Docker to >= ${minVersion}...`
        : "Installing Docker Engine / Desktop + Compose V2 automatically...",
      "info",
    );
    await installDocker({
      platform,
      arch,
      execCommand,
      log,
      mode: probe.needsUpgrade ? "upgrade" : "install",
    });
    probe = await probeDockerRuntime({ execCommand, minVersion });
  }

  if (probe.installed && !probe.daemonOk) {
    log("Starting Docker daemon / Docker Desktop (first launch can take a few minutes)...", "info");
    await startDocker();
  }

  const deadline = Date.now() + waitMs;
  let startedAgain = false;
  while (!probe.ready && Date.now() < deadline) {
    await sleep(pollMs);
    probe = await probeDockerRuntime({ execCommand, minVersion });
    if (!probe.ready && (probe.needsInstall || probe.needsUpgrade) && !startedAgain) {
      // Install may have partially completed; one more repair attempt then wait for daemon.
      startedAgain = true;
      log("Docker still incomplete after install — retrying repair...", "warn");
      await installDocker({
        platform,
        arch,
        execCommand,
        log,
        mode: probe.needsUpgrade ? "upgrade" : "install",
      });
      probe = await probeDockerRuntime({ execCommand, minVersion });
    }
    if (probe.installed && !probe.daemonOk) {
      await startDocker();
    } else if (probe.ready) {
      break;
    }
  }

  if (!probe.ready) {
    throw new Error(
      `Docker prerequisite could not be satisfied (${probe.detail}). ` +
        `Install Docker Desktop / Engine >= ${minVersion} with Compose V2, ensure it is running, then retry.`,
    );
  }

  log(`Docker verified and ready: ${probe.detail}`, "ok");
  return probe;
}

/** Detached helper that deletes folders still locked when this process ends (Windows file locks, etc.). */
function scheduleDeferredDelete(targets) {
  if (!targets.length) return;
  try {
    if (process.platform === "win32") {
      const script = targets.map((t) => `rmdir /s /q "${t}" 2>nul & del /f /q "${t}" 2>nul`).join(" & ");
      const child = spawn("cmd", ["/c", `ping -n 6 127.0.0.1 >nul & ${script}`], { detached: true, stdio: "ignore", windowsHide: true });
      child.on("error", () => {});
      child.unref();
    } else {
      const script = `sleep 5; ${targets.map((t) => `rm -rf '${t.replace(/'/g, "'\\''")}'`).join("; ")}`;
      const child = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
    }
  } catch {
    /* ignore */
  }
}

/**
 * Complete, idempotent, self-healing uninstall of an On-Premise ERP install so the next install starts clean.
 *
 * mode "keep-data": removes containers/network/images/shortcuts but KEEPS the database & upload volumes and the
 *                   install folder's `.env` (its secrets match the volumes), so a re-install picks everything up.
 * mode "purge":     removes everything, including the database volume (after a backup) and the install folder.
 *
 * Design rules:
 *  - Every step is isolated: a failure becomes a warning and the uninstall carries on. The ONLY abort is a failed
 *    backup in purge mode without `force` (raised before anything destructive happens).
 *  - Docker not running -> it is started automatically (Docker Desktop) and awaited.
 *  - The license's hardware binding on JBT Online is released so the next install can activate.
 *  - `.env` is only deleted once the MySQL volume is verified gone; otherwise a later install would generate new
 *    passwords that cannot open the leftover volume.
 *  - Locked files/folders are retried, then removed by a detached helper after this process exits.
 */
export async function runUninstall(params = {}) {
  const {
    installDir: rawInstallDir = defaultInstallDir(),
    mode = "keep-data",
    backup = true,
    force = false,
    backupDir: rawBackupDir = path.join(os.homedir(), "Justxsystems-ERP-backups"),
    /** Host path of backupDir as the Docker daemon sees it (differs from backupDir when run inside a helper container). */
    hostBackupDir: rawHostBackupDir = null,
    releaseLicense = true,
    homeDir = os.homedir(),
    runtimeDirs = defaultRuntimeDirs(homeDir),
    onEvent = () => {},
    execCommand = runCommand,
    startDocker = tryStartDocker,
    licenseRetryMs = 3000,
    licenseMaxAttempts = 15,
    dockerWaitMs = 120_000,
    retryDelayMs = 400,
    projectOverride = null,
    keepEntries = [],
    removeShortcuts = true,
    scheduleCleanup = true,
  } = params;
  if (mode !== "keep-data" && mode !== "purge") throw new Error(`Unknown uninstall mode: ${mode}`);
  const purge = mode === "purge";
  const installDir = assertSafeUninstallDir(rawInstallDir, homeDir);
  const backupDir = path.resolve(rawBackupDir);
  const hostBackupDir = rawHostBackupDir || backupDir;
  const project = projectOverride || resolveComposeProject(installDir);
  const emit = (type, data) => onEvent({ type, ts: new Date().toISOString(), ...data });
  const log = (line, level = "info") => emit("log", { line, level });
  const step = (id, status, message) => emit("step", { step: id, status, message });
  const warnings = [];
  const warn = (msg) => {
    warnings.push(msg);
    log(msg, "warn");
  };
  const docker = (args, opts) => execCommand("docker", args, opts).catch((e) => ({ code: -1, stdout: "", stderr: String(e?.message || e) }));
  const lines = (r) => String(r?.stdout || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  /** Run a step; any error becomes a warning so the uninstall always continues (except fatal errors). */
  const safe = async (id, label, fn) => {
    step(id, "running", label);
    try {
      await fn();
      step(id, "done", label);
    } catch (err) {
      if (err instanceof FatalUninstallError) throw err;
      warn(`${label}: ${err instanceof Error ? err.message : String(err)} (continuing)`);
      step(id, "warn", label);
    }
  };

  const envPath = path.join(installDir, ".env");
  const composePath = path.join(installDir, "docker-compose.yml");
  const envText = await fs.readFile(envPath, "utf8").catch(() => "");
  const env = parseEnvText(envText);
  const hasCompose = await pathExists(composePath);
  const looksLikeInstall = hasCompose || Boolean(env.ONPREM_HOST_ID);
  const composeBase = ["compose", ...(hasCompose ? ["-f", composePath] : []), "-p", project, ...(env.DB_PASSWORD ? ["--env-file", envPath] : []), "--profile", "caddy"];
  const mysqlVolume = `${project}_mysql_data`;
  const uploadsVolume = `${project}_uploads_data`;
  const volumeExists = async (name) => {
    const r = await docker(["volume", "inspect", "--format", "{{.Name}}", name]);
    return r.code === 0 && String(r.stdout || "").trim() === name;
  };
  const isRunning = async (service) => {
    const r = await docker([...composeBase, "ps", "--status", "running", "-q", service], { cwd: installDir });
    return r.code === 0 && lines(r).length > 0;
  };

  let dockerUp = false;
  let hadDatabase = false;
  let licenseReleased = null;
  let backupPath = null;
  let volumesGone = false;
  let installDirRemoved = false;

  await safe("detect", "Detecting installation and Docker", async () => {
    log(`Install folder: ${installDir} | compose project: ${project} | mode: ${mode}`, "info");
    if (!looksLikeInstall) warn(`No Justxsystems ERP files found in ${installDir}; cleaning up any Docker leftovers for project "${project}".`);
    dockerUp = (await docker(["version", "--format", "{{.Server.Version}}"])).code === 0;
    if (!dockerUp && dockerWaitMs > 0) {
      log("Docker is not running - starting it automatically (this can take up to two minutes)...", "info");
      await startDocker();
      const deadline = Date.now() + dockerWaitMs;
      while (!dockerUp && Date.now() < deadline) {
        await sleep(3000);
        dockerUp = (await docker(["version", "--format", "{{.Server.Version}}"])).code === 0;
      }
    }
    if (!dockerUp) {
      warn("Docker is not available - containers and volumes could not be removed. Start Docker Desktop and run the uninstaller again for a complete cleanup (your .env was kept so that nothing becomes inconsistent).");
    } else {
      hadDatabase = await volumeExists(mysqlVolume);
    }
  });

  // ── Release license binding on JBT Online ──────────────────────────────────────────────────────
  if (releaseLicense && dockerUp && hadDatabase && hasCompose) {
    await safe("license", "Releasing license binding on JBT Online", async () => {
      if (!(await isRunning("api"))) {
        log("API container is stopped - starting it briefly to release the license...", "info");
        await docker([...composeBase, "up", "-d", "api"], { cwd: installDir });
      }
      let outcome = null;
      for (let i = 1; i <= licenseMaxAttempts && !outcome; i++) {
        const r = await docker([...composeBase, "exec", "-T", "api", "npx", "tsx", "scripts/onprem-release-license.ts"], { cwd: installDir });
        const jsonLine = lines(r).reverse().find((l) => l.startsWith("{") && l.endsWith("}"));
        if (jsonLine) {
          try {
            outcome = JSON.parse(jsonLine);
          } catch {
            /* retry */
          }
        }
        if (!outcome && i < licenseMaxAttempts) await sleep(licenseRetryMs);
      }
      if (outcome?.ok) {
        licenseReleased = Boolean(outcome.released);
        log(outcome.skipped ? `License release skipped (${outcome.skipped}).` : outcome.released ? "License binding released on JBT Online." : "License was not bound (nothing to release).", "ok");
      } else {
        warn(`Could not release the license binding (${outcome?.error || "API not reachable"}). If the next activation says the license is "bound to a different installation", ask a JBT Platform Admin to reset the hardware binding.`);
      }
    });
  } else {
    step("license", "skipped", "No activated database found");
  }

  // ── Backup (purge only) ────────────────────────────────────────────────────────────────────────
  if (purge && backup && dockerUp && hadDatabase) {
    step("backup", "running", "Backing up database, uploads and secrets");
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
    await fs.mkdir(backupDir, { recursive: true }).catch(() => {});
    const dbFile = path.join(backupDir, `justx_erp-${stamp}.sql.gz`);
    let dumped = false;
    try {
      if (!(await isRunning("mysql"))) await docker([...composeBase, "up", "-d", "mysql"], { cwd: installDir });
      for (let i = 0; i < 10 && !dumped; i++) {
        const r = await docker(
          [...composeBase, "exec", "-T", "mysql", "sh", "-c", 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers --all-databases'],
          { cwd: installDir, stdoutFile: dbFile, gzip: true },
        );
        const size = (await fs.stat(dbFile).catch(() => null))?.size ?? 0;
        if (r.code === 0 && size > 100) dumped = true;
        else if (i < 9) await sleep(licenseRetryMs);
      }
    } catch (err) {
      warn(`SQL dump errored: ${err instanceof Error ? err.message : err}`);
    }
    if (dumped) {
      backupPath = dbFile;
      log(`Database backup saved: ${dbFile}`, "ok");
    } else {
      await fs.rm(dbFile, { force: true }).catch(() => {});
      warn("SQL dump failed - falling back to a raw copy of the database volume.");
      await docker([...composeBase, "stop", "mysql"], { cwd: installDir });
      const rawFile = `mysql-data-${stamp}.tar.gz`;
      const images = [env.ONPREM_API_IMAGE, "mysql:8.4", "alpine"].filter(Boolean);
      for (const image of images) {
        const t = await docker(["run", "--rm", "-v", `${mysqlVolume}:/data:ro`, "-v", `${hostBackupDir}:/backup`, "--entrypoint", "tar", image, "czf", `/backup/${rawFile}`, "-C", "/data", "."]);
        if (t.code === 0 && ((await fs.stat(path.join(backupDir, rawFile)).catch(() => null))?.size ?? 0) > 100) {
          backupPath = path.join(backupDir, rawFile);
          log(`Raw database volume backup saved: ${backupPath}`, "ok");
          break;
        }
      }
    }
    if (!backupPath) {
      const msg = "Database backup failed.";
      if (!force) {
        throw new FatalUninstallError(
          `${msg} Nothing was deleted (Docker volume "${mysqlVolume}" is untouched). Fix the problem, or re-run with --force / --no-backup to delete without a backup.`,
        );
      }
      warn(`${msg} Continuing because force mode is on - the database will NOT be recoverable.`);
    }
    await safe("backup", "Saving secrets and uploads", async () => {
      if (envText) {
        await fs.writeFile(path.join(backupDir, `env-${stamp}.backup`), envText, { mode: 0o600 });
        log("Saved .env secrets next to the backup (needed to read encrypted settings after a restore).", "ok");
      }
      if (await volumeExists(uploadsVolume)) {
        const image = env.ONPREM_API_IMAGE || "alpine";
        const t = await docker(["run", "--rm", "-v", `${uploadsVolume}:/data:ro`, "-v", `${hostBackupDir}:/backup`, "--entrypoint", "tar", image, "czf", `/backup/uploads-${stamp}.tar.gz`, "-C", "/data", "."]);
        if (t.code === 0) log(`Uploads backup saved: ${path.join(backupDir, `uploads-${stamp}.tar.gz`)}`, "ok");
        else warn("Uploads backup could not be created (continuing).");
      }
    });
    step("backup", "done", "Backup finished");
  } else {
    step("backup", "skipped", purge ? "No backup requested or no database present" : "Data is being kept");
  }

  // ── Stop & remove containers / network (/ volumes)  == `docker compose down -v` in purge mode ──
  await safe("stop", purge ? "Stopping containers and removing volumes (docker compose down -v)" : "Stopping and removing containers", async () => {
    if (!dockerUp || !hasCompose) return;
    const downArgs = [...composeBase, "down", "--remove-orphans", "--timeout", "20", ...(purge ? ["-v"] : [])];
    let down = await docker(downArgs, { cwd: installDir, onLine: (l) => log(`[docker down] ${l}`) });
    if (down.code !== 0) {
      warn(`docker compose down reported an error (exit ${down.code}); retrying once...`);
      await sleep(retryDelayMs);
      down = await docker(downArgs, { cwd: installDir, onLine: (l) => log(`[docker down] ${l}`) });
      if (down.code !== 0) warn("docker compose down still failing - falling back to direct Docker cleanup.");
    }
  });

  // ── Label sweep: catches leftovers even when compose file / .env are gone or `down` failed ─────
  await safe("sweep", "Sweeping leftover Docker resources", async () => {
    if (!dockerUp) return;
    const label = `label=com.docker.compose.project=${project}`;
    const containers = lines(await docker(["ps", "-aq", "--filter", label]));
    if (containers.length) {
      await docker(["rm", "-f", ...containers]);
      log(`Removed ${containers.length} leftover container(s).`, "ok");
    }
    if (purge) {
      const vols = new Set(lines(await docker(["volume", "ls", "-q", "--filter", label])));
      for (const v of [mysqlVolume, uploadsVolume, `${project}_caddy_data`, `${project}_caddy_config`]) if (await volumeExists(v)) vols.add(v);
      for (const v of vols) {
        let removed = false;
        for (let attempt = 0; attempt < 4 && !removed; attempt++) {
          const r = await docker(["volume", "rm", "-f", v]);
          removed = r.code === 0 || !(await volumeExists(v));
          if (!removed) await sleep(retryDelayMs * (attempt + 1));
        }
        if (removed) log(`Removed volume ${v}`, "ok");
        else warn(`Could not remove volume ${v}.`);
      }
      volumesGone = !(await volumeExists(mysqlVolume)) && !(await volumeExists(uploadsVolume));
    }
    for (const n of lines(await docker(["network", "ls", "-q", "--filter", label]))) await docker(["network", "rm", n]);
  });

  // ── Images ────────────────────────────────────────────────────────────────────────────────────
  if (dockerUp && purge) {
    await safe("images", "Removing Justxsystems images", async () => {
      const refs = new Set(
        lines(await docker(["image", "ls", "--format", "{{.Repository}}:{{.Tag}}", "--filter", "reference=ghcr.io/justxsystems/*"])).filter((r) => !r.includes("<none>")),
      );
      for (const r of [env.ONPREM_API_IMAGE, env.ONPREM_WEB_IMAGE]) if (r && /justx/i.test(r)) refs.add(r);
      for (const ref of refs) {
        const r = await docker(["rmi", ref]);
        if (r.code === 0) log(`Removed image ${ref}`, "ok");
      }
    });
  } else {
    step("images", "skipped", purge ? "Docker unavailable" : "Images kept for a faster re-install");
  }

  // ── Shortcuts & installer runtime ─────────────────────────────────────────────────────────────
  await safe("shortcuts", "Removing shortcuts and temporary installer files", async () => {
    if (removeShortcuts) {
      for (const desktop of [path.join(homeDir, "Desktop"), path.join(homeDir, "OneDrive", "Desktop")]) {
        for (const name of await fs.readdir(desktop).catch(() => [])) {
          if (!/^Justxsystems .+\.url$/i.test(name)) continue;
          const file = path.join(desktop, name);
          const txt = await fs.readFile(file, "utf8").catch(() => "");
          if (/URL=https?:\/\/(127\.0\.0\.1|localhost)/i.test(txt) || (env.ONPREM_PUBLIC_URL && txt.includes(env.ONPREM_PUBLIC_URL))) {
            await fs.rm(file, { force: true }).catch(() => {});
            log(`Removed shortcut ${file}`, "ok");
          }
        }
      }
    }
    if (purge) {
      for (const dir of runtimeDirs) {
        if (isInsideDir(process.argv[1] || "", dir) || isInsideDir(process.execPath, dir)) {
          log(`Skipped ${dir} (currently in use); it is safe to delete manually.`, "info");
          continue;
        }
        if (await pathExists(dir)) {
          await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: retryDelayMs }).catch(() => warn(`Could not remove ${dir}`));
          await fs.rmdir(path.dirname(dir)).catch(() => {});
          log(`Removed installer runtime ${dir}`, "ok");
        }
      }
    }
  });

  // ── Files ─────────────────────────────────────────────────────────────────────────────────────
  step("files", "running", purge ? "Removing install folder" : "Cleaning install folder (keeping .env & backups)");
  try {
    if (!looksLikeInstall) {
      log("Install folder not removed (it does not look like a Justxsystems install).", "info");
    } else if (purge) {
      if (dockerUp && !volumesGone) {
        warn("The database volume could not be removed, so the install folder (.env with its passwords) was KEPT - this keeps a future install consistent. Run the uninstaller again.");
      } else if (!dockerUp) {
        warn("Docker was unavailable, so the install folder (.env with its passwords) was KEPT. Start Docker and run the uninstaller again.");
      } else {
        const keep = new Set(keepEntries.map((e) => e.toLowerCase()));
        if (isInsideDir(backupDir, installDir) && backupPath) keep.add(path.relative(installDir, backupDir).split(path.sep)[0].toLowerCase());
        const leftovers = [];
        for (const e of await fs.readdir(installDir).catch(() => [])) {
          if (keep.has(e.toLowerCase())) continue;
          const target = path.join(installDir, e);
          try {
            await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: retryDelayMs });
          } catch {
            leftovers.push(target);
          }
        }
        if (keep.size === 0) {
          installDirRemoved = await fs.rmdir(installDir).then(() => true, () => false);
          if (!installDirRemoved && leftovers.length === 0 && (await pathExists(installDir))) leftovers.push(installDir);
        }
        if (leftovers.length) {
          log(`${leftovers.length} item(s) are still locked; they will be removed automatically in a few seconds.`, "info");
          if (scheduleCleanup) scheduleDeferredDelete(keep.size === 0 ? [installDir] : leftovers);
          else warn(`Could not remove: ${leftovers.join(", ")}`);
        }
      }
    } else {
      for (const name of await fs.readdir(installDir).catch(() => [])) {
        if (/^Launch Justxsystems .+\.url$/i.test(name) || name === "launch-erp.sh") await fs.rm(path.join(installDir, name), { force: true }).catch(() => {});
      }
    }
    step("files", "done", "Files cleaned");
  } catch (err) {
    warn(`Cleaning the install folder: ${err instanceof Error ? err.message : err} (continuing)`);
    step("files", "warn", "Files partly cleaned");
  }

  // ── Final verification ────────────────────────────────────────────────────────────────────────
  let clean = true;
  if (dockerUp) {
    const label = `label=com.docker.compose.project=${project}`;
    const left = lines(await docker(["ps", "-aq", "--filter", label])).length;
    if (left) {
      clean = false;
      warn(`${left} container(s) of this install are still present.`);
    }
    if (purge && !volumesGone) clean = false;
  } else {
    clean = false;
  }

  const summary = { ok: true, clean, mode, installDir, project, installDirRemoved, backupPath, licenseReleased, dataKept: !purge, warnings };
  emit("completed", { summary });
  return summary;
}

/** PowerShell uninstaller used by the Windows icon: confirms once, then runs everything automatically. */
function buildWindowsUninstallPs1Local() {
  return `param([string]$InstallDir, [switch]$Relaunched)
$ErrorActionPreference = "Continue"
$InstallDir = ("$InstallDir").Trim().TrimEnd('\\')
# Re-launch from %TEMP% so nothing inside the install folder stays open (it gets deleted).
if (-not $Relaunched) {
  $copy = Join-Path $env:TEMP ("justx-uninstall-" + [guid]::NewGuid().ToString("N") + ".ps1")
  Copy-Item -Path $PSCommandPath -Destination $copy -Force
  Start-Process powershell -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "' + $copy + '" -InstallDir "' + $InstallDir + '" -Relaunched')
  exit 0
}
Add-Type -AssemblyName System.Windows.Forms
$title = "Uninstall Justxsystems ERP"
$ask = "This will COMPLETELY remove Justxsystems ERP from this computer:" + [Environment]::NewLine +
  " - stops and deletes the ERP containers and their data (docker compose down -v)" + [Environment]::NewLine +
  " - releases your license so it can be installed again" + [Environment]::NewLine +
  " - deletes the install folder:" + [Environment]::NewLine + "   $InstallDir" + [Environment]::NewLine + [Environment]::NewLine +
  "A backup of your database is saved first in:" + [Environment]::NewLine + "   $env:USERPROFILE\\Justxsystems-ERP-backups" + [Environment]::NewLine + [Environment]::NewLine + "Continue?"
$answer = [System.Windows.Forms.MessageBox]::Show($ask, $title, [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Warning)
if ($answer -ne [System.Windows.Forms.DialogResult]::Yes) { exit 0 }

$Work = Join-Path $env:TEMP ("justx-uninstall-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$Engine = Join-Path $Work "engine.mjs"
$ExitCode = 1
try {
  $local = Join-Path $InstallDir ".installer\\engine.mjs"
  if (Test-Path $local) {
    Copy-Item $local $Engine -Force
  } else {
    $server = "https://justxsystems.com/jbt"
    $envFile = Join-Path $InstallDir ".env"
    if (Test-Path $envFile) {
      $line = Select-String -Path $envFile -Pattern '^JBT_LICENSE_SERVER_URL=(.+)$' | Select-Object -First 1
      if ($line) { $server = $line.Matches[0].Groups[1].Value.Trim('"').TrimEnd('/') }
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri "$server/api/installer/v1/engine.mjs" -OutFile $Engine -UseBasicParsing
  }
  $Node = $null
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { try { if ([int]((& $cmd.Source -v).Trim().TrimStart("v").Split(".")[0]) -ge 18) { $Node = $cmd.Source } } catch {} }
  if (-not $Node) {
    Write-Host "Downloading portable Node.js (temporary, one-time)..." -ForegroundColor Yellow
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
    $pkg = "node-v22.14.0-win-$arch"
    $zip = Join-Path $Work "node.zip"
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v22.14.0/$pkg.zip" -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $Work -Force
    $Node = Join-Path $Work "$pkg\\node.exe"
  }
  Write-Host ""
  & $Node $Engine --uninstall --purge --yes --force --install-dir $InstallDir
  $ExitCode = $LASTEXITCODE
} catch {
  Write-Host ("Uninstall error: " + $_.Exception.Message) -ForegroundColor Red
} finally {
  Set-Location $env:TEMP
  Remove-Item $Work -Recurse -Force -ErrorAction SilentlyContinue
}
if ($ExitCode -eq 0) {
  [System.Windows.Forms.MessageBox]::Show("Justxsystems ERP was uninstalled.\`nYou can run a fresh install any time.", $title, "OK", "Information") | Out-Null
} else {
  [System.Windows.Forms.MessageBox]::Show("The uninstall did not finish completely. Please read the messages in the console window, then run the uninstaller again.", $title, "OK", "Warning") | Out-Null
}
exit $ExitCode
`;
}

/**
 * Writes an offline-capable uninstaller into the install folder: a copy of this engine plus tiny OS launchers.
 * Windows gets a clickable "Uninstall Justxsystems ERP" shortcut (.lnk) and a .cmd; Linux/macOS get uninstall.sh.
 */
export async function writeUninstallLaunchers(installDir, engineSourcePath = fileURLToPath(import.meta.url), opts = {}) {
  const written = [];
  try {
    const engineDir = path.join(installDir, ".installer");
    await fs.mkdir(engineDir, { recursive: true });
    await fs.copyFile(engineSourcePath, path.join(engineDir, "engine.mjs"));
    if (process.platform === "win32") {
      const ps1Path = path.join(engineDir, "uninstall.ps1");
      await fs.writeFile(ps1Path, buildWindowsUninstallPs1Local(), "utf8");
      const cmdPath = path.join(installDir, "Uninstall-Justxsystems-ERP.cmd");
      await fs.writeFile(
        cmdPath,
        [
          "@echo off",
          'start "" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0.installer\\uninstall.ps1" -InstallDir "%~dp0."',
          "exit",
          "",
        ].join("\r\n"),
        "utf8",
      );
      written.push(cmdPath);
      if (opts.createShortcut !== false) {
        const lnkPath = path.join(installDir, "Uninstall Justxsystems ERP.lnk");
        const esc = (s) => String(s).replace(/'/g, "''");
        const ps = [
          "$s = (New-Object -ComObject WScript.Shell).CreateShortcut('" + esc(lnkPath) + "')",
          "$s.TargetPath = (Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')",
          "$s.Arguments = '-NoProfile -ExecutionPolicy Bypass -File \"" + esc(ps1Path) + "\" -InstallDir \"" + esc(installDir) + "\"'",
          "$s.WorkingDirectory = '" + esc(installDir) + "'",
          "$s.IconLocation = (Join-Path $env:SystemRoot 'System32\\shell32.dll') + ',31'",
          "$s.Description = 'Completely uninstall Justxsystems ERP'",
          "$s.Save()",
        ].join("; ");
        const r = await runCommand("powershell", ["-NoProfile", "-Command", ps]);
        if (r.code === 0) written.unshift(lnkPath);
      }
    } else {
      const sh = `#!/usr/bin/env bash
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
cp "$HERE/.installer/engine.mjs" "$WORK/engine.mjs"
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 18 ]; then
  echo "Node.js 18+ is required to run the uninstaller (https://nodejs.org)." >&2
  exit 1
fi
cd "$WORK"
trap 'cd /; rm -rf "$WORK"' EXIT
node "$WORK/engine.mjs" --uninstall --install-dir "$HERE" --force "$@"
`;
      const shPath = path.join(installDir, "uninstall.sh");
      await fs.writeFile(shPath, sh, { mode: 0o755 });
      written.push(shPath);
    }
  } catch {
    /* non-fatal: uninstaller launchers are a convenience */
  }
  return written;
}
/** Same bounds the ERP enforces on `/api/onprem/setup` (adminPassword: min 8, max 128). */
export const ADMIN_PASSWORD_MIN_LENGTH = 8;
export const ADMIN_PASSWORD_MAX_LENGTH = 128;

/** Returns a human-readable problem with a user-typed break-glass password, or null when it is acceptable. */
export function validateAdminPassword(value) {
  const pw = typeof value === "string" ? value : "";
  if (!pw.trim()) return null; // blank = auto-generate
  if (pw.length < ADMIN_PASSWORD_MIN_LENGTH) {
    return `The admin password must be at least ${ADMIN_PASSWORD_MIN_LENGTH} characters (you entered ${pw.length}). Use a longer one, or leave it blank to auto-generate a strong password.`;
  }
  if (pw.length > ADMIN_PASSWORD_MAX_LENGTH) {
    return `The admin password must be at most ${ADMIN_PASSWORD_MAX_LENGTH} characters (you entered ${pw.length}).`;
  }
  // The sign-in form trims what is typed, so a password with edge spaces could never be entered again.
  if (pw !== pw.trim()) {
    return "The admin password must not start or end with a space (the sign-in form ignores them). Remove the spaces at the ends.";
  }
  return null;
}

/**
 * Break-glass admin password policy: a password the user chose is ALWAYS used exactly as typed. It is only
 * auto-generated when the field is blank. An unusable password is rejected loudly instead of being silently
 * replaced by a random one (that made users think their choice was ignored).
 */
export function resolveAdminPassword(value) {
  const problem = validateAdminPassword(value);
  if (problem) throw new Error(problem);
  const typed = typeof value === "string" ? value : "";
  if (typed.trim()) return { password: typed, source: "user" };
  return { password: `Jbt#${crypto.randomBytes(9).toString("base64url")}`, source: "generated" };
}

const TRANSIENT_ACTIVATION_CODES = new Set([
  "LICENSE_SERVER_UNREACHABLE",
  "LICENSE_SERVER_BAD_RESPONSE",
]);

function isTransientActivationFailure(status, code, reason) {
  if (code && TRANSIENT_ACTIVATION_CODES.has(code)) return true;
  if (status === 429 || status === 502 || status === 503 || status === 504 || (status >= 500 && status < 600)) return true;
  return /aborted|timeout|timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|fetch failed|network/i.test(
    String(reason || ""),
  );
}

async function waitForHealedSetup(apiBaseUrl, fetchImpl, attempts, retryDelayMs) {
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetchImpl(`${apiBaseUrl}/api/onprem/status`, {
        method: "GET",
        headers: { Accept: "application/json", Connection: "close" },
      });
      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        if (body?.setupCompleted) return true;
      }
    } catch {
      /* API may still be restarting while self-heal runs */
    }
    if (i < attempts) await new Promise((r) => setTimeout(r, retryDelayMs));
  }
  return false;
}

/**
 * Zero-touch activation of a running ERP: POSTs the subscription's license key + organization to the ERP's
 * `/api/onprem/setup`, creating the break-glass admin. Retries transient failures (API still warming up, 5xx,
 * rate limits, license-server timeouts); stops immediately on definitive rejections. Treats "already set up" as success.
 * After transient failures it waits for the ERP's own self-heal to finish setup.
 */
export async function activateInstalledErp(params) {
  const {
    apiBaseUrl,
    manifest,
    installerToken = "",
    adminEmail,
    adminName = "ERP Administrator",
    adminPassword,
    fetchImpl = fetch,
    attempts = 6,
    retryDelayMs = 3000,
    onRetry,
  } = params;
  // A reused kit can lose the stored plaintext key after an earlier run. The ERP can exchange the kit token for a fresh key.
  const key = manifest?.activation?.licenseKey || (installerToken ? String(installerToken) : "");
  if (!key) {
    return { activated: false, reason: "This subscription has no license key to auto-activate yet (issue one in JBT Admin)." };
  }
  let reason = "unknown error";
  let transient = false;
  for (let i = 1; i <= attempts; i++) {
    let definitive = false;
    transient = false;
    try {
      const res = await fetchImpl(`${apiBaseUrl}/api/onprem/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({
          licenseKey: key,
          ...(installerToken ? { installerToken } : {}),
          organizationName: manifest.organization?.organizationName || manifest.organization?.businessName || "My Organization",
          businessName: manifest.organization?.businessName || manifest.organization?.organizationName || "My Business",
          gstin: manifest.organization?.gstin || undefined,
          adminEmail,
          adminName,
          adminPassword,
        }),
      });
      if (res.ok) return { activated: true, alreadySetUp: false };
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 && body.code === "SETUP_ALREADY_COMPLETED") return { activated: true, alreadySetUp: true };
      reason = `${body.code ? `${body.code}: ` : ""}${body.error || `HTTP ${res.status}`}`;
      transient = isTransientActivationFailure(res.status, body.code, reason);
      definitive = !transient && res.status >= 400 && res.status < 500 && res.status !== 429;
    } catch (err) {
      reason = err instanceof Error ? err.message : String(err);
      transient = true;
    }
    if (definitive) break;
    if (i < attempts) {
      onRetry?.(i, reason);
      await new Promise((r) => setTimeout(r, retryDelayMs * i));
    }
  }
  if (transient && (await waitForHealedSetup(apiBaseUrl, fetchImpl, 8, retryDelayMs))) {
    return { activated: true, alreadySetUp: false };
  }
  return { activated: false, reason };
}

/** Persists the generated break-glass login so it is never lost when the installer window is closed. */
export async function writeFirstLoginFile(installDir, { appUrl, email, password }) {
  const file = path.join(installDir, "first-login.txt");
  await fs.writeFile(
    file,
    `Justxsystems ERP - first login\nURL:      ${appUrl}\nEmail:    ${email}\nPassword: ${password}\n\nChange this password after signing in, then delete this file.\n`,
    { mode: 0o600 },
  );
  return file;
}

/**
 * Finish setup of an ALREADY RUNNING install using the kit token (manifest -> license key -> /api/onprem/setup).
 * Used by `engine.mjs --activate` and safe to run repeatedly.
 */
export async function runActivateExisting(params) {
  const {
    jbtUrl,
    token,
    installDir = defaultInstallDir(),
    adminEmail = "",
    adminName = "ERP Administrator",
    adminPassword = "",
    fetchImpl = fetch,
    onEvent = () => {},
    retryDelayMs = 3000,
  } = params;
  const { password, source: passwordSource } = resolveAdminPassword(adminPassword); // fail fast on an unusable password
  const origin = String(jbtUrl || "").replace(/\/+$/, "");
  const env = parseEnvText(await fs.readFile(path.join(installDir, ".env"), "utf8").catch(() => ""));
  const apiPort = Number(params.apiPort || env.API_PORT || 4000);
  const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
  const log = (line, level = "info") => onEvent({ type: "log", line, level });

  const manRes = await fetchImpl(`${origin}/api/installer/v1/manifest`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Connection: "close" },
    body: JSON.stringify({ token, os: os.platform(), arch: os.arch(), hostname: os.hostname() }),
  });
  const manJson = await manRes.json().catch(() => ({}));
  if (!manRes.ok || !manJson.manifest) throw new Error(manJson.error || `JBT manifest fetch failed (HTTP ${manRes.status})`);
  const manifest = manJson.manifest;
  if (!verifyManifestEd25519(manifest)) throw new Error("Ed25519 signature verification failed on the JBT manifest.");

  const health = await waitForErpHealth(apiBaseUrl, { fetchImpl, maxAttempts: Number(params.healthMaxAttempts ?? 30), intervalMs: retryDelayMs });
  if (!health.ok) throw new Error(`The ERP is not running at ${apiBaseUrl}. Start it first (docker compose up -d in ${installDir}).`);

  const email = (adminEmail || manifest.organization?.email || "admin@erp.local").trim().toLowerCase();
  const act = await activateInstalledErp({ apiBaseUrl, manifest, installerToken: token, adminEmail: email, adminName, adminPassword: password, fetchImpl, retryDelayMs });
  const appUrl = env.ONPREM_PUBLIC_URL || `http://127.0.0.1:${env.WEB_PORT || 3000}`;
  let loginFile = null;
  if (act.activated && !act.alreadySetUp) loginFile = await writeFirstLoginFile(installDir, { appUrl, email, password }).catch(() => null);
  if (act.activated) log("ERP activated.", "ok");
  return { ok: act.activated, activated: act.activated, alreadySetUp: Boolean(act.alreadySetUp), reason: act.reason ?? null, appUrl, adminEmail: email, adminPassword: act.alreadySetUp ? null : password, adminPasswordSource: passwordSource, loginFile };
}

/**
 * Execute the full automated 8-stage ERP installation pipeline.
 * Supports dependency injection (`fetchImpl`, `execCommand`, `healthPollIntervalMs`)
 * for deterministic automated testing and dry runs.
 */
export async function runInstallationPipeline(params) {
  const {
    jbtUrl,
    token,
    installDir = defaultInstallDir(),
    webPort = 3000,
    apiPort = 4000,
    dbPort = 3306,
    domain = "",
    adminEmail = "",
    adminPassword = "",
    adminName = "ERP Administrator",
    skipDocker = false,
    onEvent = () => {},
    fetchImpl = fetch,
    execCommand = runCommand,
    ensureDocker = ensureDockerRuntime,
    healthPollIntervalMs = 2000,
    healthMaxAttempts = 45,
    dockerWaitMs,
  } = params;

  const origin = String(jbtUrl || "").replace(/\/+$/, "");
  let telemetryUrl = `${origin}/api/installer/v1/telemetry`;
  const emit = (type, data) => onEvent({ type, ts: new Date().toISOString(), ...data });
  const log = (line, level = "info") => emit("log", { line, level });
  const stage = async (id, status, pct, message, extra = {}) => {
    emit("stage", { stage: id, status, progressPct: pct, message, ...extra });
    await sendTelemetry(
      telemetryUrl,
      token,
      { stage: id, status: status === "error" ? "error" : status === "done" ? "ok" : "info", progressPct: pct, message, ...extra },
      fetchImpl,
    );
  };

  try {
    // Decide the break-glass password up front: a typed password is always honoured; it is only generated when
    // blank. An unusable one fails now, not after a long image pull.
    const adminCreds = resolveAdminPassword(adminPassword);
    log(
      adminCreds.source === "user"
        ? "Break-glass admin password: using the password you entered."
        : "Break-glass admin password: none entered, a strong one will be generated.",
    );

    // ── Stage 1: Fetch & verify signed Release Manifest ──────────────────────────
    await stage("manifest", "running", 8, "Authenticating bootstrap token with JBT Online...");
    const manRes = await fetchImpl(`${origin}/api/installer/v1/manifest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Connection: "close" },
      body: JSON.stringify({ token, os: os.platform(), arch: os.arch(), hostname: os.hostname() }),
    });
    const manJson = await manRes.json().catch(() => ({}));
    if (!manRes.ok || !manJson.manifest) {
      throw new Error(manJson.error || `JBT manifest fetch failed (HTTP ${manRes.status})`);
    }
    const manifest = manJson.manifest;
    telemetryUrl = manifest.telemetryUrl || telemetryUrl;

    if (!verifyManifestEd25519(manifest)) {
      throw new Error("Ed25519 signature verification failed on JBT Release Manifest. Aborting for security.");
    }
    log(`Verified Ed25519 Release Manifest v${manifest.appVersion} for ${String(manifest.product).toUpperCase()}`, "ok");
    emit("manifest", {
      manifest: {
        ...manifest,
        activation: { ...manifest.activation, licenseKey: manifest.activation?.licenseKey ? "[AUTO-PROVISIONED]" : null },
        ...(manifest.registry ? { registry: { server: manifest.registry.server, username: manifest.registry.username, token: "[REDACTED]" } } : {}),
      },
    });
    await stage("manifest", "done", 12, `Verified ${String(manifest.product).toUpperCase()} subscription for ${manifest.organization?.businessName || "Organization"}`);

    // ── Stage 2: Preflight checks + Docker self-heal ─────────────────────────────
    await stage("preflight", "running", 16, "Running host preflight & Docker diagnostics...");
    if (!skipDocker) {
      await stage("preflight", "running", 18, "Ensuring Docker Engine / Desktop meets the required version...");
      const dockerReady = await ensureDocker({
        execCommand,
        log,
        waitMs: dockerWaitMs,
      });
      log(`Docker self-heal complete: ${dockerReady.detail}`, "ok");
    }
    const preflight = await runPreflightChecks({ webPort, apiPort, dbPort, installDir, execCommand });
    emit("preflight", { preflight });
    if (!skipDocker && !preflight.dockerAvailable) {
      throw new Error(
        preflight.docker?.detail ||
          "Docker Engine / Docker Desktop is required, must be running, and must meet the minimum version to launch the ERP stack.",
      );
    }
    log(`Preflight passed on ${preflight.platform}/${preflight.arch} (${preflight.hostname})`, "ok");
    await stage("preflight", "done", 22, "Host preflight & Docker prerequisite verified");

    // ── Stage 3: Download & SHA-256 verify deployment bundle ─────────────────────
    await stage("download", "running", 28, "Downloading verified ERP deployment bundle from JBT Online...");
    const bundleRes = await fetchImpl(manifest.artifacts.bundleUrl, { headers: { Connection: "close" } });
    if (!bundleRes.ok) {
      throw new Error(`Failed to download deployment bundle (HTTP ${bundleRes.status})`);
    }
    const bundleJson = await bundleRes.json();
    const canonical = JSON.stringify({ version: bundleJson.version, files: bundleJson.files });
    const actualSha = crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
    if (actualSha !== manifest.artifacts.bundleSha256) {
      throw new Error(`Bundle SHA-256 mismatch! Expected ${manifest.artifacts.bundleSha256.slice(0, 12)}, got ${actualSha.slice(0, 12)}`);
    }
    const bundleFiles = bundleJson.files || {};
    if (!bundleFiles["docker-compose.yml"]) {
      throw new Error("Deployment bundle from JBT Online is missing docker-compose.yml. Please retry or contact support.");
    }

    await fs.mkdir(installDir, { recursive: true });
    for (const [fileName, content] of Object.entries(bundleFiles)) {
      const safeName = path.basename(fileName);
      await fs.writeFile(path.join(installDir, safeName), String(content), "utf8");
      log(`Extracted ${safeName} (verified)`, "info");
    }
    const pinWrite = await writeHostPackagePinsFile(installDir, manifest.packagePins);
    log(
      pinWrite.count > 0
        ? `Wrote ${pinWrite.count} Host package pin(s) → ${HOST_PACKAGE_PINS_FILE}`
        : `Wrote empty Host package pins file (lease sync will entitle packages after activation)`,
      "info",
    );
    await stage("download", "done", 38, `Downloaded & verified ${Object.keys(bundleJson.files || {}).length} deployment files (SHA-256 OK)`);

    // ── Stage 4: Generate cryptographic secrets & .env ───────────────────────────
    await stage("configure", "running", 44, "Generating cryptographic secrets & hardened .env...");
    const envPath = path.join(installDir, ".env");
    const existingEnvText = await fs.readFile(envPath, "utf8").catch(() => "");
    const reusedSecrets = Boolean(parseEnvText(existingEnvText).DB_PASSWORD);
    const envText = generateEnvFile(manifest, { webPort, apiPort, dbPort, domain }, existingEnvText);
    await fs.writeFile(envPath, envText, { mode: 0o600 });
    log(
      `Provisioned ${envPath} (APP_PRODUCT=auto, pinned Ed25519 key${reusedSecrets ? ", reused existing secrets" : ""})`,
      "ok",
    );
    await stage("configure", "done", 50, reusedSecrets ? "Configuration refreshed (existing secrets kept)" : "Configuration & encryption secrets generated");

    // ── Stage 5: Pull Docker images ──────────────────────────────────────────────
    const composeArgsBase = ["compose", "-f", path.join(installDir, "docker-compose.yml"), "--env-file", path.join(installDir, ".env")];
    if (domain) composeArgsBase.push("--profile", "caddy");

    // A leftover MySQL volume was initialised with DIFFERENT passwords than the ones just generated, so the API
    // could never log in ("Access denied for user 'justx_erp'") and `compose up` would fail. Fail fast and clearly.
    if (!skipDocker && !reusedSecrets) {
      const project = path.basename(installDir).toLowerCase().replace(/[^a-z0-9_-]/g, "");
      const volumeName = `${project}_mysql_data`;
      const vol = await execCommand("docker", ["volume", "inspect", "--format", "{{.Name}}", volumeName]).catch(() => null);
      if (vol && vol.code === 0 && String(vol.stdout || "").trim() === volumeName) {
        throw new Error(
          `A previous installation's database volume "${volumeName}" already exists but its passwords are not in this install folder. ` +
            `To install fresh, remove the old data first: docker compose -f "${path.join(installDir, "docker-compose.yml")}" down -v ` +
            `(this deletes the old ERP database), then run the installer again - or install into a different folder.`,
        );
      }
    }

    if (!skipDocker) {
      await stage("pull", "running", 58, "Pulling Justxsystems ERP & MySQL 8.4 container images...");
      // Private images: log in with the read-only credentials from the signed manifest, log out right after.
      const reg = manifest.registry;
      let loggedIn = false;
      if (reg && reg.server && reg.username && reg.token) {
        const loginRes = await execCommand("docker", ["login", reg.server, "-u", reg.username, "--password-stdin"], { input: reg.token });
        if (loginRes.code !== 0) {
          throw new Error(`Registry login to ${reg.server} failed - the read-only token on the JBT server is invalid or expired. Contact Justxsystems support.`);
        }
        loggedIn = true;
        log(`Authenticated to container registry ${reg.server} (read-only)`, "ok");
      }

      const pullFilter = createDockerPullFilter({
        log: (line, level) => log(`[docker pull] ${line}`, level),
        progress: (p) => emit("pull", { progress: p }),
      });
      const pulled = await pullComposeImages({
        execCommand,
        composeArgsBase,
        installDir,
        onLine: (l) => pullFilter.push(l),
        log,
        retryDelayMs: Math.min(4000, Math.max(0, healthPollIntervalMs * 2 || 4000)),
      });
      const pullRes = pulled.result;
      pullFilter.flush();
      if (loggedIn) await execCommand("docker", ["logout", reg.server]).catch(() => undefined);
      if (!pulled.ok) {
        if (pullFilter.deniedImages.size > 0) {
          throw new Error(
            `Container registry denied access to: ${[...pullFilter.deniedImages].join(", ")}. ` +
              "The images are private (or not published yet) and this installer has no registry credentials - contact Justxsystems support, then retry.",
          );
        }
        throw new Error(`docker compose pull failed (exit ${pullRes.code}): ${summarizeDockerFailure(pullRes)}`);
      }
      await stage("pull", "done", 70, "Container images pulled & ready");

      // ── Stage 6: Start stack ───────────────────────────────────────────────────
      await stage("bringup", "running", 76, "Starting MySQL, ERP API & Web containers...");
      let upRes = await execCommand("docker", [...composeArgsBase, "up", "-d"], {
        cwd: installDir,
        onLine: (l) => log(`[docker up] ${l}`),
      });
      for (let attempt = 1; attempt <= 3 && upRes.code !== 0 && isTransientDockerPullFailure(dockerFailureDetail(upRes)); attempt++) {
        log(`Container start self-heal retry ${attempt}/3: ${summarizeDockerFailure(upRes)}`, "warn");
        await new Promise((r) => setTimeout(r, Math.min(4000, Math.max(0, healthPollIntervalMs * 2 || 4000)) * attempt));
        upRes = await execCommand("docker", [...composeArgsBase, "up", "-d"], {
          cwd: installDir,
          onLine: (l) => log(`[docker up] ${l}`),
        });
      }
      if (upRes.code !== 0) {
        const tail = (s) => String(s || "").trim().split(/\r?\n/).slice(-8).join(" | ").slice(0, 700);
        const apiLogs = await execCommand("docker", [...composeArgsBase, "logs", "--tail", "12", "api"]).catch(() => null);
        throw new Error(
          `docker compose up failed (exit ${upRes.code}): ${tail(upRes.stderr)}` +
            (apiLogs && (apiLogs.stdout || apiLogs.stderr) ? ` -- API log: ${tail(apiLogs.stdout || apiLogs.stderr)}` : ""),
        );
      }
      await stage("bringup", "done", 84, "ERP containers started");
    } else {
      log("Skipping Docker execution (skipDocker=true)", "info");
      await stage("pull", "done", 70, "Container runtime ready");
      await stage("bringup", "done", 84, "ERP services started");
    }

    // ── Stage 7: Wait for ERP API Health ─────────────────────────────────────────
    const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
    const appUrl = domain
      ? `https://${domain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`
      : `http://127.0.0.1:${webPort}`;

    await stage("health", "running", 88, `Waiting for ERP API at ${apiBaseUrl}/api/health...`);
    const health = await waitForErpHealth(apiBaseUrl, {
      fetchImpl,
      intervalMs: healthPollIntervalMs,
      maxAttempts: healthMaxAttempts,
      onPoll: (attempt, max) => {
        if (attempt === 1 || attempt % 5 === 0) {
          log(`Health check probe ${attempt}/${max} (${apiBaseUrl}/api/health)...`);
        }
      },
    });
    if (!health.ok) {
      throw new Error(`ERP server did not become healthy at ${apiBaseUrl}/api/health after ${health.attempts} checks.`);
    }
    log(`ERP API is healthy after ${health.attempts} probe(s)!`, "ok");
    await stage("health", "done", 92, "ERP server healthy & accepting requests");

    // ── Stage 8: Auto-activate license & register shortcuts ──────────────────────
    await stage("activate", "running", 95, "Activating JBT ERP license & configuring Break-Glass Admin...");
    const effectiveAdminEmail =
      (adminEmail || manifest.organization?.email || "admin@erp.local").trim().toLowerCase();
    const effectiveAdminPassword = adminCreds.password;

    const act = await activateInstalledErp({
      apiBaseUrl,
      manifest,
      installerToken: token,
      adminEmail: effectiveAdminEmail,
      adminName,
      adminPassword: effectiveAdminPassword,
      fetchImpl,
      retryDelayMs: Math.min(3000, healthPollIntervalMs * 2 || 3000),
      onRetry: (attempt, reason) => log(`License activation self-heal retry ${attempt}: ${reason}`, "warn"),
    });
    const activated = act.activated;
    if (activated) {
      log(act.alreadySetUp ? "ERP was already activated - nothing to do." : "Auto-activated ERP license & created Break-Glass Admin account!", "ok");
    } else {
      log(`Auto-activation did not complete: ${act.reason}`, "warn");
      log(`Finish it with one command (no manual form): node engine.mjs --activate --jbt-url ${origin} --token <your kit token> --install-dir "${installDir}"`, "warn");
    }
    if (activated && !act.alreadySetUp) {
      await writeFirstLoginFile(installDir, { appUrl, email: effectiveAdminEmail, password: effectiveAdminPassword }).catch(() => undefined);
    }

    // Optional: import SaaS tool packs dropped into installDir/tool-packs (non-fatal).
    let toolPacks = { attempted: 0, imported: 0, skipped: 0, failures: [] };
    if (activated) {
      try {
        const { importToolPacksAfterActivate } = await import(new URL("./tool-packs.mjs", import.meta.url));
        toolPacks = await importToolPacksAfterActivate({
          installDir,
          apiBaseUrl,
          fetchImpl,
          log,
          adminEmail: effectiveAdminEmail,
          adminPassword: effectiveAdminPassword,
        });
        if (toolPacks.attempted) {
          log(
            `Tool packs: imported ${toolPacks.imported}/${toolPacks.attempted} (skipped ${toolPacks.skipped}, failed ${toolPacks.failures.length})`,
            toolPacks.failures.length ? "warn" : "ok",
          );
        }
      } catch (err) {
        log(`Tool pack stage skipped: ${err instanceof Error ? err.message : String(err)}`, "warn");
      }
    }

    const productLabel =
      manifest.product === "suite" ? "IMS + BOS Suite" : String(manifest.product || "ERP").toUpperCase();
    const shortcutPath = await createOsLaunchShortcut(installDir, appUrl, productLabel);
    if (shortcutPath) log(`Created desktop launch shortcut: ${shortcutPath}`, "ok");
    const uninstallers = await writeUninstallLaunchers(installDir);
    if (uninstallers.length) log(`Uninstaller available: ${uninstallers[0]}`, "ok");

    await sendTelemetry(
      telemetryUrl,
      token,
      {
        stage: "completed",
        status: "ok",
        progressPct: 100,
        installedUrl: appUrl,
        message: `Justxsystems ${productLabel} installed and running at ${appUrl}`,
      },
      fetchImpl,
    );

    const summary = {
      ok: true,
      product: manifest.product,
      productLabel,
      appVersion: manifest.appVersion,
      installDir,
      appUrl,
      apiBaseUrl,
      activated,
      activationError: activated ? null : act.reason,
      adminEmail: effectiveAdminEmail,
      adminPassword: act.alreadySetUp ? null : effectiveAdminPassword,
      adminPasswordSource: adminCreds.source,
      alreadySetUp: Boolean(act.alreadySetUp),
      shortcutPath,
      toolPacks,
    };
    emit("stage", { stage: "activate", status: "done", progressPct: 100, message: "Installation complete! Your ERP is live." });
    emit("completed", { summary });
    return summary;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`ERROR: ${message}`, "error");
    await sendTelemetry(
      telemetryUrl,
      token,
      { stage: "failed", status: "error", error: message, message },
      fetchImpl,
    );
    emit("failed", { error: message });
    throw err;
  }
}

function renderInstallerHtml(bootstrap) {
  const safeJson = JSON.stringify(bootstrap).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Justxsystems ERP — Interactive Setup Wizard</title>
<style>
  :root {
    --bg: #050816;
    --panel: rgba(15, 23, 42, 0.72);
    --border: rgba(148, 163, 184, 0.16);
    --text: #f8fafc;
    --muted: #94a3b8;
    --indigo: #6366f1;
    --cyan: #22d3ee;
    --emerald: #10b981;
    --amber: #f59e0b;
    --rose: #f43f5e;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background:
      radial-gradient(900px 500px at 10% -10%, rgba(99, 102, 241, 0.25), transparent 60%),
      radial-gradient(800px 450px at 90% 10%, rgba(34, 211, 238, 0.18), transparent 55%),
      radial-gradient(700px 400px at 50% 110%, rgba(16, 185, 129, 0.15), transparent 60%),
      var(--bg);
    color: var(--text);
    display: flex;
    justify-content: center;
    padding: 28px 16px 48px;
  }
  .shell {
    width: 100%;
    max-width: 1180px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .card {
    background: var(--panel);
    backdrop-filter: blur(18px);
    border: 1px solid var(--border);
    border-radius: 20px;
    padding: 22px 24px;
    box-shadow: 0 24px 60px rgba(2, 6, 23, 0.55);
  }
  .hero {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .orb {
    width: 48px;
    height: 48px;
    flex: none;
    border-radius: 10px;
    background: linear-gradient(135deg, var(--indigo), var(--cyan));
    display: grid;
    place-items: center;
    font-weight: 800;
    font-size: 18px;
    box-shadow: 0 0 28px rgba(99, 102, 241, 0.55);
  }
  .orb img {
    width: 32px;
    height: 32px;
    border-radius: 4px;
    object-fit: contain;
  }
  .logo-zoom {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .prod-logos {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .prod-logos img {
    width: 32px;
    height: 32px;
    border-radius: 3px;
    object-fit: contain;
  }
  .logo-fallback {
    height: 32px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid rgba(34, 211, 238, 0.35);
    background: rgba(34, 211, 238, 0.12);
    color: #a5f3fc;
    font-size: 12px;
    font-weight: 700;
  }
  h1 { margin: 0; font-size: 21px; letter-spacing: -0.02em; }
  .sub { margin: 3px 0 0; font-size: 13px; color: var(--muted); }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid rgba(99, 102, 241, 0.35);
    background: rgba(99, 102, 241, 0.14);
    color: #c7d2fe;
  }
  .grid-2 {
    display: grid;
    grid-template-columns: 1.15fr 0.85fr;
    gap: 18px;
  }
  @media (max-width: 820px) { .grid-2 { grid-template-columns: 1fr; } }
  .check-list { display: grid; gap: 10px; margin-top: 12px; }
  .check {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    border-radius: 12px;
    background: rgba(2, 6, 23, 0.45);
    border: 1px solid rgba(148, 163, 184, 0.12);
    font-size: 13px;
  }
  .dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
  .dot.ok { background: var(--emerald); box-shadow: 0 0 10px var(--emerald); }
  .dot.warn { background: var(--amber); box-shadow: 0 0 10px var(--amber); }
  .dot.error { background: var(--rose); box-shadow: 0 0 10px var(--rose); }
  .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 11px; }
  .field label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); font-weight: 600; }
  .field input {
    background: rgba(2, 6, 23, 0.65);
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 10px;
    padding: 9px 12px;
    color: var(--text);
    font-size: 13px;
    outline: none;
  }
  .field input:focus { border-color: var(--cyan); box-shadow: 0 0 0 3px rgba(34, 211, 238, 0.16); }
  .row-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .btn-primary {
    width: 100%;
    border: none;
    border-radius: 14px;
    padding: 13px 18px;
    font-size: 14px;
    font-weight: 700;
    color: #fff;
    cursor: pointer;
    background: linear-gradient(135deg, var(--indigo), #4f46e5 55%, var(--cyan));
    box-shadow: 0 12px 30px rgba(79, 70, 229, 0.45);
    transition: transform 0.15s ease, opacity 0.15s ease;
  }
  .btn-primary:hover:not(:disabled) { transform: translateY(-1px); }
  .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn-launch {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    text-decoration: none;
    background: linear-gradient(135deg, #059669, var(--emerald), #34d399);
    color: #022c22;
    font-weight: 800;
    padding: 14px 24px;
    border-radius: 14px;
    box-shadow: 0 12px 32px rgba(16, 185, 129, 0.45);
  }
  .progress-wrap {
    display: flex;
    align-items: center;
    gap: 20px;
    margin-bottom: 16px;
  }
  .ring { position: relative; width: 88px; height: 88px; flex-shrink: 0; }
  .ring svg { transform: rotate(-90deg); width: 88px; height: 88px; }
  .ring-val {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 19px;
    font-weight: 800;
  }
  .timeline { display: grid; gap: 8px; }
  .step {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    border-radius: 11px;
    font-size: 13px;
    background: rgba(2, 6, 23, 0.42);
    border: 1px solid rgba(148, 163, 184, 0.1);
  }
  .step.running { border-color: rgba(34, 211, 238, 0.55); background: rgba(34, 211, 238, 0.08); }
  .step.done { border-color: rgba(16, 185, 129, 0.4); }
  .step.error { border-color: rgba(244, 63, 94, 0.55); background: rgba(244, 63, 94, 0.09); }
  /* ── Live installation log: terminal-style, full width ─────────────────────── */
  .log-card { padding: 0; overflow: hidden; border-color: rgba(34, 211, 238, 0.28); }
  .log-bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px 14px;
    padding: 12px 18px;
    background: linear-gradient(180deg, rgba(8, 20, 38, 0.95), rgba(4, 12, 26, 0.95));
    border-bottom: 1px solid rgba(34, 211, 238, 0.2);
  }
  .log-dots { display: inline-flex; gap: 6px; }
  .log-dots i { width: 10px; height: 10px; border-radius: 50%; display: block; }
  .log-dots i:nth-child(1) { background: #f43f5e; }
  .log-dots i:nth-child(2) { background: #f59e0b; }
  .log-dots i:nth-child(3) { background: #10b981; }
  .log-title {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12.5px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #a5f3fc;
    font-weight: 700;
  }
  .log-live {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 11px; font-weight: 700; letter-spacing: 0.1em; color: #6ee7b7;
  }
  .log-live::before {
    content: ""; width: 7px; height: 7px; border-radius: 50%;
    background: #10b981; box-shadow: 0 0 10px #10b981; animation: logpulse 1.4s ease-in-out infinite;
  }
  .log-live.idle { color: var(--muted); }
  .log-live.idle::before { background: #64748b; box-shadow: none; animation: none; }
  @keyframes logpulse { 50% { opacity: 0.25; } }
  .log-spacer { flex: 1; }
  .log-count { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 11.5px; color: var(--muted); }
  .log-count b { font-weight: 700; }
  .log-count .e { color: #fb7185; }
  .log-count .w { color: #fcd34d; }
  .log-tool {
    border: 1px solid rgba(148, 163, 184, 0.28);
    background: rgba(15, 23, 42, 0.7);
    color: #e2e8f0;
    border-radius: 8px;
    padding: 5px 11px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .log-tool:hover { border-color: var(--cyan); color: #fff; }
  .log-tool.on { border-color: var(--cyan); background: rgba(34, 211, 238, 0.14); color: #a5f3fc; }
  .console {
    position: relative;
    background:
      repeating-linear-gradient(0deg, rgba(34, 211, 238, 0.025) 0, rgba(34, 211, 238, 0.025) 1px, transparent 1px, transparent 3px),
      #030712;
    padding: 12px 6px 14px;
    font-family: "JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 13px;
    line-height: 1.65;
    height: 440px;
    min-height: 260px;
    max-height: 85vh;
    resize: vertical;
    overflow-y: auto;
    color: #cbd5e1;
  }
  .console::-webkit-scrollbar { width: 10px; }
  .console::-webkit-scrollbar-thumb { background: rgba(34, 211, 238, 0.25); border-radius: 8px; }
  .ll {
    display: grid;
    grid-template-columns: 74px 66px 1fr;
    gap: 10px;
    align-items: baseline;
    padding: 1px 14px 1px 12px;
    border-left: 3px solid transparent;
    word-break: break-word;
  }
  .ll:hover { background: rgba(148, 163, 184, 0.06); }
  .ll .t { color: #475569; font-size: 11.5px; }
  .ll .tag {
    font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
    text-align: center; border-radius: 5px; padding: 1px 0;
    color: #94a3b8; background: rgba(148, 163, 184, 0.12);
  }
  .ll .m { color: #cbd5e1; white-space: pre-wrap; }
  .ll.ok { border-left-color: #10b981; }
  .ll.ok .m { color: #86efac; }
  .ll.ok .tag { color: #6ee7b7; background: rgba(16, 185, 129, 0.16); }
  .ll.warn { border-left-color: #f59e0b; background: rgba(245, 158, 11, 0.06); }
  .ll.warn .m { color: #fde68a; }
  .ll.warn .tag { color: #fcd34d; background: rgba(245, 158, 11, 0.18); }
  .ll.error { border-left-color: #f43f5e; background: rgba(244, 63, 94, 0.09); }
  .ll.error .m { color: #fecdd3; font-weight: 600; }
  .ll.error .tag { color: #fb7185; background: rgba(244, 63, 94, 0.2); }
  .ll.docker .tag { color: #67e8f9; background: rgba(34, 211, 238, 0.14); }
  .ll.sys .tag { color: #c4b5fd; background: rgba(139, 92, 246, 0.16); }
  .ll.stage { margin-top: 8px; border-left-color: var(--cyan); background: rgba(34, 211, 238, 0.07); }
  .ll.stage .m { color: #a5f3fc; font-weight: 700; }
  .ll.stage .tag { color: #a5f3fc; background: rgba(34, 211, 238, 0.18); }
  .ll.live { border-left-color: var(--cyan); background: rgba(34, 211, 238, 0.05); }
  .pull-bar { height: 6px; border-radius: 6px; background: rgba(148, 163, 184, 0.18); margin-top: 5px; overflow: hidden; }
  .pull-bar i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, var(--indigo), var(--cyan)); transition: width 0.35s ease; }
  .console.errors-only .ll:not(.error):not(.warn):not(.stage) { display: none; }
  @media (max-width: 700px) { .ll { grid-template-columns: 60px 1fr; } .ll .tag { display: none; } }
  .ok-banner {
    display: none;
    flex-direction: column;
    gap: 14px;
    border-color: rgba(16, 185, 129, 0.45);
    background: linear-gradient(135deg, rgba(6, 78, 59, 0.42), rgba(15, 23, 42, 0.8));
  }
  .cred-box {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 10px;
    padding: 12px;
    border-radius: 12px;
    background: rgba(2, 6, 23, 0.55);
    font-size: 12.5px;
  }
</style>
</head>
<body>
<div class="shell">
  <div class="card hero">
    <div class="brand">
      <div class="orb logo-zoom">
        <img id="justx-logo" alt="Justxsystems" width="32" height="32" onerror="this.style.display='none';this.parentNode.textContent='JX'" />
      </div>
      <div>
        <h1>Justxsystems ERP Setup</h1>
        <p class="sub" id="org-subtitle">Connecting to JBT Online Control Plane…</p>
      </div>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <span class="prod-logos" id="prod-logos"></span>
      <span class="pill" id="sku-pill">Slim Online Installer v${INSTALLER_ENGINE_VERSION}</span>
      <span class="pill" style="border-color:rgba(34,211,238,0.35);background:rgba(34,211,238,0.12);color:#a5f3fc">Ed25519 Verified</span>
    </div>
  </div>

  <div class="card ok-banner" id="complete-card">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px">
      <div>
        <h2 style="margin:0;font-size:20px;color:#6ee7b7">Your Justxsystems ERP is Live!</h2>
        <p class="sub" id="complete-sub">All services are healthy and your license has been activated automatically.</p>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <a class="btn-launch" id="launch-link" href="#" target="_blank" rel="noopener">Launch ERP Application &rarr;</a>
        <button type="button" id="finish-btn" style="padding:11px 16px;border-radius:11px;border:1px solid rgba(148,163,184,0.3);background:rgba(15,23,42,0.7);color:#e2e8f0;font-weight:600;font-size:13px;cursor:pointer">Finish &amp; Clean Up</button>
      </div>
    </div>
    <div class="cred-box" id="cred-box"></div>
  </div>

  <div class="grid-2">
    <div class="card">
      <h2 style="margin:0;font-size:15px">1. Deployment Configuration</h2>
      <p class="sub" style="margin-bottom:14px">Pre-filled from your JBT subscription. Click Start to automate everything.</p>
      <div class="field">
        <label>Install Directory</label>
        <input id="installDir" />
      </div>
      <div class="row-3">
        <div class="field"><label>Web Port</label><input id="webPort" type="number" value="3000" /></div>
        <div class="field"><label>API Port</label><input id="apiPort" type="number" value="4000" /></div>
        <div class="field"><label>MySQL Port</label><input id="dbPort" type="number" value="3306" /></div>
      </div>
      <div class="field">
        <label>Break-Glass Admin Email</label>
        <input id="adminEmail" type="email" placeholder="admin@yourcompany.com" />
      </div>
      <div class="field">
        <label>Break-Glass Admin Password (${ADMIN_PASSWORD_MIN_LENGTH}-${ADMIN_PASSWORD_MAX_LENGTH} characters - leave blank to auto-generate a strong one)</label>
        <input id="adminPassword" type="password" autocomplete="new-password" maxlength="${ADMIN_PASSWORD_MAX_LENGTH}" placeholder="Your own password, or blank to auto-generate" />
      </div>
      <div class="field">
        <label>Optional HTTPS Domain (enables automatic Let's Encrypt TLS via Caddy)</label>
        <input id="domain" placeholder="erp.yourcompany.com (optional)" />
      </div>
      <button class="btn-primary" id="start-btn">Start Automated ERP Installation &rarr;</button>
      <p class="sub" id="auto-note" style="display:none;margin-top:8px"></p>

      <h3 style="margin:18px 0 4px;font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:0.06em">System Preflight</h3>
      <div class="check-list" id="preflight-list">
        <div class="check"><span>Inspecting system hardware, ports & Docker…</span><span class="dot warn"></span></div>
      </div>
    </div>

    <div class="card">
      <div class="progress-wrap">
        <div class="ring">
          <svg viewBox="0 0 88 88">
            <circle cx="44" cy="44" r="36" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="7" />
            <circle id="ring-arc" cx="44" cy="44" r="36" fill="none" stroke="url(#g)" stroke-width="7"
              stroke-linecap="round" stroke-dasharray="226.2" stroke-dashoffset="226.2" />
            <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6366f1"/><stop offset="100%" stop-color="#22d3ee"/></linearGradient></defs>
          </svg>
          <div class="ring-val" id="ring-pct">0%</div>
        </div>
        <div>
          <h2 style="margin:0;font-size:16px" id="status-title">Ready to Install</h2>
          <p class="sub" id="status-msg">Zero-touch automated pipeline ready.</p>
        </div>
      </div>

      <div class="timeline" id="timeline"></div>
    </div>
  </div>

  <div class="card log-card">
    <div class="log-bar">
      <span class="log-dots" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="log-title">Live Installation Log</span>
      <span class="log-live idle" id="log-live">IDLE</span>
      <span class="log-spacer"></span>
      <span class="log-count" id="log-count"><b>0</b> lines</span>
      <button type="button" class="log-tool" id="log-errors">Errors only</button>
      <button type="button" class="log-tool on" id="log-follow">Auto-scroll</button>
      <button type="button" class="log-tool" id="log-copy">Copy log</button>
    </div>
    <div class="console" id="console" role="log" aria-live="polite"></div>
  </div>
</div>

<script>
  const BOOT = ${safeJson};
  const STAGES = ${JSON.stringify(PIPELINE_STAGES)};
  const state = { running: false, stageStatus: {} };

  const originBase = String(BOOT.jbtUrl || "").replace(/[/]+$/, ""); // no backslash: this block lives inside a template literal
  const jxLogoEl = document.getElementById("justx-logo");
  if (jxLogoEl && originBase) jxLogoEl.src = originBase + "/icons/justx-logo.png";

  // One badge per selected edition, using each product's own app icon (the same ones the JBT tool market shows).
  // BOS must NOT use its bare "mark" glyph: that is the Justxsystems logo and looks identical to the brand orb.
  function productLogo(label, title, src) {
    const wrap = document.createElement("span");
    wrap.className = "logo-zoom";
    wrap.title = title;
    const img = document.createElement("img");
    img.alt = label;
    img.width = 32;
    img.height = 32;
    // If the icon cannot be loaded, show the edition name instead of a broken image or the wrong logo.
    img.onerror = function () { wrap.className = "logo-zoom logo-fallback"; wrap.textContent = label; };
    img.src = src;
    wrap.appendChild(img);
    return wrap;
  }

  function renderProductLogos(prod) {
    const host = document.getElementById("prod-logos");
    if (!host || !originBase) return;
    const p = String(prod || "").toLowerCase();
    host.textContent = "";
    if (p === "ims" || p === "suite") {
      host.appendChild(productLogo("IMS", "Inventory Management System", originBase + "/icons/IMS/justx-invoice-icon.svg"));
    }
    if (p === "bos" || p === "suite") {
      host.appendChild(productLogo("BOS", "Business Operating System", originBase + "/icons/BOS/png/app-light/bos-app-light-64.png"));
    }
  }

  document.getElementById("installDir").value = BOOT.defaultInstallDir || "";
  document.getElementById("org-subtitle").textContent = "JBT Control Plane: " + BOOT.jbtUrl;
  if (BOOT.product) renderProductLogos(BOOT.product);

  function renderTimeline() {
    const el = document.getElementById("timeline");
    el.innerHTML = STAGES.map(s => {
      const st = state.stageStatus[s.id] || "pending";
      const icon = st === "done" ? "✓" : st === "running" ? "◌" : st === "error" ? "✕" : "•";
      return '<div class="step ' + st + '"><span>' + icon + ' &nbsp;' + s.label + '</span><span style="font-size:11px;color:#94a3b8">' + st.toUpperCase() + '</span></div>';
    }).join("");
  }

  function setProgress(pct, title, msg) {
    const p = Math.max(0, Math.min(100, Number(pct || 0)));
    document.getElementById("ring-pct").textContent = p + "%";
    document.getElementById("ring-arc").style.strokeDashoffset = String(226.2 * (1 - p / 100));
    if (title) document.getElementById("status-title").textContent = title;
    if (msg) document.getElementById("status-msg").textContent = msg;
  }

  // ── Live log (terminal style) ──────────────────────────────────────────────
  const logState = { lines: [], errors: 0, warns: 0, follow: true, pullEl: null };
  const consoleEl = document.getElementById("console");

  function fmtTime(ts) {
    const d = ts ? new Date(ts) : new Date();
    return isNaN(d.getTime()) ? "--:--:--" : d.toTimeString().slice(0, 8);
  }

  function updateLogCount() {
    let html = "<b>" + logState.lines.length + "</b> lines";
    if (logState.warns) html += " &middot; <b class='w'>" + logState.warns + "</b> warn";
    if (logState.errors) html += " &middot; <b class='e'>" + logState.errors + "</b> error";
    document.getElementById("log-count").innerHTML = html;
  }

  function setLogLive(on) {
    const el = document.getElementById("log-live");
    el.textContent = on ? "LIVE" : "IDLE";
    el.className = "log-live" + (on ? "" : " idle");
  }

  function scrollLog() {
    if (logState.follow) consoleEl.scrollTop = consoleEl.scrollHeight;
  }

  function appendLog(line, level, ts, kind) {
    let text = String(line || "");
    let tag = "INFO";
    let cls = "";
    const dockerPrefix = ["[docker pull] ", "[docker up] "].find((p) => text.indexOf(p) === 0);
    if (dockerPrefix) { tag = "DOCKER"; cls = "docker"; text = text.slice(dockerPrefix.length); }
    else if (kind === "stage") { tag = "STAGE"; cls = "stage"; }
    else if (/^(Verified|Preflight|Extracted|Provisioned|Health|ERP API)/.test(text)) { tag = "SYS"; cls = "sys"; }
    if (level === "ok") { cls = (cls ? cls + " " : "") + "ok"; if (tag === "INFO") tag = "OK"; }
    else if (level === "warn") { cls = (cls ? cls + " " : "") + "warn"; logState.warns++; tag = "WARN"; }
    else if (level === "error") { cls = (cls ? cls + " " : "") + "error"; logState.errors++; tag = "ERROR"; }

    const row = document.createElement("div");
    row.className = "ll " + cls;
    const t = document.createElement("span"); t.className = "t"; t.textContent = fmtTime(ts);
    const g = document.createElement("span"); g.className = "tag"; g.textContent = tag;
    const msg = document.createElement("span"); msg.className = "m"; msg.textContent = text;
    row.appendChild(t); row.appendChild(g); row.appendChild(msg);
    consoleEl.appendChild(row);
    logState.lines.push(fmtTime(ts) + "  " + tag.padEnd(6) + "  " + text);
    updateLogCount();
    scrollLog();
  }

  function updatePullLive(p) {
    if (!p) return;
    if (!logState.pullEl) {
      const row = document.createElement("div");
      row.className = "ll live";
      row.innerHTML = "<span class='t'></span><span class='tag' style='color:#67e8f9;background:rgba(34,211,238,0.14)'>PULL</span>" +
        "<span class='m'><span class='pull-txt'></span><div class='pull-bar'><i></i></div></span>";
      consoleEl.appendChild(row);
      logState.pullEl = row;
    }
    const pct = p.layersTotal ? Math.round((p.layersDone / p.layersTotal) * 100) : 0;
    logState.pullEl.querySelector(".t").textContent = fmtTime();
    logState.pullEl.querySelector(".pull-txt").textContent =
      "Pulling image layers  " + p.layersDone + "/" + p.layersTotal + " ready  -  " + p.bytesLabel + " downloaded  (" + pct + "%)";
    logState.pullEl.querySelector(".pull-bar i").style.width = pct + "%";
    scrollLog();
  }

  document.getElementById("log-follow").addEventListener("click", (e) => {
    logState.follow = !logState.follow;
    e.currentTarget.classList.toggle("on", logState.follow);
    if (logState.follow) scrollLog();
  });
  document.getElementById("log-errors").addEventListener("click", (e) => {
    consoleEl.classList.toggle("errors-only");
    e.currentTarget.classList.toggle("on", consoleEl.classList.contains("errors-only"));
  });
  document.getElementById("log-copy").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    try { await navigator.clipboard.writeText(logState.lines.join(String.fromCharCode(10))); btn.textContent = "Copied!"; }
    catch { btn.textContent = "Copy failed"; }
    setTimeout(() => { btn.textContent = "Copy log"; }, 1500);
  });
  appendLog("Installer ready. Review the settings above, then start the installation.", "info");

  function renderPreflight(pf) {
    const el = document.getElementById("preflight-list");
    el.innerHTML = (pf.checks || []).map(c =>
      '<div class="check"><div><div style="font-weight:600">' + c.label + '</div><div style="font-size:11.5px;color:#94a3b8">' + c.detail + '</div></div><span class="dot ' + c.status + '"></span></div>'
    ).join("");
  }

  async function loadPreflight() {
    const r = await fetch("/api/preflight");
    const d = await r.json();
    renderPreflight(d);
  }

  const es = new EventSource("/api/events");
  es.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "stage") {
      state.stageStatus[msg.stage] = msg.status;
      if (msg.status === "running") { setLogLive(true); appendLog(msg.message, "info", msg.ts, "stage"); }
      if (msg.stage === "pull" && msg.status === "done" && logState.pullEl) {
        logState.pullEl.classList.remove("live");
        logState.pullEl = null;
      }
      renderTimeline();
      setProgress(msg.progressPct, msg.status === "done" && msg.progressPct === 100 ? "Installation Complete" : "Installing ERP…", msg.message);
    } else if (msg.type === "manifest" && msg.manifest) {
      const m = msg.manifest;
      renderProductLogos(m.product);
      document.getElementById("sku-pill").textContent = "Edition: " + String(m.product || "ERP").toUpperCase();
      document.getElementById("org-subtitle").textContent = (m.organization?.businessName || "Organization") + " · Release v" + m.appVersion;
      if (!document.getElementById("adminEmail").value && m.organization?.email) {
        document.getElementById("adminEmail").value = m.organization.email;
      }
    } else if (msg.type === "preflight" && msg.preflight) {
      renderPreflight(msg.preflight);
    } else if (msg.type === "log") {
      appendLog(msg.line, msg.level, msg.ts);
    } else if (msg.type === "pull") {
      updatePullLive(msg.progress);
    } else if (msg.type === "completed" && msg.summary) {
      setLogLive(false);
      const s = msg.summary;
      setProgress(100, "ERP Ready!", "Live at " + s.appUrl);
      const card = document.getElementById("complete-card");
      card.style.display = "flex";
      document.getElementById("launch-link").href = s.appUrl;
      var esc = function (v) { return String(v == null ? "" : v).replace(/[&<>]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]; }); };
      document.getElementById("complete-sub").textContent = s.activated
        ? s.productLabel + " v" + s.appVersion + " is running locally and activated."
        : s.productLabel + " v" + s.appVersion + " is running, but automatic activation did not finish: " + (s.activationError || "unknown reason") + " - open the app URL and complete /setup.";
      document.getElementById("cred-box").innerHTML =
        '<div><div style="color:#94a3b8;font-size:11px">APPLICATION URL</div><div style="font-weight:700">' + esc(s.appUrl) + '</div></div>' +
        (s.activated && s.adminPassword
          ? '<div><div style="color:#94a3b8;font-size:11px">BREAK-GLASS ADMIN</div><div style="font-weight:700">' + esc(s.adminEmail) + '</div></div>' +
            '<div><div style="color:#94a3b8;font-size:11px">ADMIN PASSWORD (' + (s.adminPasswordSource === "user" ? "the one you entered" : "auto-generated") + ", also saved in first-login.txt)" + '</div><div style="font-weight:700;font-family:monospace">' + esc(s.adminPassword) + '</div></div>'
          : '') +
        (s.activated && s.alreadySetUp
          ? '<div style="grid-column:1/-1"><div style="color:#fbbf24;font-size:12px">This data already had an administrator from a previous install, so the password you entered was NOT applied. Sign in with your existing admin email and password.</div></div>'
          : '') +
        '<div><div style="color:#94a3b8;font-size:11px">INSTALL FOLDER</div><div style="font-weight:700">' + esc(s.installDir) + '</div></div>';
      document.getElementById("start-btn").disabled = false;
      document.getElementById("start-btn").textContent = "Re-run Setup";
    } else if (msg.type === "failed") {
      setLogLive(false);
      setProgress(0, "Setup Failed", msg.error || "Check logs below");
      document.getElementById("start-btn").disabled = false;
      document.getElementById("start-btn").textContent = "Retry Automated Installation";
    }
  };

  const PW_MIN = ${ADMIN_PASSWORD_MIN_LENGTH};
  const PW_MAX = ${ADMIN_PASSWORD_MAX_LENGTH};
  // Mirrors validateAdminPassword() in the engine: a typed password is used exactly as entered, never swapped.
  function checkPassword(v) {
    if (!v || !v.trim()) return null; // blank = auto-generate
    if (v.length < PW_MIN) return "The admin password must be at least " + PW_MIN + " characters (you entered " + v.length + "). Use a longer one, or leave it blank to auto-generate a strong password.";
    if (v.length > PW_MAX) return "The admin password must be at most " + PW_MAX + " characters (you entered " + v.length + ").";
    if (v !== v.trim()) return "The admin password must not start or end with a space (the sign-in form ignores them). Remove the spaces at the ends.";
    return null;
  }

  async function startInstall() {
    if (state.running) return;
    const pwEl = document.getElementById("adminPassword");
    const pwProblem = checkPassword(pwEl.value);
    if (pwProblem) {
      stopAutoStart(pwProblem);
      appendLog(pwProblem, "error");
      pwEl.focus();
      return;
    }
    state.running = true;
    document.getElementById("start-btn").disabled = true;
    document.getElementById("start-btn").textContent = "Installing… Please keep this tab open";
    consoleEl.innerHTML = "";
    logState.lines = []; logState.errors = 0; logState.warns = 0; logState.pullEl = null;
    updateLogCount();
    setLogLive(true);
    const body = {
      installDir: document.getElementById("installDir").value,
      webPort: Number(document.getElementById("webPort").value || 3000),
      apiPort: Number(document.getElementById("apiPort").value || 4000),
      dbPort: Number(document.getElementById("dbPort").value || 3306),
      adminEmail: document.getElementById("adminEmail").value,
      adminPassword: document.getElementById("adminPassword").value,
      domain: document.getElementById("domain").value,
    };
    const r = await fetch("/api/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      state.running = false;
      document.getElementById("start-btn").disabled = false;
      document.getElementById("start-btn").textContent = "Start Automated ERP Installation →";
      setLogLive(false);
      let reason = "The installer could not start (HTTP " + r.status + ").";
      try { const j = await r.json(); if (j && j.error) reason = j.error; } catch {}
      stopAutoStart(reason);
      appendLog(reason, "error");
    }
  }

  // Auto-start grace period: let the user review/edit the fields and click Start themselves.
  // If nobody touches anything for AUTO_START_SECONDS, continue automatically. Any edit restarts the wait.
  const AUTO_START_SECONDS = 60;
  const autoNote = document.getElementById("auto-note");
  const configInputs = ["installDir", "webPort", "apiPort", "dbPort", "adminEmail", "adminPassword", "domain"]
    .map((id) => document.getElementById(id));
  let autoTimer = null;
  let autoLeft = AUTO_START_SECONDS;

  function stopAutoStart(message) {
    if (autoTimer) clearInterval(autoTimer);
    autoTimer = null;
    if (message) {
      autoNote.textContent = message;
      autoNote.style.display = "block";
    } else {
      autoNote.style.display = "none";
    }
  }

  function renderAutoNote() {
    autoNote.textContent = "Review or edit the settings above. Installation starts automatically in " + autoLeft +
      "s - or click Start now. Editing any field restarts this timer.";
    autoNote.style.display = "block";
  }

  function beginAutoStart() {
    stopAutoStart();
    autoLeft = AUTO_START_SECONDS;
    renderAutoNote();
    autoTimer = setInterval(() => {
      autoLeft -= 1;
      if (autoLeft <= 0) {
        stopAutoStart("Starting installation...");
        startInstall();
      } else {
        renderAutoNote();
      }
    }, 1000);
  }

  document.getElementById("start-btn").addEventListener("click", () => {
    stopAutoStart();
    startInstall();
  });
  if (BOOT.autoStart) {
    configInputs.forEach((el) => {
      if (!el) return;
      el.addEventListener("input", () => { if (autoTimer) beginAutoStart(); });
      el.addEventListener("focus", () => { if (autoTimer) beginAutoStart(); });
    });
  }
  document.getElementById("finish-btn").addEventListener("click", async () => {
    const btn = document.getElementById("finish-btn");
    btn.disabled = true;
    btn.textContent = "Cleaning up…";
    try { await fetch("/api/shutdown", { method: "POST" }); } catch {}
    btn.textContent = "Installer closed — you can close this tab";
  });
  renderTimeline();
  loadPreflight().then(() => {
    if (BOOT.autoStart) beginAutoStart();
  });
</script>
</body>
</html>`;
}

/**
 * Create the local interactive installer HTTP + SSE server.
 */
export function createInstallerServer(opts) {
  const sseClients = new Set();
  const history = [];
  let running = false;
  let lastSummary = null;

  const broadcast = (event) => {
    history.push(event);
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "GET" && u.pathname === "/") {
      const html = renderInstallerHtml({
        jbtUrl: opts.jbtUrl,
        defaultInstallDir: opts.installDir || defaultInstallDir(),
        autoStart: Boolean(opts.autoStart),
        product: opts.product || "",
      });
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(html);
      return;
    }

    if (req.method === "GET" && u.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && u.pathname === "/api/preflight") {
      const pf = await runPreflightChecks({
        installDir: opts.installDir || defaultInstallDir(),
        execCommand: opts.execCommand,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(pf));
      return;
    }

    if (req.method === "GET" && u.pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      for (const h of history) {
        res.write(`data: ${JSON.stringify(h)}\n\n`);
      }
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (req.method === "GET" && u.pathname === "/api/status") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ running, summary: lastSummary, eventCount: history.length }));
      return;
    }

    if (req.method === "POST" && u.pathname === "/api/start") {
      if (running) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Installation already in progress" }));
        return;
      }
      let raw = "";
      for await (const chunk of req) raw += chunk.toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      const passwordProblem = validateAdminPassword(body.adminPassword);
      if (passwordProblem) {
        // Reject up front so the typed password is never silently swapped for a generated one.
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: passwordProblem, field: "adminPassword" }));
        return;
      }
      running = true;
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ started: true }));

      runInstallationPipeline({
        jbtUrl: opts.jbtUrl,
        token: opts.token,
        installDir: body.installDir || opts.installDir || defaultInstallDir(),
        webPort: body.webPort || 3000,
        apiPort: body.apiPort || 4000,
        dbPort: body.dbPort || 3306,
        domain: body.domain || "",
        adminEmail: body.adminEmail || "",
        adminPassword: body.adminPassword || "",
        skipDocker: Boolean(opts.skipDocker),
        fetchImpl: opts.fetchImpl,
        execCommand: opts.execCommand,
        healthPollIntervalMs: opts.healthPollIntervalMs,
        healthMaxAttempts: opts.healthMaxAttempts,
        onEvent: broadcast,
      })
        .then((summary) => {
          lastSummary = summary;
        })
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
      return;
    }

    if (req.method === "POST" && u.pathname === "/api/shutdown") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      setTimeout(() => {
        server.close(() => {
          if (opts.onShutdown) opts.onShutdown();
        });
      }, 150);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  return server;
}

function openBrowserUrl(targetUrl) {
  try {
    let child;
    if (process.platform === "win32") {
      child = spawn("cmd", ["/c", "start", "", targetUrl], { detached: true, stdio: "ignore", windowsHide: true });
    } else if (process.platform === "darwin") {
      child = spawn("open", [targetUrl], { detached: true, stdio: "ignore" });
    } else {
      child = spawn("xdg-open", [targetUrl], { detached: true, stdio: "ignore" });
    }
    child.on("error", () => {});
    child.unref();
  } catch {
    /* ignore in headless environments */
  }
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

async function runUninstallCli(args) {
  const installDir = String(args["install-dir"] || defaultInstallDir());
  const yes = Boolean(args.yes);
  let mode = args.purge ? "purge" : args["keep-data"] ? "keep-data" : "";
  console.log(`\n🧹 Justxsystems ERP Uninstaller v${INSTALLER_ENGINE_VERSION}`);
  console.log(`   Install folder: ${installDir}\n`);

  if (!mode && !yes && process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log("  1) Uninstall the app but KEEP my data (database & files). Re-installing later restores everything.");
      console.log("  2) Remove EVERYTHING, including the database (a backup is saved first).\n");
      const choice = (await rl.question("Choose 1 or 2 [1]: ")).trim();
      mode = choice === "2" ? "purge" : "keep-data";
      if (mode === "purge" && !args["no-backup"]) {
        console.log(`\n  A database backup will be saved to: ${args["backup-dir"] || path.join(os.homedir(), "Justxsystems-ERP-backups")}`);
      }
      if (mode === "purge") {
        const typed = (await rl.question('\nThis permanently deletes the ERP data. Type DELETE to continue: ')).trim();
        if (typed !== "DELETE") {
          console.log("Cancelled. Nothing was changed.");
          return;
        }
      }
    } finally {
      rl.close();
    }
  }
  if (!mode) mode = "keep-data";
  if (mode === "purge" && !yes && !process.stdin.isTTY) {
    console.error("Refusing to purge data non-interactively without --yes.");
    process.exit(2);
  }

  try {
    const summary = await runUninstall({
      installDir,
      mode,
      backup: !args["no-backup"],
      force: Boolean(args.force),
      ...(args["backup-dir"] ? { backupDir: String(args["backup-dir"]) } : {}),
      releaseLicense: !args["no-license-release"],
      onEvent: (ev) => {
        if (ev.type === "step" && ev.status === "running") console.log(`• ${ev.message}`);
        if (ev.type === "log") console.log(`    ${ev.level === "warn" ? "⚠ " : ""}${ev.line}`);
      },
    });
    if (summary.clean) console.log(`\n✅ Uninstall complete (${summary.dataKept ? "data kept" : "everything removed"}).`);
    else console.log("\n⚠ Uninstall finished, but some items could not be removed - see the warnings above, then run the uninstaller again.");
    if (summary.backupPath) console.log(`   Backup: ${summary.backupPath}`);
    if (summary.warnings.length) console.log(`   ${summary.warnings.length} warning(s) - see above.`);
    if (summary.clean) console.log("   You can run a fresh install any time.\n");
    if (!summary.clean) process.exitCode = 3;
  } catch (err) {
    console.error("\n❌ Uninstall stopped:", err?.message || err);
    process.exit(1);
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  let jbtUrl = args["jbt-url"] || process.env.JBT_INSTALLER_URL || "";
  let token = args.token || process.env.JBT_INSTALLER_TOKEN || "";
  let product = String(args.product || process.env.JBT_INSTALLER_PRODUCT || "").toLowerCase();

  if (args["token-file"]) {
    const raw = JSON.parse(await fs.readFile(String(args["token-file"]), "utf8"));
    jbtUrl = jbtUrl || raw.jbtUrl || "";
    token = token || raw.token || "";
    product = product || String(raw.product || "").toLowerCase();
  }

  if (args.uninstall) {
    await runUninstallCli(args);
    return;
  }

  if (args.packages) {
    const action = String(args.packages === true ? args.action || "list" : args.packages).toLowerCase();
    const installDir = String(args["install-dir"] || defaultInstallDir());
    const env = parseEnvText(await fs.readFile(path.join(installDir, ".env"), "utf8").catch(() => ""));
    const apiPort = Number(args["api-port"] || env.API_PORT || 4000);
    const apiBaseUrl = String(args["api-url"] || `http://127.0.0.1:${apiPort}`);
    console.log(`\n📦 Justx Host packages (${action}) via ${apiBaseUrl}\n`);
    if (action === "pins") {
      const pinsPath = path.join(installDir, HOST_PACKAGE_PINS_FILE);
      const raw = await fs.readFile(pinsPath, "utf8").catch(() => null);
      if (!raw) {
        console.log(`No ${HOST_PACKAGE_PINS_FILE} in ${installDir} yet.`);
        return;
      }
      console.log(raw);
      return;
    }
    try {
      const result = await runHostPackageAction({
        apiBaseUrl,
        action,
        toolId: String(args["tool-id"] || args.tool || ""),
        cookie: String(args.cookie || process.env.ONPREM_ADMIN_COOKIE || ""),
      });
      console.log(JSON.stringify(result, null, 2));
    } catch (err) {
      console.error(`\n❌ Package ${action} failed:`, err?.message || err);
      console.error("   Sign in as IT Admin, then pass --cookie '<session cookie>' (or set ONPREM_ADMIN_COOKIE).");
      console.error("   Or manage packages in the web UI: /onprem-admin?tab=packages\n");
      process.exit(1);
    }
    return;
  }

  if (!jbtUrl || !token) {
    console.error("Usage: node engine.mjs --jbt-url <https://...> --token <jbt_inst_...> [--headless] [--auto-start]");
    console.error("       node engine.mjs --packages list|install|disable|uninstall|pins [--tool-id <id>] [--api-url <url>] [--cookie <session>]");
    process.exit(1);
  }

  if (args.activate) {
    console.log("\n🔑 Activating your running Justxsystems ERP...\n");
    try {
      const r = await runActivateExisting({
        jbtUrl,
        token,
        installDir: args["install-dir"] || defaultInstallDir(),
        adminEmail: String(args["admin-email"] || ""),
        adminPassword: String(args["admin-password"] || ""),
        onEvent: (ev) => ev.type === "log" && console.log(`   ${ev.line}`),
      });
      if (!r.ok) {
        console.error(`\n❌ Activation did not complete: ${r.reason}`);
        process.exit(1);
      }
      console.log(`\n✅ ${r.alreadySetUp ? "ERP was already activated." : "ERP is activated."} Open: ${r.appUrl}`);
      if (r.adminPassword) {
        console.log(`   Admin email:    ${r.adminEmail}`);
        console.log(`   Admin password: ${r.adminPassword}`);
        if (r.loginFile) console.log(`   (also saved to ${r.loginFile})`);
      }
      console.log("");
    } catch (err) {
      console.error("\n❌ Activation failed:", err?.message || err);
      process.exit(1);
    }
    return;
  }

  if (args.headless) {
    console.log(`\n🚀 Justxsystems ERP Slim Installer v${INSTALLER_ENGINE_VERSION} (Headless Mode)\n`);
    const summary = await runInstallationPipeline({
      jbtUrl,
      token,
      installDir: args["install-dir"] || defaultInstallDir(),
      webPort: Number(args["web-port"] || 3000),
      apiPort: Number(args["api-port"] || 4000),
      dbPort: Number(args["db-port"] || 3306),
      domain: String(args.domain || ""),
      adminEmail: String(args["admin-email"] || ""),
      adminPassword: String(args["admin-password"] || ""),
      onEvent: (ev) => {
        if (ev.type === "stage") console.log(`[${String(ev.progressPct).padStart(3)}%] ${ev.stage}: ${ev.message}`);
        if (ev.type === "log") console.log(`      ${ev.line}`);
      },
    });
    console.log(`\n✅ Justxsystems ${summary.productLabel} is live at: ${summary.appUrl}`);
    if (!summary.activated) console.log(`   ⚠ Not activated yet: ${summary.activationError}`);
    else if (summary.adminPassword) {
      console.log(`   Break-Glass Admin: ${summary.adminEmail}`);
      console.log(`   Admin Password:    ${summary.adminPassword}   (also saved in ${path.join(summary.installDir, "first-login.txt")})\n`);
    }
    if (args["token-file"]) await fs.unlink(String(args["token-file"])).catch(() => {});
    return;
  }

  const server = createInstallerServer({
    jbtUrl,
    token,
    product,
    installDir: args["install-dir"] || defaultInstallDir(),
    autoStart: args["auto-start"] !== "false",
    onShutdown: async () => {
      if (args["token-file"]) await fs.unlink(String(args["token-file"])).catch(() => {});
      process.exit(0);
    },
  });

  await new Promise((resolve) => server.listen(Number(args.port || 0), "127.0.0.1", resolve));
  const addr = server.address();
  const uiUrl = `http://127.0.0.1:${addr.port}`;
  console.log(`\n✨ Justxsystems ERP Interactive Installer running at ${uiUrl}`);
  console.log(`   Opening your browser automatically... (Press Ctrl+C to exit after setup)\n`);
  if (!args["no-browser"]) openBrowserUrl(uiUrl);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error("\n❌ Installation failed:", err?.message || err);
    process.exit(1);
  });
}
