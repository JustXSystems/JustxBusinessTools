import type { Request } from "express";
import { formatLetterheadAddress } from "@jbt/shared";
import { pool } from "../../db.js";
import { ensureProfilePincodeColumn } from "../../lib/profile-pincode.js";
import { jsonVal } from "../../lib/admin/approvals.js";
import { logAudit } from "../../lib/audit.js";
import { ensureDocumentAccentColorColumn, normalizeDocumentAccentColor, normalizeDocumentTextTone } from "../../lib/document-accent.js";
import {
  ensureLetterheadLogoColumns,
  normalizeLetterheadLogoMode,
} from "../../lib/letterhead-logo.js";
import { ensureDocumentFooterColumn, normalizeDocumentFooter } from "../../lib/document-footer.js";
import {
  ensureShowGstinOnQuotationColumn,
  normalizeShowGstinOnQuotation,
} from "../../lib/show-gstin-on-quotation.js";
import { createEmailOutbox, emailWebhookConfigured, mapOutboxPublic, postEmailWebhookPayload } from "../../lib/email-outbox.js";
import { getOrgFeatureSwitches, isFeatureSwitchKey } from "../../lib/feature-switches.js";
import { getProfileImsModules } from "../../lib/ims-profile-modules.js";
import { notifyDocumentOutbound } from "../../lib/notification-billing.js";
import type { NotificationEventType } from "../../lib/notification-events.js";
import { publishNotificationAsync } from "../../lib/notification-publish.js";
import { isPlatformAdmin } from "../../lib/platform-admin.js";
import { ensureSendSettingsColumn, normalizeProfileSendSettings } from "../../lib/profile-send-settings.js";
import { ensureProfileTaxonomySeeded } from "../../lib/profile-terms.js";
import {
  FOLLOW_UP_REMINDER_TIMEZONE_DEFAULT,
  localDateParts,
  runFollowUpRemindersForProfile,
} from "../../lib/quotation-followup-reminders.js";
import { getActiveOrgId, getRequestContext } from "../../lib/request-context.js";
import { entitledToolIds } from "../../lib/tool-licenses.js";
import { withBrowserFileAccessToken, withFileAccessToken } from "../../lib/storage.js";
import {
  getWhatsAppDeliveryConfig,
  postWhatsAppWebhook,
  sendWhatsAppCloudDocuments,
  sendWhatsAppCloudText,
} from "../../lib/whatsapp-cloud.js";
import { requireWriteAccess } from "../../middleware/require-write.js";
import { json, one } from "../db.js";
import type {
  ImsActor,
  ImsBrand,
  ImsEmailSendRequest,
  ImsEmailSendResult,
  ImsHost,
  ImsHostRole,
  ImsHostUser,
  ImsNoticeKind,
  ImsQuotationHostProfile,
  ImsWhatsAppSendRequest,
  ImsWhatsAppSendResult,
} from "../host.js";

export const IMS_TOOL_ID = "imsdealer";

const EVENT_FOR: Record<ImsNoticeKind, NotificationEventType> = {
  approval_requested: "approval.requested",
  approval_decided: "approval.decided",
  activity: "activity.staff_major_event",
  alert: "activity.staff_major_event",
};

const USER_TTL_MS = 60_000;
const userCache = new Map<number, { at: number; name: string | null; email: string | null }>();

async function userInfo(userId: number): Promise<{ name: string | null; email: string | null }> {
  const hit = userCache.get(userId);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit;
  const [rows] = await pool.query(`SELECT name, email FROM users WHERE id = :userId LIMIT 1`, { userId });
  const row = (Array.isArray(rows) ? rows[0] : null) as { name: string | null; email: string | null } | null;
  const info = { at: Date.now(), name: row?.name ?? null, email: row?.email ?? null };
  userCache.set(userId, info);
  return info;
}

const HOST_ROLES = new Set<ImsHostRole>(["owner", "admin", "staff", "viewer", "legacy"]);

