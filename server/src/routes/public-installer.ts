import { Router, type Request } from "express";
import type { Pool } from "mysql2/promise";
import { z } from "zod";
import {
  buildDeployBundlePayload,
  exchangeBootstrapTokenForManifest,
  lookupActiveInstallerToken,
  readInstallerEngineAsset,
  recordInstallerTelemetry,
} from "../lib/onprem-installer.js";
import {
  buildSlimInstallerKitZip,
  buildUnixBootstrapSh,
  buildWindowsBootstrapPs1,
  type InstallerPlatform,
} from "../lib/installer-launchers.js";
import type { LicenseKeyPair } from "../lib/onprem-license-crypto.js";

const ManifestReqSchema = z.object({
  token: z.string().trim().min(16).max(200),
  os: z.string().trim().max(32).optional().nullable(),
  arch: z.string().trim().max(32).optional().nullable(),
  hostname: z.string().trim().max(255).optional().nullable(),
});

const TelemetryReqSchema = z.object({
  token: z.string().trim().min(16).max(200),
  stage: z.string().trim().min(1).max(64),
  status: z.enum(["info", "ok", "warn", "error"]).optional(),
  progressPct: z.number().min(0).max(100).optional(),
  message: z.string().trim().max(500).optional().nullable(),
  os: z.string().trim().max(32).optional().nullable(),
  arch: z.string().trim().max(32).optional().nullable(),
  hostname: z.string().trim().max(255).optional().nullable(),
  installedUrl: z.string().trim().max(500).optional().nullable(),
  error: z.string().trim().max(500).optional().nullable(),
  detail: z.record(z.string(), z.unknown()).optional().nullable(),
});

function normalizeBasePath(raw: string | undefined): string {
  const t = (raw ?? "").trim().replace(/\/+$/, "");
  if (!t) return "";
  return t.startsWith("/") ? t : `/${t}`;
}

/**
 * Public base URL that serves `/api/...` for installer clients. On justxsystems.com the
 * JBT app lives under `/jbt` (nginx strips it before Express), so generated links must
 * include it — otherwise `/api/installer/...` hits the marketing site and returns HTML.
 */
export function resolvePublicApiOrigin(req: Request): string {
  const envBase = normalizeBasePath(
    process.env.JBT_PUBLIC_BASE_PATH ?? process.env.WEB_BASE_PATH ?? process.env.NEXT_PUBLIC_BASE_PATH,
  );
  const configured = process.env.JBT_PUBLIC_ORIGIN?.trim() || process.env.PUBLIC_URL?.trim();
  if (configured) {
    const origin = configured.replace(/\/+$/, "");
    return envBase && !origin.endsWith(envBase) ? `${origin}${envBase}` : origin;
  }
  const proto = (req.get("x-forwarded-proto") || req.protocol || "https").split(",")[0].trim();
  const host = (req.get("x-forwarded-host") || req.get("host") || "justxsystems.com").split(",")[0].trim();
  const isProdHost = /(^|\.)justxsystems\.com(:\d+)?$/i.test(host);
  const base = envBase || (isProdHost ? "/jbt" : "");
  return `${proto}://${host}${base}`;
}

export type PublicInstallerRouterDeps = {
  db?: Pool;
  keyPair?: LicenseKeyPair;
  encryptionKey?: string;
};

/**
 * Public Slim Web-Installer API (`/api/installer/v1/*`).
 * Authenticated via short-lived, single-org HMAC/SHA-256 bootstrap tokens (`jbt_inst_*`).
 */
export function createPublicInstallerRouter(deps?: PublicInstallerRouterDeps): Router {
  const router = Router();

  router.post("/manifest", async (req, res) => {
    const parsed = ManifestReqSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: "INVALID_REQUEST", error: "Valid bootstrap token is required." });
      return;
    }
    const baseUrl = resolvePublicApiOrigin(req);
    const result = await exchangeBootstrapTokenForManifest({
      token: parsed.data.token,
      baseUrl,
      os: parsed.data.os,
      arch: parsed.data.arch,
      hostname: parsed.data.hostname,
      ip: req.ip ?? null,
      db: deps?.db,
      keyPair: deps?.keyPair,
      encryptionKey: deps?.encryptionKey,
    });
    if (!result.ok) {
      res.status(result.status).json({ code: result.code, error: result.error });
      return;
    }
    res.json({ ok: true, tokenId: result.tokenId, manifest: result.manifest });
  });

  router.get("/bundle", async (_req, res) => {
    const bundle = await buildDeployBundlePayload();
    res.setHeader("X-Justx-SHA256", bundle.sha256);
    res.setHeader("Cache-Control", "no-store");
    res.json(bundle);
  });

  router.get("/engine.mjs", async (_req, res) => {
    const asset = await readInstallerEngineAsset();
    if (!asset) {
      res.status(404).json({ error: "Installer engine asset not yet packaged." });
      return;
    }
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("X-Justx-SHA256", asset.sha256);
    res.setHeader("Cache-Control", "no-store");
    res.send(asset.content);
  });

  router.post("/telemetry", async (req, res) => {
    const parsed = TelemetryReqSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid telemetry payload" });
      return;
    }
    const result = await recordInstallerTelemetry({
      ...parsed.data,
      ip: req.ip ?? null,
      db: deps?.db,
    });
    if (!result.ok) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  router.get("/download", async (req, res) => {
    const token = String(req.query.token || "").trim();
    const rawPlat = String(req.query.platform || "windows").toLowerCase();
    const platform: InstallerPlatform =
      rawPlat === "linux" || rawPlat === "macos" || rawPlat === "windows" ? rawPlat : "windows";
    if (!token) {
      res.status(400).json({ error: "Missing installation token" });
      return;
    }
    const found = await lookupActiveInstallerToken(token, deps?.db);
    if (!found.ok) {
      res.status(found.status).json({ error: found.error });
      return;
    }
    const { fileName, buffer } = buildSlimInstallerKitZip(platform, {
      jbtUrl: resolvePublicApiOrigin(req),
      token,
      product: found.product,
      organizationName: found.organizationName,
    });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(buffer);
  });

  router.get("/bootstrap.ps1", async (req, res) => {
    const token = String(req.query.token || "").trim();
    if (!token) {
      res.status(400).send("# Missing token\n");
      return;
    }
    const found = await lookupActiveInstallerToken(token, deps?.db);
    if (!found.ok) {
      res.status(found.status).send(`# Error: ${found.error}\n`);
      return;
    }
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(
      buildWindowsBootstrapPs1({
        jbtUrl: resolvePublicApiOrigin(req),
        token,
        product: found.product,
        organizationName: found.organizationName,
      }),
    );
  });

  router.get("/bootstrap.sh", async (req, res) => {
    const token = String(req.query.token || "").trim();
    if (!token) {
      res.status(400).send("# Missing token\n");
      return;
    }
    const found = await lookupActiveInstallerToken(token, deps?.db);
    if (!found.ok) {
      res.status(found.status).send(`# Error: ${found.error}\n`);
      return;
    }
    res.setHeader("Content-Type", "text/x-shellscript; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(
      buildUnixBootstrapSh({
        jbtUrl: resolvePublicApiOrigin(req),
        token,
        product: found.product,
        organizationName: found.organizationName,
      }),
    );
  });

  return router;
}

export default createPublicInstallerRouter();
