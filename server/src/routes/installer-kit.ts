import { Router } from "express";
import type { Pool } from "mysql2/promise";
import { z } from "zod";
import {
  generateInstallerKitToken,
  listOrgInstallerSessions,
  resolveSubscribedErpEligibility,
} from "../lib/onprem-installer.js";
import { getActiveOrgId, getActiveProfileId, getActiveRole, getActiveUserId } from "../lib/request-context.js";
import { resolvePublicApiOrigin } from "./public-installer.js";

const GenerateKitSchema = z.object({
  product: z.enum(["ims", "bos", "suite"]).optional(),
  expiresInHours: z.number().int().min(1).max(168).optional(),
});

export type InstallerKitRouterDeps = {
  db?: Pool;
  encryptionKey?: string;
  getContext?: () => {
    orgId: number | null;
    profileId: number | null;
    userId: number | null;
    role: string | null;
  };
};

/**
 * Authenticated Customer Installer Kit Portal API (`/api/subscription/installer-kit/*`).
 */
export function createInstallerKitRouter(deps?: InstallerKitRouterDeps): Router {
  const router = Router();
  const ctxOf =
    deps?.getContext ??
    (() => ({
      orgId: getActiveOrgId(),
      profileId: getActiveProfileId(),
      userId: getActiveUserId(),
      role: getActiveRole(),
    }));

  router.get("/eligibility", async (_req, res) => {
    const { orgId, profileId } = ctxOf();
    if (!orgId || !profileId) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const [eligibility, sessions] = await Promise.all([
      resolveSubscribedErpEligibility({ organizationId: orgId, businessProfileId: profileId, db: deps?.db }),
      listOrgInstallerSessions(orgId, 10, deps?.db).catch(() => []),
    ]);
    res.json({ eligibility, sessions });
  });

  router.post("/generate", async (req, res) => {
    const { orgId, profileId, userId, role } = ctxOf();
    if (!orgId || !profileId || !userId) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    if (role !== "owner" && role !== "admin") {
      res.status(403).json({ error: "Only organization Owners or Admins can generate an ERP Installation Kit." });
      return;
    }
    const parsed = GenerateKitSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid kit generation request" });
      return;
    }

    try {
      const issued = await generateInstallerKitToken({
        organizationId: orgId,
        businessProfileId: profileId,
        actorUserId: userId,
        product: parsed.data.product,
        expiresInHours: parsed.data.expiresInHours,
        ip: req.ip ?? null,
        db: deps?.db,
        encryptionKey: deps?.encryptionKey,
      });

      const origin = resolvePublicApiOrigin(req);
      const q = encodeURIComponent(issued.token);
      res.status(201).json({
        ...issued,
        downloads: {
          windowsZip: `${origin}/api/installer/v1/download?platform=windows&token=${q}`,
          linuxZip: `${origin}/api/installer/v1/download?platform=linux&token=${q}`,
          macosZip: `${origin}/api/installer/v1/download?platform=macos&token=${q}`,
          // Wrapped in powershell.exe so it also runs from cmd.exe (where `irm` is not a command).
          windowsCmd: `powershell -NoProfile -ExecutionPolicy Bypass -Command "irm '${origin}/api/installer/v1/bootstrap.ps1?token=${q}' | iex"`,
          linuxCmd: `curl -fsSL "${origin}/api/installer/v1/bootstrap.sh?token=${q}" | bash`,
          macosCmd: `curl -fsSL "${origin}/api/installer/v1/bootstrap.sh?token=${q}" | bash`,
        },
      });
    } catch (err) {
      const status = (err as { status?: number }).status ?? 500;
      const code = (err as { code?: string }).code;
      res.status(status).json({ error: err instanceof Error ? err.message : "Could not generate installation kit", code });
    }
  });

  router.get("/sessions", async (_req, res) => {
    const { orgId } = ctxOf();
    if (!orgId) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const sessions = await listOrgInstallerSessions(orgId, 15, deps?.db);
    res.json({ sessions });
  });

  return router;
}

export default createInstallerKitRouter();
