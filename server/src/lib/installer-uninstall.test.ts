import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error ESM zero-dependency installer engine outside server/src
import { assertSafeUninstallDir, resolveComposeProject, runUninstall, writeUninstallLaunchers } from "../../../installer/engine.mjs";

type Call = { cmd: string; args: string[] };
type Result = { code: number; stdout: string; stderr: string };

/** Fake docker: tracks which named volumes "exist" and records every call. */
function makeDocker(opts: { volumes: string[]; running?: boolean; releaseJson?: string; undeletableVolumes?: boolean }) {
  const volumes = new Set(opts.volumes);
  const calls: Call[] = [];
  const exec = async (cmd: string, args: string[], o?: { stdoutFile?: string }): Promise<Result> => {
    calls.push({ cmd, args });
    const ok = (stdout = ""): Result => ({ code: 0, stdout, stderr: "" });
    if (args[0] === "version") return ok("27.0.0");
    if (args[0] === "volume" && args[1] === "inspect") {
      const name = args[args.length - 1];
      return volumes.has(name) ? ok(name) : { code: 1, stdout: "", stderr: "no such volume" };
    }
    if (args[0] === "volume" && args[1] === "ls") return ok([...volumes].join("\n"));
    if (args[0] === "volume" && args[1] === "rm") {
      if (!opts.undeletableVolumes) volumes.delete(args[args.length - 1]);
      return ok();
    }
    if (args.includes("down") && args.includes("-v") && !opts.undeletableVolumes) {
      volumes.clear();
      return ok();
    }
    if (args.includes("ps") && args.includes("-q")) return ok(opts.running === false ? "" : "abc123");
    if (args.includes("exec") && args.includes("api")) return ok(opts.releaseJson ?? '{"ok":true,"released":true}');
    if (args.includes("exec") && args.includes("mysql")) {
      if (o?.stdoutFile) await fs.writeFile(o.stdoutFile, Buffer.alloc(500, 1));
      return ok();
    }
    return ok();
  };
  return { exec, calls, volumes };
}

