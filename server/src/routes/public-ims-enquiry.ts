import { Router } from "express";
import { pool } from "../db.js";
import { createEnquiryRecord, executeAcknowledgement, mapEnquiry } from "../ims/enquiries.js";
import { one, rows, tx, type ImsDb } from "../ims/db.js";
import { normalizeEnquirySettings, normalizeEnquirySource } from "../ims/enquiry-logic.js";
import type { ImsHost } from "../ims/host.js";
import { jbtImsHost } from "../ims/hosts/jbt.js";
import { getSettings } from "../ims/settings.js";

/**
 * Public Omnichannel Enquiry Capture Webhook & Webform Ingest API.
 *
 * Mounted at `/api/public/ims-enquiry` (unauthenticated, rate-limited).
 * Accepts leads from Company Website forms, WhatsApp bots, Facebook/Instagram/Google Lead Ads,
 * IVR/Phone systems, IndiaMART/JustDial webhooks, Zapier/Make/n8n, or any external CRM/parent system.
 *
 * Honors `parentAcknowledged`:
 *   - true  → marks ack_status = 'skipped_by_parent' and advances stage to 'acknowledged' (no double-reply)
 *   - false → if tenant has `autoAckOnIngest` enabled, triggers Email/WhatsApp acknowledgement automatically;
 *             otherwise flags it in IMS's "Needs Acknowledgement" SLA queue!
 */
export type PublicImsEnquiryDeps = {
  db: ImsDb;
  host: ImsHost;
};

async function resolveTenantByToken(db: ImsDb, token: string): Promise<{ tenantId: number; businessName: string } | null> {
  const clean = String(token ?? "").trim();
  if (!clean || clean.length < 16) return null;

  // Locate matching tenant via JSON extract (fast & portable across MySQL 8)
  const hit = await one<{ tenant_id: number; business_name: string | null; enquiry_settings_json: unknown }>(
    db,
    `SELECT tenant_id, business_name, enquiry_settings_json
     FROM ims_settings
     WHERE JSON_UNQUOTE(JSON_EXTRACT(enquiry_settings_json, '$.captureToken')) = :token
     LIMIT 1`,
    { token: clean },
  ).catch(() => null);

  if (!hit) return null;
  const parsed = normalizeEnquirySettings(hit.enquiry_settings_json);
  if (parsed.captureToken !== clean) return null;
  return { tenantId: Number(hit.tenant_id), businessName: hit.business_name || "Our Business" };
}

