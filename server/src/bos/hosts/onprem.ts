import type { Request } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../../db.js";
import type { OnPremLicenseClient } from "../../onprem/license-client.js";
import { isUserAllowedProduct, ONPREM_PRODUCT_FOR_TOOL, requireOnPremWrite } from "../../onprem/auth.js";
import {
  signOnPremFileUrl,
  writeOnPremAudit,
  writeOnPremNotification,
} from "../../onprem/services.js";
import type { BosActor, BosBrand, BosHost } from "../host.js";

/**
 * Standalone On-Premise host adapter for BOS.
 * Backed by customer-local `onprem_*` tables + Ed25519-signed JBT license lease entitlements.
 * Zero JBT SaaS internal imports.
 */
export function createOnPremBosHost(opts: {
  db?: Pool;
  licenseClient: OnPremLicenseClient;
}): BosHost {
  const db = opts.db ?? pool;
  const licenseClient = opts.licenseClient;

  return {
    id: "onprem",
    appHref: "/bos",
    requireWrite: requireOnPremWrite,

    async actor(req: Request): Promise<BosActor | null> {
      const sess = req.onpremSession;
      if (!sess) return null;
      return {
        tenantId: sess.activeTenantId,
        userId: sess.userId,
        role: sess.role,
        name: sess.name,
        email: sess.email,
      };
    },

    async enabled(): Promise<boolean> {
      const lease = await licenseClient.getActiveLeaseForProduct("bos");
      return lease !== null;
    },

    async feature(_actor, key): Promise<boolean> {
      const lease = await licenseClient.getActiveLeaseForProduct("bos");
      return Boolean(lease?.features?.[key]);
    },

    /** A connected tool is offered when the signed lease covers its product AND this user may open that product. */
    async entitledTools(req, _actor, toolIds) {
      const out = new Set<string>();
      for (const id of toolIds) {
        const product = ONPREM_PRODUCT_FOR_TOOL[id];
        if (!product || !isUserAllowedProduct(req.onpremSession, product)) continue;
        if (await licenseClient.getActiveLeaseForProduct(product)) out.add(id);
      }
      return out;
    },

    async audit(actor, action, entityType, entityId, diff, ip) {
      await writeOnPremAudit(db, {
        tenantId: actor.tenantId,
        userId: actor.userId,
        actorEmail: actor.email,
        action: `bos.${action}`,
        entityType,
        entityId,
        diff,
        ip,
      });
    },

    notify(actor, notice) {
      void writeOnPremNotification(db, {
        tenantId: actor.tenantId,
        targetUserId: notice.targetUserId ?? null,
        eventType: `bos.${notice.kind}`,
        severity: notice.kind === "approval_requested" ? "attention" : "info",
        title: notice.title,
        body: notice.body,
        href: notice.href,
        entityType: notice.entityType,
        entityId: notice.entityId,
        dedupeKey: notice.dedupeKey ?? null,
        meta: { source: "bos", actorUserId: actor.userId },
      });
    },

    async brand(tenantId: number): Promise<BosBrand> {
      const [rows] = await db.query<RowDataPacket[]>(
        `SELECT business_name, gstin, state, state_code, address_line1, address_line2, email, phone, logo_url, accent
         FROM onprem_tenants WHERE id = :id LIMIT 1`,
        { id: tenantId },
      );
      const r = Array.isArray(rows) ? rows[0] : null;
      const address = [r?.address_line1, r?.address_line2].filter(Boolean).join(", ");
      return {
        name: r?.business_name ? String(r.business_name) : "",
        gstin: r?.gstin == null ? null : String(r.gstin),
        state: r?.state == null ? null : String(r.state),
        stateCode: r?.state_code == null ? null : String(r.state_code),
        address: address || null,
        email: r?.email == null ? null : String(r.email),
        phone: r?.phone == null ? null : String(r.phone),
        logoUrl: r?.logo_url ? signOnPremFileUrl(String(r.logo_url)) : null,
        accent: r?.accent == null ? null : String(r.accent),
      };
    },
  };
}
