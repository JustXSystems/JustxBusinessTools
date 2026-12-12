import express from "express";
import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import {
  generateEd25519KeyPair,
  generateLicenseKey,
} from "../lib/onprem-license-crypto.js";
import { createPublicLicenseRouter } from "../routes/public-license.js";
import { OnPremLicenseClient, normalizeLicenseServerUrl } from "./license-client.js";
import { decryptOnPremSecret, encryptOnPremSecret } from "./secrets.js";

type InMemoryOnPremState = {
  instance: Record<string, unknown> | null;
  cache: Record<string, unknown> | null;
  activeUsers: number;
  activeBranches: number;
};

function makeOnPremDb(state: InMemoryOnPremState): Pool {
  const query = vi.fn(async (sql: string, params?: Record<string, unknown>) => {
    if (sql.includes("FROM onprem_instance")) {
      return [state.instance ? [{ ...state.instance }] : [], []];
    }
    if (sql.includes("INSERT INTO onprem_instance")) {
      if (!state.instance) {
        state.instance = {
          id: 1,
          installation_id: params?.instId,
          fingerprint_hash: params?.fp,
          product: params?.product,
          organization_name: "",
          license_server_url: params?.serverUrl,
          license_key_enc: null,
          public_key_pem: params?.pubKey ?? null,
          public_key_kid: null,
          setup_completed_at: null,
        };
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_instance") && sql.includes("license_key_enc")) {
      if (state.instance) {
        state.instance.license_server_url = params?.serverUrl;
        state.instance.license_key_enc = params?.keyEnc;
        state.instance.public_key_pem = params?.pubKey;
        state.instance.public_key_kid = params?.kid;
        state.instance.product = params?.product;
        if (params?.orgName) state.instance.organization_name = params.orgName;
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("FROM onprem_license_cache")) {
      return [state.cache ? [{ ...state.cache }] : [], []];
    }
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("lease_token")) {
      const prevMax = state.cache?.max_seen_server_time
        ? new Date(String(state.cache.max_seen_server_time)).getTime()
        : 0;
      const incoming = params?.serverTime instanceof Date ? params.serverTime.getTime() : Date.now();
      state.cache = {
        id: 1,
        license_id: params?.licenseId,
        lease_token: params?.token,
        lease_json: params?.leaseJson,
        status: "active",
        valid_until: params?.validUntil,
        grace_until: params?.graceUntil,
        last_online_verified_at: params?.serverTime,
        max_seen_server_time: new Date(Math.max(prevMax, incoming)),
        last_error_code: null,
        last_error_message: null,
      };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("'unactivated'")) {
      if (!state.cache) state.cache = { id: 1, status: "unactivated" };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("'denied'")) {
      state.cache = {
        ...(state.cache ?? { id: 1 }),
        status: "denied",
        last_error_code: params?.code,
        last_error_message: params?.msg,
      };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_license_cache")) {
      if (state.cache) {
        if (sql.includes("status = 'grace'")) state.cache.status = "grace";
        if (sql.includes("CLOCK_TAMPER_DETECTED")) {
          state.cache.last_error_code = "CLOCK_TAMPER_DETECTED";
        }
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("FROM onprem_users WHERE active = 1")) {
      return [[{ cnt: state.activeUsers }], []];
    }
    if (sql.includes("FROM onprem_tenants WHERE active = 1")) {
      return [[{ cnt: state.activeBranches }], []];
    }
    return [[], []];
  });
  return { query } as unknown as Pool;
}

function startMockLicenseAuthority(opts?: { graceHours?: number; status?: "active" | "suspended" | "revoked" }) {
  const kp = generateEd25519KeyPair("jbt-test-onprem");
  const gen = generateLicenseKey("ims");
  const row: Record<string, unknown> = {
    id: 500,
    organization_id: 9,
    organization_name: "Acme Solar Corp",
    business_profile_id: 42,
    business_name: "Acme Solar Bengaluru",
    gstin: "29ABCDE1234F1Z5",
    product: "ims",
    license_key_prefix: gen.prefix,
    license_key_hash: gen.hash,
    status: opts?.status ?? "active",
    valid_until: new Date(Date.now() + 90 * 86400_000).toISOString(),
    max_users: 20,
    max_branches: 2,
    grace_hours: opts?.graceHours ?? 24,
    lease_ttl_hours: 4,
    bound_installation_id: null,
    bound_fingerprint_hash: null,
    bound_hostname: null,
    approval_status: "approved",
    archived_at: null,
  };
  const authorityDb = {
    query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
      if (sql.includes("FROM onprem_licenses l")) {
        if (params?.hash === row.license_key_hash) return [[{ ...row }], []];
        return [[], []];
      }
      if (sql.includes("SET bound_installation_id = :inst")) {
        row.bound_installation_id = params?.inst;
        row.bound_fingerprint_hash = params?.fp;
        row.bound_hostname = params?.host;
        return [{ affectedRows: 1 }, []];
      }
      return [[], []];
    }),
  } as unknown as Pool;

  const app = express();
  app.use(express.json());
  app.use(
    "/api/license/v1",
    createPublicLicenseRouter({
      db: authorityDb,
      keyPair: kp,
      loadImsModules: async () => ["dashboard", "sales", "bom", "settings"],
      loadFeatures: async () => ({ "ims.bom.sample_templates": true }),
    }),
  );

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    key: gen.plaintext,
    publicKeyPem: kp.publicKeyPem,
    row,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("setup-wizard activation robustness", () => {
  it("maps the bare marketing domain to the real /jbt API base", () => {
    expect(normalizeLicenseServerUrl("https://justxsystems.com")).toBe("https://justxsystems.com/jbt");
    expect(normalizeLicenseServerUrl("https://justxsystems.com/")).toBe("https://justxsystems.com/jbt");
    expect(normalizeLicenseServerUrl("https://justxsystems.com/jbt/")).toBe("https://justxsystems.com/jbt");
    expect(normalizeLicenseServerUrl("https://license.corp.example/")).toBe("https://license.corp.example");
  });

  it("calls the /jbt API even when the form sends the bare domain, and explains non-license answers", async () => {
    const urls: string[] = [];
    const state: InMemoryOnPremState = { instance: null, cache: null, activeUsers: 0, activeBranches: 0 };
    const client = new OnPremLicenseClient({
      db: makeOnPremDb(state),
      product: "auto",
      licenseServerUrl: "https://justxsystems.com",
      fetchImpl: async (input) => {
        urls.push(String(input));
        return new Response("<html>Method Not Allowed</html>", { status: 405 });
      },
    });
    const r = await client.activate({ licenseKey: "JBT-IMS-AAAA-BBBB-CCCC-DDDD", licenseServerUrl: "https://justxsystems.com" });
    expect(urls[0]).toBe("https://justxsystems.com/jbt/api/license/v1/activate");
    expect(r.allowed).toBe(false);
    if (!r.allowed) {
      expect(r.code).toBe("LICENSE_SERVER_BAD_RESPONSE");
      expect(r.error).toMatch(/HTTP 405/);
    }
  });

  it("accepts the installer token (jbt_inst_...) in the license key field by exchanging it for the real key", async () => {
    const authority = startMockLicenseAuthority();
    const state: InMemoryOnPremState = { instance: null, cache: null, activeUsers: 1, activeBranches: 1 };
    const client = new OnPremLicenseClient({
      db: makeOnPremDb(state),
      product: "ims",
      licenseServerUrl: authority.url,
      pinnedPublicKeyPem: authority.publicKeyPem,
      fetchImpl: async (input, init) => {
        if (String(input).endsWith("/api/installer/v1/manifest")) {
          return Response.json({ ok: true, manifest: { activation: { licenseKey: authority.key } } });
        }
        return fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Connection: "close" } });
      },
    });
    try {
      const r = await client.activate({ licenseKey: "jbt_inst_45a9e935d522a68c4c8b62f660ca1baf66915b0b2de09258" });
      expect(r.allowed).toBe(true);
    } finally {
      await authority.close();
    }
  });

  it("retries a timed-out activation and succeeds when the license server answers", async () => {
    const authority = startMockLicenseAuthority();
    const state: InMemoryOnPremState = { instance: null, cache: null, activeUsers: 1, activeBranches: 1 };
    let calls = 0;
    const client = new OnPremLicenseClient({
      db: makeOnPremDb(state),
      product: "ims",
      licenseServerUrl: authority.url,
      pinnedPublicKeyPem: authority.publicKeyPem,
      retryDelayMs: 0,
      fetchImpl: async (input, init) => {
        calls += 1;
        if (calls === 1) {
          const err = new Error("This operation was aborted");
          err.name = "AbortError";
          throw err;
        }
        return fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Connection: "close" } });
      },
    });
    try {
      const r = await client.activate({ licenseKey: authority.key });
      expect(r.allowed).toBe(true);
      expect(calls).toBeGreaterThan(1);
    } finally {
      await authority.close();
    }
  });

  it("reports a clear error when an installer token cannot be exchanged", async () => {
    const state: InMemoryOnPremState = { instance: null, cache: null, activeUsers: 0, activeBranches: 0 };
    const client = new OnPremLicenseClient({
      db: makeOnPremDb(state),
      product: "ims",
      licenseServerUrl: "https://license.example.test",
      fetchImpl: async () => Response.json({ code: "INSTALLER_TOKEN_EXPIRED", error: "Token expired." }, { status: 410 }),
    });
    const r = await client.activate({ licenseKey: "jbt_inst_0000000000000000000000000000000000000000" });
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.code).toBe("INSTALLER_TOKEN_EXPIRED");
  });
});

