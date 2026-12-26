import express from "express";
import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import { generateEd25519KeyPair, generateLicenseKey } from "../lib/onprem-license-crypto.js";
import { createPublicLicenseRouter } from "../routes/public-license.js";
import { createOnPremApp } from "./app.js";
import { OnPremLicenseClient } from "./license-client.js";

function createInMemoryOnPremDb() {
  let instance: Record<string, unknown> | null = null;
  let cache: Record<string, unknown> | null = null;
  const tenants: Array<Record<string, unknown>> = [];
  const users: Array<Record<string, unknown>> = [];
  const userTenants: Array<{ user_id: number; tenant_id: number }> = [];
  const sessions: Array<Record<string, unknown>> = [];
  let nextTenantId = 1;
  let nextUserId = 1;
  let nextSessionId = 1;

  const query = vi.fn(async (sql: string, params?: Record<string, unknown>) => {
    if (sql.trim() === "SELECT 1") return [[{ 1: 1 }], []];
    if (sql.includes("FROM onprem_instance")) return [instance ? [{ ...instance }] : [], []];
    if (sql.includes("INSERT INTO onprem_instance")) {
      if (!instance) {
        instance = {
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
    if (sql.includes("UPDATE onprem_instance") && sql.includes("setup_completed_at")) {
      if (instance) {
        instance.organization_name = params?.orgName;
        instance.setup_completed_at = new Date().toISOString();
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_instance") && sql.includes("license_key_enc")) {
      if (instance) {
        instance.license_server_url = params?.serverUrl;
        instance.license_key_enc = params?.keyEnc;
        instance.public_key_pem = params?.pubKey;
        instance.public_key_kid = params?.kid;
        instance.product = params?.product;
        if (params?.orgName) instance.organization_name = params.orgName;
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("FROM onprem_license_cache")) return [cache ? [{ ...cache }] : [], []];
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("lease_token")) {
      cache = {
        id: 1,
        license_id: params?.licenseId,
        lease_token: params?.token,
        lease_json: params?.leaseJson,
        status: "active",
        valid_until: params?.validUntil,
        grace_until: params?.graceUntil,
        last_online_verified_at: params?.serverTime,
        max_seen_server_time: params?.serverTime,
        last_error_code: null,
        last_error_message: null,
      };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("'unactivated'")) {
      if (!cache) cache = { id: 1, status: "unactivated" };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_license_cache") && sql.includes("'denied'")) {
      cache = { ...(cache ?? { id: 1 }), status: "denied", last_error_code: params?.code, last_error_message: params?.msg };
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_tenants")) {
      const id = nextTenantId++;
      tenants.push({
        id,
        business_name: params?.businessName ?? params?.name,
        gstin: params?.gstin ?? null,
        is_default: 1,
        active: 1,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("SELECT COUNT(*) AS cnt FROM onprem_tenants")) {
      return [[{ cnt: tenants.filter((t) => t.active === 1).length }], []];
    }
    if (sql.includes("FROM onprem_tenants")) {
      return [tenants.filter((t) => t.active === 1), []];
    }
    if (sql.includes("INSERT INTO onprem_users")) {
      const id = nextUserId++;
      users.push({
        id,
        email: params?.email,
        employee_id: params?.employeeId ?? null,
        name: params?.name,
        phone: params?.phone ?? null,
        role: params?.role ?? "owner",
        password_hash: params?.passwordHash,
        is_local_admin: sql.includes("is_local_admin") ? 1 : 0,
        auth_source: "local",
        active: 1,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("SELECT COUNT(*) AS cnt FROM onprem_users")) {
      return [[{ cnt: users.filter((u) => u.active === 1).length }], []];
    }
    if (sql.includes("FROM onprem_users WHERE id = :userId")) {
      const u = users.find((x) => x.id === params?.userId);
      return [u ? [u] : [], []];
    }
    if (sql.includes("FROM onprem_users WHERE id = :id")) {
      const u = users.find((x) => x.id === params?.id);
      return [u ? [u] : [], []];
    }
    if (sql.includes("FROM onprem_users") && (sql.includes("email = :email") || sql.includes("employee_id = :employeeId"))) {
      const u = users.find(
        (x) =>
          (params?.email && x.email === params.email) ||
          (params?.employeeId && x.employee_id === params.employeeId),
      );
      return [u ? [u] : [], []];
    }
    if (sql.includes("INSERT IGNORE INTO onprem_user_tenants")) {
      userTenants.push({ user_id: Number(params?.userId ?? params?.id), tenant_id: Number(params?.tenantId ?? params?.tid) });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_sessions")) {
      const id = nextSessionId++;
      sessions.push({
        session_id: id,
        token_hash: params?.tokenHash,
        user_id: params?.userId,
        active_tenant_id: params?.tenantId,
        expires_at: params?.expiresAt,
        revoked_at: null,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("UPDATE onprem_sessions SET active_tenant_id = :tenantId")) {
      const s = sessions.find((x) => x.session_id === params?.id);
      if (s) s.active_tenant_id = params?.tenantId;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_sessions SET revoked_at") && sql.includes("WHERE user_id = :id")) {
      for (const s of sessions) {
        if (s.user_id === params?.id && !s.revoked_at) s.revoked_at = new Date().toISOString();
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_sessions SET revoked_at") && sql.includes("WHERE id = :id")) {
      const s = sessions.find((x) => x.session_id === params?.id);
      if (s) s.revoked_at = new Date().toISOString();
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_sessions SET revoked_at") && sql.includes("id <> :currentId")) {
      for (const s of sessions) {
        if (s.session_id !== params?.currentId && !s.revoked_at) s.revoked_at = new Date().toISOString();
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_users SET mfa_enabled = 0")) {
      const u = users.find((x) => x.id === params?.id);
      if (u) {
        u.mfa_enabled = 0;
        u.mfa_secret_enc = null;
      }
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE onprem_users SET active = :active")) {
      const u = users.find((x) => x.id === params?.id);
      if (u) u.active = params?.active;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("SELECT COUNT(*) AS cnt FROM onprem_sessions")) {
      return [[{ cnt: sessions.filter((s) => !s.revoked_at).length }], []];
    }
    if (sql.includes("FROM onprem_sessions s") && sql.includes("ORDER BY s.id DESC")) {
      const active = sessions
        .filter((s) => !s.revoked_at)
        .map((s) => {
          const u = users.find((x) => x.id === s.user_id) ?? {};
          return { ...u, ...s, id: s.session_id };
        });
      return [active, []];
    }
    if (sql.includes("UPDATE onprem_instance SET product = :product")) {
      if (instance) instance.product = params?.product;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("FROM onprem_sessions s")) {
      const s = sessions.find((x) => x.token_hash === params?.tokenHash);
      if (!s) return [[], []];
      const u = users.find((x) => x.id === s.user_id);
      if (!u) return [[], []];
      return [[{ ...s, ...u, session_id: s.session_id }], []];
    }
    return [[], []];
  });

  return { query } as unknown as Pool;
}

async function reqJson(baseUrl: string, method: string, path: string, body?: unknown, cookie?: string) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Connection: "close",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get("set-cookie") ?? "";
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json, setCookie };
}

describe("Standalone On-Premise Server (createOnPremApp)", () => {
  it("completes first-run setup, gates products, enforces live JBT license on login, and blocks after revocation", async () => {
    const kp = generateEd25519KeyPair("jbt-e2e-v1");
    const gen = generateLicenseKey("ims");
    const licRow: Record<string, unknown> = {
      id: 77,
      organization_id: 3,
      organization_name: "Enterprise Steel Ltd",
      business_profile_id: 14,
      business_name: "Enterprise Steel HQ",
      gstin: "29STEEL1234F1Z2",
      product: "ims",
      license_key_prefix: gen.prefix,
      license_key_hash: gen.hash,
      status: "active",
      valid_until: new Date(Date.now() + 180 * 86400_000).toISOString(),
      max_users: 10,
      max_branches: 2,
      grace_hours: 24,
      lease_ttl_hours: 4,
      bound_installation_id: null,
      bound_fingerprint_hash: null,
      bound_hostname: null,
      approval_status: "approved",
      archived_at: null,
    };
    const licDb = {
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.includes("FROM onprem_licenses l")) {
          if (params?.hash === licRow.license_key_hash) return [[{ ...licRow }], []];
          return [[], []];
        }
        if (sql.includes("SET bound_installation_id = :inst")) {
          licRow.bound_installation_id = params?.inst;
          licRow.bound_fingerprint_hash = params?.fp;
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      }),
    } as unknown as Pool;

    const authorityApp = express();
    authorityApp.use(express.json());
    authorityApp.use(
      "/api/license/v1",
      createPublicLicenseRouter({ db: licDb, keyPair: kp, loadImsModules: async () => null, loadFeatures: async () => ({}) }),
    );
    const authorityServer = authorityApp.listen(0);
    const authorityPort = (authorityServer.address() as { port: number }).port;

    const onpremDb = createInMemoryOnPremDb();
    const licenseClient = new OnPremLicenseClient({
      db: onpremDb,
      product: "ims",
      licenseServerUrl: `http://127.0.0.1:${authorityPort}`,
      pinnedPublicKeyPem: kp.publicKeyPem,
      fetchImpl: (input, init) =>
        fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Connection: "close" } }),
    });
    const { app } = createOnPremApp({ db: onpremDb, product: "ims", licenseClient });
    const onpremServer = app.listen(0);
    const onpremPort = (onpremServer.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${onpremPort}`;

    try {
      // 1. Pre-setup status
      const st0 = await reqJson(baseUrl, "GET", "/api/onprem/status");
      expect(st0.status).toBe(200);
      expect(st0.json.setupCompleted).toBe(false);
      expect(st0.json.product).toBe("ims");

      // 2. BOS route is disabled on IMS-only server
      const bosBlocked = await reqJson(baseUrl, "GET", "/api/bos/overview");
      expect(bosBlocked.status).toBe(404);
      expect(bosBlocked.json.code).toBe("PRODUCT_NOT_INSTALLED");

      // 2b. Setup-wizard uninstall needs explicit confirmation and a reachable updater sidecar
      const uninstallNoConfirm = await reqJson(baseUrl, "POST", "/api/onprem/setup/uninstall", {});
      expect(uninstallNoConfirm.status).toBe(400);
      const uninstallNoUpdater = await reqJson(baseUrl, "POST", "/api/onprem/setup/uninstall", { confirm: "UNINSTALL" });
      expect([502, 503]).toContain(uninstallNoUpdater.status);
      expect(String(uninstallNoUpdater.json.error)).toBeTruthy();

      // 3. First-run setup activates license online & creates local Owner
      const setup = await reqJson(baseUrl, "POST", "/api/onprem/setup", {
        licenseKey: gen.plaintext,
        organizationName: "Enterprise Steel Ltd",
        businessName: "Enterprise Steel HQ",
        adminName: "IT Admin",
        adminEmail: "admin@steel.local",
        adminPassword: "StrongPassword!123",
      });
      expect(setup.status).toBe(201);
      expect(setup.json.setupCompleted).toBe(true);
      const cookie = setup.setCookie.split(";")[0];
      expect(cookie).toContain("jbt_session=");

      // 4. Second setup attempt is locked out
      const setup2 = await reqJson(baseUrl, "POST", "/api/onprem/setup", {
        licenseKey: gen.plaintext,
        organizationName: "Rogue",
        businessName: "Rogue",
        adminName: "Rogue",
        adminEmail: "rogue@steel.local",
        adminPassword: "StrongPassword!123",
      });
      expect(setup2.status).toBe(409);
      expect(setup2.json.code).toBe("SETUP_ALREADY_COMPLETED");

      // 4b. After setup the unauthenticated uninstall is closed; the admin one needs a session + confirmation
      const uninstallClosed = await reqJson(baseUrl, "POST", "/api/onprem/setup/uninstall", { confirm: "UNINSTALL" });
      expect(uninstallClosed.status).toBe(403);
      const adminNoSession = await reqJson(baseUrl, "POST", "/api/onprem/admin/uninstall", { confirm: "UNINSTALL" });
      expect(adminNoSession.status).toBe(401);
      const adminNoConfirm = await reqJson(baseUrl, "POST", "/api/onprem/admin/uninstall", {}, cookie);
      expect(adminNoConfirm.status).toBe(400);

      // 5. /api/auth/me returns Frontend-compatible SessionUser
      const me = await reqJson(baseUrl, "GET", "/api/auth/me", undefined, cookie);
      expect(me.status).toBe(200);
      expect((me.json.user as Record<string, unknown>).email).toBe("admin@steel.local");
      expect((me.json.user as Record<string, unknown>).deploymentMode).toBe("onprem");

      // 6. Subsequent login re-verifies live against JBT Online
      const loginOk = await reqJson(baseUrl, "POST", "/api/auth/login", {
        email: "admin@steel.local",
        password: "StrongPassword!123",
      });
      expect(loginOk.status).toBe(200);

      // 7. Revoke license in JBT Online → ALREADY-SIGNED-IN user reaching Home (/api/auth/me?verify=1) is IMMEDIATELY blocked & session cleared!
      licRow.status = "revoked";
      const homeCheckBlocked = await reqJson(baseUrl, "GET", "/api/auth/me?verify=1", undefined, cookie);
      expect(homeCheckBlocked.status).toBe(403);
      expect(homeCheckBlocked.json.code).toBe("LICENSE_REVOKED");
      expect(homeCheckBlocked.json.licenseBlocked).toBe(true);

      // 8. Next login is also immediately blocked (403 LICENSE_REVOKED)
      const loginBlocked = await reqJson(baseUrl, "POST", "/api/auth/login", {
        email: "admin@steel.local",
        password: "StrongPassword!123",
      });
      expect(loginBlocked.status).toBe(403);
      expect(loginBlocked.json.code).toBe("LICENSE_REVOKED");
      expect(loginBlocked.json.licenseBlocked).toBe(true);
    } finally {
      onpremServer.closeAllConnections?.();
      authorityServer.closeAllConnections?.();
      await Promise.all([
        new Promise<void>((r) => onpremServer.close(() => r())),
        new Promise<void>((r) => authorityServer.close(() => r())),
      ]);
    }
  });

  it("supports universal APP_PRODUCT=auto zero-rebuild IMS->Suite upgrade and full SessionUser on switch-branch", async () => {
    const kp = generateEd25519KeyPair("jbt-auto-v1");
    const gen = generateLicenseKey("ims");
    const licRow: Record<string, unknown> = {
      id: 88,
      organization_id: 9,
      organization_name: "Universal Manufacturing Pvt Ltd",
      business_profile_id: 21,
      business_name: "Universal HQ",
      gstin: "29UNIV1234F1Z2",
      product: "ims",
      license_key_prefix: gen.prefix,
      license_key_hash: gen.hash,
      status: "active",
      valid_until: new Date(Date.now() + 180 * 86400_000).toISOString(),
      max_users: 25,
      max_branches: 5,
      grace_hours: 24,
      lease_ttl_hours: 4,
      bound_installation_id: null,
      bound_fingerprint_hash: null,
      bound_hostname: null,
      approval_status: "approved",
      archived_at: null,
    };
    const licDb = {
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.includes("FROM onprem_licenses l")) {
          if (params?.hash === licRow.license_key_hash) return [[{ ...licRow }], []];
          return [[], []];
        }
        if (sql.includes("SET bound_installation_id = :inst")) {
          licRow.bound_installation_id = params?.inst;
          licRow.bound_fingerprint_hash = params?.fp;
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      }),
    } as unknown as Pool;

    const authorityApp = express();
    authorityApp.use(express.json());
    authorityApp.use(
      "/api/license/v1",
      createPublicLicenseRouter({ db: licDb, keyPair: kp, loadImsModules: async () => null, loadFeatures: async () => ({}) }),
    );
    const authorityServer = authorityApp.listen(0);
    const authorityPort = (authorityServer.address() as { port: number }).port;

    const upgradedProducts: string[] = [];
    const onpremDb = createInMemoryOnPremDb();
    const licenseClient = new OnPremLicenseClient({
      db: onpremDb,
      product: "auto",
      licenseServerUrl: `http://127.0.0.1:${authorityPort}`,
      pinnedPublicKeyPem: kp.publicKeyPem,
      onLeaseUpdated: (lease) => {
        upgradedProducts.push(lease.product);
      },
      fetchImpl: (input, init) =>
        fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Connection: "close" } }),
    });
    const { app } = createOnPremApp({ db: onpremDb, product: "auto", licenseClient });
    const onpremServer = app.listen(0);
    const onpremPort = (onpremServer.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${onpremPort}`;

    try {
      // 1. Activate with IMS-only license on universal APP_PRODUCT=auto server
      const setup = await reqJson(baseUrl, "POST", "/api/onprem/setup", {
        licenseKey: gen.plaintext,
        organizationName: "Universal Manufacturing Pvt Ltd",
        businessName: "Universal HQ",
        adminName: "Admin",
        adminEmail: "admin@universal.local",
        adminPassword: "StrongPassword!123",
      });
      expect(setup.status).toBe(201);
      const cookie = setup.setCookie.split(";")[0];
      expect((setup.json.user as Record<string, unknown>).product).toBe("ims");
      expect(upgradedProducts.at(-1)).toBe("ims");

      const stIms = await reqJson(baseUrl, "GET", "/api/onprem/status");
      expect(stIms.json.product).toBe("ims");
      expect(stIms.json.configuredProduct).toBe("auto");
      expect(stIms.json.enabledProducts).toEqual(["ims"]);

      // BOS is dynamically blocked while license is IMS-only
      const bosDenied = await reqJson(baseUrl, "GET", "/api/bos/overview", undefined, cookie);
      expect(bosDenied.status).toBe(404);
      expect(bosDenied.json.code).toBe("PRODUCT_NOT_LICENSED");

      // 2. Customer upgrades license in JBT Online to Suite and clicks Refresh -> ZERO container rebuild!
      licRow.product = "suite";
      const refreshed = await reqJson(baseUrl, "POST", "/api/onprem/admin/license/refresh", {}, cookie);
      expect(refreshed.status).toBe(200);
      expect(upgradedProducts.at(-1)).toBe("suite");

      const stSuite = await reqJson(baseUrl, "GET", "/api/onprem/status");
      expect(stSuite.json.product).toBe("suite");
      expect(stSuite.json.enabledProducts).toEqual(["ims", "bos"]);

      // BOS route is now unlocked (passes dynamic product gate, no longer 404 PRODUCT_NOT_LICENSED)
      const bosNow = await reqJson(baseUrl, "GET", "/api/bos/overview", undefined, cookie);
      expect(bosNow.json.code).not.toBe("PRODUCT_NOT_LICENSED");

      // 3. Add a 2nd branch and verify switch-branch returns full refreshed SessionUser
      const b2 = await reqJson(
        baseUrl,
        "POST",
        "/api/onprem/admin/branches",
        { businessName: "Universal Pune Plant", gstin: "27UNIV1234F1Z2" },
        cookie,
      );
      expect(b2.status).toBe(201);
      const branch2Id = Number(b2.json.id);

      const switched = await reqJson(
        baseUrl,
        "POST",
        "/api/auth/switch-branch",
        { businessProfileId: branch2Id },
        cookie,
      );
      expect(switched.status).toBe(200);
      expect(switched.json.businessProfileId).toBe(branch2Id);
      const switchedUser = switched.json.user as Record<string, unknown>;
      expect(switchedUser).toBeTruthy();
      expect(switchedUser.businessProfileId).toBe(branch2Id);
      expect(switchedUser.product).toBe("suite");
      expect((switchedUser.branches as unknown[]).length).toBe(2);

      // /api/auth/me persists the switched branch
      const meAfter = await reqJson(baseUrl, "GET", "/api/auth/me", undefined, cookie);
      expect((meAfter.json.user as Record<string, unknown>).businessProfileId).toBe(branch2Id);

      // 4. Create a staff user, sign them in, inspect Active Sessions, disable user -> session instantly revoked!
      const u2 = await reqJson(
        baseUrl,
        "POST",
        "/api/onprem/admin/users",
        { name: "Ravi Staff", email: "ravi@universal.local", employeeId: "EMP-RAVI", role: "staff", password: "StaffPassword!123" },
        cookie,
      );
      expect(u2.status).toBe(201);
      const staffId = Number(u2.json.id);

      const staffLogin = await reqJson(baseUrl, "POST", "/api/auth/login", {
        email: "EMP-RAVI",
        password: "StaffPassword!123",
      });
      expect(staffLogin.status).toBe(200);
      const staffCookie = staffLogin.setCookie.split(";")[0];

      const sessList = await reqJson(baseUrl, "GET", "/api/onprem/admin/sessions", undefined, cookie);
      expect(sessList.status).toBe(200);
      expect((sessList.json.sessions as unknown[]).length).toBe(2);

      // Disable staff user -> immediately revokes their session!
      const disableRes = await reqJson(
        baseUrl,
        "PATCH",
        `/api/onprem/admin/users/${staffId}`,
        { active: false },
        cookie,
      );
      expect(disableRes.status).toBe(200);

      const staffMeBlocked = await reqJson(baseUrl, "GET", "/api/auth/me", undefined, staffCookie);
      expect(staffMeBlocked.status).toBe(401);

      // 5. Redacted diagnostics bundle returns health/counts with zero secrets or business data
      const diag = await reqJson(baseUrl, "GET", "/api/onprem/admin/diagnostics", undefined, cookie);
      expect(diag.status).toBe(200);
      expect((diag.json.database as Record<string, unknown>).status).toBe("ok");
      expect((diag.json.counts as Record<string, unknown>).activeBranches).toBe(2);
      expect(JSON.stringify(diag.json)).not.toContain(gen.plaintext);

      // 6. MFA status + disable endpoint works cleanly
      const mfaStatus = await reqJson(baseUrl, "GET", "/api/auth/mfa/status", undefined, cookie);
      expect(mfaStatus.status).toBe(200);
      expect(mfaStatus.json.mfaEnabled).toBe(false);
      const mfaDisable = await reqJson(baseUrl, "POST", "/api/auth/mfa/disable", {}, cookie);
      expect(mfaDisable.status).toBe(200);
    } finally {
      onpremServer.closeAllConnections?.();
      authorityServer.closeAllConnections?.();
      await Promise.all([
        new Promise<void>((r) => onpremServer.close(() => r())),
        new Promise<void>((r) => authorityServer.close(() => r())),
      ]);
    }
  });
});