/** IMS-Dealer running inside JBT: JBT sessions, business profile = tenant, JBT audit trail and notification inbox. */
export const jbtImsHost: ImsHost = {
  id: "jbt",
  appHref: "/ims",

  async actor(_req: Request): Promise<ImsActor | null> {
    const ctx = getRequestContext();
    if (!ctx) return null;
    if (!ctx.userId && ctx.role !== "legacy") return null;
    const info = ctx.userId ? await userInfo(ctx.userId).catch(() => ({ name: null, email: null })) : { name: null, email: null };
    return { tenantId: ctx.businessProfileId, userId: ctx.userId, role: ctx.role, name: info.name, email: info.email };
  },

  /** Same rule as the web: the org's `imsdealer` catalog row is Live (Admin → Tools), or a platform admin. Fails closed. */
  async enabled(): Promise<boolean> {
    const ctx = getRequestContext();
    if (!ctx) return false;
    if (ctx.isPlatformAdmin) return true;
    try {
      const [rows] = await pool.query(
        `SELECT available FROM tool_catalog WHERE organization_id = :orgId AND tool_id = :toolId LIMIT 1`,
        { orgId: ctx.organizationId, toolId: IMS_TOOL_ID },
      );
      const row = (Array.isArray(rows) ? rows[0] : null) as { available: number } | null;
      return Number(row?.available) === 1;
    } catch (err) {
      console.warn("[ims] enabled check failed", err instanceof Error ? err.message : err);
      return false;
    }
  },

  requireWrite: requireWriteAccess,

  async enabledModules(actor): Promise<string[] | null> {
    return getProfileImsModules(pool, actor.tenantId);
  },

  async feature(_actor, key): Promise<boolean> {
    const ctx = getRequestContext();
    if (!ctx || !isFeatureSwitchKey(key)) return false;
    return (await getOrgFeatureSwitches(ctx.organizationId))[key];
  },

  /**
   * Cross-tool connections are offered only for tools this business profile is licensed for (active licence, live
   * trial, or free/included) — `profile_tool_licenses` is the source of truth, same as the Subscription page.
   * Platform admins see every connection, like `enabled()`.
   */
  async entitledTools(_req, actor, toolIds): Promise<ReadonlySet<string>> {
    if (getRequestContext()?.isPlatformAdmin) return new Set(toolIds);
    return entitledToolIds(actor.tenantId, toolIds);
  },

  canClearOperationalData(): boolean {
    return isPlatformAdmin();
  },

  async audit(_actor, action, entityType, entityId, diff, ip) {
    await logAudit(`ims.${action}`, entityType, entityId, diff, ip);
  },

  notify(actor, notice) {
    publishNotificationAsync({
      eventType: EVENT_FOR[notice.kind],
      title: notice.title,
      body: notice.body,
      href: notice.href,
      entityType: notice.entityType,
      entityId: notice.entityId,
      dedupeKey: notice.dedupeKey ?? null,
      actorUserId: actor.userId,
      ...(notice.targetUserId !== undefined ? { targetUserId: notice.targetUserId } : {}),
      meta: { source: "ims" },
      expiresInHours: 336,
    });
  },

  async notifyPublic(tenantId, notice) {
    let orgId: number | undefined;
    try {
      const orgRow = await one<{ organization_id: number }>(
        pool,
        `SELECT organization_id FROM business_profiles WHERE id = :id LIMIT 1`,
        { id: tenantId },
      );
      if (orgRow) orgId = Number(orgRow.organization_id);
    } catch {
      /* best-effort */
    }
    publishNotificationAsync({
      eventType: notice.eventType as NotificationEventType,
      title: notice.title,
      body: notice.body,
      ...(orgId != null ? { organizationId: orgId } : {}),
      businessProfileId: tenantId,
      href: notice.href,
      entityType: notice.entityType,
      entityId: notice.entityId,
      ...(notice.dedupeKey ? { dedupeKey: notice.dedupeKey } : {}),
      ...(notice.severity ? { severity: notice.severity } : {}),
      ...(notice.targetUserId !== undefined ? { targetUserId: notice.targetUserId } : {}),
      meta: notice.meta,
      expiresInHours: notice.expiresInHours ?? 336,
    });
  },

  notifyOutbound(_tenantId, notice) {
    notifyDocumentOutbound(notice);
  },

  fileUrl(url: string): string {
    return withBrowserFileAccessToken(url) ?? url;
  },

  async emailStatus(): Promise<{ webhookConfigured: boolean }> {
    return { webhookConfigured: await emailWebhookConfigured().catch(() => false) };
  },

  async sendEmail(_actor, _tenantId, req: ImsEmailSendRequest): Promise<ImsEmailSendResult> {
    const webhookOn = await emailWebhookConfigured().catch(() => false);
    const sendAfterRaw = req.sendAfter?.trim() || null;
    const sendAfterDate = sendAfterRaw ? new Date(sendAfterRaw) : null;
    const scheduleFuture =
      sendAfterDate && !Number.isNaN(sendAfterDate.getTime()) && sendAfterDate.getTime() > Date.now() + 30_000;
    // Scheduled sends always queue — worker flushes when send_after is due.
    const queueOnly = Boolean(req.queueOnly) || Boolean(scheduleFuture);

    if (webhookOn && !queueOnly) {
      try {
        await postEmailWebhookPayload({
          channel: "email",
          to: req.to,
          cc: req.cc || undefined,
          subject: req.subject,
          body: req.body,
          html: req.html,
          templateId: req.templateId,
          replyTo: req.replyTo,
          fromName: req.fromName,
          fromEmail: req.fromEmail,
          from:
            req.fromEmail && req.fromName
              ? `${req.fromName} <${req.fromEmail}>`
              : req.fromEmail || req.fromName || undefined,
          kind: req.kind,
          ...(req.meta ?? {}),
          pdfBase64: req.pdfBase64 ?? null,
          filename: req.filename ?? null,
        });
        const outbox = await createEmailOutbox({
          toolId: req.toolId ?? "imsdealer",
          entityType: req.entityType,
          entityId: req.entityId,
          quoteNo: req.refNo ?? null,
          to: req.to,
          cc: req.cc || undefined,
          subject: req.subject,
          body: req.body,
          html: req.html ?? null,
          templateId: req.templateId ?? null,
          replyTo: req.replyTo ?? null,
          fromName: req.fromName ?? null,
          fromEmail: req.fromEmail ?? null,
          filename: req.filename ?? null,
          pdfBase64: req.pdfBase64 ?? null,
          status: "sent",
          lastChannel: "webhook",
        }).catch(() => null);
        return {
          delivered: true,
          via: "webhook",
          outboxId: outbox?.id ?? null,
          outbox: outbox ? mapOutboxPublic(outbox) : undefined,
          webhookConfigured: true,
        };
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : "Webhook send failed";
        const outbox = await createEmailOutbox({
          toolId: req.toolId ?? "imsdealer",
          entityType: req.entityType,
          entityId: req.entityId,
          quoteNo: req.refNo ?? null,
          to: req.to,
          cc: req.cc || undefined,
          subject: req.subject,
          body: req.body,
          html: req.html ?? null,
          templateId: req.templateId ?? null,
          replyTo: req.replyTo ?? null,
          fromName: req.fromName ?? null,
          fromEmail: req.fromEmail ?? null,
          filename: req.filename ?? null,
          pdfBase64: req.pdfBase64 ?? null,
          status: req.entityType === "enquiry" ? "pending" : "failed",
          lastChannel: req.entityType === "enquiry" ? "outbox" : "webhook",
          lastError: errorMsg,
        }).catch(() => null);
        return {
          delivered: false,
          via: "email_outbox",
          outboxId: outbox?.id ?? null,
          outbox: outbox ? mapOutboxPublic(outbox) : undefined,
          webhookConfigured: true,
          error: errorMsg,
          hint: "Saved to Email Outbox — retry webhook, open mail app, or Open in Outlook via desktop agent.",
        };
      }
    }

    const outbox = await createEmailOutbox({
      toolId: req.toolId ?? "imsdealer",
      entityType: req.entityType,
      entityId: req.entityId,
      quoteNo: req.refNo ?? null,
      to: req.to,
      cc: req.cc || undefined,
      subject: req.subject,
      body: req.body,
      html: req.html ?? null,
      templateId: req.templateId ?? null,
      replyTo: req.replyTo ?? null,
      fromName: req.fromName ?? null,
      fromEmail: req.fromEmail ?? null,
      filename: req.filename ?? null,
      pdfBase64: req.pdfBase64 ?? null,
      status: "pending",
      sendAfter: scheduleFuture ? sendAfterRaw : null,
      lastChannel: scheduleFuture ? "scheduled" : queueOnly ? "queued" : req.entityType === "enquiry" ? "outbox" : "mailto",
      meta: scheduleFuture ? { ...(req.meta ?? {}), sendAfter: sendAfterRaw } : req.meta ?? null,
    }).catch(() => null);
    return {
      delivered: false,
      via: scheduleFuture ? "scheduled" : queueOnly ? "queued" : req.entityType === "enquiry" ? "email_outbox" : "mailto",
      outboxId: outbox?.id ?? null,
      outbox: outbox ? mapOutboxPublic(outbox) : undefined,
      webhookConfigured: webhookOn,
      hint: scheduleFuture
        ? `Scheduled in Email Outbox for ${sendAfterRaw}. The worker delivers when due if a webhook is configured.`
        : queueOnly
          ? "Saved to Email Outbox. Open Sync Center / Email Outbox to send later."
          : "No EMAIL_WEBHOOK_URL — open mailto, download PDF to attach, or use Email Outbox → Open in Outlook.",
    };
  },

  async whatsappStatus() {
    return getWhatsAppDeliveryConfig().catch(() => ({
      cloudConfigured: false,
      webhookConfigured: false,
      canAutoAttach: false,
    }));
  },

  async sendWhatsApp(_actor, _tenantId, req: ImsWhatsAppSendRequest): Promise<ImsWhatsAppSendResult> {
    const cfg = await getWhatsAppDeliveryConfig().catch(() => ({
      cloudConfigured: false,
      webhookConfigured: false,
      canAutoAttach: false,
    }));
    const hasAttachment = Boolean(req.pdfBase64);
    if (hasAttachment && !cfg.canAutoAttach) {
      return {
        delivered: false,
        via: "manual",
        sent: [],
        errors: [],
        hint: "Configure WhatsApp under Admin → Integrations (Cloud API or webhook) for automatic PDF delivery.",
      };
    }
    if (cfg.cloudConfigured) {
      const result = hasAttachment
        ? await sendWhatsAppCloudDocuments({
            phones: req.phones,
            message: req.message,
            filename: req.filename || "document.pdf",
            pdfBase64: req.pdfBase64!,
          })
        : await sendWhatsAppCloudText({ phones: req.phones, message: req.message });
      return {
        delivered: result.sent.length > 0,
        via: "cloud",
        sent: result.sent,
        errors: result.errors,
        ...(result.sent.length === 0 ? { error: result.errors[0]?.error ?? "WhatsApp Cloud API send failed" } : {}),
      };
    }
    if (cfg.webhookConfigured) {
      await postWhatsAppWebhook({
        channel: "whatsapp",
        phones: req.phones,
        message: req.message,
        kind: req.kind,
        ...(req.entityId ? { entityId: req.entityId, quotationId: req.entityId, enquiryId: req.entityId } : {}),
        ...(req.refNo ? { quoteNo: req.refNo, enquiryNo: req.refNo } : {}),
        ...(req.pdfBase64 ? { pdfBase64: req.pdfBase64, filename: req.filename } : {}),
      });
      return { delivered: true, via: "webhook", sent: req.phones, errors: [] };
    }
    return {
      delivered: false,
      via: "whatsapp_link",
      sent: [],
      errors: [],
      hint: "WhatsApp Cloud API is not configured — launch WhatsApp with the pre-filled message below.",
    };
  },

  async quotationProfile(tenantId: number): Promise<ImsQuotationHostProfile | null> {
    await ensureDocumentAccentColorColumn().catch(() => undefined);
    await ensureDocumentFooterColumn().catch(() => undefined);
    await ensureShowGstinOnQuotationColumn().catch(() => undefined);
    await ensureSendSettingsColumn().catch(() => undefined);
    await ensureProfileTaxonomySeeded(tenantId).catch(() => undefined);

    await ensureLetterheadLogoColumns().catch(() => undefined);
    await ensureProfilePincodeColumn().catch(() => undefined);
    const { ensureDocumentTypographyColumns, normalizeDocumentFontFamily, normalizeDocumentFontSize, normalizeDocumentFontWeight } =
      await import("../../lib/document-typography.js");
    await ensureDocumentTypographyColumns().catch(() => undefined);
    const profileRow = await one<{
      organization_id?: number;
      business_name?: string | null;
      logo_data_url?: string | null;
      logo_large_data_url?: string | null;
      letterhead_logo_mode?: string | null;
      address_line1?: string | null;
      address_line2?: string | null;
      state?: string | null;
      state_code?: string | null;
      pincode?: string | null;
      gstin?: string | null;
      phone?: string | null;
      email?: string | null;
      document_accent_color?: string | null;
      document_text_tone?: string | null;
      document_font_family?: string | null;
      document_font_size?: number | null;
      document_font_weight?: number | null;
      bank_name?: string | null;
      bank_branch?: string | null;
      bank_account?: string | null;
      bank_ifsc?: string | null;
      bank_upi?: string | null;
      authorized_signature_url?: string | null;
      document_footer?: unknown;
      show_gstin_on_quotation?: number | boolean | string | null;
      quote_terms?: unknown;
      quote_taxonomy?: unknown;
      send_settings?: unknown;
    }>(
      pool,
      `SELECT organization_id, business_name, logo_data_url, logo_large_data_url, letterhead_logo_mode,
              address_line1, address_line2, state, state_code, pincode, gstin, phone, email,
              document_accent_color, document_text_tone, document_font_family, document_font_size, document_font_weight,
              bank_name, bank_branch, bank_account, bank_ifsc, bank_upi, authorized_signature_url,
              document_footer, show_gstin_on_quotation, quote_terms, quote_taxonomy, send_settings
       FROM business_profiles WHERE id = :id LIMIT 1`,
      { id: tenantId },
    ).catch(() =>
      one<{
        organization_id?: number;
        business_name?: string | null;
        logo_data_url?: string | null;
        logo_large_data_url?: string | null;
        letterhead_logo_mode?: string | null;
        address_line1?: string | null;
        address_line2?: string | null;
        state?: string | null;
        state_code?: string | null;
        pincode?: string | null;
        gstin?: string | null;
        phone?: string | null;
        email?: string | null;
        document_accent_color?: string | null;
        document_text_tone?: string | null;
        document_footer?: unknown;
        show_gstin_on_quotation?: number | boolean | string | null;
        quote_terms?: unknown;
        quote_taxonomy?: unknown;
        send_settings?: unknown;
      }>(
        pool,
        `SELECT organization_id, business_name, logo_data_url, logo_large_data_url, letterhead_logo_mode,
                address_line1, address_line2, state, state_code, pincode, gstin, phone, email,
                document_accent_color, document_text_tone, document_footer, show_gstin_on_quotation, quote_terms, quote_taxonomy, send_settings
         FROM business_profiles WHERE id = :id LIMIT 1`,
        { id: tenantId },
      ).catch(() => null),
    );

    let legacyCompany: Record<string, unknown> = {};
    const orgId = profileRow?.organization_id ?? getActiveOrgId();
    if (orgId) {
      const cfg = await one<{ value: unknown }>(
        pool,
        `SELECT value FROM platform_config WHERE config_key = :k LIMIT 1`,
        { k: `quotation_v1_company:${orgId}` },
      ).catch(() => null);
      if (cfg?.value) {
        const parsed =
          typeof cfg.value === "string"
            ? (() => {
                try {
                  return JSON.parse(cfg.value);
                } catch {
                  return null;
                }
              })()
            : jsonVal(cfg.value) ?? cfg.value;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          legacyCompany = parsed as Record<string, unknown>;
        }
      }
    }

    const addressFromProfile = formatLetterheadAddress({
      addressLine1: profileRow?.address_line1,
      addressLine2: profileRow?.address_line2,
      state: profileRow?.state,
      pincode: profileRow?.pincode,
    });

    return {
      businessName: profileRow?.business_name ?? null,
      logoUrl: profileRow?.logo_data_url ? withFileAccessToken(profileRow.logo_data_url) : null,
      logoLargeUrl: profileRow?.logo_large_data_url
        ? withFileAccessToken(profileRow.logo_large_data_url)
        : null,
      letterheadLogoMode: normalizeLetterheadLogoMode(profileRow?.letterhead_logo_mode),
      address: addressFromProfile || null,
      state: profileRow?.state ?? null,
      gstin: profileRow?.gstin ?? null,
      phone: profileRow?.phone ?? null,
      email: profileRow?.email ?? null,
      documentAccentColor: normalizeDocumentAccentColor(profileRow?.document_accent_color),
      documentTextTone: normalizeDocumentTextTone(profileRow?.document_text_tone),
      documentFontFamily: normalizeDocumentFontFamily(profileRow?.document_font_family),
      documentFontSize: normalizeDocumentFontSize(profileRow?.document_font_size),
      documentFontWeight: normalizeDocumentFontWeight(profileRow?.document_font_weight),
      bankName: profileRow?.bank_name ?? null,
      bankBranch: profileRow?.bank_branch ?? null,
      bankAccount: profileRow?.bank_account ?? null,
      bankIfsc: profileRow?.bank_ifsc ?? null,
      bankUpi: profileRow?.bank_upi ?? null,
      authorizedSignatureUrl: profileRow?.authorized_signature_url
        ? withFileAccessToken(profileRow.authorized_signature_url)
        : null,
      documentFooter: normalizeDocumentFooter(profileRow?.document_footer),
      showGstinOnQuotation: normalizeShowGstinOnQuotation(profileRow?.show_gstin_on_quotation),
      quoteTerms: json<Record<string, string>>(profileRow?.quote_terms, {}),
      quoteTaxonomy: profileRow?.quote_taxonomy ?? undefined,
      sendSettings: normalizeProfileSendSettings(profileRow?.send_settings),
      legacyCompany,
    };
  },

  async runFollowUpReminders(tenantId: number) {
    const { date } = localDateParts(
      new Date(),
      process.env.FOLLOWUP_REMINDER_TZ?.trim() || FOLLOW_UP_REMINDER_TIMEZONE_DEFAULT,
    );
    const result = await runFollowUpRemindersForProfile(tenantId, date);
    return { date, ...result };
  },

  async brand(tenantId: number): Promise<ImsBrand> {
    await ensureDocumentAccentColorColumn().catch(() => undefined);
    await ensureLetterheadLogoColumns().catch(() => undefined);
    const params = { id: tenantId };
    let r: Record<string, string | null> | null = null;
    try {
      const [rows] = await pool.query(
        `SELECT business_name, gstin, state, state_code, address_line1, address_line2, email, phone,
                logo_data_url, logo_large_data_url, letterhead_logo_mode, document_accent_color,
                bank_name, bank_branch, bank_account, bank_ifsc, bank_upi
         FROM business_profiles WHERE id = :id LIMIT 1`,
        params,
      );
      r = (Array.isArray(rows) ? rows[0] : null) as Record<string, string | null> | null;
    } catch {
      try {
        const [rows] = await pool.query(
          `SELECT business_name, gstin, state, state_code, address_line1, address_line2, email, phone,
                  logo_data_url, document_accent_color
           FROM business_profiles WHERE id = :id LIMIT 1`,
          params,
        );
        r = (Array.isArray(rows) ? rows[0] : null) as Record<string, string | null> | null;
      } catch {
        const [rows] = await pool.query(
          `SELECT business_name, gstin, state, state_code, address_line1, address_line2, email, phone,
                  logo_data_url
           FROM business_profiles WHERE id = :id LIMIT 1`,
          params,
        );
        r = (Array.isArray(rows) ? rows[0] : null) as Record<string, string | null> | null;
      }
    }
    const address = [r?.address_line1, r?.address_line2].filter(Boolean).join(", ");
    return {
      name: r?.business_name || "",
      gstin: r?.gstin ?? null,
      state: r?.state ?? null,
      stateCode: r?.state_code ?? null,
      address: address || null,
      email: r?.email ?? null,
      phone: r?.phone ?? null,
      logoUrl: r?.logo_data_url ? withBrowserFileAccessToken(r.logo_data_url) : null,
      logoLargeUrl: r?.logo_large_data_url
        ? withBrowserFileAccessToken(r.logo_large_data_url)
        : null,
      letterheadLogoMode: normalizeLetterheadLogoMode(r?.letterhead_logo_mode),
      accent: r?.document_accent_color ?? null,
      bankName: r?.bank_name ?? null,
      bankBranch: r?.bank_branch ?? null,
      bankAccount: r?.bank_account ?? null,
      bankIfsc: r?.bank_ifsc ?? null,
      bankUpi: r?.bank_upi ?? null,
    };
  },

  /** Org members with access to this business profile (owners/admins always have it). */
  async users(actor): Promise<ImsHostUser[]> {
    const ctx = getRequestContext();
    if (!ctx) return [];
    const [rows] = await pool.query(
      `SELECT u.id, u.email, u.name, om.role
       FROM org_members om
       INNER JOIN users u ON u.id = om.user_id
       LEFT JOIN branch_access ba ON ba.user_id = u.id AND ba.business_profile_id = :profileId
       WHERE om.organization_id = :orgId AND (om.role IN ('owner', 'admin') OR ba.user_id IS NOT NULL)
       ORDER BY u.name, u.email`,
      { orgId: ctx.organizationId, profileId: actor.tenantId },
    );
    return (Array.isArray(rows) ? rows : []).map((p) => {
      const r = p as { id: number; email: string | null; name: string | null; role: string };
      return {
        userId: Number(r.id),
        name: r.name,
        email: r.email,
        role: HOST_ROLES.has(r.role as ImsHostRole) ? (r.role as ImsHostRole) : "staff",
      };
    });
  },
};
