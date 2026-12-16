import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import type { Pool } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateEd25519KeyPair } from "./onprem-license-crypto.js";
import { generateInstallerKitToken, readInstallerEngineAsset } from "./onprem-installer.js";
import { createPublicInstallerRouter } from "../routes/public-installer.js";
// @ts-expect-error ESM zero-dependency installer engine outside server/src
import { createDockerPullFilter, createInstallerServer, generateEnvFile, isTransientDockerPullFailure, pullComposeImages, runInstallationPipeline, verifyManifestEd25519 } from "../../../installer/engine.mjs";

function makeMinimalDb() {
  const tokens: Array<Record<string, unknown>> = [];
  const telemetryLog: Array<Record<string, unknown>> = [];
  const lics: Array<Record<string, unknown>> = [];
  let nextId = 1;
  let nextLic = 100;

  const db = {
    query: async (sql: string, params?: Record<string, unknown>) => {
      const s = sql.replace(/\s+/g, " ").trim().toLowerCase();
      if (s.startsWith("create table")) return [[], []];
      if (s.includes("from business_profiles")) {
        return [[{
          id: 10,
          organization_id: 5,
          business_name: "Vertex Industrial Corp",
          organization_name: "Vertex Group",
          gstin: "29AAACV9999K1Z2",
          email: "it@vertex.test",
        }], []];
      }
      if (s.includes("from profile_tool_licenses")) {
        return [[
          { tool_id: "imsdealer", current_period_end: new Date(Date.now() + 365 * 86_400_000).toISOString() },
          { tool_id: "bos", current_period_end: new Date(Date.now() + 365 * 86_400_000).toISOString() },
        ], []];
      }
      if (s.startsWith("insert into onprem_licenses ")) {
        const id = nextLic++;
        lics.push({
          id,
          organization_id: 5,
          business_profile_id: 10,
          license_key_prefix: params?.prefix ?? "JBT-SUITE",
          product: params?.product ?? "suite",
          status: "active",
          valid_until: params?.validUntil,
          max_users: 25,
          max_branches: 5,
          grace_hours: 24,
          lease_ttl_hours: 4,
          created_at: new Date(),
          updated_at: new Date(),
        });
        return [{ insertId: id }, []];
      }
      if (s.includes("from onprem_licenses") && s.includes("where l.id =")) {
        const found = lics.find((l) => l.id === params?.id);
        return [found ? [{ ...found, organization_name: "Vertex Group", business_name: "Vertex Industrial Corp" }] : [], []];
      }
      if (s.startsWith("insert into onprem_installer_tokens")) {
        const id = nextId++;
        tokens.push({
          id,
          token_prefix: params?.prefix,
          token_hash: params?.hash,
          organization_id: 5,
          business_profile_id: 10,
          product: params?.product,
          license_id: params?.licenseId,
          license_key_enc: params?.licKeyEnc,
          status: "issued",
          progress_pct: 5,
          expires_at: params?.expiresAt,
        });
        return [{ insertId: id }, []];
      }
      if (s.includes("from onprem_installer_tokens") && s.includes("token_hash =")) {
        const row = tokens.find((t) => t.token_hash === params?.hash);
        if (!row) return [[], []];
        return [[{
          ...row,
          organization_name: "Vertex Group",
          business_name: "Vertex Industrial Corp",
          gstin: "29AAACV9999K1Z2",
          email: "it@vertex.test",
          license_key_prefix: "JBT-SUITE",
        }], []];
      }
      if (s.startsWith("insert into onprem_installer_events")) {
        telemetryLog.push({ ...params });
        return [{ insertId: telemetryLog.length }, []];
      }
      return [[], []];
    },
  } as unknown as Pool;

  return { db, telemetryLog };
}

