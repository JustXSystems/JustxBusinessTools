import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import type { ImsEmailSendRequest, ImsEmailSendResult } from "../ims/host.js";
import { decryptJsonSecret, encryptJsonSecret } from "./secrets.js";
import { sendSmtpMail } from "./smtp-client.js";

export type OnPremSmtpConfig = {
  host?: string;
  port?: number;
  secure?: boolean;
  username?: string;
  password?: string;
  fromEmail?: string;
  fromName?: string;
  webhookUrl?: string;
  webhookSecret?: string;
};

export function onPremUploadDir(): string {
  return path.resolve(process.env.ONPREM_UPLOAD_DIR?.trim() || path.join(process.cwd(), "onprem-uploads"));
}

function fileSigningSecret(): string {
  return (
    process.env.ONPREM_FILE_SIGNING_SECRET?.trim() ||
    process.env.ONPREM_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    "jbt-onprem-file-token-dev-secret"
  );
}

/** Attach an expiring HMAC signature to local `/api/files/...` URLs for browser `<img>` / downloads. */
export function signOnPremFileUrl(url: string, ttlSeconds = 3600): string {
  if (!url || !url.startsWith("/api/files/")) return url;
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const basePath = url.split("?")[0];
  const sig = createHmac("sha256", fileSigningSecret())
    .update(`${basePath}:${exp}`)
    .digest("base64url");
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}exp=${exp}&sig=${sig}`;
}

export function verifyOnPremFileToken(basePath: string, expStr: unknown, sigStr: unknown): boolean {
  const exp = Number(expStr);
  const sig = typeof sigStr === "string" ? sigStr : "";
  if (!Number.isFinite(exp) || !sig) return false;
  if (exp < Math.floor(Date.now() / 1000)) return false;
  const expected = createHmac("sha256", fileSigningSecret())
    .update(`${basePath}:${exp}`)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function saveOnPremFile(
  tenantId: number,
  filename: string,
  buffer: Buffer,
): Promise<{ key: string; url: string }> {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "file.bin";
  const key = `${tenantId}/${randomUUID()}-${safeName}`;
  const fullPath = path.join(onPremUploadDir(), key);
  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, buffer);
  return { key, url: `/api/files/${key}` };
}

const ONPREM_FILE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
};

const ONPREM_IMAGE_MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
};

const ONPREM_MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function mimeTypeForFileKey(key: string): string {
  const ext = path.extname(key.split("?")[0] ?? "").toLowerCase();
  return ONPREM_FILE_MIME[ext] ?? "application/octet-stream";
}

export function decodeImageDataUrl(dataUrl: string): { mime: string; ext: string; buffer: Buffer } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(String(dataUrl || "").replace(/\s/g, ""));
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const ext = ONPREM_IMAGE_MIME_TO_EXT[mime];
  if (!ext) return null;
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > ONPREM_MAX_IMAGE_BYTES) return null;
  return { mime, ext, buffer };
}

export async function saveOnPremImageDataUrl(
  tenantId: number,
  dataUrl: string,
  prefix = "logo",
): Promise<{ key: string; url: string; mime: string } | null> {
  const decoded = decodeImageDataUrl(dataUrl);
  if (!decoded) return null;
  const saved = await saveOnPremFile(tenantId, `${prefix}.${decoded.ext}`, decoded.buffer);
  return { ...saved, mime: decoded.mime };
}

export async function readOnPremFile(key: string): Promise<Buffer | null> {
  const normalized = path.normalize(key).replace(/^(\.\.[/\\])+/, "");
  const root = onPremUploadDir();
  const fullPath = path.resolve(root, normalized);
  if (!fullPath.startsWith(root)) return null;
  try {
    return await readFile(fullPath);
  } catch {
    return null;
  }
}

export async function writeOnPremAudit(
  db: Pool,
  entry: {
    tenantId: number;
    userId: number | null;
    actorEmail: string | null;
    action: string;
    entityType: string;
    entityId: string;
    diff?: Record<string, unknown>;
    ip?: string | null;
  },
): Promise<void> {
  await db
    .query(
      `INSERT INTO onprem_audit_log
         (tenant_id, user_id, actor_email, action, entity_type, entity_id, diff_json, ip)
       VALUES
         (:tenantId, :userId, :email, :action, :entityType, :entityId, :diffJson, :ip)`,
      {
        tenantId: entry.tenantId,
        userId: entry.userId,
        email: entry.actorEmail,
        action: entry.action.slice(0, 120),
        entityType: entry.entityType.slice(0, 80),
        entityId: String(entry.entityId).slice(0, 120),
        diffJson: entry.diff ? JSON.stringify(entry.diff) : null,
        ip: entry.ip ? entry.ip.slice(0, 64) : null,
      },
    )
    .catch(() => undefined);
}

export async function writeOnPremNotification(
  db: Pool,
  entry: {
    tenantId: number;
    targetUserId?: number | null;
    eventType: string;
    severity?: "info" | "attention" | "urgent";
    title: string;
    body?: string | null;
    href?: string | null;
    entityType?: string | null;
    entityId?: string | null;
    dedupeKey?: string | null;
    meta?: Record<string, unknown> | null;
  },
): Promise<void> {
  try {
    if (entry.dedupeKey) {
      const [existing] = await db.query<RowDataPacket[]>(
        `SELECT id FROM onprem_notifications WHERE tenant_id = :tenantId AND dedupe_key = :dk LIMIT 1`,
        { tenantId: entry.tenantId, dk: entry.dedupeKey.slice(0, 180) },
      );
      if (Array.isArray(existing) && existing.length > 0) return;
    }
    await db.query(
      `INSERT INTO onprem_notifications
         (tenant_id, target_user_id, event_type, severity, title, body, href, entity_type, entity_id, dedupe_key, meta_json)
       VALUES
         (:tenantId, :targetUserId, :eventType, :severity, :title, :body, :href, :entityType, :entityId, :dedupeKey, :metaJson)`,
      {
        tenantId: entry.tenantId,
        targetUserId: entry.targetUserId ?? null,
        eventType: entry.eventType.slice(0, 80),
        severity: entry.severity ?? "info",
        title: entry.title.slice(0, 255),
        body: entry.body ?? null,
        href: entry.href ? entry.href.slice(0, 500) : null,
        entityType: entry.entityType ? entry.entityType.slice(0, 80) : null,
        entityId: entry.entityId ? String(entry.entityId).slice(0, 120) : null,
        dedupeKey: entry.dedupeKey ? entry.dedupeKey.slice(0, 180) : null,
        metaJson: entry.meta ? JSON.stringify(entry.meta) : null,
      },
    );
  } catch {
    /* non-fatal notification write */
  }
}

export async function getOnPremSmtpConfig(db: Pool = pool): Promise<OnPremSmtpConfig> {
  try {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT smtp_config_enc FROM onprem_instance WHERE id = 1 LIMIT 1`,
    );
    const enc = Array.isArray(rows) ? rows[0]?.smtp_config_enc : null;
    const saved = decryptJsonSecret<OnPremSmtpConfig>(enc ? String(enc) : null) ?? {};
    return {
      host: saved.host || process.env.SMTP_HOST || undefined,
      port: saved.port || (process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : undefined),
      secure: saved.secure ?? process.env.SMTP_SECURE === "true",
      username: saved.username || process.env.SMTP_USER || undefined,
      password: saved.password || process.env.SMTP_PASS || undefined,
      fromEmail: saved.fromEmail || process.env.SMTP_FROM_EMAIL || undefined,
      fromName: saved.fromName || process.env.SMTP_FROM_NAME || undefined,
      webhookUrl: saved.webhookUrl || process.env.ONPREM_EMAIL_WEBHOOK_URL || undefined,
      webhookSecret: saved.webhookSecret || process.env.ONPREM_EMAIL_WEBHOOK_SECRET || undefined,
    };
  } catch {
    return {};
  }
}

