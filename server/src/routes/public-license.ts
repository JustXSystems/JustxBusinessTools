import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  getLicenseAuthorityKeyPair,
  releaseOnPremLicenseBinding,
  verifyOnPremLicenseRequest,
  type VerifyLicenseRequest,
} from "../lib/onprem-licenses.js";
import { getLatestOnPremRelease, publishOnPremRelease } from "../lib/onprem-release.js";
import type { LicenseKeyPair, OnPremProductMode } from "../lib/onprem-license-crypto.js";
import type { Pool } from "mysql2/promise";
import { pool } from "../db.js";
import { createHybridSyncRouter } from "./hybrid-sync.js";

const VerifyBodySchema = z.object({
  licenseKey: z.string().trim().min(8).max(128),
  installationId: z.string().trim().min(8).max(64),
  fingerprintHash: z.string().trim().min(16).max(64),
  hostname: z.string().trim().max(255).optional().nullable(),
  product: z.enum(["ims", "bos", "suite", "auto"]),
  activeUserCount: z.number().int().min(0).max(1_000_000).optional(),
  branchCount: z.number().int().min(0).max(10_000).optional(),
  appVersion: z.string().trim().max(48).optional().nullable(),
  currentLogoSha256: z.string().trim().max(128).optional().nullable(),
  nonce: z.string().trim().min(8).max(128),
  installerToken: z.string().trim().min(16).max(160).optional().nullable(),
});

const ReleaseBodySchema = z.object({
  licenseKey: z.string().trim().min(8).max(128),
  installationId: z.string().trim().min(8).max(64),
});

export type PublicLicenseRouterDeps = {
  db?: Pool;
  keyPair?: LicenseKeyPair;
  loadImsModules?: (profileId: number) => Promise<string[] | null>;
  loadFeatures?: (orgId: number) => Promise<Record<string, boolean>>;
};

/**
 * JBT Online License Authority API (`/api/license/v1/*`).
 * Unauthenticated (authenticated by the customer's license key + installation binding),
 * strictly rate-limited, returns Ed25519-signed license leases verified on every on-prem login.
 */
export function createPublicLicenseRouter(deps?: PublicLicenseRouterDeps): Router {
  const router = Router();

  router.get("/public-key", async (_req, res) => {
    try {
      const kp = deps?.keyPair ?? (await getLicenseAuthorityKeyPair(deps?.db));
      res.setHeader("Cache-Control", "no-store");
      res.json({
        kid: kp.kid,
        algorithm: "Ed25519",
        publicKeyPem: kp.publicKeyPem,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load public key" });
    }
  });

  const handleVerify = (mode: VerifyLicenseRequest["mode"]) => async (req: import("express").Request, res: import("express").Response) => {
    const parsed = VerifyBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        valid: false,
        code: "INVALID_REQUEST",
        error: "Invalid license verification payload",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
      return;
    }

    const result = await verifyOnPremLicenseRequest(
      {
        ...parsed.data,
        product: parsed.data.product as OnPremProductMode,
        ip: req.ip ?? null,
        mode,
      },
      deps,
    );

    if (!result.valid) {
      const status =
        result.code === "LICENSE_NOT_FOUND"
          ? 404
          : result.code === "LICENSE_ALREADY_BOUND" || result.code === "INSTALLATION_MISMATCH"
            ? 409
            : 403;
      res.status(status).json(result);
      return;
    }

    res.json(result);
  };

  /** Uninstaller hook: frees the hardware binding so the license can be activated on a fresh install. */
  router.post("/deactivate", async (req, res) => {
    const parsed = ReleaseBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, code: "INVALID_REQUEST", error: "licenseKey and installationId are required" });
      return;
    }
    try {
      const result = await releaseOnPremLicenseBinding({ ...parsed.data, ip: req.ip ?? null }, deps?.db);
      if (!result.ok) {
        res.status(result.code === "LICENSE_NOT_FOUND" ? 404 : 409).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Release failed" });
    }
  });

  router.post("/activate", handleVerify("activate"));
  router.post("/verify", handleVerify("login"));
  router.post("/heartbeat", handleVerify("heartbeat"));

  /** Selective Hybrid sync (parties + item master) — license-bound, opt-in via hybrid_sync_link. */
  router.use("/hybrid", createHybridSyncRouter({ db: deps?.db ?? pool }));

  /** Public metadata for the latest published On-Premise Docker release (no credentials). */
  router.get("/release", async (_req, res) => {
    try {
      const release = await getLatestOnPremRelease(deps?.db);
      res.setHeader("Cache-Control", "no-store");
      res.json({ release });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load release info" });
    }
  });

  /**
   * CI release announcement webhook (`onprem-build.yml` calls this after pushing new GHCR images).
   * Protected by `ONPREM_RELEASE_PUBLISH_SECRET` via `X-Release-Secret` or `Authorization: Bearer`.
   */
  const PublishReleaseSchema = z.object({
    version: z.string().trim().min(1).max(64),
    buildSha: z.string().trim().max(64).optional().nullable(),
    publishedAt: z.string().trim().max(64).optional().nullable(),
    releaseNotes: z.string().trim().max(2000).optional().nullable(),
    releaseNotesUrl: z.string().trim().max(500).optional().nullable(),
    mandatory: z.boolean().optional(),
  });

  router.post("/releases/publish", async (req, res) => {
    const expected = process.env.ONPREM_RELEASE_PUBLISH_SECRET?.trim();
    if (!expected) {
      res.status(503).json({ error: "ONPREM_RELEASE_PUBLISH_SECRET is not configured on this JBT server" });
      return;
    }
    const headerSecret =
      (typeof req.headers["x-release-secret"] === "string" ? req.headers["x-release-secret"].trim() : "") ||
      (typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ")
        ? req.headers.authorization.slice(7).trim()
        : "");
    const expectedBuf = Buffer.from(expected, "utf8");
    const providedBuf = Buffer.from(headerSecret, "utf8");
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      res.status(401).json({ error: "Invalid release publish secret" });
      return;
    }
    const parsed = PublishReleaseSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      return;
    }
    try {
      const release = await publishOnPremRelease(parsed.data, deps?.db);
      res.json({ ok: true, release });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to publish release" });
    }
  });

  return router;
}

export default createPublicLicenseRouter();
