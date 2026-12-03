#!/usr/bin/env node
/**
 * Justxsystems On-Premise one-shot uninstall helper.
 *
 * Spawned (detached, outside the compose project) by the `updater` sidecar when an admin clicks
 * "Uninstall" in the web UI. It must live OUTSIDE the project because it removes the project's own
 * containers (including the updater that started it).
 *
 * Runs the shared, self-healing `runUninstall()` from installer/engine.mjs against the bind-mounted install
 * folder (/workspace). A `backups` folder inside the install folder is always preserved so the database
 * backup survives the uninstall.
 *
 * Env: UNINSTALL_MODE (purge|keep-data), COMPOSE_PROJECT_NAME, HOST_WORKSPACE (host path of /workspace).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const enginePath = [path.resolve(here, "../../installer/engine.mjs"), "/app/installer/engine.mjs"].find((p) => fs.existsSync(p));
if (!enginePath) {
  console.error("[uninstall-helper] installer engine not found in this image - update the ERP images and retry.");
  process.exit(2);
}
const { runUninstall } = await import(pathToFileURL(enginePath).href);

const mode = process.env.UNINSTALL_MODE === "keep-data" ? "keep-data" : "purge";
const project = (process.env.COMPOSE_PROJECT_NAME || "").trim() || null;
const hostWorkspace = (process.env.HOST_WORKSPACE || "").trim() || null;
const installDir = "/workspace";
const backupDir = path.join(installDir, "backups");
fs.mkdirSync(backupDir, { recursive: true });
const logFile = path.join(backupDir, `uninstall-${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}.log`);
const out = fs.createWriteStream(logFile, { flags: "a" });
const write = (line) => {
  console.log(line);
  out.write(`${line}\n`);
};

// Give the API a moment to return its HTTP response to the browser before containers start disappearing.
await new Promise((r) => setTimeout(r, 4000));

try {
  const summary = await runUninstall({
    installDir,
    mode,
    force: true,
    backup: true,
    backupDir,
    hostBackupDir: hostWorkspace ? `${hostWorkspace.replace(/[\\/]+$/, "")}/backups` : undefined,
    projectOverride: project,
    keepEntries: ["backups"],
    removeShortcuts: false,
    runtimeDirs: [],
    dockerWaitMs: 0,
    homeDir: "/root",
    scheduleCleanup: false,
    onEvent: (ev) => {
      if (ev.type === "step") write(`[${ev.step}] ${ev.status}: ${ev.message}`);
      if (ev.type === "log") write(`    ${ev.level === "warn" ? "WARN " : ""}${ev.line}`);
    },
  });
  write(`DONE clean=${summary.clean} mode=${summary.mode} backup=${summary.backupPath || "none"} warnings=${summary.warnings.length}`);
  out.end();
  process.exit(0);
} catch (err) {
  write(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
  out.end();
  process.exit(1);
}
