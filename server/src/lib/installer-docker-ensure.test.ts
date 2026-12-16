import { describe, expect, it } from "vitest";
// @ts-expect-error ESM zero-dependency installer engine outside server/src
import {
  MIN_DOCKER_VERSION,
  compareSemver,
  ensureDockerRuntime,
  parseSemver,
  probeDockerRuntime,
} from "../../../installer/engine.mjs";

type Result = { code: number; stdout: string; stderr: string };
type Call = { cmd: string; args: string[] };

function ok(stdout = ""): Result {
  return { code: 0, stdout, stderr: "" };
}
function fail(stderr = "not found"): Result {
  return { code: 1, stdout: "", stderr };
}

describe("Docker prerequisite self-heal", () => {
  it("parses and compares Docker/Compose semver strings", () => {
    expect(parseSemver("Docker version 27.0.3, build abc")).toEqual({
      major: 27,
      minor: 0,
      patch: 3,
      raw: "27.0.3",
    });
    expect(parseSemver("Docker Compose version v2.29.1")).toEqual({
      major: 2,
      minor: 29,
      patch: 1,
      raw: "2.29.1",
    });
    expect(parseSemver("garbage")).toBeNull();
    expect(compareSemver("24.0.0", MIN_DOCKER_VERSION)).toBe(0);
    expect(compareSemver("23.9.9", "24.0.0")).toBe(-1);
    expect(compareSemver("25.0.0", "24.0.0")).toBe(1);
  });

  it("probes ready Docker as available with version compatibility", async () => {
    const execCommand = async (_cmd: string, args: string[]) => {
      if (args[0] === "--version") return ok("Docker version 27.1.0, build x");
      if (args[0] === "compose") return ok("Docker Compose version v2.29.0");
      if (args[0] === "version") return ok("27.1.0");
      return fail();
    };
    const probe = await probeDockerRuntime({ execCommand });
    expect(probe.ready).toBe(true);
    expect(probe.version).toBe("27.1.0");
    expect(probe.composeVersion).toBe("2.29.0");
    expect(probe.needsInstall).toBe(false);
    expect(probe.needsUpgrade).toBe(false);
  });

  it("flags missing Docker for auto-install", async () => {
    const probe = await probeDockerRuntime({
      execCommand: async () => fail("docker: command not found"),
    });
    expect(probe.ready).toBe(false);
    expect(probe.needsInstall).toBe(true);
    expect(probe.detail).toMatch(/auto-install/i);
  });

  it("flags outdated Docker for upgrade", async () => {
    const execCommand = async (_cmd: string, args: string[]) => {
      if (args[0] === "--version") return ok("Docker version 20.10.21, build x");
      if (args[0] === "compose") return ok("Docker Compose version v2.10.0");
      if (args[0] === "version") return ok("20.10.21");
      return fail();
    };
    const probe = await probeDockerRuntime({ execCommand, minVersion: "24.0.0" });
    expect(probe.ready).toBe(false);
    expect(probe.needsUpgrade).toBe(true);
    expect(probe.versionOk).toBe(false);
    expect(probe.detail).toMatch(/below required/i);
  });

  it("flags installed-but-stopped Docker for start", async () => {
    const execCommand = async (_cmd: string, args: string[]) => {
      if (args[0] === "--version") return ok("Docker version 27.0.0, build x");
      if (args[0] === "compose") return ok("Docker Compose version v2.29.0");
      if (args[0] === "version") return fail("Cannot connect to the Docker daemon");
      return fail();
    };
    const probe = await probeDockerRuntime({ execCommand });
    expect(probe.installed).toBe(true);
    expect(probe.daemonOk).toBe(false);
    expect(probe.needsStart).toBe(true);
    expect(probe.ready).toBe(false);
  });

  it("ensureDockerRuntime returns immediately when already ready", async () => {
    const calls: Call[] = [];
    let installs = 0;
    let starts = 0;
    const execCommand = async (cmd: string, args: string[]) => {
      calls.push({ cmd, args });
      if (args[0] === "--version") return ok("Docker version 27.0.0, build x");
      if (args[0] === "compose") return ok("Docker Compose version v2.29.0");
      if (args[0] === "version") return ok("27.0.0");
      return fail();
    };
    const probe = await ensureDockerRuntime({
      execCommand,
      installDocker: async () => {
        installs += 1;
        return { ok: true, method: "test", code: 0 };
      },
      startDocker: async () => {
        starts += 1;
        return true;
      },
      waitMs: 50,
      pollMs: 10,
    });
    expect(probe.ready).toBe(true);
    expect(installs).toBe(0);
    expect(starts).toBe(0);
    expect(calls.some((c) => c.cmd === "docker")).toBe(true);
  });

  it("ensureDockerRuntime installs missing Docker then verifies before returning", async () => {
    let installed = false;
    let starts = 0;
    const execCommand = async (_cmd: string, args: string[]) => {
      if (!installed) return fail("not found");
      if (args[0] === "--version") return ok("Docker version 27.0.0, build x");
      if (args[0] === "compose") return ok("Docker Compose version v2.29.0");
      if (args[0] === "version") return ok("27.0.0");
      return fail();
    };
    const probe = await ensureDockerRuntime({
      execCommand,
      installDocker: async () => {
        installed = true;
        return { ok: true, method: "test-install", code: 0 };
      },
      startDocker: async () => {
        starts += 1;
        return true;
      },
      waitMs: 200,
      pollMs: 10,
    });
    expect(installed).toBe(true);
    expect(probe.ready).toBe(true);
    expect(probe.version).toBe("27.0.0");
    expect(starts).toBe(0);
  });

  it("ensureDockerRuntime upgrades outdated Docker", async () => {
    let version = "20.10.21";
    const execCommand = async (_cmd: string, args: string[]) => {
      if (args[0] === "--version") return ok(`Docker version ${version}, build x`);
      if (args[0] === "compose") return ok("Docker Compose version v2.10.0");
      if (args[0] === "version") return ok(version);
      return fail();
    };
    let modeSeen = "";
    const probe = await ensureDockerRuntime({
      execCommand,
      minVersion: "24.0.0",
      installDocker: async (opts: { mode?: string }) => {
        modeSeen = String(opts.mode || "");
        version = "27.0.0";
        return { ok: true, method: "test-upgrade", code: 0 };
      },
      startDocker: async () => true,
      waitMs: 200,
      pollMs: 10,
    });
    expect(modeSeen).toBe("upgrade");
    expect(probe.ready).toBe(true);
    expect(probe.version).toBe("27.0.0");
  });

  it("ensureDockerRuntime starts a stopped daemon and waits until ready", async () => {
    let daemonUp = false;
    let starts = 0;
    const execCommand = async (_cmd: string, args: string[]) => {
      if (args[0] === "--version") return ok("Docker version 27.0.0, build x");
      if (args[0] === "compose") return ok("Docker Compose version v2.29.0");
      if (args[0] === "version") return daemonUp ? ok("27.0.0") : fail("daemon down");
      return fail();
    };
    const probe = await ensureDockerRuntime({
      execCommand,
      installDocker: async () => {
        throw new Error("should not install when Docker CLI exists");
      },
      startDocker: async () => {
        starts += 1;
        daemonUp = true;
        return true;
      },
      waitMs: 500,
      pollMs: 20,
    });
    expect(starts).toBeGreaterThanOrEqual(1);
    expect(probe.ready).toBe(true);
  });

  it("ensureDockerRuntime throws when Docker never becomes ready", async () => {
    await expect(
      ensureDockerRuntime({
        execCommand: async () => fail("still missing"),
        installDocker: async () => ({ ok: true, method: "noop", code: 0 }),
        startDocker: async () => false,
        waitMs: 40,
        pollMs: 10,
      }),
    ).rejects.toThrow(/could not be satisfied/i);
  });
});
