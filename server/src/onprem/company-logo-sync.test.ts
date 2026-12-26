import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import type { Pool } from "mysql2/promise";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateEd25519KeyPair, generateLicenseKey } from "../lib/onprem-license-crypto.js";
import { resolveCompanyLogoForPush } from "../lib/onprem-licenses.js";
import { createPublicLicenseRouter } from "../routes/public-license.js";
import { createOnPremApp } from "./app.js";
import { OnPremLicenseClient } from "./license-client.js";
import { mimeTypeForFileKey } from "./services.js";

// Valid 1x1 transparent PNG
const PNG_A = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
// Distinct valid 1x1 red PNG
const PNG_B = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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
    if (sql.includes("SELECT branding_json FROM onprem_instance")) {
      return [instance ? [{ branding_json: instance.branding_json ?? null }] : [], []];
    }
    if (sql.includes("UPDATE onprem_instance SET branding_json")) {
      if (instance) instance.branding_json = params?.json ?? null;
      return [{ affectedRows: 1 }, []];
    }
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
          branding_json: null,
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
    if (sql.includes("INSERT INTO onprem_tenants")) {
      const id = nextTenantId++;
      tenants.push({
        id,
        business_name: params?.businessName ?? params?.name,
        gstin: params?.gstin ?? null,
        pan: params?.pan ?? null,
        state: params?.state ?? null,
        state_code: params?.stateCode ?? null,
        address_line1: params?.addr1 ?? params?.a1 ?? null,
        address_line2: params?.a2 ?? null,
        phone: params?.phone ?? null,
        email: params?.email ?? null,
        logo_url: null,
        accent: params?.accent ?? null,
        is_default: 1,
        active: 1,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("UPDATE onprem_tenants SET")) {
      const t = tenants.find((x) => x.id === params?.id);
      if (t) {
        if (sql.includes("logo_url = NULL")) t.logo_url = null;
        else if (params && "logoUrl" in params) t.logo_url = params.logoUrl;
        if (params && "businessName" in params) t.business_name = params.businessName;
        if (params && "gstin" in params) t.gstin = params.gstin;
        if (params && "pan" in params) t.pan = params.pan;
        if (params && "state" in params) t.state = params.state;
        if (params && "stateCode" in params) t.state_code = params.stateCode;
        if (params && "a1" in params) t.address_line1 = params.a1;
        if (params && "a2" in params) t.address_line2 = params.a2;
        if (params && "phone" in params) t.phone = params.phone;
        if (params && "email" in params) t.email = params.email;
      }
      return [{ affectedRows: t ? 1 : 0 }, []];
    }
    if (sql.includes("SELECT COUNT(*) AS cnt FROM onprem_tenants")) {
      return [[{ cnt: tenants.filter((t) => t.active === 1).length }], []];
    }
    if (sql.includes("FROM onprem_tenants")) {
      if (params?.id != null) {
        const hit = tenants.find((t) => t.id === params.id);
        return [hit ? [{ ...hit }] : [], []];
      }
      return [tenants.map((t) => ({ ...t })), []];
    }
    if (sql.includes("INSERT INTO onprem_users")) {
      const id = nextUserId++;
      users.push({
        id,
        email: params?.email,
        employee_id: params?.employeeId ?? null,
        name: params?.name,
        role: params?.role ?? "owner",
        password_hash: params?.passwordHash,
        is_local_admin: 1,
        auth_source: "local",
        active: 1,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("SELECT COUNT(*) AS cnt FROM onprem_users")) {
      return [[{ cnt: users.filter((u) => u.active === 1).length }], []];
    }
    if (sql.includes("FROM onprem_users")) {
      if (params?.email || params?.employeeId) {
        const u = users.find(
          (x) =>
            (params?.email && x.email === params.email) ||
            (params?.employeeId && x.employee_id === params.employeeId),
        );
        return [u ? [{ ...u }] : [], []];
      }
      return [users.map((u) => ({ ...u })), []];
    }
    if (sql.includes("INSERT IGNORE INTO onprem_user_tenants")) {
      userTenants.push({ user_id: Number(params?.userId), tenant_id: Number(params?.tenantId) });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("INSERT INTO onprem_sessions")) {
      const id = nextSessionId++;
      sessions.push({
        id,
        session_id: params?.sid,
        token_hash: params?.tokenHash,
        user_id: params?.userId,
        active_tenant_id: params?.tenantId,
        expires_at: new Date(Date.now() + 86_400_000),
        revoked_at: null,
      });
      return [{ insertId: id }, []];
    }
    if (sql.includes("FROM onprem_sessions s")) {
      const s = sessions.find((x) => x.token_hash === params?.tokenHash && !x.revoked_at);
      if (!s) return [[], []];
      const u = users.find((x) => x.id === s.user_id);
      if (!u) return [[], []];
      return [
        [
          {
            ...s,
            ...u,
            session_id: s.session_id,
            user_id: u.id,
            allowed_products: null,
          },
        ],
        [],
      ];
    }
    return [[], []];
  });

  return { db: { query } as unknown as Pool, tenants };
}

let tmpUploadDir: string | null = null;
const prevUploadDir = process.env.ONPREM_UPLOAD_DIR;

afterEach(async () => {
  if (prevUploadDir === undefined) delete process.env.ONPREM_UPLOAD_DIR;
  else process.env.ONPREM_UPLOAD_DIR = prevUploadDir;
  if (tmpUploadDir) {
    await rm(tmpUploadDir, { recursive: true, force: true }).catch(() => undefined);
    tmpUploadDir = null;
  }
});

describe("resolveCompanyLogoForPush & MIME detection", () => {
  it("inlines local SaaS logo files and deduplicates by SHA-256 on subsequent heartbeats", async () => {
    const first = await resolveCompanyLogoForPush("/api/files/logos/acme.png", {
      readLocalFile: async (key) => (key === "logos/acme.png" ? PNG_A : null),
    });
    expect(first.logoMime).toBe("image/png");
    expect(first.logoSha256).toHaveLength(64);
    expect(first.logoDataUrl).toMatch(/^data:image\/png;base64,/);

    // Matching SHA skips heavy base64 body
    const second = await resolveCompanyLogoForPush("/api/files/logos/acme.png", {
      currentLogoSha256: first.logoSha256,
      readLocalFile: async () => PNG_A,
    });
    expect(second.logoSha256).toBe(first.logoSha256);
    expect(second.logoDataUrl).toBeUndefined();

    // Changed logo bytes produce new SHA + fresh base64 body
    const third = await resolveCompanyLogoForPush("/api/files/logos/acme.png", {
      currentLogoSha256: first.logoSha256,
      readLocalFile: async () => PNG_B,
    });
    expect(third.logoSha256).not.toBe(first.logoSha256);
    expect(third.logoDataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it("maps image extensions to accurate Content-Type headers", () => {
    expect(mimeTypeForFileKey("1/abc-company-logo.png")).toBe("image/png");
    expect(mimeTypeForFileKey("1/abc-company-logo.svg")).toBe("image/svg+xml");
    expect(mimeTypeForFileKey("1/abc-company-logo.webp")).toBe("image/webp");
  });
});

describe("End-to-end Company Logo push from JBT Online to On-Premise Server", () => {
  it("pushes SaaS company logo on setup, serves it via /api/config/effective, /api/config/branding, /api/profile, and /api/files with image/png, and re-syncs when SaaS logo changes", async () => {
    tmpUploadDir = await mkdtemp(path.join(os.tmpdir(), "jbt-onprem-logo-test-"));
    process.env.ONPREM_UPLOAD_DIR = tmpUploadDir;

    const kp = generateEd25519KeyPair("logo-k1");
    const gen = generateLicenseKey("suite");
    let currentSaasLogoBytes = PNG_A;

    const licRow: Record<string, unknown> = {
      id: 901,
      organization_id: 7,
      organization_name: "Acme Robotics Pvt Ltd",
      business_profile_id: 42,
      business_name: "Acme Robotics HQ",
      gstin: "27AACCA1234F1Z5",
      pan: "AACCA1234F",
      state: "Maharashtra",
      state_code: "27",
      address_line1: "Plot 14, MIDC Industrial Estate",
      address_line2: "Pune",
      phone: "9876543210",
      email: "billing@acmerobotics.in",
      logo_data_url: "/api/files/logos/acme.png",
      product: "suite",
      license_key_hash: gen.hash,
      status: "active",
      approval_status: "approved",
      archived_at: null,
      valid_until: new Date(Date.now() + 86_400_000 * 30),
      max_users: 25,
      max_branches: 5,
      grace_hours: 24,
      lease_ttl_hours: 4,
      bound_installation_id: null,
      bound_fingerprint_hash: null,
    };

    const saasDb = {
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.includes("FROM onprem_licenses l")) {
          return [params?.hash === gen.hash ? [{ ...licRow }] : [], []];
        }
        if (sql.includes("UPDATE onprem_licenses") && sql.includes("bound_installation_id")) {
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
      createPublicLicenseRouter({
        db: saasDb,
        keyPair: kp,
        loadImsModules: async () => ["dashboard", "items", "sales"],
        loadFeatures: async () => ({}),
      }),
    );

    // Override resolveCompanyLogoForPush's disk read by storing inline data URL on licRow
    licRow.logo_data_url = `data:image/png;base64,${currentSaasLogoBytes.toString("base64")}`;

    const authorityServer = await new Promise<import("node:http").Server>((resolve) => {
      const s = authorityApp.listen(0, "127.0.0.1", () => resolve(s));
    });
    const authorityPort = (authorityServer.address() as import("node:net").AddressInfo).port;
    const authorityUrl = `http://127.0.0.1:${authorityPort}`;

    const onpremMem = createInMemoryOnPremDb();
    const licenseClient = new OnPremLicenseClient({
      db: onpremMem.db,
      product: "suite",
      licenseServerUrl: authorityUrl,
      pinnedPublicKeyPem: kp.publicKeyPem,
      encryptionKey: "test-logo-enc-key-32-chars-minimum!!",
    });
    const { app: onpremApp } = createOnPremApp({
      db: onpremMem.db,
      product: "suite",
      licenseClient,
      encryptionKey: "test-logo-enc-key-32-chars-minimum!!",
    });
    const onpremServer = await new Promise<import("node:http").Server>((resolve) => {
      const s = onpremApp.listen(0, "127.0.0.1", () => resolve(s));
    });
    const onpremPort = (onpremServer.address() as import("node:net").AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${onpremPort}`;

    try {
      // 1. Complete first-run setup -> activates against JBT Online & receives pushed company logo
      const setupRes = await fetch(`${baseUrl}/api/onprem/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          licenseKey: gen.plaintext,
          licenseServerUrl: authorityUrl,
          organizationName: "Acme Robotics Pvt Ltd",
          businessName: "Acme Robotics HQ",
          adminName: "IT Owner",
          adminEmail: "owner@acmerobotics.in",
          adminPassword: "StrongPassword!123",
        }),
      });
      expect(setupRes.status).toBe(201);
      const cookie = (setupRes.headers.get("set-cookie") ?? "").split(";")[0];

      // 2. Verify /api/config/effective returns signed companyLogo & branding.logoUrl
      const effRes = await fetch(`${baseUrl}/api/config/effective`, { headers: { Cookie: cookie } });
      expect(effRes.status).toBe(200);
      const eff = (await effRes.json()) as { companyLogo: string | null; branding: { logoUrl: string } };
      expect(eff.companyLogo).toMatch(/^\/api\/files\/1\/.*company-logo\.png\?exp=\d+&sig=/);
      expect(eff.branding.logoUrl).toBe(eff.companyLogo);

      // 3. Verify /api/config/branding returns HTTP 200 with the company's signed logo (even unauthenticated on /login!)
      const brandRes = await fetch(`${baseUrl}/api/config/branding`);
      expect(brandRes.status).toBe(200);
      const brand = (await brandRes.json()) as { branding: { logoUrl: string; appName: string } };
      expect(brand.branding.logoUrl).toMatch(/^\/api\/files\/1\/.*company-logo\.png\?exp=\d+&sig=/);
      expect(brand.branding.appName).toBe("Acme Robotics Pvt Ltd");

      // 4. Verify /api/profile returns BOTH `logo` (SaaS contract) and `logoDataUrl`
      const profRes = await fetch(`${baseUrl}/api/profile`, { headers: { Cookie: cookie } });
      expect(profRes.status).toBe(200);
      const prof = (await profRes.json()) as { profile: { logo: string | null; logoDataUrl: string | null; pan: string | null } };
      expect(prof.profile.logo).toMatch(/^\/api\/files\/1\/.*company-logo\.png\?exp=\d+&sig=/);
      expect(prof.profile.logoDataUrl).toBe(prof.profile.logo);
      // Backfilled PAN from SaaS profile too!
      expect(prof.profile.pan).toBe("AACCA1234F");

      // 5. Fetch the actual signed logo URL unauthenticated -> returns image/png with exact PNG_A bytes!
      const imgRes = await fetch(`${baseUrl}${brand.branding.logoUrl}`);
      expect(imgRes.status).toBe(200);
      expect(imgRes.headers.get("content-type")).toBe("image/png");
      const imgBuf = Buffer.from(await imgRes.arrayBuffer());
      expect(imgBuf.equals(PNG_A)).toBe(true);

      // 6. Change company logo in JBT Online -> next license refresh automatically pushes the updated PNG_B!
      currentSaasLogoBytes = PNG_B;
      licRow.logo_data_url = `data:image/png;base64,${currentSaasLogoBytes.toString("base64")}`;

      const refreshRes = await fetch(`${baseUrl}/api/onprem/admin/license/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      });
      expect(refreshRes.status).toBe(200);

      const eff2 = (await (await fetch(`${baseUrl}/api/config/effective`, { headers: { Cookie: cookie } })).json()) as {
        companyLogo: string;
      };
      const imgRes2 = await fetch(`${baseUrl}${eff2.companyLogo}`);
      expect(imgRes2.status).toBe(200);
      expect(Buffer.from(await imgRes2.arrayBuffer()).equals(PNG_B)).toBe(true);

      // 7. On-Premise Admin can also upload a custom branch logo locally via PUT /api/onprem/admin/branches/1
      const putRes = await fetch(`${baseUrl}/api/onprem/admin/branches/1`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ logoDataUrl: `data:image/png;base64,${PNG_A.toString("base64")}` }),
      });
      expect(putRes.status).toBe(200);
      const putJson = (await putRes.json()) as { logoUrl: string | null };
      expect(putJson.logoUrl).toMatch(/^\/api\/files\/1\/.*company-logo\.png\?exp=\d+&sig=/);

      const branchesRes = await fetch(`${baseUrl}/api/onprem/admin/branches`, { headers: { Cookie: cookie } });
      expect(branchesRes.status).toBe(200);
      const branchesJson = (await branchesRes.json()) as { branches: Array<{ logoUrl: string | null }> };
      expect(branchesJson.branches[0]?.logoUrl).toMatch(/^\/api\/files\/1\/.*company-logo\.png\?exp=\d+&sig=/);

      // 8. Layout & navigation preferences (Page width + Navigation launcher style) persist across /api/config/effective & /api/profile
      const widthRes = await fetch(`${baseUrl}/api/profile/page-layout`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ widthPct: 100 }),
      });
      expect(widthRes.status).toBe(200);
      expect(await widthRes.json()).toEqual({ pageLayout: { widthPct: 100 } });

      const navRes = await fetch(`${baseUrl}/api/profile/nav-launcher`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ style: "logo" }),
      });
      expect(navRes.status).toBe(200);
      expect(await navRes.json()).toEqual({ navLauncher: { style: "logo" } });

      const clockRes = await fetch(`${baseUrl}/api/profile/clock-display`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ visible: false, format: "dd_mm_yyyy_hm" }),
      });
      expect(clockRes.status).toBe(200);
      expect(await clockRes.json()).toEqual({ clockDisplay: { visible: false, format: "dd_mm_yyyy_hm" } });

      const effAfter = (await (await fetch(`${baseUrl}/api/config/effective`, { headers: { Cookie: cookie } })).json()) as {
        pageLayout: { widthPct: number };
        navLauncher: { style: string };
        clockDisplay: { visible: boolean; format: string };
        licensedToolIds: string[];
      };
      expect(effAfter.pageLayout).toEqual({ widthPct: 100 });
      expect(effAfter.navLauncher).toEqual({ style: "logo" });
      expect(effAfter.clockDisplay).toEqual({ visible: false, format: "dd_mm_yyyy_hm" });
      expect(effAfter.licensedToolIds).toEqual(
        expect.arrayContaining(["imsdealer", "bos", "erp-crm", "erp-hrms"]),
      );

      // 9. Notifications list + mark-all-read + standalone auth methods endpoint work cleanly
      const notifRes = await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: cookie } });
      expect(notifRes.status).toBe(200);
      const notifJson = (await notifRes.json()) as {
        items: unknown[];
        unreadCount: number;
        urgentCount: number;
        categories: unknown[];
        role: string;
      };
      expect(Array.isArray(notifJson.items)).toBe(true);
      expect(Array.isArray(notifJson.categories)).toBe(true);
      expect(typeof notifJson.unreadCount).toBe("number");
      expect(typeof notifJson.urgentCount).toBe("number");
      expect(notifJson.role).toBe("owner");

      const readAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      });
      expect(readAllRes.status).toBe(200);
      expect(await readAllRes.json()).toEqual({ ok: true });

      const methodsRes = await fetch(`${baseUrl}/api/auth/methods`);
      expect(methodsRes.status).toBe(200);
      const methodsJson = (await methodsRes.json()) as { password: boolean; sso: boolean };
      expect(methodsJson.password).toBe(true);
      expect(methodsJson.sso).toBe(true);

      // 10. Public status & public quotation approval portal routes are mounted
      const statusRes = await fetch(`${baseUrl}/api/public/status`);
      expect(statusRes.status).toBe(200);
      const statusJson = (await statusRes.json()) as { ok: boolean; deploymentMode: string };
      expect(statusJson.ok).toBe(true);
      expect(statusJson.deploymentMode).toBe("onprem");

      const quotePublicRes = await fetch(`${baseUrl}/api/public/quotation-v1/nonexistent-token`);
      expect(quotePublicRes.status).toBe(404);
      expect(await quotePublicRes.json()).toEqual({ error: "Quotation not found" });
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
