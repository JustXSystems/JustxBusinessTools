#!/usr/bin/env node
/**
 * Host-side operator helper: ensure a local on-prem ERP API is up, issue a one-time
 * reset link, wait until /login/reset finishes token verification, then open the
 * "Choose a new password" page in the default browser.
 *
 * Usage:
 *   node deploy/onprem/reset-password.mjs --email you@company.com
 *   node deploy/onprem/reset-password.mjs --email you@company.com --no-open
 *   npm run onprem:reset-password:open -- --email you@company.com
 */
import { spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COMPOSE_DIR = __dirname;
const DEFAULT_EMAIL = process.env.ONPREM_RESET_EMAIL || "santhosh.hs@justxsystems.com";

function argValue(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1] ?? "").trim() : "";
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    shell: false,
    ...opts,
  });
  return {
    ok: res.status === 0,
    status: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function docker(args, opts = {}) {
  return run("docker", args, opts);
}

function compose(args, opts = {}) {
  return docker(["compose", ...args], { cwd: COMPOSE_DIR, ...opts });
}

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

function fail(msg, code = 1) {
  process.stderr.write(`\n${msg}\n`);
  process.exit(code);
}

function ensureEnvFile() {
  const envPath = path.join(COMPOSE_DIR, ".env");
  if (fs.existsSync(envPath)) return envPath;
  const example = path.join(COMPOSE_DIR, ".env.onprem.example");
  if (!fs.existsSync(example)) fail(`Missing ${envPath} and ${example}`);
  fail(
    `Missing ${envPath}.\nCopy .env.onprem.example to .env, fill DB_PASSWORD / MYSQL_ROOT_PASSWORD / ONPREM_ENCRYPTION_KEY, then re-run.`,
  );
}

function listComposeService(service) {
  const res = docker([
    "ps",
    "--filter",
    `label=com.docker.compose.service=${service}`,
    "--format",
    "{{json .}}",
  ]);
  if (!res.ok) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        return null;
      }
      const labels = row.Labels || "";
      const labelMap = Object.fromEntries(
        String(labels)
          .split(",")
          .map((pair) => {
            const i = pair.indexOf("=");
            if (i < 0) return null;
            return [pair.slice(0, i), pair.slice(i + 1)];
          })
          .filter(Boolean),
      );
      const status = row.Status || "";
      return {
        id: row.ID || row.Id || "",
        name: row.Names || row.Name || "",
        status,
        project: labelMap["com.docker.compose.project"] || "",
        workingDir: labelMap["com.docker.compose.project.working_dir"] || "",
        ports: row.Ports || "",
        healthy: /\(healthy\)/i.test(status),
        running: /^Up\b/i.test(status),
      };
    })
    .filter(Boolean);
}

function listComposeApis() {
  return listComposeService("api");
}

function listComposeWebs() {
  return listComposeService("web");
}

function pickPreferredApi(apis) {
  const running = apis.filter((a) => a.running);
  if (!running.length) return null;
  const score = (a) => {
    let s = 0;
    if (a.healthy) s += 100;
    if (/justxsystems-erp/i.test(a.project) || /justxsystems-erp/i.test(a.name)) s += 50;
    if (/onprem/i.test(a.project) || /onprem/i.test(a.name)) s += 40;
    if (/4000/.test(a.ports)) s += 10;
    return s;
  };
  return [...running].sort((a, b) => score(b) - score(a))[0] ?? null;
}

function hostPortFromPublish(ports, containerPort) {
  // e.g. 127.0.0.1:3000->3000/tcp
  const re = new RegExp(`(?:([\\d.]+|localhost):)?(\\d+)->${containerPort}\\b`);
  const m = String(ports).match(re);
  if (!m) return null;
  return { host: m[1] || "127.0.0.1", port: Number(m[2]) };
}

function webBaseForProject(project) {
  const webs = listComposeWebs().filter((w) => w.project === project && w.running);
  const web = webs[0];
  if (!web) return "http://127.0.0.1:3000";
  const pub = hostPortFromPublish(web.ports, 3000);
  if (!pub) return "http://127.0.0.1:3000";
  const host = pub.host === "0.0.0.0" ? "127.0.0.1" : pub.host;
  return `http://${host}:${pub.port}`;
}

async function waitHttpOk(url, { attempts = 60, delayMs = 2000, label = url } = {}) {
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.ok || (res.status >= 200 && res.status < 500)) {
        log(`  OK  ${label} (HTTP ${res.status})`);
        return true;
      }
      log(`  …  ${label} HTTP ${res.status} (${i}/${attempts})`);
    } catch (err) {
      log(`  …  ${label} not ready (${i}/${attempts}): ${err instanceof Error ? err.message : err}`);
    }
    await sleep(delayMs);
  }
  return false;
}