describe("OnPremSecrets & OnPremLicenseClient SDK", () => {
  it("encrypts and decrypts secrets with AES-256-GCM", () => {
    const enc = encryptOnPremSecret("JBT-IMS-SECRET-KEY-1234", "unit-test-master-key");
    expect(enc.startsWith("enc:v1:")).toBe(true);
    expect(enc).not.toContain("SECRET-KEY");
    expect(decryptOnPremSecret(enc, "unit-test-master-key")).toBe("JBT-IMS-SECRET-KEY-1234");
  });

  it("activates, verifies live on every login, enforces immediate revocation, supports outage grace, and catches clock rollback", async () => {
    const authority = startMockLicenseAuthority({ graceHours: 24 });
    const state: InMemoryOnPremState = { instance: null, cache: null, activeUsers: 3, activeBranches: 1 };
    let fakeNow = Date.now();
    let simulateOutage = false;

    const client = new OnPremLicenseClient({
      db: makeOnPremDb(state),
      product: "ims",
      licenseServerUrl: authority.url,
      pinnedPublicKeyPem: authority.publicKeyPem,
      now: () => fakeNow,
      fetchImpl: async (input, init) => {
        if (simulateOutage) throw new Error("ECONNREFUSED simulated internet outage");
        return fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Connection: "close" } });
      },
    });

    try {
      // 1. Activate online
      const act = await client.activate({ licenseKey: authority.key });
      expect(act.allowed).toBe(true);
      if (!act.allowed) return;
      expect(act.mode).toBe("online");
      expect(act.lease.imsModules).toEqual(["dashboard", "sales", "bom", "settings"]);

      // 2. Live login verification succeeds online
      const login1 = await client.verifyForLogin("login");
      expect(login1.allowed).toBe(true);
      if (login1.allowed) expect(login1.mode).toBe("online");

      // 3. Simulated internet outage → allows login within 24h grace window
      simulateOutage = true;
      fakeNow += 2 * 3_600_000; // +2 hours
      const graceLogin = await client.verifyForLogin("login");
      expect(graceLogin.allowed).toBe(true);
      if (graceLogin.allowed) {
        expect(graceLogin.mode).toBe("grace");
        expect(graceLogin.graceRemainingHours).toBeGreaterThan(20);
      }

      // 4. Clock rollback attack during outage → HARD-BLOCKED
      const savedNow = fakeNow;
      fakeNow = Date.now() - 2 * 3_600_000; // moved 2 hours backwards past max_seen_server_time
      const tamperLogin = await client.verifyForLogin("login");
      expect(tamperLogin.allowed).toBe(false);
      if (!tamperLogin.allowed) expect(tamperLogin.code).toBe("CLOCK_TAMPER_DETECTED");

      // 5. Outage exceeds 24h grace window → HARD-BLOCKED
      fakeNow = savedNow + 30 * 3_600_000;
      const graceExpired = await client.verifyForLogin("login");
      expect(graceExpired.allowed).toBe(false);

      // 6. Connectivity restored + license REVOKED in JBT Online → IMMEDIATE HARD-BLOCK (never grace)
      fakeNow = Date.now();
      simulateOutage = false;
      authority.row.status = "revoked";
      const revokedLogin = await client.verifyForLogin("login");
      expect(revokedLogin.allowed).toBe(false);
      if (!revokedLogin.allowed) expect(revokedLogin.code).toBe("LICENSE_REVOKED");

      // Even if network goes down AFTER revocation was recorded, stays denied!
      simulateOutage = true;
      const stillRevoked = await client.verifyForLogin("login");
      expect(stillRevoked.allowed).toBe(false);
      if (!stillRevoked.allowed) expect(stillRevoked.code).toBe("LICENSE_REVOKED");
    } finally {
      await authority.close();
    }
  });

  it("hard-fails immediately on outage when grace_hours = 0 (strict online mode)", async () => {
    const authority = startMockLicenseAuthority({ graceHours: 0 });
    const state: InMemoryOnPremState = { instance: null, cache: null, activeUsers: 1, activeBranches: 1 };
    let simulateOutage = false;

    const client = new OnPremLicenseClient({
      db: makeOnPremDb(state),
      product: "ims",
      licenseServerUrl: authority.url,
      pinnedPublicKeyPem: authority.publicKeyPem,
      fetchImpl: async (input, init) => {
        if (simulateOutage) throw new Error("ENETUNREACH");
        return fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Connection: "close" } });
      },
    });

    try {
      const act = await client.activate({ licenseKey: authority.key });
      expect(act.allowed).toBe(true);
      simulateOutage = true;
      const strictDenied = await client.verifyForLogin("login");
      expect(strictDenied.allowed).toBe(false);
      if (!strictDenied.allowed) expect(strictDenied.code).toBe("LICENSE_SERVER_UNREACHABLE");
    } finally {
      await authority.close();
    }
  });
});
