import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import type { ImsWhatsAppConfig, ImsWhatsAppSendRequest, ImsWhatsAppSendResult } from "../ims/host.js";
import { decryptJsonSecret, encryptJsonSecret } from "./secrets.js";

export type OnPremWhatsAppSettings = {
  phoneNumberId?: string;
  accessToken?: string;
  apiVersion?: string;
  defaultCountryCode?: string;
  webhookUrl?: string;
  webhookSecret?: string;
};

export function normalizeWhatsAppPhone(raw: string, defaultCountryCode = "91"): string | null {
  const digits = String(raw ?? "").replace(/[^\d]/g, "");
  if (!digits) return null;
  if (digits.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode.replace(/[^\d]/g, "")}${digits}`;
  }
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

export async function getOnPremWhatsAppConfig(db: Pool = pool, encryptionKey?: string): Promise<OnPremWhatsAppSettings> {
  try {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT whatsapp_config_enc FROM onprem_instance WHERE id = 1 LIMIT 1`,
    );
    const enc = Array.isArray(rows) ? rows[0]?.whatsapp_config_enc : null;
    const saved = decryptJsonSecret<OnPremWhatsAppSettings>(enc ? String(enc) : null, encryptionKey) ?? {};
    return {
      phoneNumberId: saved.phoneNumberId || process.env.ONPREM_WHATSAPP_PHONE_NUMBER_ID || undefined,
      accessToken: saved.accessToken || process.env.ONPREM_WHATSAPP_ACCESS_TOKEN || undefined,
      apiVersion: saved.apiVersion || process.env.ONPREM_WHATSAPP_API_VERSION || "v21.0",
      defaultCountryCode: saved.defaultCountryCode || process.env.ONPREM_WHATSAPP_COUNTRY_CODE || "91",
      webhookUrl: saved.webhookUrl || process.env.ONPREM_WHATSAPP_WEBHOOK_URL || undefined,
      webhookSecret: saved.webhookSecret || process.env.ONPREM_WHATSAPP_WEBHOOK_SECRET || undefined,
    };
  } catch {
    return {
      phoneNumberId: process.env.ONPREM_WHATSAPP_PHONE_NUMBER_ID || undefined,
      accessToken: process.env.ONPREM_WHATSAPP_ACCESS_TOKEN || undefined,
      apiVersion: process.env.ONPREM_WHATSAPP_API_VERSION || "v21.0",
      defaultCountryCode: process.env.ONPREM_WHATSAPP_COUNTRY_CODE || "91",
      webhookUrl: process.env.ONPREM_WHATSAPP_WEBHOOK_URL || undefined,
      webhookSecret: process.env.ONPREM_WHATSAPP_WEBHOOK_SECRET || undefined,
    };
  }
}

export async function saveOnPremWhatsAppConfig(
  db: Pool,
  cfg: OnPremWhatsAppSettings,
  encryptionKey?: string,
): Promise<void> {
  const enc = encryptJsonSecret(cfg as Record<string, unknown>, encryptionKey);
  await db.query(`UPDATE onprem_instance SET whatsapp_config_enc = :enc WHERE id = 1`, { enc });
}

export function toWhatsAppHostStatus(cfg: OnPremWhatsAppSettings): ImsWhatsAppConfig {
  const cloudConfigured = Boolean(cfg.phoneNumberId && cfg.accessToken);
  const webhookConfigured = Boolean(cfg.webhookUrl);
  return {
    cloudConfigured,
    webhookConfigured,
    canAutoAttach: cloudConfigured || webhookConfigured,
  };
}

/**
 * Send WhatsApp messages / PDF documents directly via the customer's own Meta WhatsApp Business
 * Cloud API account (or internal WhatsApp webhook gateway). Zero JBT cloud relay required.
 */
