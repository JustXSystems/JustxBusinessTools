import http from "node:http";
import express from "express";
import type { Pool } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateEd25519KeyPair } from "./onprem-license-crypto.js";
import {
  buildDeployBundlePayload,
  buildInstallerPackagePins,
  exchangeBootstrapTokenForManifest,
  generateInstallerKitToken,
  hashInstallerToken,
  listAllInstallerSessions,
  listOrgInstallerSessions,
  recordInstallerTelemetry,
  resolveSubscribedErpEligibility,
  verifyManifestSignature,
} from "./onprem-installer.js";
import { createPublicInstallerRouter } from "../routes/public-installer.js";
import { createInstallerKitRouter } from "../routes/installer-kit.js";
import { isUnauthenticatedApiPath } from "./public-paths.js";

function createInMemoryInstallerDb(opts: {
  toolIds?: string[];
  onpremProducts?: string[];
  /** A-la-carte On-Prem package ids (onprem_tool_licenses). */
  onpremToolIds?: string[];
}) {
  const tokenRows: Array<Record<string, unknown>> = [];
  const eventRows: Array<Record<string, unknown>> = [];
  const licenseRows: Array<Record<string, unknown>> = [];
  let nextTokenId = 1;
  let nextLicId = 500;

  const toolLicenses = (opts.toolIds ?? []).map((id) => ({
    tool_id: id,
    current_period_end: new Date(Date.now() + 90 * 86_400_000).toISOString(),
  }));
  const existingLics = (opts.onpremProducts ?? []).map((p, idx) => ({
    id: 100 + idx,
    product: p,
    valid_until: new Date(Date.now() + 180 * 86_400_000).toISOString(),
  }));
  const onpremTools = (opts.onpremToolIds ?? []).map((id) => ({ tool_id: id }));

  const db = {
    query: async (sql: string, params?: Record<string, unknown>) => {
      const s = sql.replace(/\s+/g, " ").trim().toLowerCase();
      if (s.startsWith("create table")) return [[], []];
      if (s.includes("information_schema") || s.includes("alter table")) return [[], []];

      // Business profile lookup
      if (s.includes("from business_profiles bp") && s.includes("where bp.id")) {
        return [[{
          id: params?.profileId ?? 10,
          organization_id: 5,
          business_name: "Acme Motors Pvt Ltd",
          organization_name: "Acme Group",
          gstin: "29AABCA1234F1Z5",
          state: "Karnataka",
          state_code: "29",
          address_line1: "MG Road, Bengaluru",
          phone: "9876543210",
          email: "ops@acme.test",
        }], []];
      }
      if (s.includes("from business_profiles") && !s.includes("onprem_installer_tokens")) {
        return [[{ id: params?.profileId ?? 10, organization_id: 5, business_name: "Acme Motors Pvt Ltd" }], []];
      }

      // SaaS profile_tool_licenses
      if (s.includes("from profile_tool_licenses")) {
        return [toolLicenses, []];
      }

      // A-la-carte On-Prem packages
      if (s.includes("from onprem_tool_licenses")) {
        return [onpremTools, []];
      }

      // onprem_licenses active lookup
      if (s.includes("from onprem_licenses") && s.includes("where organization_id")) {
        return [existingLics, []];
      }

      // INSERT onprem_licenses (from issueOnPremLicense)
      if (s.startsWith("insert into onprem_licenses ")) {
        const id = nextLicId++;
        licenseRows.push({
          id,
          organization_id: params?.orgId ?? 5,
          business_profile_id: params?.profileId ?? 10,
          license_key_prefix: params?.prefix ?? "jbt_lic_test",
          product: params?.product ?? "ims",
          status: "active",
          valid_until: params?.validUntil ?? new Date(Date.now() + 365 * 86_400_000),
          max_users: params?.maxUsers ?? 25,
          max_branches: params?.maxBranches ?? 5,
          grace_hours: params?.graceHours ?? 24,
          lease_ttl_hours: params?.leaseTtlHours ?? 4,
          created_at: new Date(),
          updated_at: new Date(),
        });
        return [{ insertId: id }, []];
      }
      if (s.includes("from onprem_licenses") && s.includes("where l.id =")) {
        const found = licenseRows.find((r) => r.id === params?.id);
        return [found ? [{ ...found, organization_name: "Acme Group", business_name: "Acme Motors Pvt Ltd" }] : [], []];
      }
      if (s.startsWith("insert into onprem_license_events")) {
        return [{ insertId: 1 }, []];
      }

      // INSERT onprem_installer_tokens
      if (s.startsWith("insert into onprem_installer_tokens")) {
        const id = nextTokenId++;
        tokenRows.push({
          id,
          token_prefix: params?.prefix,
          token_hash: params?.hash,
          organization_id: params?.orgId,
          business_profile_id: params?.profileId,
          created_by_user_id: params?.actorUserId ?? null,
          product: params?.product,
          license_id: params?.licenseId ?? null,
          license_key_enc: params?.licKeyEnc ?? null,
          status: "issued",
          current_stage: "kit_generated",
          progress_pct: 5,
          target_os: null,
          target_arch: null,
          target_hostname: null,
          installed_url: null,
          last_error: null,
          expires_at: params?.expiresAt,
          consumed_at: null,
          completed_at: null,
          created_at: new Date(),
          updated_at: new Date(),
        });
        return [{ insertId: id }, []];
      }

      if (s.includes("from onprem_installer_tokens") && s.includes("license_id =") && s.includes("license_key_enc")) {
        const prior = tokenRows
          .filter((r) => r.license_id === params?.licenseId && r.id !== params?.tokenId && r.license_key_enc)
          .sort((a, b) => Number(b.id) - Number(a.id));
        return [prior[0] ? [{ license_key_enc: prior[0].license_key_enc }] : [], []];
      }
      if (s.startsWith("update onprem_installer_tokens set license_key_enc")) {
        const row = tokenRows.find((r) => r.id === params?.tokenId);
        if (row) row.license_key_enc = params?.enc ?? null;
        return [{ affectedRows: row ? 1 : 0 }, []];
      }

      // SELECT token by hash (manifest or telemetry)
      if (s.includes("from onprem_installer_tokens") && s.includes("token_hash =")) {
        const row = tokenRows.find((r) => r.token_hash === params?.hash);
        if (!row) return [[], []];
        const lic = licenseRows.find((l) => l.id === row.license_id);
        return [[{
          ...row,
          organization_name: "Acme Group",
          business_name: "Acme Motors Pvt Ltd",
          gstin: "29AABCA1234F1Z5",
          state: "Karnataka",
          state_code: "29",
          address_line1: "MG Road, Bengaluru",
          phone: "9876543210",
          email: "ops@acme.test",
          license_key_prefix: lic?.license_key_prefix ?? "jbt_lic_auto",
        }], []];
      }

      // UPDATE onprem_installer_tokens
      if (s.startsWith("update onprem_installer_tokens")) {
        const row = tokenRows.find((r) => r.id === params?.tokenId);
        if (row) {
          if (params?.nextStatus) row.status = params.nextStatus;
          else if (row.status === "issued") row.status = "downloading";
          if (params?.stage) row.current_stage = params.stage;
          else row.current_stage = "manifest_verified";
          if (typeof params?.pct === "number" && !params?.isFailed) {
            row.progress_pct = Math.max(Number(row.progress_pct ?? 0), params.pct);
          } else if (!params?.pct) {
            row.progress_pct = Math.max(Number(row.progress_pct ?? 0), 10);
          }
          if (params?.os) row.target_os = params.os;
          if (params?.arch) row.target_arch = params.arch;
          if (params?.hostname) row.target_hostname = params.hostname;
          if (params?.installedUrl) row.installed_url = params.installedUrl;
          if (params?.lastError !== undefined) row.last_error = params.lastError;
          if (params?.isCompleted) row.completed_at = new Date();
          row.updated_at = new Date();
        }
        return [{ affectedRows: row ? 1 : 0 }, []];
      }

      // INSERT onprem_installer_events
      if (s.startsWith("insert into onprem_installer_events")) {
        eventRows.push({ ...params, created_at: new Date() });
        return [{ insertId: eventRows.length }, []];
      }

      // LIST sessions
      if (s.includes("from onprem_installer_tokens t") && s.includes("order by t.id desc")) {
        const filtered = params?.organizationId
          ? tokenRows.filter((r) => r.organization_id === params.organizationId)
          : tokenRows;
        return [
          [...filtered].reverse().map((r) => ({
            ...r,
            organization_name: "Acme Group",
            business_name: "Acme Motors Pvt Ltd",
          })),
          [],
        ];
      }

      return [[], []];
    },
  } as unknown as Pool;

  return { db, tokenRows, eventRows, licenseRows };
}

