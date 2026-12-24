import type { Request } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { formatLetterheadAddress } from "@jbt/shared";
import { pool } from "../../db.js";
import type { OnPremLicenseClient } from "../../onprem/license-client.js";
import { isUserAllowedProduct, ONPREM_PRODUCT_FOR_TOOL, requireOnPremWrite } from "../../onprem/auth.js";
import {
  getOnPremSmtpConfig,
  sendOnPremEmail,
  signOnPremFileUrl,
  writeOnPremAudit,
  writeOnPremNotification,
} from "../../onprem/services.js";
import {
  getOnPremWhatsAppConfig,
  sendOnPremWhatsApp,
  toWhatsAppHostStatus,
} from "../../onprem/whatsapp-client.js";
import type {
  ImsActor,
  ImsBrand,
  ImsHost,
  ImsHostUser,
  ImsQuotationHostProfile,
} from "../host.js";
import {
  ensureOnPremShowGstinOnQuotationColumn,
  normalizeShowGstinOnQuotation,
} from "../../lib/show-gstin-on-quotation.js";

function parseJsonSafe<T>(v: unknown): T | null {
  if (!v) return null;
  if (typeof v === "object") return v as T;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Standalone On-Premise host adapter for IMS.
 * Backed by customer-local `onprem_*` tables + Ed25519-signed JBT license lease entitlements.
 * Zero JBT SaaS internal imports.
 */
export function createOnPremImsHost(opts: {
  db?: Pool;
  licenseClient: OnPremLicenseClient;
}): ImsHost {
  const db = opts.db ?? pool;
  const licenseClient = opts.licenseClient;

  return {
    id: "onprem",
    appHref: "/ims",
    requireWrite: requireOnPremWrite,

    async actor(req: Request): Promise<ImsActor | null> {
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
      const lease = await licenseClient.getActiveLeaseForProduct("ims");
      return lease !== null;
    },

    async enabledModules(): Promise<string[] | null> {
      const lease = await licenseClient.getActiveLeaseForProduct("ims");
      return lease?.imsModules ?? null;
    },

    async feature(_actor, key): Promise<boolean> {
      const lease = await licenseClient.getActiveLeaseForProduct("ims");
      return Boolean(lease?.features?.[key]);
    },

    /** A connected tool is offered when the signed lease covers its product AND this user may open that product. */
    async entitledTools(req, _actor, toolIds): Promise<ReadonlySet<string>> {
      const out = new Set<string>();
      for (const id of toolIds) {
        const product = ONPREM_PRODUCT_FOR_TOOL[id];
        if (!product || !isUserAllowedProduct(req.onpremSession, product)) continue;
        if (await licenseClient.getActiveLeaseForProduct(product)) out.add(id);
      }
      return out;
    },

    canClearOperationalData(actor): boolean {
      return actor.role === "owner" || actor.role === "admin";
    },

    async audit(actor, action, entityType, entityId, diff, ip) {
      await writeOnPremAudit(db, {
        tenantId: actor.tenantId,
        userId: actor.userId,
        actorEmail: actor.email,
        action: `ims.${action}`,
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
        eventType: `ims.${notice.kind}`,
        severity: notice.kind === "alert" ? "urgent" : "info",
        title: notice.title,
        body: notice.body,
        href: notice.href,
        entityType: notice.entityType,
        entityId: notice.entityId,
        dedupeKey: notice.dedupeKey ?? null,
        meta: { source: "ims", actorUserId: actor.userId },
      });
    },

    async notifyPublic(tenantId, notice) {
      await writeOnPremNotification(db, {
        tenantId,
        targetUserId: notice.targetUserId ?? null,
        eventType: notice.eventType,
        severity: notice.severity ?? "info",
        title: notice.title,
        body: notice.body,
        href: notice.href,
        entityType: notice.entityType,
        entityId: notice.entityId,
        dedupeKey: notice.dedupeKey ?? null,
        meta: notice.meta ?? { source: "ims-public" },
      });
    },

    notifyOutbound(tenantId, notice) {
      void writeOnPremNotification(db, {
        tenantId,
        eventType: `outbound.${notice.channel}`,
        severity: "info",
        title: notice.title,
        body: notice.body,
        href: notice.href,
        entityType: notice.entityType,
        entityId: notice.entityId,
        meta: { source: "ims", channel: notice.channel },
      });
    },

    async brand(tenantId: number): Promise<ImsBrand> {
      const [rows] = await db.query<RowDataPacket[]>(
        `SELECT business_name, gstin, state, state_code, address_line1, address_line2, email, phone,
                logo_url, accent, bank_name, bank_branch, bank_account, bank_ifsc, bank_upi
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
        bankName: r?.bank_name == null ? null : String(r.bank_name),
        bankBranch: r?.bank_branch == null ? null : String(r.bank_branch),
        bankAccount: r?.bank_account == null ? null : String(r.bank_account),
        bankIfsc: r?.bank_ifsc == null ? null : String(r.bank_ifsc),
        bankUpi: r?.bank_upi == null ? null : String(r.bank_upi),
      };
    },

    async users(): Promise<ImsHostUser[]> {
      const [rows] = await db.query<RowDataPacket[]>(
        `SELECT id, name, email, role FROM onprem_users WHERE active = 1 ORDER BY id ASC`,
      );
      return (Array.isArray(rows) ? rows : []).map((r) => ({
        userId: Number(r.id),
        name: r.name == null ? null : String(r.name),
        email: r.email == null ? null : String(r.email),
        role: (String(r.role || "staff") as ImsHostUser["role"]),
      }));
    },

    async emailStatus() {
      const cfg = await getOnPremSmtpConfig(db);
      return { webhookConfigured: Boolean(cfg.host || cfg.webhookUrl) };
    },

    async sendEmail(_actor, tenantId, req) {
      return sendOnPremEmail(db, tenantId, req);
    },

    async whatsappStatus() {
      const cfg = await getOnPremWhatsAppConfig(db);
      return toWhatsAppHostStatus(cfg);
    },

    async sendWhatsApp(_actor, _tenantId, req) {
      return sendOnPremWhatsApp(db, req);
    },

    async quotationProfile(tenantId: number): Promise<ImsQuotationHostProfile | null> {
      await ensureOnPremShowGstinOnQuotationColumn(db).catch(() => undefined);
      const [rows] = await db.query<RowDataPacket[]>(
        `SELECT business_name, logo_url, address_line1, address_line2, state, state_code, gstin, phone, email,
                accent, quote_terms_json, document_footer_json, send_settings_json, show_gstin_on_quotation
         FROM onprem_tenants WHERE id = :id LIMIT 1`,
        { id: tenantId },
      );
      const r = Array.isArray(rows) ? rows[0] : null;
      if (!r) return null;
      const address = formatLetterheadAddress({
        addressLine1: r.address_line1 == null ? null : String(r.address_line1),
        addressLine2: r.address_line2 == null ? null : String(r.address_line2),
        state: r.state == null ? null : String(r.state),
        // On-prem tenants may not have a pincode column yet.
        pincode: null,
      });
      return {
        businessName: r.business_name ? String(r.business_name) : null,
        logoUrl: r.logo_url ? signOnPremFileUrl(String(r.logo_url)) : null,
        address: address || null,
        state: r.state ? String(r.state) : null,
        gstin: r.gstin ? String(r.gstin) : null,
        phone: r.phone ? String(r.phone) : null,
        email: r.email ? String(r.email) : null,
        documentAccentColor: r.accent ? String(r.accent) : undefined,
        documentFooter: parseJsonSafe(r.document_footer_json) ?? undefined,
        showGstinOnQuotation: normalizeShowGstinOnQuotation(r.show_gstin_on_quotation),
        quoteTerms: parseJsonSafe<Record<string, string>>(r.quote_terms_json) ?? undefined,
        sendSettings: parseJsonSafe(r.send_settings_json) ?? undefined,
      };
    },

    fileUrl(url: string): string {
      return signOnPremFileUrl(url);
    },
  };
}
