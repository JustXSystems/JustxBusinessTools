import { Router } from "express";
import { z } from "zod";
import {
  getLicenseAuthorityKeyPair,
  verifyOnPremLicenseRequest,
  type VerifyLicenseRequest,
} from "../lib/onprem-licenses.js";
import type { LicenseKeyPair, OnPremProductMode } from "../lib/onprem-license-crypto.js";
import type { Pool } from "mysql2/promise";

const VerifyBodySchema = z.object({
  licenseKey: z.string().trim().min(8).max(128),
  installationId: z.string().trim().min(8).max(64),
  fingerprintHash: z.string().trim().min(16).max(64),
  hostname: z.string().trim().max(255).optional().nullable(),
  product: z.enum(["ims", "bos", "suite", "auto"]),
  activeUserCount: z.number().int().min(0).max(1_000_000).optional(),
  branchCount: z.number().int().min(0).max(10_000).optional(),
  appVersion: z.string().trim().max(48).optional().nullable(),
  nonce: z.string().trim().min(8).max(128),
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

  router.post("/activate", handleVerify("activate"));
  router.post("/verify", handleVerify("login"));
  router.post("/heartbeat", handleVerify("heartbeat"));

  return router;
}

export default createPublicLicenseRouter();
