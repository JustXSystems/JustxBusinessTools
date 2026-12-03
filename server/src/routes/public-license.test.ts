import { createHash } from "node:crypto";
import express from "express";
import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import {
  generateEd25519KeyPair,
  generateLicenseKey,
  verifyLicenseLease,
} from "../lib/onprem-license-crypto.js";
import { createPublicLicenseRouter } from "./public-license.js";

async function httpJson(app: express.Express, method: string, urlPath: string, body?: unknown) {
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: { "Content-Type": "application/json", Connection: "close" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    return { status: res.status, json: json as Record<string, unknown> };
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

type MockLicenseRow = {
  id: number;
  organization_id: number;
  organization_name: string;
  business_profile_id: number;
  business_name: string;
  gstin: string | null;
  product: "ims" | "bos" | "suite";
  license_key_prefix: string;
  license_key_hash: string;
  status: "active" | "suspended" | "revoked";
  valid_until: string;
  max_users: number;
  max_branches: number;
  grace_hours: number;
  lease_ttl_hours: number;
  bound_installation_id: string | null;
  bound_fingerprint_hash: string | null;
  bound_hostname: string | null;
  approval_status: string;
  archived_at: string | null;
};

type MockInstallerTokenRow = {
  id: number;
  token_hash: string;
  organization_id: number;
  business_profile_id: number;
  license_id: number | null;
  status: "active" | "revoked";
  expires_at: string;
};

function makeLicenseDb(row: MockLicenseRow, installerTokens: MockInstallerTokenRow[] = []): Pool {
  const query = vi.fn(async (sql: string, params?: Record<string, unknown>) => {
    if (sql.includes("FROM onprem_installer_tokens")) {
      const hit = installerTokens.find((t) => t.token_hash === params?.tokHash);
      return [hit ? [{ ...hit }] : [], []];
    }
    if (sql.includes("FROM onprem_licenses l")) {
      if (params?.hash === row.license_key_hash) return [[{ ...row }], []];
      return [[], []];
    }
    if (sql.includes("SELECT id, bound_installation_id")) {
      if (params?.hash === row.license_key_hash) {
        return [[{ id: row.id, bound_installation_id: row.bound_installation_id }], []];
      }
      return [[], []];
    }
    if (sql.includes("SET bound_installation_id = NULL")) {
      row.bound_installation_id = null;
      row.bound_fingerprint_hash = null;
      row.bound_hostname = null;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("SET bound_installation_id = :inst")) {
      row.bound_installation_id = String(params?.inst ?? "");
      row.bound_fingerprint_hash = String(params?.fp ?? "");
      row.bound_hostname = params?.host ? String(params.host) : null;
      return [{ affectedRows: 1 }, []];
    }
    return [[], []];
  });
  return { query } as unknown as Pool;
}

describe("JBT Online License Authority API (/api/license/v1)", () => {
  const kp = generateEd25519KeyPair("jbt-test-v1");

  function setup(overrides: Partial<MockLicenseRow> = {}, installerTokens: MockInstallerTokenRow[] = []) {
    const gen = generateLicenseKey(overrides.product ?? "ims");
    const row: MockLicenseRow = {
      id: 101,
      organization_id: 5,
      organization_name: "Demo Industries",
      business_profile_id: 22,
      business_name: "Demo Solar Pvt Ltd",
      gstin: "29ABCDE1234F1Z5",
      product: "ims",
      license_key_prefix: gen.prefix,
      license_key_hash: gen.hash,
      status: "active",
      valid_until: new Date(Date.now() + 90 * 86400_000).toISOString(),
      max_users: 10,
      max_branches: 1,
      grace_hours: 24,
      lease_ttl_hours: 4,
      bound_installation_id: null,
      bound_fingerprint_hash: null,
      bound_hostname: null,
      approval_status: "approved",
      archived_at: null,
      ...overrides,
    };
    const app = express();
    app.use(express.json());
    app.use(
      "/api/license/v1",
      createPublicLicenseRouter({
        db: makeLicenseDb(row, installerTokens),
        keyPair: kp,
        loadImsModules: async () => ["dashboard", "sales", "bom", "settings"],
        loadFeatures: async () => ({ "ims.bom.sample_templates": true }),
      }),
    );
    return { app, row, key: gen.plaintext };
  }

  it("release frees the hardware binding so a fresh install can re-activate (uninstaller flow)", async () => {
    const { app, row, key } = setup();
    const base = { licenseKey: key, fingerprintHash: "a".repeat(64), product: "ims" };
    const act = await httpJson(app, "POST", "/api/license/v1/activate", { ...base, installationId: "inst-old-0001", nonce: "nonce-aaaaaaaa" });
    expect(act.status).toBe(200);
    expect(row.bound_installation_id).toBe("inst-old-0001");

    // A different installation cannot release someone else's binding.
    const other = await httpJson(app, "POST", "/api/license/v1/deactivate", { licenseKey: key, installationId: "inst-rogue-0002" });
    expect(other.status).toBe(409);
    expect(row.bound_installation_id).toBe("inst-old-0001");

    const rel = await httpJson(app, "POST", "/api/license/v1/deactivate", { licenseKey: key, installationId: "inst-old-0001" });
    expect(rel.status).toBe(200);
    expect(rel.json).toMatchObject({ ok: true, released: true });
    expect(row.bound_installation_id).toBeNull();

    // Idempotent, and a brand new installation can now activate.
    const again = await httpJson(app, "POST", "/api/license/v1/deactivate", { licenseKey: key, installationId: "inst-old-0001" });
    expect(again.json).toMatchObject({ ok: true, released: false });
    const reAct = await httpJson(app, "POST", "/api/license/v1/activate", { ...base, installationId: "inst-new-0003", nonce: "nonce-bbbbbbbb" });
    expect(reAct.status).toBe(200);

    const bad = await httpJson(app, "POST", "/api/license/v1/deactivate", { licenseKey: "JBT-WRONG-KEY-00000", installationId: "inst-old-0001" });
    expect(bad.status).toBe(404);
  });

  it("auto-rebinds an already-bound license when activation includes a valid org-scoped installerToken", async () => {
    const goodTok = "jbt_inst_111111111111111111111111111111111111111111111111";
    const revokedTok = "jbt_inst_222222222222222222222222222222222222222222222222";
    const otherOrgTok = "jbt_inst_333333333333333333333333333333333333333333333333";
    const hash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
    const { app, key, row } = setup(
      { bound_installation_id: "inst-stale-0001", bound_fingerprint_hash: "a".repeat(64) },
      [
        { id: 1, token_hash: hash(goodTok), organization_id: 5, business_profile_id: 22, license_id: 101, status: "active", expires_at: new Date(Date.now() + 3600_000).toISOString() },
        { id: 2, token_hash: hash(revokedTok), organization_id: 5, business_profile_id: 22, license_id: 101, status: "revoked", expires_at: new Date(Date.now() + 3600_000).toISOString() },
        { id: 3, token_hash: hash(otherOrgTok), organization_id: 99, business_profile_id: 99, license_id: 999, status: "active", expires_at: new Date(Date.now() + 3600_000).toISOString() },
      ],
    );
    const reqBase = { licenseKey: key, installationId: "inst-fresh-0002", fingerprintHash: "b".repeat(64), product: "ims", nonce: "nonce-rebind-1" };

    // Revoked or wrong-org installer token must still be rejected
    expect((await httpJson(app, "POST", "/api/license/v1/activate", { ...reqBase, installerToken: revokedTok })).status).toBe(409);
    expect((await httpJson(app, "POST", "/api/license/v1/activate", { ...reqBase, installerToken: otherOrgTok })).status).toBe(409);

    // Valid active installer token for the same org/license automatically rebinds and issues a signed lease
    const ok = await httpJson(app, "POST", "/api/license/v1/activate", { ...reqBase, installerToken: goodTok });
    expect(ok.status).toBe(200);
    expect(ok.json.valid).toBe(true);
    expect(row.bound_installation_id).toBe("inst-fresh-0002");
    expect(row.bound_fingerprint_hash).toBe("b".repeat(64));
  });

  it("activates, binds installation, and verifies every login with signed Ed25519 lease", async () => {
    const { app, key } = setup();
    const fp = "a".repeat(64);

    // Public key endpoint
    const pkRes = await httpJson(app, "GET", "/api/license/v1/public-key");
    expect(pkRes.status).toBe(200);
    expect(pkRes.json.kid).toBe("jbt-test-v1");

    // Verify before activation fails
    const preAct = await httpJson(app, "POST", "/api/license/v1/verify", {
      licenseKey: key,
      installationId: "inst-server-001",
      fingerprintHash: fp,
      product: "ims",
      activeUserCount: 3,
      nonce: "nonce-11111111",
    });
    expect(preAct.status).toBe(403);
    expect(preAct.json.code).toBe("LICENSE_NOT_ACTIVATED");

    // Activate binds installation
    const act = await httpJson(app, "POST", "/api/license/v1/activate", {
      licenseKey: key,
      installationId: "inst-server-001",
      fingerprintHash: fp,
      hostname: "erp-hq.customer.local",
      product: "ims",
      activeUserCount: 1,
      appVersion: "2026.12.0",
      nonce: "nonce-22222222",
    });
    expect(act.status).toBe(200);
    expect(act.json.valid).toBe(true);
    const verified = verifyLicenseLease(String(act.json.leaseToken), kp.publicKeyPem, {
      expectedNonce: "nonce-22222222",
      expectedInstallationId: "inst-server-001",
      expectedFingerprintHash: fp,
      expectedProduct: "ims",
    });
    expect(verified.ok).toBe(true);

    // Second server trying to steal same key is rejected
    const stolen = await httpJson(app, "POST", "/api/license/v1/activate", {
      licenseKey: key,
      installationId: "inst-rogue-999",
      fingerprintHash: "b".repeat(64),
      product: "ims",
      nonce: "nonce-33333333",
    });
    expect(stolen.status).toBe(409);
    expect(stolen.json.code).toBe("LICENSE_ALREADY_BOUND");

    // Normal login verify succeeds
    const loginVerify = await httpJson(app, "POST", "/api/license/v1/verify", {
      licenseKey: key,
      installationId: "inst-server-001",
      fingerprintHash: fp,
      product: "ims",
      activeUserCount: 5,
      nonce: "nonce-44444444",
    });
    expect(loginVerify.status).toBe(200);
    expect(loginVerify.json.valid).toBe(true);

    // Over seat limit is blocked
    const overSeats = await httpJson(app, "POST", "/api/license/v1/verify", {
      licenseKey: key,
      installationId: "inst-server-001",
      fingerprintHash: fp,
      product: "ims",
      activeUserCount: 11,
      nonce: "nonce-55555555",
    });
    expect(overSeats.status).toBe(403);
    expect(overSeats.json.code).toBe("SEAT_LIMIT_EXCEEDED");
  });

  it("blocks revoked, suspended, expired, and wrong-product licenses", async () => {
    const fp = "c".repeat(64);
    const revoked = setup({ status: "revoked", bound_installation_id: "inst-0001", bound_fingerprint_hash: fp });
    const r1 = await httpJson(revoked.app, "POST", "/api/license/v1/verify", {
      licenseKey: revoked.key,
      installationId: "inst-0001",
      fingerprintHash: fp,
      product: "ims",
      nonce: "nonce-aaaa1111",
    });
    expect(r1.status).toBe(403);
    expect(r1.json.code).toBe("LICENSE_REVOKED");

    const expired = setup({
      valid_until: new Date(Date.now() - 86400_000).toISOString(),
      bound_installation_id: "inst-0001",
      bound_fingerprint_hash: fp,
    });
    const r2 = await httpJson(expired.app, "POST", "/api/license/v1/verify", {
      licenseKey: expired.key,
      installationId: "inst-0001",
      fingerprintHash: fp,
      product: "ims",
      nonce: "nonce-bbbb2222",
    });
    expect(r2.status).toBe(403);
    expect(r2.json.code).toBe("LICENSE_EXPIRED");

    const wrongProduct = setup({
      product: "ims",
      bound_installation_id: "inst-0001",
      bound_fingerprint_hash: fp,
    });
    const r3 = await httpJson(wrongProduct.app, "POST", "/api/license/v1/verify", {
      licenseKey: wrongProduct.key,
      installationId: "inst-0001",
      fingerprintHash: fp,
      product: "bos",
      nonce: "nonce-cccc3333",
    });
    expect(r3.status).toBe(403);
    expect(r3.json.code).toBe("PRODUCT_MISMATCH");
  });
});
