import { Router } from "express";
import type { Pool } from "mysql2/promise";
import { z } from "zod";
import { pool } from "../db.js";
import { publishNotificationAsync } from "../lib/notification-publish.js";
import {
  getLicenseAuthorityKeyPair,
  getOnPremLicenseById,
  listOnPremLicenseAudit,
  listOnPremLicenses,
  recordOnPremLicenseAuditEvent,
} from "../lib/onprem-licenses.js";
import { getActiveOrgId, getActiveRole, getActiveUserId } from "../lib/request-context.js";

const SelfServiceRequestSchema = z.object({
  requestType: z.enum(["renewal", "upgrade", "rebind"]),
  desiredProduct: z.enum(["ims", "bos", "suite"]).optional(),
  desiredMaxUsers: z.number().int().min(1).max(100_000).optional(),
  desiredMaxBranches: z.number().int().min(1).max(500).optional(),
  extendDays: z.number().int().min(30).max(1825).optional(),
  note: z.string().trim().max(500).optional().nullable(),
});

export type OnPremSelfServiceDeps = {
  db?: Pool;
  getContext?: () => { orgId: number | null; userId: number | null; role: string | null };
  notify?: typeof publishNotificationAsync;
};

/**
 * Customer self-service On-Premise license portal API (`/api/subscription/onprem-licenses`).
 * Scoped strictly to the signed-in user's active organization.
 */
export function createOnPremSelfServiceRouter(deps?: OnPremSelfServiceDeps): Router {
  const router = Router();
  const db = deps?.db ?? pool;
  const ctxOf =
    deps?.getContext ??
    (() => ({
      orgId: getActiveOrgId(),
      userId: getActiveUserId(),
      role: getActiveRole(),
    }));
  const notify = deps?.notify ?? publishNotificationAsync;

  router.get("/", async (_req, res) => {
    const { orgId } = ctxOf();
    if (!orgId) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const [licenses, keyPair] = await Promise.all([
      listOnPremLicenses({ organizationId: orgId }, db),
      getLicenseAuthorityKeyPair(db).catch(() => null),
    ]);
    res.json({
      licenses,
      publicKey: keyPair ? { kid: keyPair.kid, publicKeyPem: keyPair.publicKeyPem } : null,
    });
  });

  router.get("/:id/audit", async (req, res) => {
    const { orgId } = ctxOf();
    if (!orgId) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid license id" });
      return;
    }
    const license = await getOnPremLicenseById(id, db);
    if (!license || license.organizationId !== orgId) {
      res.status(404).json({ error: "License not found" });
      return;
    }
    const limit = Math.max(1, Math.min(100, Number(req.query.limit ?? 30)));
    const audit = await listOnPremLicenseAudit(id, limit, db);
    res.json({ audit });
  });

  router.post("/:id/request", async (req, res) => {
    const { orgId, userId, role } = ctxOf();
    if (!orgId || !userId) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    if (role !== "owner" && role !== "admin") {
      res.status(403).json({ error: "Only organization Owners or Admins can submit license requests." });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid license id" });
      return;
    }
    const license = await getOnPremLicenseById(id, db);
    if (!license || license.organizationId !== orgId) {
      res.status(404).json({ error: "License not found" });
      return;
    }

    const parsed = SelfServiceRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid request payload",
        details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      });
      return;
    }

    const d = parsed.data;
    const summaryParts: string[] = [];
    if (d.requestType === "renewal") {
      summaryParts.push(`Renewal (+${d.extendDays ?? 365} days)`);
    } else if (d.requestType === "upgrade") {
      summaryParts.push("License upgrade");
      if (d.desiredProduct) summaryParts.push(`SKU -> ${d.desiredProduct.toUpperCase()}`);
      if (d.desiredMaxUsers) summaryParts.push(`Seats -> ${d.desiredMaxUsers}`);
      if (d.desiredMaxBranches) summaryParts.push(`Branches -> ${d.desiredMaxBranches}`);
    } else {
      summaryParts.push("Hardware re-bind reset");
    }
    const summary = summaryParts.join(" · ");

    await recordOnPremLicenseAuditEvent(
      {
        licenseId: license.id,
        eventType: "customer_request",
        outcome: "ok",
        reasonCode: d.requestType.toUpperCase(),
        actorUserId: userId,
        ip: req.ip ?? null,
        detail: {
          requestType: d.requestType,
          desiredProduct: d.desiredProduct ?? null,
          desiredMaxUsers: d.desiredMaxUsers ?? null,
          desiredMaxBranches: d.desiredMaxBranches ?? null,
          extendDays: d.extendDays ?? null,
          note: d.note ?? null,
        },
      },
      db,
    );

    notify({
      eventType: "billing.subscription_renewal",
      title: `On-Premise ${d.requestType} request (${license.licenseKeyPrefix}…)`,
      body: `${license.organizationName || license.businessName || "Organization"} requested: ${summary}${d.note ? ` — "${d.note}"` : ""}`,
      organizationId: license.organizationId,
      businessProfileId: license.businessProfileId,
      href: "/admin/onprem-licenses",
      entityType: "onprem_license",
      entityId: String(license.id),
      severity: "attention",
      dedupeKey: `onprem-req:${license.id}:${d.requestType}:${Date.now()}`,
      meta: {
        licenseId: license.id,
        requestType: d.requestType,
        desiredProduct: d.desiredProduct ?? null,
        desiredMaxUsers: d.desiredMaxUsers ?? null,
        desiredMaxBranches: d.desiredMaxBranches ?? null,
      },
      expiresInHours: 168,
    });

    res.status(201).json({
      ok: true,
      requestType: d.requestType,
      summary,
      message: "Request submitted to Justxsystems Licensing. Changes apply immediately once approved.",
    });
  });

  return router;
}

export default createOnPremSelfServiceRouter();