export async function saveOnPremSmtpConfig(db: Pool, cfg: OnPremSmtpConfig): Promise<void> {
  const enc = encryptJsonSecret(cfg as Record<string, unknown>);
  await db.query(`UPDATE onprem_instance SET smtp_config_enc = :enc WHERE id = 1`, { enc });
}

/**
 * Local email outbox & optional customer webhook relay (zero JBT cloud dependency).
 * Queues every outbound email in `onprem_email_outbox`; if customer configures an internal
 * email relay webhook (`ONPREM_EMAIL_WEBHOOK_URL` or Admin UI), posts directly to it.
 */
export async function sendOnPremEmail(
  db: Pool,
  tenantId: number,
  req: ImsEmailSendRequest,
): Promise<ImsEmailSendResult> {
  const outboxId = randomUUID();
  const cfg = await getOnPremSmtpConfig(db);
  let status = "queued";
  let via = "outbox";
  let errorText: string | null = null;
  let delivered = false;

  if (!req.queueOnly && cfg.host) {
    try {
      const fromEmail = req.fromEmail || cfg.fromEmail || cfg.username || "noreply@justx-onprem.local";
      await sendSmtpMail(
        {
          host: cfg.host,
          port: cfg.port,
          secure: cfg.secure,
          username: cfg.username,
          password: cfg.password,
        },
        {
          fromEmail,
          fromName: req.fromName || cfg.fromName,
          to: req.to,
          cc: req.cc,
          replyTo: req.replyTo,
          subject: req.subject,
          text: req.body,
          html: req.html,
          attachment: req.pdfBase64
            ? {
                filename: req.filename || "document.pdf",
                contentType: "application/pdf",
                base64: req.pdfBase64,
              }
            : undefined,
        },
      );
      status = "sent";
      via = "smtp";
      delivered = true;
    } catch (err) {
      status = "failed";
      via = "smtp";
      errorText = err instanceof Error ? err.message : "SMTP dispatch error";
    }
  } else if (!req.queueOnly && cfg.webhookUrl) {
    try {
      const resp = await fetch(cfg.webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cfg.webhookSecret ? { "X-Webhook-Secret": cfg.webhookSecret } : {}),
        },
        body: JSON.stringify({
          outboxId,
          tenantId,
          to: req.to,
          cc: req.cc,
          subject: req.subject,
          body: req.body,
          html: req.html,
          replyTo: req.replyTo,
          fromName: req.fromName || cfg.fromName,
          fromEmail: req.fromEmail || cfg.fromEmail,
          filename: req.filename,
          pdfBase64: req.pdfBase64,
          kind: req.kind,
        }),
      });
      if (resp.ok) {
        status = "sent";
        via = "webhook";
        delivered = true;
      } else {
        status = "failed";
        via = "webhook";
        errorText = `Email relay returned HTTP ${resp.status}`;
      }
    } catch (err) {
      status = "failed";
      via = "webhook";
      errorText = err instanceof Error ? err.message : "Email relay error";
    }
  }

  await db
    .query(
      `INSERT INTO onprem_email_outbox
         (id, tenant_id, entity_type, entity_id, ref_no, to_addr, cc_addr, subject, body_text, body_html, filename, status, via, error_text, meta_json, sent_at)
       VALUES
         (:id, :tenantId, :entityType, :entityId, :refNo, :to, :cc, :subject, :bodyText, :bodyHtml, :filename, :status, :via, :err, :meta, :sentAt)`,
      {
        id: outboxId,
        tenantId,
        entityType: req.entityType?.slice(0, 80) ?? null,
        entityId: req.entityId ? String(req.entityId).slice(0, 120) : null,
        refNo: req.refNo ? String(req.refNo).slice(0, 120) : null,
        to: req.to.slice(0, 255),
        cc: req.cc ? req.cc.slice(0, 500) : null,
        subject: req.subject.slice(0, 300),
        bodyText: req.body ?? null,
        bodyHtml: req.html ?? null,
        filename: req.filename ? req.filename.slice(0, 255) : null,
        status,
        via,
        err: errorText ? errorText.slice(0, 500) : null,
        meta: req.meta ? JSON.stringify(req.meta) : null,
        sentAt: delivered ? new Date() : null,
      },
    )
    .catch(() => undefined);

  return {
    delivered,
    via,
    outboxId,
    webhookConfigured: Boolean(cfg.host || cfg.webhookUrl),
    ...(errorText ? { error: errorText } : {}),
    ...(!delivered && !errorText
      ? { hint: "Email recorded in local On-Premise Outbox. Configure Direct SMTP or an Email Relay webhook in On-Prem Admin for automatic dispatch." }
      : {}),
  };
}
