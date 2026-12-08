import { Router } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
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
import { summarizeHybridOutbox } from "../lib/hybrid-sync/index.js";
import { getActiveOrgId, getActiveProfileId, getActiveRole, getActiveUserId } from "../lib/request-context.js";

const HYBRID_ENTITY_GROUPS = [
  "parties",
  "items",
  "quotations",
  "sales_orders",
  "invoices",
  "purchase_orders",
  "boms",
] as const;

/** Default enable set: masters + all draft open-doc groups (#196/#221/#222). */
const DEFAULT_HYBRID_ENTITIES: (typeof HYBRID_ENTITY_GROUPS)[number][] = [
  "parties",
  "items",
  "quotations",
  "sales_orders",
  "invoices",
  "purchase_orders",
  "boms",
];

const HybridSyncPutSchema = z.object({
  enabled: z.boolean(),
  /** Parties/items + draft open docs (quote/SO/invoice/PO/BOM). */
  entities: z
    .array(z.enum(HYBRID_ENTITY_GROUPS))
    .min(1)
    .max(HYBRID_ENTITY_GROUPS.length)
    .optional(),
});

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

    /** Attach Hybrid sync link status (parties/items) when the table exists. */
    let hybridByLicense = new Map<
      number,
      { enabled: boolean; entities: string[]; lastPullAt: string | null; lastPushAt: string | null; installationId: string | null }
    >();
    try {
      const ids = licenses.map((l) => l.id);
      if (ids.length) {
        const [rows] = await db.query<
          (RowDataPacket & {
            onprem_license_id: number;
            enabled: number;
            entities_json: string | object;
            last_pull_at: Date | string | null;
            last_push_at: Date | string | null;
            installation_id: string;
          })[]
        >(
          `SELECT onprem_license_id, enabled, entities_json, last_pull_at, last_push_at, installation_id
           FROM hybrid_sync_link WHERE onprem_license_id IN (${ids.map(() => "?").join(",")})`,
          ids,
        );
        hybridByLicense = new Map(
          (rows ?? []).map((r) => {
            const raw =
              typeof r.entities_json === "string" ? JSON.parse(r.entities_json) : r.entities_json;
            return [
              Number(r.onprem_license_id),
              {
                enabled: Boolean(r.enabled),
                entities: Array.isArray(raw) ? raw.map(String) : ["parties", "items"],
                lastPullAt: r.last_pull_at ? new Date(r.last_pull_at).toISOString() : null,
                lastPushAt: r.last_push_at ? new Date(r.last_push_at).toISOString() : null,
                installationId: String(r.installation_id),
              },
            ];
          }),
        );
      }
    } catch {
      /* hybrid_sync_link may not exist on older DBs */
    }

    res.json({
      licenses: licenses.map((l) => ({
        ...l,
        hybridSync: hybridByLicense.get(l.id) ?? {
          enabled: false,
          entities: ["parties", "items"],
          lastPullAt: null,
          lastPushAt: null,
          installationId: l.boundInstallationId,
        },
      })),
      publicKey: keyPair ? { kid: keyPair.kid, publicKeyPem: keyPair.publicKeyPem } : null,
    });
  });

  /**
   * Status for Operators: link flags + cloud outbox pending/failed/dead (#223).
   * LWW skips stay automatic — failed/dead rows are the actionable surface.
   */
  router.get("/:id/hybrid-sync", async (req, res) => {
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
    type LinkStatusRow = RowDataPacket & {
      enabled: number;
      entities_json: string | object;
      last_pull_at: Date | string | null;
      last_push_at: Date | string | null;
      installation_id: string;
      business_profile_id: number;
    };
    let link: LinkStatusRow | null = null;
    try {
      const [rows] = await db.query<LinkStatusRow[]>(
        `SELECT enabled, entities_json, last_pull_at, last_push_at, installation_id, business_profile_id
         FROM hybrid_sync_link WHERE onprem_license_id = ? LIMIT 1`,
        [license.id],
      );
      link = rows?.[0] ?? null;
    } catch {
      link = null;
    }
    const raw = link
      ? typeof link.entities_json === "string"
        ? JSON.parse(link.entities_json)
        : link.entities_json
      : null;
    const entities = Array.isArray(raw) ? raw.map(String) : [...DEFAULT_HYBRID_ENTITIES];
    const tenantId = link ? Number(link.business_profile_id) : license.businessProfileId || getActiveProfileId();
    const outbox = tenantId ? await summarizeHybridOutbox(db, tenantId).catch(() => null) : null;
    res.json({
      hybridSync: {
        enabled: Boolean(link?.enabled),
        entities,
        lastPullAt: link?.last_pull_at ? new Date(link.last_pull_at).toISOString() : null,
        lastPushAt: link?.last_push_at ? new Date(link.last_push_at).toISOString() : null,
        installationId: link?.installation_id ?? license.boundInstallationId,
        outbox,
        note:
          "Stock quantities and issued/confirmed documents stay local. Newer drafts win by updated_at (LWW); failed/dead outbox rows need a re-save or support review.",
      },
    });
  });

  /**
   * Owner/Admin: enable or pause selective Hybrid sync (masters + draft open docs) for a bound On-Prem install.
   */
  router.put("/:id/hybrid-sync", async (req, res) => {
    const { orgId, userId, role } = ctxOf();
    if (!orgId || !userId) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    if (role !== "owner" && role !== "admin") {
      res.status(403).json({ error: "Only organization Owners or Admins can change Hybrid sync." });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid license id" });
      return;
    }
    const parsed = HybridSyncPutSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Hybrid sync payload", details: parsed.error.issues });
      return;
    }
    const license = await getOnPremLicenseById(id, db);
    if (!license || license.organizationId !== orgId) {
      res.status(404).json({ error: "License not found" });
      return;
    }
    const installationId = license.boundInstallationId?.trim();
    if (!installationId) {
      res.status(409).json({
        error: "Activate this On-Premise license on a server first — Hybrid sync needs a bound installation.",
      });
      return;
    }
    const entities = parsed.data.entities ?? [...DEFAULT_HYBRID_ENTITIES];
    const profileId = license.businessProfileId || getActiveProfileId();
    try {
      await db.query(
        `INSERT INTO hybrid_sync_link
           (organization_id, business_profile_id, onprem_license_id, installation_id, enabled, entities_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           organization_id = VALUES(organization_id),
           business_profile_id = VALUES(business_profile_id),
           onprem_license_id = VALUES(onprem_license_id),
           enabled = VALUES(enabled),
           entities_json = VALUES(entities_json)`,
        [orgId, profileId, license.id, installationId, parsed.data.enabled ? 1 : 0, JSON.stringify(entities)],
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save Hybrid sync";
      res.status(500).json({ error: msg });
      return;
    }
    await recordOnPremLicenseAuditEvent(
      {
        licenseId: license.id,
        eventType: "hybrid_sync",
        outcome: "ok",
        reasonCode: parsed.data.enabled ? "ENABLED" : "DISABLED",
        actorUserId: userId,
        ip: req.ip ?? null,
        detail: { enabled: parsed.data.enabled, entities, installationId },
      },
      db,
    );
    res.json({
      ok: true,
      hybridSync: {
        enabled: parsed.data.enabled,
        entities,
        installationId,
        lastPullAt: null,
        lastPushAt: null,
      },
      message: parsed.data.enabled
        ? "Hybrid sync enabled — parties, items, and draft open docs (quote/SO/invoice/PO/BOM) will sync with this On-Premise install."
        : "Hybrid sync paused for this install.",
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