export async function sendOnPremWhatsApp(
  db: Pool,
  req: ImsWhatsAppSendRequest,
  opts?: { fetchImpl?: typeof fetch; encryptionKey?: string },
): Promise<ImsWhatsAppSendResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const cfg = await getOnPremWhatsAppConfig(db, opts?.encryptionKey);
  const cc = cfg.defaultCountryCode || "91";
  const normalizedPhones = Array.from(
    new Set(req.phones.map((p) => normalizeWhatsAppPhone(p, cc)).filter((p): p is string => Boolean(p))),
  );
  if (normalizedPhones.length === 0) {
    return {
      delivered: false,
      via: "manual",
      sent: [],
      errors: [{ error: "No valid WhatsApp phone numbers provided." }],
    };
  }

  // 1. Direct Meta WhatsApp Business Cloud API
  if (cfg.phoneNumberId && cfg.accessToken) {
    const version = (cfg.apiVersion || "v21.0").replace(/^\/+|\/+$/g, "");
    const baseGraph = `https://graph.facebook.com/${version}/${encodeURIComponent(cfg.phoneNumberId)}`;
    const authHeaders = { Authorization: `Bearer ${cfg.accessToken}` };

    let mediaId: string | null = null;
    if (req.pdfBase64) {
      try {
        const cleanB64 = req.pdfBase64.replace(/^data:[^;]+;base64,/, "");
        const bytes = Buffer.from(cleanB64, "base64");
        const form = new FormData();
        form.append("messaging_product", "whatsapp");
        form.append("type", "application/pdf");
        form.append("file", new Blob([bytes], { type: "application/pdf" }), req.filename || "document.pdf");

        const upRes = await fetchImpl(`${baseGraph}/media`, {
          method: "POST",
          headers: authHeaders,
          body: form,
        });
        const upJson = (await upRes.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
        if (!upRes.ok || !upJson.id) {
          return {
            delivered: false,
            via: "whatsapp_cloud",
            sent: [],
            errors: [{ error: upJson.error?.message || `WhatsApp media upload failed (HTTP ${upRes.status})` }],
          };
        }
        mediaId = upJson.id;
      } catch (err) {
        return {
          delivered: false,
          via: "whatsapp_cloud",
          sent: [],
          errors: [{ error: err instanceof Error ? err.message : "WhatsApp media upload error" }],
        };
      }
    }

    const sent: string[] = [];
    const errors: Array<{ phone?: string; error: string }> = [];

    for (const phone of normalizedPhones) {
      const payload = mediaId
        ? {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: phone,
            type: "document",
            document: {
              id: mediaId,
              filename: req.filename || "document.pdf",
              caption: req.message.slice(0, 1024),
            },
          }
        : {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: phone,
            type: "text",
            text: { preview_url: false, body: req.message.slice(0, 4096) },
          };

      try {
        const res = await fetchImpl(`${baseGraph}/messages`, {
          method: "POST",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        if (res.ok) {
          sent.push(phone);
        } else {
          errors.push({ phone, error: json.error?.message || `WhatsApp API HTTP ${res.status}` });
        }
      } catch (err) {
        errors.push({ phone, error: err instanceof Error ? err.message : "Network error" });
      }
    }

    return {
      delivered: sent.length > 0 && errors.length === 0,
      via: "whatsapp_cloud",
      sent,
      errors,
    };
  }

  // 2. Customer-hosted internal WhatsApp webhook gateway
  if (cfg.webhookUrl) {
    try {
      const res = await fetchImpl(cfg.webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cfg.webhookSecret ? { "X-Webhook-Secret": cfg.webhookSecret } : {}),
        },
        body: JSON.stringify({
          phones: normalizedPhones,
          message: req.message,
          kind: req.kind,
          filename: req.filename,
          pdfBase64: req.pdfBase64,
          entityId: req.entityId,
          refNo: req.refNo,
        }),
      });
      if (res.ok) {
        return { delivered: true, via: "webhook", sent: normalizedPhones, errors: [] };
      }
      return {
        delivered: false,
        via: "webhook",
        sent: [],
        errors: [{ error: `WhatsApp relay returned HTTP ${res.status}` }],
      };
    } catch (err) {
      return {
        delivered: false,
        via: "webhook",
        sent: [],
        errors: [{ error: err instanceof Error ? err.message : "WhatsApp relay error" }],
      };
    }
  }

  return {
    delivered: false,
    via: "manual",
    sent: [],
    errors: [],
    hint: "Configure WhatsApp Business Cloud API credentials or a gateway webhook in On-Premise Admin Console for automated sending.",
  };
}
