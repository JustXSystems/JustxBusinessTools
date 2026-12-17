import { Router } from "express";
import { z } from "zod";
import { logAudit } from "../../lib/audit.js";
import {
  getLicenseAuthorityKeyPair,
  getOnPremLicenseById,
  issueOnPremLicense,
  listOnPremLicenseAudit,
  listOnPremLicenses,
  resetOnPremLicenseBinding,
  setOnPremLicenseStatus,
  updateOnPremLicense,
} from "../../lib/onprem-licenses.js";
import {
  buildDeployBundlePayload,
  listAllInstallerSessions,
  readInstallerEngineAsset,
} from "../../lib/onprem-installer.js";
import { getLatestOnPremRelease, publishOnPremRelease } from "../../lib/onprem-release.js";
import { getActiveUserId } from "../../lib/request-context.js";

const router = Router();

const IssueSchema = z.object({
  businessProfileId: z.coerce.number().int().positive(),
  product: z.enum(["ims", "bos", "suite"]),
  validUntil: z.string().trim().min(4),
  maxUsers: z.coerce.number().int().min(1).max(100_000).optional(),
  maxBranches: z.coerce.number().int().min(1).max(500).optional(),
  graceHours: z.coerce.number().int().min(0).max(720).optional(),
  leaseTtlHours: z.coerce.number().int().min(1).max(72).optional(),
  label: z.string().trim().max(160).optional().nullable(),
  /** On-Prem a-la-carte tools (e.g. quotationv1, erp-crm, erp-bom) — separate from SaaS seats. */
  toolIds: z.array(z.string().trim().min(1).max(64)).max(64).optional(),
});

const UpdateSchema = z.object({
  validUntil: z.string().trim().min(4).optional(),
  maxUsers: z.coerce.number().int().min(1).max(100_000).optional(),
  maxBranches: z.coerce.number().int().min(1).max(500).optional(),
  graceHours: z.coerce.number().int().min(0).max(720).optional(),
  leaseTtlHours: z.coerce.number().int().min(1).max(72).optional(),
  label: z.string().trim().max(160).optional().nullable(),
  product: z.enum(["ims", "bos", "suite"]).optional(),
});

const StatusSchema = z.object({
  status: z.enum(["active", "suspended", "revoked"]),
  reason: z.string().trim().max(300).optional().nullable(),
});

router.get("/public-key", async (_req, res) => {
  const kp = await getLicenseAuthorityKeyPair();
  res.json({ kid: kp.kid, algorithm: "Ed25519", publicKeyPem: kp.publicKeyPem });
});

const AdminReleaseSchema = z.object({
  version: z.string().trim().min(1).max(64),
  buildSha: z.string().trim().max(64).optional().nullable(),
  releaseNotes: z.string().trim().max(2000).optional().nullable(),
  releaseNotesUrl: z.string().trim().max(500).optional().nullable(),
  mandatory: z.boolean().optional(),
});

router.get("/release", async (_req, res) => {
  const release = await getLatestOnPremRelease();
  res.json({ release });
});

router.put("/release", async (req, res) => {
  const parsed = AdminReleaseSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    return;
  }
  const release = await publishOnPremRelease(parsed.data);
  await logAudit(
    "admin.onprem_release.publish",
    "onprem_release",
    release.version,
    { version: release.version, buildSha: release.buildSha, mandatory: release.mandatory },
    req.ip,
  ).catch(() => undefined);
  res.json({ ok: true, release });
});

router.get("/installations", async (req, res) => {
  const limit = req.query.limit ? Number(req.query.limit) : 50;
  const [sessions, bundle, engine] = await Promise.all([
    listAllInstallerSessions(Number.isFinite(limit) ? limit : 50),
    buildDeployBundlePayload(),
    readInstallerEngineAsset(),
  ]);
  res.json({
    sessions,
    release: {
      appVersion: bundle.version,
      bundleSha256: bundle.sha256,
      engineSha256: engine?.sha256 ?? null,
      apiImage: process.env.ONPREM_API_IMAGE?.trim() || "ghcr.io/justxsystems/justx-onprem-api:latest",
      webImage: process.env.ONPREM_WEB_IMAGE?.trim() || "ghcr.io/justxsystems/justx-onprem-web:<ims|bos|suite>-latest",
    },
  });
});

router.get("/", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const product = typeof req.query.product === "string" ? req.query.product : undefined;
  const profileId = req.query.businessProfileId ? Number(req.query.businessProfileId) : undefined;
  const licenses = await listOnPremLicenses({
    status,
    product,
    businessProfileId: profileId && Number.isFinite(profileId) ? profileId : undefined,
  });
  res.json({ licenses });
});

router.post("/", async (req, res) => {
  const parsed = IssueSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    return;
  }
  try {
    const issued = await issueOnPremLicense({
      ...parsed.data,
      actorUserId: getActiveUserId(),
      ip: req.ip ?? null,
    });
    await logAudit(
      "admin.onprem_license.issue",
      "onprem_license",
      String(issued.license.id),
      {
        businessProfileId: issued.license.businessProfileId,
        product: issued.license.product,
        validUntil: issued.license.validUntil,
        maxUsers: issued.license.maxUsers,
        maxBranches: issued.license.maxBranches,
        graceHours: issued.license.graceHours,
      },
      req.ip,
    ).catch(() => undefined);
    res.status(201).json(issued);
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status ?? 500).json({ error: e.message ?? "Failed to issue on-premise license" });
  }
});

router.get("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: "Invalid license id" });
    return;
  }
  const license = await getOnPremLicenseById(id);
  if (!license) {
    res.status(404).json({ error: "On-premise license not found" });
    return;
  }
  const audit = await listOnPremLicenseAudit(id, 100);
  res.json({ license, audit });
});

router.patch("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: "Invalid license id" });
    return;
  }
  const parsed = UpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    return;
  }
  try {
    const license = await updateOnPremLicense(id, {
      ...parsed.data,
      actorUserId: getActiveUserId(),
      ip: req.ip ?? null,
    });
    if (!license) {
      res.status(404).json({ error: "On-premise license not found" });
      return;
    }
    await logAudit("admin.onprem_license.update", "onprem_license", String(id), parsed.data, req.ip).catch(() => undefined);
    res.json({ license });
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status ?? 500).json({ error: e.message ?? "Failed to update license" });
  }
});

router.post("/:id/status", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: "Invalid license id" });
    return;
  }
  const parsed = StatusSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "status must be active, suspended, or revoked" });
    return;
  }
  const license = await setOnPremLicenseStatus(id, parsed.data.status, getActiveUserId(), req.ip ?? null, parsed.data.reason ?? null);
  if (!license) {
    res.status(404).json({ error: "On-premise license not found" });
    return;
  }
  await logAudit(
    `admin.onprem_license.${parsed.data.status}`,
    "onprem_license",
    String(id),
    { status: parsed.data.status, reason: parsed.data.reason ?? null },
    req.ip,
  ).catch(() => undefined);
  res.json({ license });
});

router.post("/:id/reset-binding", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: "Invalid license id" });
    return;
  }
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : null;
  const license = await resetOnPremLicenseBinding(id, getActiveUserId(), req.ip ?? null, reason);
  if (!license) {
    res.status(404).json({ error: "On-premise license not found" });
    return;
  }
  await logAudit("admin.onprem_license.reset_binding", "onprem_license", String(id), { reason }, req.ip).catch(() => undefined);
  res.json({ license });
});

export default router;