async function ensureApiRunning() {
  let apis = listComposeApis();
  let api = pickPreferredApi(apis);
  if (api?.healthy || api?.running) {
    log(`Using running API container: ${api.name} (project=${api.project || "?"})`);
    return api;
  }

  ensureEnvFile();
  log("No healthy ERP API found. Starting deploy/onprem stack…");
  const up = compose(["up", "-d"], { stdio: "inherit" });
  if (!up.ok) {
    // Port conflict is the common case — prefer an already-bound foreign stack if one appeared.
    apis = listComposeApis();
    api = pickPreferredApi(apis);
    if (api) {
      log(`Compose up reported an error, but found API ${api.name}; continuing with it.`);
      return api;
    }
    fail(
      "Failed to start deploy/onprem. If port 3000/4000 is already allocated, stop the other stack or set WEB_PORT/API_PORT in deploy/onprem/.env.",
      up.status,
    );
  }

  log("Waiting for API health…");
  for (let i = 1; i <= 60; i++) {
    apis = listComposeApis();
    api = pickPreferredApi(apis);
    if (api?.healthy) {
      log(`API healthy: ${api.name}`);
      return api;
    }
    if (api?.running) log(`  …  ${api.name} ${api.status} (${i}/60)`);
    else log(`  …  waiting for api container (${i}/60)`);
    await sleep(2000);
  }
  fail("API container did not become healthy in time. Check: docker compose -f deploy/onprem/docker-compose.yml ps");
}

function issueResetLink(apiName, email) {
  const res = docker(
    ["exec", apiName, "npm", "run", "onprem:reset-password", "--", "--email", email],
    { encoding: "utf8" },
  );
  const out = `${res.stdout}${res.stderr}`;
  if (!res.ok) {
    process.stderr.write(out);
    fail(`Password reset command failed in ${apiName}`, res.status);
  }
  process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);

  const match = out.match(/https?:\/\/[^\s]+\/login\/reset#token=[^\s]+/i);
  if (!match) fail("Could not parse reset URL from container output.");
  return match[0].trim();
}

function rewriteResetUrl(printedUrl, webBase) {
  try {
    const u = new URL(printedUrl);
    const base = new URL(webBase);
    u.protocol = base.protocol;
    u.host = base.host;
    return u.toString();
  } catch {
    return printedUrl;
  }
}

function extractToken(resetUrl) {
  const hash = resetUrl.includes("#") ? resetUrl.split("#")[1] : "";
  return new URLSearchParams(hash).get("token")?.trim() || "";
}

async function validateToken(webBase, token) {
  const endpoint = `${webBase.replace(/\/+$/, "")}/api/auth/password-reset/validate`;
  // Prefer host-published web proxy; fall back to direct API publish if needed.
  const tryUrls = [endpoint];
  const apis = listComposeApis();
  const api = pickPreferredApi(apis);
  if (api) {
    const pub = hostPortFromPublish(api.ports, 4000);
    if (pub) {
      const host = pub.host === "0.0.0.0" ? "127.0.0.1" : pub.host;
      tryUrls.push(`http://${host}:${pub.port}/api/auth/password-reset/validate`);
    }
  }

  let lastErr = "";
  for (const url of tryUrls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.valid) {
        log(`Token verified for ${data.email || "account"} (expires ${data.expiresAt || "soon"}).`);
        return { ok: true, data };
      }
      lastErr = data.error || data.code || `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  return { ok: false, error: lastErr };
}

function openBrowser(url) {
  const platform = process.platform;
  try {
    if (platform === "win32") {
      // `start` is a cmd built-in; empty title arg required.
      execFileSync("cmd", ["/c", "start", "", url], { stdio: "ignore" });
      return;
    }
    if (platform === "darwin") {
      execFileSync("open", [url], { stdio: "ignore" });
      return;
    }
    execFileSync("xdg-open", [url], { stdio: "ignore" });
  } catch (err) {
    log(`Could not open browser automatically: ${err instanceof Error ? err.message : err}`);
    log(`Open this URL manually:\n  ${url}`);
  }
}

async function main() {
  const email = (argValue("email") || DEFAULT_EMAIL).toLowerCase();
  const noOpen = hasFlag("no-open");
  if (!email || !email.includes("@")) fail("Pass --email you@company.com");

  log(`On-prem password reset for ${email}`);
  const api = await ensureApiRunning();
  const webBase = webBaseForProject(api.project);
  log(`Web base: ${webBase}`);

  log("Waiting for web login page…");
  const webReady = await waitHttpOk(`${webBase}/login`, { label: `${webBase}/login` });
  if (!webReady) fail(`Web UI not reachable at ${webBase}. Is the web container up?`);

  log("Issuing one-time reset link…");
  const printed = issueResetLink(api.name, email);
  const resetUrl = rewriteResetUrl(printed, webBase);
  const token = extractToken(resetUrl);
  if (!token) fail("Reset URL is missing #token=… fragment.");

  log("Completing link verification against the API…");
  const validated = await validateToken(webBase, token);
  if (!validated.ok) {
    fail(`Token verification failed: ${validated.error || "unknown error"}. Link was:\n  ${resetUrl}`);
  }

  log("\nPassword reset page is ready (step 2 — Choose a new password):");
  log(`  ${resetUrl}\n`);

  if (!noOpen) {
    log("Opening browser…");
    openBrowser(resetUrl);
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