export function createPublicImsEnquiryRouter(publicDeps: PublicImsEnquiryDeps): Router {
  const router = Router();
  const { db, host } = publicDeps;

  router.get("/:token/meta", async (req, res) => {
    const tenant = await resolveTenantByToken(db, req.params.token);
    if (!tenant) {
      res.status(404).json({ error: "Invalid or expired enquiry capture token" });
      return;
    }
    const deps = { db, host, sources: [], catalogs: [] };
    const settings = await getSettings(deps, tenant.tenantId);
    const eqSettings = normalizeEnquirySettings(settings.enquirySettings);
    res.json({
      ok: true,
      enabled: eqSettings.allowPublicWebhook,
      businessName: tenant.businessName,
      accepts: eqSettings.enabledSources,
    });
  });

  router.post("/:token", async (req, res) => {
    try {
      const tenant = await resolveTenantByToken(db, req.params.token);
      if (!tenant) {
        res.status(404).json({ error: "Invalid or expired enquiry capture token" });
        return;
      }

      const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
      const str = (...keys: string[]): string => {
        for (const k of keys) {
          const v = body[k];
          if (typeof v === "string" && v.trim()) return v.trim();
          if (typeof v === "number" && Number.isFinite(v)) return String(v);
        }
        return "";
      };
      const boolVal = (...keys: string[]): boolean => {
        for (const k of keys) {
          const v = body[k];
          if (typeof v === "boolean") return v;
          if (v === 1 || v === "1" || v === "true" || v === "yes") return true;
        }
        return false;
      };

      const customerName = str("customerName", "name", "fullName", "full_name", "contactName", "contact_name");
      const customerPhone = str("customerPhone", "phone", "mobile", "whatsapp", "phoneNumber", "phone_number");
      const customerEmail = str("customerEmail", "email", "emailAddress", "email_address");
      const customerCompany = str("customerCompany", "company", "companyName", "organization", "businessName");
      const subject = str("subject", "title", "product", "interest", "requirementTitle") || (customerCompany ? `Enquiry from ${customerCompany}` : "Website / Omnichannel Enquiry");
      const requirements = str("requirements", "message", "notes", "description", "query", "body");

      if (!customerName && !customerPhone && !customerEmail) {
        res.status(400).json({ error: "At least one of customerName, phone, or email is required" });
        return;
      }

      const source = normalizeEnquirySource(str("source", "channel", "leadSource", "lead_source") || "website");
      const parentSystem = str("parentSystem", "parent_system", "originSystem", "platform") || (source === "website" ? "Company Website" : undefined);
      const hasExplicitAck = ["parentAcknowledged", "parent_acknowledged", "alreadyAcknowledged", "acknowledged"].some((k) => body[k] !== undefined);
      const parentAcknowledged = hasExplicitAck
        ? boolVal("parentAcknowledged", "parent_acknowledged", "alreadyAcknowledged", "acknowledged")
        : undefined;
      const externalRefId = str("externalRefId", "external_ref_id", "leadId", "lead_id", "refId", "submissionId");

      const deps = { db, host, sources: [], catalogs: [] };
      const settings = await getSettings(deps, tenant.tenantId);
      const eqSettings = normalizeEnquirySettings(settings.enquirySettings);

      if (!eqSettings.allowPublicWebhook) {
        res.status(403).json({ error: "Public enquiry webhook capture is currently paused in IMS Settings." });
        return;
      }

      // Load active team lookup for round-robin display name
      const teamRows = await rows<{ user_id: number; display_name: string | null }>(
        db,
        `SELECT user_id, display_name FROM ims_members WHERE tenant_id = :tenantId AND active = 1`,
        { tenantId: tenant.tenantId },
      ).catch(() => []);
      const teamMap = new Map(teamRows.map((m) => [Number(m.user_id), { name: m.display_name, email: null }]));

      const created = await tx(db, async (conn) =>
        createEnquiryRecord(
          conn,
          tenant.tenantId,
          settings,
          {
            customerName: customerName || customerCompany || customerPhone || customerEmail || "Prospect",
            customerCompany: customerCompany || null,
            customerPhone: customerPhone || null,
            customerEmail: customerEmail || null,
            customerCity: str("customerCity", "city") || null,
            customerState: str("customerState", "state") || null,
            customerAddress: str("customerAddress", "address") || null,
            customerGstin: str("customerGstin", "gstin") || null,
            subject,
            category: str("category") || undefined,
            engagement: str("engagement") || undefined,
            requirements: requirements || null,
            source,
            subSource: str("subSource", "sub_source", "formName", "form_name") || null,
            campaignName: str("campaignName", "campaign_name", "campaign") || null,
            utmSource: str("utmSource", "utm_source") || null,
            utmMedium: str("utmMedium", "utm_medium") || null,
            utmCampaign: str("utmCampaign", "utm_campaign") || null,
            parentSystem: parentSystem || null,
            externalRefId: externalRefId || null,
            parentAcknowledged,
            ackNote: str("ackNote", "ack_note") || null,
            priority: str("priority") || undefined,
            estimatedValue: Number(body.estimatedValue ?? body.budget ?? 0) || 0,
            siteVisitRequired: boolVal("siteVisitRequired", "site_visit_required"),
          },
          { userId: null, name: parentSystem || `Webhook (${source})` },
          teamMap,
        ),
      );

      let autoAck: { attempted: boolean; channel?: string; delivered?: boolean; via?: string } = { attempted: false };
      if (!created.deduplicated && !parentAcknowledged && settings.enquirySettings.autoAckOnIngest) {
        const pref = settings.enquirySettings.autoAckChannel;
        const canEmail = Boolean(created.row.customer_email);
        const canWa = Boolean(created.row.customer_phone);
        const channel =
          pref === "email"
            ? canEmail ? "email" : null
            : pref === "whatsapp"
              ? canWa ? "whatsapp" : null
              : canWa
                ? "whatsapp"
                : canEmail
                  ? "email"
                  : null;
        if (channel) {
          try {
            const ackRes = await executeAcknowledgement(db, tenant.tenantId, settings, created.row, {
              channel,
              actorUserId: null,
              actorDisplayName: "IMS Auto-Ack",
              host,
            });
            autoAck = { attempted: true, channel, delivered: ackRes.delivered, via: ackRes.via };
          } catch {
            autoAck = { attempted: true, channel, delivered: false };
          }
        }
      }

      if (!created.deduplicated && host.notifyPublic) {
        const mapped = mapEnquiry(created.row);
        void host.notifyPublic(tenant.tenantId, {
          eventType: "activity.staff_major_event",
          title: `New ${source.replace(/_/g, " ")} enquiry: ${mapped.enquiryNo}`,
          body: `${mapped.customer.company || mapped.customer.name} · ${mapped.subject}${!parentAcknowledged && !autoAck.delivered ? " · Needs acknowledgement" : ""}`,
          href: `${host.appHref}?m=enquiries&open=${mapped.id}`,
          entityType: "enquiry",
          entityId: mapped.id,
          targetUserId: mapped.ownerUserId ?? undefined,
          meta: { source: "ims_enquiry_webhook", channel: source },
          expiresInHours: 168,
        });
      }

      res.status(created.deduplicated ? 200 : 201).json({
        ok: true,
        deduplicated: created.deduplicated,
        id: created.row.id,
        enquiryNo: created.row.enquiry_no,
        stage: created.row.stage,
        ackStatus: autoAck.attempted && autoAck.delivered ? "sent" : created.row.ack_status,
        autoAck,
      });
    } catch (err) {
      console.error("[public-ims-enquiry] ingest error", err);
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to capture enquiry" });
    }
  });

  return router;
}

export default createPublicImsEnquiryRouter({ db: pool, host: jbtImsHost });