describe("onprem-installer control plane (Issue #79)", () => {
  const keyPair = generateEd25519KeyPair("test-installer-kid");
  const encKey = "test-installer-secret-key-32-chars-minimum";

  it("allows /api/installer/v1/* as unauthenticated public API path", () => {
    expect(isUnauthenticatedApiPath("/api/installer/v1/manifest")).toBe(true);
    expect(isUnauthenticatedApiPath("/api/installer/v1/bundle")).toBe(true);
    expect(isUnauthenticatedApiPath("/api/installer/v1/telemetry")).toBe(true);
    expect(isUnauthenticatedApiPath("/api/subscription/installer-kit/eligibility")).toBe(false);
  });

  it("resolves eligibility accurately for IMS, BOS, Both (Suite), Host packages, and unsubscribed orgs", async () => {
    const none = await resolveSubscribedErpEligibility({
      organizationId: 5,
      businessProfileId: 10,
      db: createInMemoryInstallerDb({}).db,
    });
    expect(none.eligible).toBe(false);
    expect(none.recommendedProduct).toBeNull();
    expect(none.availableProducts).toEqual([]);
    expect(none.entitledPackageIds).toEqual([]);
    expect(none.hostPackageEligible).toBe(false);

    const imsOnly = await resolveSubscribedErpEligibility({
      organizationId: 5,
      businessProfileId: 10,
      db: createInMemoryInstallerDb({ toolIds: ["imsdealer"] }).db,
    });
    expect(imsOnly.eligible).toBe(true);
    expect(imsOnly.recommendedProduct).toBe("ims");
    expect(imsOnly.availableProducts).toEqual(["ims"]);
    expect(imsOnly.entitledPackageIds).toContain("imsdealer");

    const bosOnly = await resolveSubscribedErpEligibility({
      organizationId: 5,
      businessProfileId: 10,
      db: createInMemoryInstallerDb({ toolIds: ["bos"] }).db,
    });
    expect(bosOnly.eligible).toBe(true);
    expect(bosOnly.recommendedProduct).toBe("bos");
    expect(bosOnly.availableProducts).toEqual(["bos"]);

    const suite = await resolveSubscribedErpEligibility({
      organizationId: 5,
      businessProfileId: 10,
      db: createInMemoryInstallerDb({ toolIds: ["imsdealer", "bos"] }).db,
    });
    expect(suite.eligible).toBe(true);
    expect(suite.recommendedProduct).toBe("suite");
    expect(suite.availableProducts).toEqual(["suite", "ims", "bos"]);

    const packagesOnly = await resolveSubscribedErpEligibility({
      organizationId: 5,
      businessProfileId: 10,
      db: createInMemoryInstallerDb({ onpremToolIds: ["quotationv1", "invoice"] }).db,
    });
    expect(packagesOnly.eligible).toBe(true);
    expect(packagesOnly.hostPackageEligible).toBe(true);
    expect(packagesOnly.subscribedIms).toBe(false);
    expect(packagesOnly.recommendedProduct).toBe("ims");
    expect(packagesOnly.availableProducts).toEqual(["ims"]);
    expect(packagesOnly.entitledPackageIds.sort()).toEqual(["invoice", "quotationv1"]);
    expect(packagesOnly.entitledPackages.map((p) => p.toolId).sort()).toEqual(["invoice", "quotationv1"]);
    expect(packagesOnly.entitledPackages.every((p) => p.name && p.category && p.icon)).toBe(true);
  });

  it("builds Host package pins from onprem-capable tool ids", () => {
    const pins = buildInstallerPackagePins(["quotationv1", "imsdealer", "unknown-sku", "quotationv1"]);
    expect(pins).toEqual([
      { toolId: "imsdealer", version: expect.any(String) },
      { toolId: "quotationv1", version: expect.any(String) },
    ]);
  });

  it("rejects unsubscribed customers and unsubscribed product overrides", async () => {
    const { db } = createInMemoryInstallerDb({ toolIds: ["imsdealer"] });
    await expect(
      generateInstallerKitToken({
        organizationId: 5,
        businessProfileId: 10,
        product: "bos",
        db,
        encryptionKey: encKey,
      }),
    ).rejects.toMatchObject({ status: 403, code: "PRODUCT_NOT_SUBSCRIBED" });

    const { db: emptyDb } = createInMemoryInstallerDb({});
    await expect(
      generateInstallerKitToken({
        organizationId: 5,
        businessProfileId: 10,
        db: emptyDb,
        encryptionKey: encKey,
      }),
    ).rejects.toMatchObject({ status: 403, code: "SUBSCRIPTION_REQUIRED" });
  });

  it("issues bootstrap token, auto-provisions On-Prem license, returns Ed25519-signed manifest & records telemetry", async () => {
    const { db, tokenRows, eventRows } = createInMemoryInstallerDb({ toolIds: ["imsdealer", "bos"] });

    const issued = await generateInstallerKitToken({
      organizationId: 5,
      businessProfileId: 10,
      actorUserId: 77,
      db,
      encryptionKey: encKey,
    });
    expect(issued.token).toMatch(/^jbt_inst_[a-f0-9]{48}$/);
    expect(issued.product).toBe("suite");
    expect(issued.licenseId).toBeGreaterThan(0);

    // Ensure plaintext token is NOT stored in DB
    expect(tokenRows[0].token_hash).toBe(hashInstallerToken(issued.token));
    expect(String(tokenRows[0].token_prefix)).not.toBe(issued.token);

    // Exchange for Ed25519-signed manifest
    const res = await exchangeBootstrapTokenForManifest({
      token: issued.token,
      baseUrl: "https://jbt.example.com",
      os: "win32",
      arch: "x64",
      hostname: "ACME-ERP-01",
      db,
      keyPair,
      encryptionKey: encKey,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.manifest.product).toBe("suite");
    expect(res.manifest.organization.businessName).toBe("Acme Motors Pvt Ltd");
    expect(res.manifest.activation.autoActivate).toBe(true);
    expect(res.manifest.activation.licenseKey).toMatch(/^JBT-SUITE-/);
    expect(res.manifest.artifacts.bundleSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyManifestSignature(res.manifest, keyPair.publicKeyPem)).toBe(true);

    // Tampered manifest fails signature check
    expect(
      verifyManifestSignature({ ...res.manifest, product: "ims" }, keyPair.publicKeyPem),
    ).toBe(false);

    // Record live progress telemetry through completion
    const tel1 = await recordInstallerTelemetry({
      token: issued.token,
      stage: "docker_pull",
      status: "info",
      progressPct: 45,
      message: "Pulling containers",
      db,
    });
    expect(tel1.ok).toBe(true);

    const tel2 = await recordInstallerTelemetry({
      token: issued.token,
      stage: "completed",
      status: "ok",
      progressPct: 100,
      installedUrl: "http://192.168.1.50:3000",
      message: "ERP Ready!",
      db,
    });
    expect(tel2.ok).toBe(true);

    const orgSessions = await listOrgInstallerSessions(5, 10, db);
    expect(orgSessions).toHaveLength(1);
    expect(orgSessions[0].status).toBe("completed");
    expect(tokenRows[0].license_key_enc).toBeTruthy();

    const again = await exchangeBootstrapTokenForManifest({
      token: issued.token,
      baseUrl: "https://jbt.example.com",
      db,
      keyPair,
      encryptionKey: encKey,
    });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.manifest.activation.licenseKey).toMatch(/^JBT-SUITE-/);

    const savedKey = tokenRows[0].license_key_enc;
    tokenRows.push({
      ...tokenRows[0],
      id: 99,
      license_key_enc: savedKey,
    });
    tokenRows[0].license_key_enc = null;
    const healed = await exchangeBootstrapTokenForManifest({
      token: issued.token,
      baseUrl: "https://jbt.example.com",
      db,
      keyPair,
      encryptionKey: encKey,
    });
    expect(healed.ok).toBe(true);
    if (healed.ok) {
      expect(healed.manifest.activation.autoActivate).toBe(true);
      expect(healed.manifest.activation.licenseKey).toMatch(/^JBT-SUITE-/);
    }
    expect(tokenRows[0].license_key_enc).toBeTruthy();
    tokenRows.pop();
    expect(orgSessions[0].progressPct).toBe(100);
    expect(orgSessions[0].installedUrl).toBe("http://192.168.1.50:3000");

    const allSessions = await listAllInstallerSessions(10, db);
    expect(allSessions).toHaveLength(1);
    expect(eventRows.length).toBeGreaterThanOrEqual(4);
  });

  it("rejects expired or unknown tokens cleanly", async () => {
    const { db, tokenRows } = createInMemoryInstallerDb({ toolIds: ["imsdealer"] });
    const issued = await generateInstallerKitToken({
      organizationId: 5,
      businessProfileId: 10,
      db,
      encryptionKey: encKey,
    });

    const bad = await exchangeBootstrapTokenForManifest({
      token: "jbt_inst_000000000000000000000000000000000000000000000000",
      baseUrl: "https://jbt.example.com",
      db,
      keyPair,
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.status).toBe(404);

    // Expire token
    tokenRows[0].expires_at = new Date(Date.now() - 60_000);
    const expired = await exchangeBootstrapTokenForManifest({
      token: issued.token,
      baseUrl: "https://jbt.example.com",
      db,
      keyPair,
    });
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.status).toBe(410);
  });

  describe("HTTP API routes (/api/subscription/installer-kit & /api/installer/v1)", () => {
    const { db } = createInMemoryInstallerDb({ toolIds: ["imsdealer", "bos"] });
    let server: http.Server;
    let baseUrl = "";

    beforeAll(async () => {
      const app = express();
      app.use(express.json());
      app.use(
        "/api/subscription/installer-kit",
        createInstallerKitRouter({
          db,
          encryptionKey: encKey,
          getContext: () => ({ orgId: 5, profileId: 10, userId: 42, role: "owner" }),
        }),
      );
      app.use("/api/installer/v1", createPublicInstallerRouter({ db, keyPair, encryptionKey: encKey }));
      server = app.listen(0);
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    afterAll(async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("drives eligibility -> generate -> manifest -> bundle -> telemetry over HTTP", async () => {
      const eligRes = await fetch(`${baseUrl}/api/subscription/installer-kit/eligibility`, {
        headers: { Connection: "close" },
      });
      expect(eligRes.status).toBe(200);
      const eligJson = (await eligRes.json()) as { eligibility: { eligible: boolean; recommendedProduct: string } };
      expect(eligJson.eligibility.eligible).toBe(true);
      expect(eligJson.eligibility.recommendedProduct).toBe("suite");

      const genRes = await fetch(`${baseUrl}/api/subscription/installer-kit/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({ product: "suite" }),
      });
      expect(genRes.status).toBe(201);
      const genJson = (await genRes.json()) as {
        token: string;
        downloads: { windowsZip: string; linuxCmd: string };
      };
      expect(genJson.token).toMatch(/^jbt_inst_/);
      expect(genJson.downloads.windowsZip).toContain("platform=windows");
      expect(genJson.downloads.linuxCmd).toContain("bootstrap.sh");

      const manRes = await fetch(`${baseUrl}/api/installer/v1/manifest`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({ token: genJson.token, os: "linux", arch: "x64", hostname: "erp-prod-1" }),
      });
      expect(manRes.status).toBe(200);
      const manJson = (await manRes.json()) as { ok: boolean; manifest: { artifacts: { bundleSha256: string } } };
      expect(manJson.ok).toBe(true);

      const bundleRes = await fetch(`${baseUrl}/api/installer/v1/bundle`, {
        headers: { Connection: "close" },
      });
      expect(bundleRes.status).toBe(200);
      expect(bundleRes.headers.get("x-justx-sha256")).toBe(manJson.manifest.artifacts.bundleSha256);
      const bundleJson = (await bundleRes.json()) as { files: Record<string, string>; sha256: string };
      expect(bundleJson.files["docker-compose.yml"]).toContain("APP_PRODUCT");

      const telRes = await fetch(`${baseUrl}/api/installer/v1/telemetry`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({
          token: genJson.token,
          stage: "completed",
          status: "ok",
          progressPct: 100,
          installedUrl: "http://erp.local:3000",
        }),
      });
      expect(telRes.status).toBe(200);

      const sessRes = await fetch(`${baseUrl}/api/subscription/installer-kit/sessions`, {
        headers: { Connection: "close" },
      });
      const sessJson = (await sessRes.json()) as { sessions: Array<{ status: string; installedUrl: string }> };
      expect(sessJson.sessions[0].status).toBe("completed");
      expect(sessJson.sessions[0].installedUrl).toBe("http://erp.local:3000");

      // Sanity check buildDeployBundlePayload directly
      const directBundle = await buildDeployBundlePayload();
      expect(directBundle.sha256).toBe(bundleJson.sha256);
    });
  });
});