describe("installer uninstaller", () => {
  let tmp: string;
  let installDir: string;
  let home: string;
  const project = "justx-test-erp";

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "justx-uninstall-"));
    home = path.join(tmp, "home");
    installDir = path.join(tmp, "apps", project);
    await fs.mkdir(path.join(home, "Desktop"), { recursive: true });
    await fs.mkdir(installDir, { recursive: true });
    await fs.writeFile(path.join(installDir, "docker-compose.yml"), "services: {}\n");
    await fs.writeFile(
      path.join(installDir, ".env"),
      "ONPREM_HOST_ID=onprem-abc\nDB_PASSWORD=secretpw\nONPREM_API_IMAGE=ghcr.io/justxsystems/justx-onprem-api:latest\n",
    );
    await fs.writeFile(path.join(home, "Desktop", "Justxsystems IMS.url"), "[InternetShortcut]\r\nURL=http://127.0.0.1:3000\r\n");
    await fs.writeFile(path.join(home, "Desktop", "Justxsystems Other.url"), "[InternetShortcut]\r\nURL=https://example.com\r\n");
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const base = () => ({
    installDir,
    homeDir: home,
    runtimeDirs: [] as string[],
    backupDir: path.join(tmp, "backups"),
    licenseRetryMs: 0,
    licenseMaxAttempts: 2,
    dockerWaitMs: 0,
    retryDelayMs: 0,
    scheduleCleanup: false,
  });

  it("refuses unsafe directories and derives the compose project", () => {
    expect(() => assertSafeUninstallDir(path.parse(tmp).root, home)).toThrow(/unsafe/);
    expect(() => assertSafeUninstallDir(home, home)).toThrow(/unsafe/);
    expect(resolveComposeProject("C:\\Users\\X\\Justxsystems-ERP")).toBe("justxsystems-erp");
  });

  it("keep-data: removes containers & shortcuts, keeps volumes, .env and releases the license", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`, `${project}_uploads_data`] });
    const summary = await runUninstall({ ...base(), mode: "keep-data", execCommand: d.exec });

    expect(summary.dataKept).toBe(true);
    expect(summary.licenseReleased).toBe(true);
    const down = d.calls.find((c) => c.args.includes("down"));
    expect(down?.args).not.toContain("-v");
    expect(d.volumes.size).toBe(2);
    expect(await fs.readFile(path.join(installDir, ".env"), "utf8")).toContain("DB_PASSWORD=secretpw");
    await expect(fs.access(path.join(home, "Desktop", "Justxsystems IMS.url"))).rejects.toThrow();
    // Foreign shortcut is never touched.
    await fs.access(path.join(home, "Desktop", "Justxsystems Other.url"));
  });

  it("purge: backs up, wipes volumes, removes images and the whole install folder", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`, `${project}_uploads_data`] });
    const summary = await runUninstall({ ...base(), mode: "purge", execCommand: d.exec });

    expect(summary.dataKept).toBe(false);
    expect(summary.installDirRemoved).toBe(true);
    expect(d.volumes.size).toBe(0);
    await expect(fs.access(installDir)).rejects.toThrow();
    expect(summary.backupPath).toBeTruthy();
    const files = await fs.readdir(path.join(tmp, "backups"));
    expect(files.some((f) => f.startsWith("justx_erp-") && f.endsWith(".sql.gz"))).toBe(true);
    expect(files.some((f) => f.startsWith("env-"))).toBe(true);
    // License must be released BEFORE the data is destroyed.
    const iRelease = d.calls.findIndex((c) => c.args.includes("exec") && c.args.includes("api"));
    const iDown = d.calls.findIndex((c) => c.args.includes("down"));
    expect(iRelease).toBeGreaterThanOrEqual(0);
    expect(iRelease).toBeLessThan(iDown);
    expect(d.calls.some((c) => c.args[0] === "rmi")).toBe(true);
  });

  it("purge: keeps .env when the database volume cannot be removed (avoids a poisoned next install)", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`], undeletableVolumes: true });
    const summary = await runUninstall({ ...base(), mode: "purge", backup: false, execCommand: d.exec });

    expect(summary.installDirRemoved).toBe(false);
    expect(await fs.readFile(path.join(installDir, ".env"), "utf8")).toContain("DB_PASSWORD=secretpw");
    expect(summary.warnings.join(" ")).toMatch(/KEPT/);
  });

  it("purge: aborts without deleting anything when the backup fails", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`] });
    const failing = async (cmd: string, args: string[], o?: { stdoutFile?: string }) =>
      args.includes("exec") && args.includes("mysql") ? { code: 1, stdout: "", stderr: "boom" } : d.exec(cmd, args, o);
    await expect(runUninstall({ ...base(), mode: "purge", execCommand: failing })).rejects.toThrow(/backup failed/i);
    expect(d.volumes.size).toBe(1);
    await fs.access(path.join(installDir, ".env"));
  });

  it("force mode: completes the purge even when every backup attempt fails", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`, `${project}_uploads_data`] });
    const failing = async (cmd: string, args: string[], o?: { stdoutFile?: string }) =>
      (args.includes("exec") && args.includes("mysql")) || args[0] === "run" ? { code: 1, stdout: "", stderr: "boom" } : d.exec(cmd, args, o);
    const summary = await runUninstall({ ...base(), mode: "purge", force: true, execCommand: failing });
    expect(summary.backupPath).toBeNull();
    expect(summary.clean).toBe(true);
    expect(d.volumes.size).toBe(0);
    await expect(fs.access(installDir)).rejects.toThrow();
    expect(summary.warnings.join(" ")).toMatch(/NOT be recoverable/);
  });

  it("recovers when `docker compose down` fails: sweeps containers, volumes and networks directly", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`] });
    let downCalls = 0;
    const brokenDown = async (cmd: string, args: string[], o?: { stdoutFile?: string }) => {
      if (args.includes("down")) {
        downCalls += 1;
        return { code: 1, stdout: "", stderr: "compose exploded" };
      }
      return d.exec(cmd, args, o);
    };
    const summary = await runUninstall({ ...base(), mode: "purge", backup: false, execCommand: brokenDown });
    expect(summary.clean).toBe(true);
    expect(d.volumes.size).toBe(0);
    expect(downCalls).toBe(2); // retried once
    expect(d.calls.some((c) => c.args[0] === "volume" && c.args[1] === "rm")).toBe(true);
    await expect(fs.access(installDir)).rejects.toThrow();
  });

  it("starts Docker automatically when it is not running, then completes", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`] });
    let started = false;
    const exec = async (cmd: string, args: string[], o?: { stdoutFile?: string }) =>
      args[0] === "version" && !started ? { code: 1, stdout: "", stderr: "daemon down" } : d.exec(cmd, args, o);
    const summary = await runUninstall({
      ...base(),
      mode: "purge",
      backup: false,
      dockerWaitMs: 30_000,
      startDocker: async () => {
        started = true;
      },
      execCommand: exec,
    });
    expect(started).toBe(true);
    expect(summary.clean).toBe(true);
    expect(d.volumes.size).toBe(0);
  });

  it("keeps a backups folder that lives inside the install folder (UI/helper mode)", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`] });
    await fs.mkdir(path.join(installDir, "backups"), { recursive: true });
    await fs.writeFile(path.join(installDir, "backups", "old.sql.gz"), "x");
    const summary = await runUninstall({
      ...base(),
      mode: "purge",
      backupDir: path.join(installDir, "backups"),
      keepEntries: ["backups"],
      execCommand: d.exec,
    });
    expect(summary.clean).toBe(true);
    expect(await fs.readdir(installDir)).toEqual(["backups"]);
    expect((await fs.readdir(path.join(installDir, "backups"))).some((f) => f.startsWith("justx_erp-"))).toBe(true);
  });

  it("a failed license release is only a warning, never a blocker", async () => {
    const d = makeDocker({ volumes: [`${project}_mysql_data`], releaseJson: '{"ok":false,"error":"Cannot reach license server"}' });
    const summary = await runUninstall({ ...base(), mode: "keep-data", execCommand: d.exec });
    expect(summary.licenseReleased).toBeNull();
    expect(summary.warnings.join(" ")).toMatch(/Cannot reach license server/);
  });

  it("is safe to run twice and when Docker is not running", async () => {
    const noDocker = async () => ({ code: 1, stdout: "", stderr: "Cannot connect to the Docker daemon" });
    const summary = await runUninstall({ ...base(), mode: "purge", execCommand: noDocker });
    expect(summary.warnings.join(" ")).toMatch(/Docker is not available/);
    // Without Docker we cannot prove the volume is gone, so .env (with its passwords) is preserved.
    await fs.access(path.join(installDir, ".env"));
  });

  it("writes offline uninstall launchers next to the install", async () => {
    const written = await writeUninstallLaunchers(installDir);
    expect(written.length).toBeGreaterThanOrEqual(1);
    await fs.access(path.join(installDir, ".installer", "engine.mjs"));
    if (process.platform === "win32") {
      await fs.access(path.join(installDir, "Uninstall-Justxsystems-ERP.cmd"));
      await fs.access(path.join(installDir, "Uninstall Justxsystems ERP.lnk"));
      const ps1 = await fs.readFile(path.join(installDir, ".installer", "uninstall.ps1"), "utf8");
      expect(ps1).toContain("--uninstall --purge --yes --force");
      expect(ps1).toContain("MessageBox");
    }
  });
});