describe("Futuristic Local Interactive Installer Engine (Issue #80)", () => {
  const keyPair = generateEd25519KeyPair("engine-test-kid");
  const encKey = "engine-test-secret-32-chars-minimum-ok";
  const { db, telemetryLog } = makeMinimalDb();

  let jbtServer: http.Server;
  let jbtBaseUrl = "";
  let erpServer: http.Server;
  let erpPort = 0;
  let capturedSetupPayload: Record<string, unknown> | null = null;
  let tmpDir = "";

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jbt-installer-test-"));

    // 1. Live JBT Control Plane server
    const jbtApp = express();
    jbtApp.use(express.json());
    jbtApp.use("/api/installer/v1", createPublicInstallerRouter({ db, keyPair, encryptionKey: encKey }));
    jbtServer = jbtApp.listen(0, "127.0.0.1");
    await new Promise<void>((r) => jbtServer.once("listening", r));
    jbtBaseUrl = `http://127.0.0.1:${(jbtServer.address() as { port: number }).port}`;

    // 2. Live Mock Local ERP API server
    const erpApp = express();
    erpApp.use(express.json());
    erpApp.get("/api/health", (_req, res) => res.json({ status: "ok", mode: "onprem" }));
    erpApp.post("/api/onprem/setup", (req, res) => {
      capturedSetupPayload = req.body as Record<string, unknown>;
      res.json({ ok: true, activated: true });
    });
    erpServer = erpApp.listen(0, "127.0.0.1");
    await new Promise<void>((r) => erpServer.once("listening", r));
    erpPort = (erpServer.address() as { port: number }).port;
  });

  afterAll(async () => {
    jbtServer.closeAllConnections?.();
    erpServer.closeAllConnections?.();
    await Promise.all([
      new Promise<void>((r) => jbtServer.close(() => r())),
      new Promise<void>((r) => erpServer.close(() => r())),
    ]);
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("serves installer/engine.mjs via /api/installer/v1/engine.mjs with matching SHA-256 header", async () => {
    const asset = await readInstallerEngineAsset();
    expect(asset).not.toBeNull();
    const res = await fetch(`${jbtBaseUrl}/api/installer/v1/engine.mjs`, { headers: { Connection: "close" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-justx-sha256")).toBe(asset?.sha256);
    const body = await res.text();
    expect(body).toContain("runInstallationPipeline");
  });

  it("executes the full 8-stage automated pipeline: signed manifest -> verified bundle -> .env -> docker -> health -> auto-activate -> telemetry", async () => {
    const issued = await generateInstallerKitToken({
      organizationId: 5,
      businessProfileId: 10,
      actorUserId: 1,
      product: "suite",
      db,
      encryptionKey: encKey,
    });

    const installDir = path.join(tmpDir, "erp-suite");
    const executedCmds: string[] = [];
    const stagesSeen: string[] = [];

    const mockExec = async (cmd: string, args: string[], opts?: { onLine?: (l: string) => void }) => {
      executedCmds.push(`${cmd} ${args.join(" ")}`);
      if (args.includes("pull")) opts?.onLine?.("Pulled ghcr.io/justxsystems/justx-onprem-api:latest");
      if (args.includes("up")) opts?.onLine?.("Container justx-erp-api Started");
      return { code: 0, stdout: "Docker version 27.0.0", stderr: "" };
    };

    const summary = await runInstallationPipeline({
      jbtUrl: jbtBaseUrl,
      token: issued.token,
      installDir,
      webPort: 3100,
      apiPort: erpPort,
      dbPort: 3307,
      adminEmail: "ops@vertex.test",
      adminPassword: "StrongPassword#2026",
      execCommand: mockExec,
      healthPollIntervalMs: 25,
      healthMaxAttempts: 5,
      onEvent: (ev: { type: string; stage?: string }) => {
        if (ev.type === "stage" && ev.stage) stagesSeen.push(ev.stage);
      },
    });

    expect(summary.ok).toBe(true);
    expect(summary.product).toBe("suite");
    expect(summary.activated).toBe(true);
    expect(summary.appUrl).toBe("http://127.0.0.1:3100");
    expect(stagesSeen).toEqual(
      expect.arrayContaining(["manifest", "preflight", "download", "configure", "pull", "bringup", "health", "activate"]),
    );

    // Verify Docker Compose pull & up were invoked
    expect(executedCmds.some((c) => c.includes("compose") && c.includes("pull"))).toBe(true);
    expect(executedCmds.some((c) => c.includes("compose") && c.includes("up -d"))).toBe(true);

    // Verify downloaded docker-compose.yml & generated .env exist with strong secrets & APP_PRODUCT=auto
    const envText = await fs.readFile(path.join(installDir, ".env"), "utf8");
    expect(envText).toContain("APP_DEPLOYMENT_MODE=onprem");
    expect(envText).toContain("APP_PRODUCT=auto");
    expect(envText).toContain("ONPREM_PUBLIC_URL=http://127.0.0.1:3100");
    expect(envText).toContain("ONPREM_ENCRYPTION_KEY=");
    expect(envText).toContain("JBT_LICENSE_PUBLIC_KEY_PEM=");
    const composeText = await fs.readFile(path.join(installDir, "docker-compose.yml"), "utf8");
    expect(composeText).toContain("APP_PRODUCT");
    expect(composeText).toContain("127.0.0.1:${API_PORT:-4000}:4000");

    // Verify auto-activation submitted the one-time JBT license key & Break-Glass Admin credentials!
    expect(capturedSetupPayload).not.toBeNull();
    expect(String(capturedSetupPayload?.licenseKey)).toMatch(/^JBT-SUITE-/);
    expect(capturedSetupPayload?.adminEmail).toBe("ops@vertex.test");
    expect(capturedSetupPayload?.businessName).toBe("Vertex Industrial Corp");

    // Verify completion telemetry reached JBT Online
    expect(telemetryLog.some((t) => t.stage === "completed" && t.pct === 100)).toBe(true);
  });

  it("runs Docker self-heal during preflight before downloading the bundle", async () => {
    const issued = await generateInstallerKitToken({
      organizationId: 5,
      businessProfileId: 10,
      actorUserId: 1,
      product: "suite",
      db,
      encryptionKey: encKey,
    });
    let ensureCalls = 0;
    let bundleFetched = false;
    const order: string[] = [];

    const summary = await runInstallationPipeline({
      jbtUrl: jbtBaseUrl,
      token: issued.token,
      installDir: path.join(tmpDir, "erp-docker-ensure"),
      webPort: 3110,
      apiPort: erpPort,
      dbPort: 3308,
      adminEmail: "ops@vertex.test",
      adminPassword: "StrongPassword#2026",
      execCommand: async () => ({ code: 0, stdout: "Docker version 27.0.0", stderr: "" }),
      ensureDocker: async () => {
        ensureCalls += 1;
        order.push("ensure");
        return {
          ready: true,
          installed: true,
          composeOk: true,
          daemonOk: true,
          versionOk: true,
          version: "27.0.0",
          composeVersion: "2.29.0",
          minVersion: "24.0.0",
          needsInstall: false,
          needsUpgrade: false,
          needsStart: false,
          detail: "Docker 27.0.0 · Compose 2.29.0 ready (min 24.0.0)",
          clientOutput: "Docker version 27.0.0",
          composeOutput: "Docker Compose version v2.29.0",
        };
      },
      fetchImpl: async (url: string | URL, init?: RequestInit) => {
        const href = String(url);
        if (href.includes("/bundle")) {
          bundleFetched = true;
          order.push("bundle");
        }
        return fetch(url, init);
      },
      healthPollIntervalMs: 25,
      healthMaxAttempts: 5,
    });

    expect(summary.ok).toBe(true);
    expect(ensureCalls).toBe(1);
    expect(bundleFetched).toBe(true);
    expect(order.indexOf("ensure")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("bundle")).toBeGreaterThan(order.indexOf("ensure"));
  });

  it("aborts on-prem installation when Docker self-heal fails", async () => {
    const issued = await generateInstallerKitToken({
      organizationId: 5,
      businessProfileId: 10,
      actorUserId: 1,
      product: "ims",
      db,
      encryptionKey: encKey,
    });
    let bundleFetched = false;

    await expect(
      runInstallationPipeline({
        jbtUrl: jbtBaseUrl,
        token: issued.token,
        installDir: path.join(tmpDir, "erp-docker-fail"),
        webPort: 3111,
        apiPort: erpPort,
        dbPort: 3309,
        adminEmail: "ops@vertex.test",
        adminPassword: "StrongPassword#2026",
        ensureDocker: async () => {
          throw new Error("Docker prerequisite could not be satisfied (simulated)");
        },
        fetchImpl: async (url: string | URL, init?: RequestInit) => {
          if (String(url).includes("/bundle")) bundleFetched = true;
          return fetch(url, init);
        },
        healthPollIntervalMs: 25,
        healthMaxAttempts: 3,
      }),
    ).rejects.toThrow(/Docker prerequisite could not be satisfied/);

    expect(bundleFetched).toBe(false);
  });

  describe("break-glass admin password", () => {
    const okExec = async () => ({ code: 0, stdout: "Docker version 27.0.0", stderr: "" });
    const run = async (name: string, adminPassword: string | undefined) => {
      const issued = await generateInstallerKitToken({
        organizationId: 5,
        businessProfileId: 10,
        actorUserId: 1,
        product: "ims",
        db,
        encryptionKey: encKey,
      });
      capturedSetupPayload = null;
      return runInstallationPipeline({
        jbtUrl: jbtBaseUrl,
        token: issued.token,
        installDir: path.join(tmpDir, name),
        webPort: 3150,
        apiPort: erpPort,
        dbPort: 3350,
        adminEmail: "ops@vertex.test",
        ...(adminPassword === undefined ? {} : { adminPassword }),
        execCommand: okExec,
        healthPollIntervalMs: 20,
        healthMaxAttempts: 5,
      });
    };

    it("uses the password the user typed exactly as entered, even a short 8-9 character one", async () => {
      const summary = await run("erp-pw-user", "Abcd#1234");
      expect(summary.ok).toBe(true);
      expect(capturedSetupPayload?.adminPassword).toBe("Abcd#1234");
      expect(summary.adminPassword).toBe("Abcd#1234");
      expect(summary.adminPasswordSource).toBe("user");
      const loginFile = await fs.readFile(path.join(tmpDir, "erp-pw-user", "first-login.txt"), "utf8");
      expect(loginFile).toContain("Password: Abcd#1234");
    });

    it("keeps inner spaces untouched", async () => {
      await run("erp-pw-spaces", "My Pass 2026");
      expect(capturedSetupPayload?.adminPassword).toBe("My Pass 2026");
    });

    it("rejects edge spaces because sign-in trims the password", async () => {
      await expect(run("erp-pw-edge", "  My Pass 2026  ")).rejects.toThrow(/must not start or end with a space/);
    });

    it("only generates a password when the field is blank", async () => {
      const summary = await run("erp-pw-blank", "");
      expect(summary.adminPasswordSource).toBe("generated");
      expect(String(capturedSetupPayload?.adminPassword)).toMatch(/^Jbt#/);
      expect(String(capturedSetupPayload?.adminPassword).length).toBeGreaterThanOrEqual(16);
    });

    it("rejects an unusable password up front instead of silently replacing it", async () => {
      await expect(run("erp-pw-short", "short1")).rejects.toThrow(/at least 8 characters/);
      expect(capturedSetupPayload).toBeNull();
      await expect(run("erp-pw-long", "x".repeat(129))).rejects.toThrow(/at most 128/);
      expect(capturedSetupPayload).toBeNull();
    });
  });

  it("logs in to a private registry with the signed manifest credentials, never leaks the token, and logs out", async () => {
    process.env.ONPREM_REGISTRY_USER = "ci-reader";
    process.env.ONPREM_REGISTRY_TOKEN = "ghp_supersecretreadtoken";
    try {
      const issued = await generateInstallerKitToken({
        organizationId: 5,
        businessProfileId: 10,
        actorUserId: 1,
        product: "ims",
        db,
        encryptionKey: encKey,
      });
      const calls: Array<{ cmd: string; args: string[]; input?: string }> = [];
      const events: string[] = [];
      const mockExec = async (cmd: string, args: string[], opts?: { input?: string }) => {
        calls.push({ cmd, args, input: opts?.input });
        return { code: 0, stdout: "Docker version 27.0.0", stderr: "" };
      };
      const summary = await runInstallationPipeline({
        jbtUrl: jbtBaseUrl,
        token: issued.token,
        installDir: path.join(tmpDir, "erp-private-registry"),
        webPort: 3101,
        apiPort: erpPort,
        dbPort: 3308,
        adminEmail: "ops@vertex.test",
        adminPassword: "StrongPassword#2026",
        execCommand: mockExec,
        healthPollIntervalMs: 20,
        healthMaxAttempts: 5,
        onEvent: (ev: unknown) => events.push(JSON.stringify(ev)),
      });
      expect(summary.ok).toBe(true);

      const login = calls.find((c) => c.cmd === "docker" && c.args[0] === "login");
      expect(login?.args).toEqual(["login", "ghcr.io", "-u", "ci-reader", "--password-stdin"]);
      expect(login?.input).toBe("ghp_supersecretreadtoken"); // passed via stdin, never argv
      expect(calls.some((c) => c.args.join(" ").includes("ghp_supersecretreadtoken"))).toBe(false);

      const order = calls.map((c) => c.args.find((a) => ["login", "pull", "logout", "up"].includes(a)) ?? "");
      expect(order.indexOf("login")).toBeLessThan(order.indexOf("pull"));
      expect(order.indexOf("pull")).toBeLessThan(order.indexOf("logout"));

      // Token must never reach the browser UI event stream or logs.
      expect(events.some((e) => e.includes("ghp_supersecretreadtoken"))).toBe(false);
    } finally {
      delete process.env.ONPREM_REGISTRY_USER;
      delete process.env.ONPREM_REGISTRY_TOKEN;
    }
  });

  it("retries a timed-out registry pull and then succeeds", async () => {
    expect(
      isTransientDockerPullFailure(
        'failed to copy: httpReadSeeker: failed open: Get "https://ghcr.io/v2/justxsystems/justx-onprem-web/blobs/sha256:abc": dial tcp 20.207.73.86:443: connectex: A connection attempt failed because the connected party did not properly respond after a period of time',
      ),
    ).toBe(true);
    expect(isTransientDockerPullFailure("error from registry: denied")).toBe(false);

    let pulls = 0;
    const result = await pullComposeImages({
      installDir: tmpDir,
      composeArgsBase: ["compose", "pull"],
      retryDelayMs: 0,
      execCommand: async (_cmd: string, args: string[]) => {
        if (args.includes("pull") && args[0] === "compose") {
          pulls += 1;
          if (pulls === 1) {
            return {
              code: 1,
              stdout: "",
              stderr: "failed to copy: dial tcp 20.207.73.86:443: connectex: A connection attempt failed because the connected party did not properly respond after a period of time",
            };
          }
          return { code: 0, stdout: "Pulled", stderr: "" };
        }
        if (args[0] === "pull") return { code: 0, stdout: "", stderr: "" };
        if (args.includes("--images")) return { code: 0, stdout: "ghcr.io/justxsystems/justx-onprem-web:suite-latest\n", stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    expect(result.ok).toBe(true);
    expect(pulls).toBeGreaterThan(1);
  });

  it("collapses docker pull firehose into readable milestones + one progress stream", () => {
    const logs: Array<{ line: string; level?: string }> = [];
    const progress: Array<{ layersDone: number; layersTotal: number; bytesLabel: string }> = [];
    let clock = 0;
    const f = createDockerPullFilter({
      log: (line: string, level?: string) => logs.push({ line, level }),
      progress: (p: { layersDone: number; layersTotal: number; bytesLabel: string }) => progress.push(p),
      now: () => (clock += 500),
    });
    const input = [
      "Image ghcr.io/justxsystems/justx-onprem-web:latest Pulling",
      "Image mysql:8.4 Pulling",
      "d820fba75e28 Pulling fs layer 0B",
      "33862e5ceb08 Pulling fs layer 0B",
      "33862e5ceb08 Downloading 2.097MB",
      "33862e5ceb08 Downloading 4.194MB",
      "33862e5ceb08 Download complete 0B",
      "33862e5ceb08 Pull complete 0B",
      "d820fba75e28 Pull complete 0B",
      "Image ghcr.io/justxsystems/justx-onprem-web:latest error from registry: denied",
      "denied",
      "Image ghcr.io/justxsystems/justx-onprem-web:latest error from registry: denied",
      "denied",
      "Image mysql:8.4 Pulled",
      'time="2026-12-02T13:38:29+05:30" level=warning msg="Some service image(s) must be built from source"',
      "Error response from daemon: error from registry: denied",
    ];
    for (let i = 0; i < 40; i++) input.push(`33862e5ceb08 Downloading ${i}MB`);
    input.forEach((l) => f.push(l));
    f.flush();

    // No per-layer spam in the log; only milestones, a single denied line, and the summary.
    expect(logs.length).toBeLessThanOrEqual(6);
    expect(logs.some((l) => l.line.includes("33862e5ceb08"))).toBe(false);
    expect(logs.filter((l) => l.level === "error")).toHaveLength(1);
    expect(logs.some((l) => l.line === "Image ready: mysql:8.4" && l.level === "ok")).toBe(true);
    expect([...f.deniedImages]).toEqual(["ghcr.io/justxsystems/justx-onprem-web:latest"]);
    const last = progress[progress.length - 1];
    expect(last.layersTotal).toBe(2);
    expect(last.layersDone).toBe(2);
  });

  it("aborts immediately if a manifest signature is tampered with", () => {
    expect(verifyManifestEd25519({ publicKeyPem: keyPair.publicKeyPem, signature: "bad" })).toBe(false);
    const env = generateEnvFile(
      { licenseServerUrl: "https://jbt.test", publicKeyPem: keyPair.publicKeyPem, dockerImages: {} },
      { webPort: 8080, apiPort: 8081, dbPort: 3306, domain: "erp.vertex.test" },
    );
    expect(env).toContain("PUBLIC_URL=https://erp.vertex.test");
    expect(env).toContain("ONPREM_DOMAIN=erp.vertex.test");
  });

  it("reuses existing secrets on re-run so they stay in sync with the initialised MySQL volume", () => {
    const manifest = { licenseServerUrl: "https://jbt.test", publicKeyPem: keyPair.publicKeyPem, dockerImages: {} };
    const cfg = { webPort: 3000, apiPort: 4000, dbPort: 3306 };
    const first = generateEnvFile(manifest, cfg);
    const second = generateEnvFile(manifest, cfg, first);
    const pick = (text: string, key: string) => text.split("\n").find((l) => l.startsWith(`${key}=`));
    for (const key of ["DB_PASSWORD", "MYSQL_ROOT_PASSWORD", "ONPREM_ENCRYPTION_KEY", "ONPREM_HOST_ID"]) {
      expect(pick(second, key)).toBe(pick(first, key));
    }
    const fresh = generateEnvFile(manifest, cfg);
    expect(pick(fresh, "DB_PASSWORD")).not.toBe(pick(first, "DB_PASSWORD"));
  });

  it("serves the futuristic local interactive Web UI, preflight API & SSE stream", async () => {
    const issued = await generateInstallerKitToken({
      organizationId: 5,
      businessProfileId: 10,
      product: "ims",
      db,
      encryptionKey: encKey,
    });

    const uiServer = createInstallerServer({
      jbtUrl: jbtBaseUrl,
      token: issued.token,
      installDir: path.join(tmpDir, "erp-ui-run"),
      skipDocker: true,
      autoStart: false,
      healthPollIntervalMs: 20,
      healthMaxAttempts: 5,
      execCommand: async () => ({ code: 0, stdout: "Docker version 27.0.0", stderr: "" }),
    });
    await new Promise<void>((r) => uiServer.listen(0, "127.0.0.1", r));
    const uiUrl = `http://127.0.0.1:${(uiServer.address() as { port: number }).port}`;

    try {
      const htmlRes = await fetch(`${uiUrl}/`, { headers: { Connection: "close" } });
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain("Justxsystems ERP Setup");
      expect(html).toContain("EventSource");

      // Regression: the page script lives in a template literal, so a stray `\/` collapsed to `//`
      // (a comment) and broke the whole script — the Start button then did nothing.
      const script = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
      expect(() => new Function(script)).not.toThrow();
      expect(script).toContain("AUTO_START_SECONDS = 60");
      expect(script).not.toContain("setTimeout(startInstall");

      // Product badges: BOS must use its own app badge, never the bare mark (= the Justxsystems logo).
      expect(script).toContain("/icons/BOS/png/app-light/bos-app-light-64.png");
      expect(script).not.toContain("bos-mark");
      expect(script).toContain("/icons/IMS/justx-invoice-icon.svg");
      expect(script).toMatch(/img\.onerror/);

      // Password field states its real limits and never lets the browser autofill an old password.
      expect(html).toContain('autocomplete="new-password"');
      expect(html).toContain("8-128 characters");

      // A too-short typed password is refused with a clear reason, not silently replaced.
      const badPw = await fetch(`${uiUrl}/api/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({ apiPort: erpPort, webPort: 3200, adminPassword: "short" }),
      });
      expect(badPw.status).toBe(400);
      expect(((await badPw.json()) as { error: string }).error).toMatch(/at least 8 characters/);

      const favRes = await fetch(`${uiUrl}/favicon.ico`, { headers: { Connection: "close" } });
      expect(favRes.status).toBe(204);

      const pfRes = await fetch(`${uiUrl}/api/preflight`, { headers: { Connection: "close" } });
      expect(pfRes.status).toBe(200);
      const pf = (await pfRes.json()) as { ready: boolean; checks: Array<{ id: string }> };
      expect(pf.ready).toBe(true);
      expect(pf.checks.map((c) => c.id)).toEqual(["os", "hardware", "disk", "ports", "docker"]);

      const startRes = await fetch(`${uiUrl}/api/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({ apiPort: erpPort, webPort: 3200 }),
      });
      expect(startRes.status).toBe(202);

      // Wait briefly for pipeline completion
      let statusJson: { running: boolean; summary: { ok: boolean } | null } = { running: true, summary: null };
      for (let i = 0; i < 40; i++) {
        const sRes = await fetch(`${uiUrl}/api/status`, { headers: { Connection: "close" } });
        statusJson = (await sRes.json()) as typeof statusJson;
        if (!statusJson.running && statusJson.summary) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(statusJson.summary?.ok).toBe(true);
    } finally {
      uiServer.closeAllConnections?.();
      await new Promise<void>((r) => uiServer.close(() => r()));
    }
  });
});
