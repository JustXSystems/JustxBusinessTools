import { createHash, randomBytes } from "node:crypto";
import { Router, type Request, type RequestHandler } from "express";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { loginLookupParams } from "@jbt/shared";
import { verifyTotp } from "../lib/auth/totp.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { hashLocalPassword } from "./auth.js";
import { decryptOnPremSecret } from "./secrets.js";
import { writeOnPremAudit } from "./services.js";

/**
 * On-Premise password recovery.
 *
 *  - Self-service:  /login/forgot -> emailed one-time link (30 min) -> /login/reset#token=...
 *  - No SMTP yet:   /login/forgot returns a one-time `resetPath` so the browser can continue
 *                   straight to /login/reset (LAN / first-boot recovery until Email is configured).
 *  - Admin-issued:  Owner/Admin creates a link for a user (24 h) and hands it over or emails it.
 *  - Operator CLI:  `npm run onprem:reset-password` prints a link when nobody can sign in at all.
 *
 * Only the SHA-256 of a token is stored. A successful reset signs the user out everywhere and never signs them in.
 */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const RESET_SELF_TTL_MS = 30 * 60_000;
export const RESET_ADMIN_TTL_MS = 24 * 3_600_000;
const RESEND_COOLDOWN_MS = 60_000;
const MAX_REQUESTS_PER_HOUR = 5;
const MAX_FAILED_MFA_ATTEMPTS = 5;
const TOKEN_PREFIX = "jbtpr_";

export type ResetChannel = "email" | "admin" | "cli" | "direct";

const COMMON_PASSWORDS = new Set([
  "password", "password1", "password12", "password123", "passw0rd", "p@ssw0rd", "p@ssword", "12345678", "123456789",
  "1234567890", "qwerty123", "qwertyuiop", "iloveyou", "admin123", "admin@123", "administrator", "welcome1",
  "welcome123", "letmein123", "abcd1234", "abc12345", "11111111", "00000000", "changeme", "changeme123", "justx123",
  "justxsystems", "jbt12345",
]);

/** Returns a human-readable problem with a proposed new password, or null when acceptable. */
export function validateNewPassword(password: unknown, ctx: { email?: string | null } = {}): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  // The sign-in form trims the password it sends, so a password with edge spaces could never be typed back in.
  if (password !== password.trim()) return "Remove the spaces at the start or end of the password.";
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return "That password is too common. Choose something harder to guess.";
  const email = String(ctx.email ?? "").trim().toLowerCase();
  if (email) {
    const local = email.split("@")[0] ?? "";
    if (lower === email || (local.length >= 4 && lower === local)) return "The password must not be your email address.";
  }
  if (new Set(lower).size < 3) return "That password is too repetitive. Mix in more different characters.";
  return null;
}

/**
 * Who may change another account's credentials. Owners and break-glass admins may manage anyone; Admins may only
 * manage staff/viewer accounts (and their own), never Owner, Admin or break-glass accounts.
 */
export function actorMayManageCredentials(
  actor: { userId: number; role: string; isLocalAdmin: boolean },
  target: { id: number; role: unknown; isLocalAdmin: unknown },
): boolean {
  if (actor.role === "owner" || actor.isLocalAdmin) return true;
  if (target.id === actor.userId) return true;
  const role = String(target.role ?? "staff");
  return !(role === "owner" || role === "admin" || Number(target.isLocalAdmin ?? 0) === 1);
}

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateResetToken(): { token: string; tokenHash: string } {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: hashResetToken(token) };
}

/** The token travels in the URL fragment so it is never sent to a server, proxy log or Referer header. */
export function resetPathFor(token: string): string {
  return `/login/reset#token=${encodeURIComponent(token)}`;
}

/** Absolute app URL for emails. Never derived from request headers (host-header injection) - env only. */
export function resolvePublicBaseUrl(): string | null {
  const raw = (process.env.ONPREM_PUBLIC_URL || process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(raw) ? raw : null;
}

export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  if (!domain) return "***";
  const head = local.slice(0, Math.min(2, Math.max(1, local.length - 1)));
  return `${head}${"*".repeat(Math.max(2, Math.min(6, local.length - head.length)))}@${domain}`;
}

/** Revokes every unused link of a user and mints a fresh one. */
export async function issueResetToken(
  db: Pool,
  opts: { userId: number; channel: ResetChannel; ttlMs: number; ip?: string | null; createdByUserId?: number | null },
): Promise<{ token: string; expiresAt: Date }> {
  const { token, tokenHash } = generateResetToken();
  const expiresAt = new Date(Date.now() + opts.ttlMs);
  await db.query(
    `UPDATE onprem_password_resets SET revoked_at = CURRENT_TIMESTAMP
     WHERE user_id = :userId AND used_at IS NULL AND revoked_at IS NULL`,
    { userId: opts.userId },
  );
  // All time math runs inside MySQL so it can never disagree with the DB clock/timezone of this host.
  await db.query(
    `INSERT INTO onprem_password_resets (user_id, token_hash, channel, expires_at, requested_ip, created_by_user_id)
     VALUES (:userId, :tokenHash, :channel, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL :ttlSec SECOND), :ip, :createdBy)`,
    {
      userId: opts.userId,
      tokenHash,
      channel: opts.channel,
      ttlSec: Math.max(1, Math.round(opts.ttlMs / 1000)),
      ip: opts.ip ? opts.ip.slice(0, 64) : null,
      createdBy: opts.createdByUserId ?? null,
    },
  );
  return { token, expiresAt };
}

type ResetLookup =
  | { status: "ok"; row: RowDataPacket; secondsLeft: number }
  | { status: "invalid" | "expired" | "used" };

async function lookupReset(db: Pool, token: string): Promise<ResetLookup> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT r.id, r.user_id, r.channel, r.expires_at, r.used_at, r.revoked_at, r.failed_attempts,
            (r.expires_at > CURRENT_TIMESTAMP) AS is_live,
            TIMESTAMPDIFF(SECOND, CURRENT_TIMESTAMP, r.expires_at) AS seconds_left,
            u.email, u.name, u.active, u.auth_source, u.mfa_enabled, u.mfa_secret_enc
     FROM onprem_password_resets r
     INNER JOIN onprem_users u ON u.id = r.user_id
     WHERE r.token_hash = :hash
     LIMIT 1`,
    { hash: hashResetToken(token) },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return { status: "invalid" };
  if (row.used_at) return { status: "used" };
  if (row.revoked_at) return { status: "invalid" };
  if (Number(row.active) !== 1 || String(row.auth_source || "local") !== "local") return { status: "invalid" };
  if (Number(row.is_live) !== 1) return { status: "expired" };
  return { status: "ok", row, secondsLeft: Math.max(0, Number(row.seconds_left ?? 0)) };
}

export type ResetMail = { to: string; subject: string; text: string; html: string };
export type ResetMailer = (mail: ResetMail) => Promise<{ delivered: boolean }>;

export type PasswordResetDeps = {
  db: Pool;
  encryptionKey?: string;
  /** True when SMTP or an email relay webhook is configured on this server. */
  isEmailConfigured: () => Promise<boolean>;
  sendMail: ResetMailer;
  isSsoOnly: () => Promise<boolean>;
  /** Organization / company name shown in emails. */
  organizationName: () => Promise<string>;
  baseUrl?: () => string | null;
};

function clientIp(req: Request): string | null {
  return req.ip ? String(req.ip) : null;
}

function esc(v: string): string {
  return v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

function shell(opts: { org: string; heading: string; bodyHtml: string; cta?: { label: string; url: string }; footer: string }): string {
  const cta = opts.cta
    ? `<tr><td style="padding:6px 36px 4px"><a href="${esc(opts.cta.url)}" style="display:inline-block;background:linear-gradient(135deg,#1a6fd4,#00dfff);color:#041019;font-weight:700;font-size:14px;text-decoration:none;padding:13px 26px;border-radius:999px">${esc(opts.cta.label)}</a></td></tr>
       <tr><td style="padding:14px 36px 0;font-size:12px;color:#7d8aa5;word-break:break-all">Button not working? Paste this link into your browser:<br><a href="${esc(opts.cta.url)}" style="color:#4cc9f0">${esc(opts.cta.url)}</a></td></tr>`
    : "";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#050b14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#050b14;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#0b1626;border:1px solid #1b2e4a;border-radius:20px;overflow:hidden;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#e8f1ff">
<tr><td style="height:4px;background:linear-gradient(90deg,#1a6fd4,#00dfff,#6ff0ff)"></td></tr>
<tr><td style="padding:30px 36px 6px;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#4cc9f0;font-weight:700">${esc(opts.org)} &middot; Secure access</td></tr>
<tr><td style="padding:6px 36px 4px;font-size:24px;font-weight:700;letter-spacing:-.02em;color:#ffffff">${esc(opts.heading)}</td></tr>
<tr><td style="padding:10px 36px 18px;font-size:14px;line-height:1.6;color:#b9c7e0">${opts.bodyHtml}</td></tr>
${cta}
<tr><td style="padding:26px 36px 30px;font-size:12px;line-height:1.55;color:#7d8aa5;border-top:1px solid #16263f;margin-top:20px">${opts.footer}</td></tr>
</table></td></tr></table></body></html>`;
}

export function renderResetEmail(opts: { org: string; name: string | null; url: string; minutes: number; byAdmin: boolean }): { subject: string; text: string; html: string } {
  const who = opts.name ? `Hi ${opts.name},` : "Hello,";
  const expiry = opts.minutes >= 120 ? `${Math.round(opts.minutes / 60)} hours` : `${opts.minutes} minutes`;
  const lead = opts.byAdmin
    ? "An administrator started a password reset for your account."
    : "We received a request to reset the password for your account.";
  return {
    subject: `Reset your ${opts.org} password`,
    text: `${who}\n\n${lead}\nChoose a new password here (valid for ${expiry}, single use):\n${opts.url}\n\nIf you did not expect this, ignore this email - your password stays the same.\n`,
    html: shell({
      org: opts.org,
      heading: "Reset your password",
      bodyHtml: `${esc(who)}<br><br>${esc(lead)} The link below is valid for <b style="color:#fff">${esc(expiry)}</b> and works once.`,
      cta: { label: "Choose a new password", url: opts.url },
      footer: "Didn&rsquo;t expect this? You can safely ignore this email &mdash; your password will not change unless the link is used. For your security, never forward this message.",
    }),
  };
}

export function renderPasswordChangedEmail(opts: { org: string; name: string | null; whenIso: string }): { subject: string; text: string; html: string } {
  const who = opts.name ? `Hi ${opts.name},` : "Hello,";
  return {
    subject: `Your ${opts.org} password was changed`,
    text: `${who}\n\nThe password for your account was just changed (${opts.whenIso}). You were signed out of all devices.\nIf this was not you, contact your administrator immediately.\n`,
    html: shell({
      org: opts.org,
      heading: "Your password was changed",
      bodyHtml: `${esc(who)}<br><br>The password for your account was just changed and you were signed out of all devices.<br><br><span style="color:#fbbf24">If this wasn&rsquo;t you, contact your administrator immediately.</span>`,
      footer: `Time of change: ${esc(opts.whenIso)}`,
    }),
  };
}

/**
 * Public recovery endpoints, mounted at `/api/auth/password-reset`.
 * `settled()` resolves once background work (token creation + email) for earlier requests has finished.
 */
export function createPasswordResetRouter(deps: PasswordResetDeps): { router: Router; settled: () => Promise<void> } {
  const { db } = deps;
  const router = Router();
  const pending = new Set<Promise<unknown>>();
  const track = (p: Promise<unknown>) => {
    const t = p.catch(() => undefined).finally(() => pending.delete(t));
    pending.add(t);
  };
  const baseUrl = deps.baseUrl ?? resolvePublicBaseUrl;

  const requestLimiter = rateLimit({ name: "onprem-pwreset-req", windowMs: 15 * 60_000, max: 10 });
  const requestEmailLimiter = rateLimit({
    name: "onprem-pwreset-email",
    windowMs: 60 * 60_000,
    max: 5,
    key: (req) => String(req.body?.email ?? "").trim().toLowerCase() || "none",
  });
  const tokenLimiter = rateLimit({ name: "onprem-pwreset-token", windowMs: 15 * 60_000, max: 40 });

  router.get("/options", async (_req, res) => {
    const [emailEnabled, ssoOnly] = await Promise.all([
      deps.isEmailConfigured().catch(() => false),
      deps.isSsoOnly().catch(() => false),
    ]);
    res.json({
      emailEnabled,
      /** When SMTP is not configured, Forgot password may return a one-time resetPath for local accounts. */
      directResetEnabled: !emailEnabled,
      ssoOnly,
      minLength: PASSWORD_MIN_LENGTH,
      maxLength: PASSWORD_MAX_LENGTH,
    });
  });

  const RequestSchema = z.object({ email: z.string().trim().min(1).max(190) });

  async function loadEligibleLocalUser(identifierRaw: string): Promise<RowDataPacket | null> {
    const identifier = loginLookupParams(identifierRaw);
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id, email, name, active, auth_source, is_local_admin, password_hash
       FROM onprem_users
       WHERE (:email <> '' AND email = :email)
          OR (:employeeId <> '' AND employee_id = :employeeId)
       LIMIT 1`,
      identifier,
    );
    const user = Array.isArray(rows) ? rows[0] : null;
    if (!user || Number(user.active) !== 1 || String(user.auth_source || "local") !== "local") return null;
    if ((await deps.isSsoOnly()) && Number(user.is_local_admin ?? 0) !== 1) return null;
    return user;
  }

  async function isThrottled(userId: number): Promise<boolean> {
    const [throttleRows] = await db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS hourly,
              COALESCE(SUM(created_at > DATE_SUB(CURRENT_TIMESTAMP, INTERVAL :coolSec SECOND)), 0) AS recent
       FROM onprem_password_resets
       WHERE user_id = :userId AND created_at > DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 HOUR)`,
      { userId, coolSec: RESEND_COOLDOWN_MS / 1000 },
    );
    const t = Array.isArray(throttleRows) ? throttleRows[0] : null;
    return Number(t?.recent ?? 0) > 0 || Number(t?.hourly ?? 0) >= MAX_REQUESTS_PER_HOUR;
  }

  router.post("/request", requestLimiter, requestEmailLimiter, async (req, res) => {
    const parsed = RequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Enter your Employee ID or work email." });
      return;
    }
    const email = parsed.data.email.trim();
    const ip = clientIp(req);
    const emailConfigured = await deps.isEmailConfigured().catch(() => false);

    // First-boot / no-SMTP path: issue a one-time link in the JSON response so the UI can
    // forward straight to /login/reset. Prefer configuring Email in Admin Console for production.
    if (!emailConfigured) {
      const user = await loadEligibleLocalUser(email);
      if (!user) {
        await writeOnPremAudit(db, {
          tenantId: 0, userId: null, actorEmail: email, action: "onprem.password_reset.requested_ineligible",
          entityType: "onprem_users", entityId: "-", ip,
        });
        res.status(202).json({
          ok: true,
          delivery: "none",
          message: "If an account with that email can be reset, you can continue from here. Otherwise ask an administrator.",
        });
        return;
      }
      const userId = Number(user.id);
      if (await isThrottled(userId)) {
        res.status(429).json({ error: "Too many reset attempts. Please wait a minute and try again." });
        return;
      }
      const { token } = await issueResetToken(db, { userId, channel: "direct", ttlMs: RESET_SELF_TTL_MS, ip });
      await writeOnPremAudit(db, {
        tenantId: 0, userId, actorEmail: email, action: "onprem.password_reset.issued_direct",
        entityType: "onprem_users", entityId: String(userId), ip,
      });
      res.status(202).json({
        ok: true,
        delivery: "direct",
        resetPath: resetPathFor(token),
        message: "Continue to choose a new password. This link expires in 30 minutes and works once.",
      });
      return;
    }

    // SMTP configured: same answer whether or not the account exists; mail work happens after reply.
    res.status(202).json({
      ok: true,
      delivery: "email",
      message: "If an account with that email can be reset, a secure link is on its way. It expires in 30 minutes.",
    });

    track(
      (async () => {
        const user = await loadEligibleLocalUser(email);
        if (!user) {
          await writeOnPremAudit(db, {
            tenantId: 0, userId: null, actorEmail: email, action: "onprem.password_reset.requested_ineligible",
            entityType: "onprem_users", entityId: "-", ip,
          });
          return;
        }
        const userId = Number(user.id);
        const base = baseUrl();
        if (!base) {
          await writeOnPremAudit(db, {
            tenantId: 0, userId, actorEmail: email, action: "onprem.password_reset.requested_no_public_url",
            entityType: "onprem_users", entityId: String(userId), ip,
            diff: { hint: "Set ONPREM_PUBLIC_URL so reset links can be emailed." },
          });
          return;
        }
        if (await isThrottled(userId)) return;

        const { token } = await issueResetToken(db, { userId, channel: "email", ttlMs: RESET_SELF_TTL_MS, ip });
        const org = (await deps.organizationName().catch(() => "")) || "Justxsystems ERP";
        const mail = renderResetEmail({
          org,
          name: user.name == null ? null : String(user.name),
          url: `${base}${resetPathFor(token)}`,
          minutes: RESET_SELF_TTL_MS / 60_000,
          byAdmin: false,
        });
        const sent = await deps.sendMail({ to: String(user.email), ...mail });
        await writeOnPremAudit(db, {
          tenantId: 0, userId, actorEmail: email, action: sent.delivered ? "onprem.password_reset.emailed" : "onprem.password_reset.email_failed",
          entityType: "onprem_users", entityId: String(userId), ip,
        });
      })(),
    );
  });

  const TokenSchema = z.object({ token: z.string().trim().min(20).max(200) });

  const describeFailure = (status: "invalid" | "expired" | "used") => ({
    valid: false,
    code: status === "expired" ? "RESET_LINK_EXPIRED" : status === "used" ? "RESET_LINK_USED" : "RESET_LINK_INVALID",
    error:
      status === "expired"
        ? "This reset link has expired. Request a new one."
        : status === "used"
          ? "This reset link was already used. Request a new one if you still need to reset your password."
          : "This reset link is not valid anymore. Request a new one.",
  });

  router.post("/validate", tokenLimiter, async (req, res) => {
    const parsed = TokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json(describeFailure("invalid"));
      return;
    }
    const found = await lookupReset(db, parsed.data.token);
    if (found.status !== "ok") {
      res.status(410).json(describeFailure(found.status));
      return;
    }
    const row = found.row;
    res.json({
      valid: true,
      email: maskEmail(String(row.email)),
      expiresAt: new Date(Date.now() + found.secondsLeft * 1000).toISOString(),
      mfaRequired: Number(row.mfa_enabled ?? 0) === 1 && Boolean(row.mfa_secret_enc),
    });
  });

  const ConfirmSchema = z.object({
    token: z.string().trim().min(20).max(200),
    password: z.string().max(256),
    mfaCode: z.string().trim().max(16).optional(),
  });

  router.post("/confirm", tokenLimiter, async (req, res) => {
    const parsed = ConfirmSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "A reset link and a new password are required." });
      return;
    }
    const { token, password, mfaCode } = parsed.data;
    const found = await lookupReset(db, token);
    if (found.status !== "ok") {
      res.status(410).json(describeFailure(found.status));
      return;
    }
    const row = found.row;
    const resetId = Number(row.id);
    const userId = Number(row.user_id);
    const email = String(row.email);

    const problem = validateNewPassword(password, { email });
    if (problem) {
      res.status(400).json({ code: "WEAK_PASSWORD", error: problem });
      return;
    }

    // An emailed link alone must not bypass the authenticator app.
    if (Number(row.mfa_enabled ?? 0) === 1 && row.mfa_secret_enc) {
      if (!mfaCode) {
        res.status(401).json({ code: "MFA_REQUIRED", mfaRequired: true, error: "Enter the 6-digit code from your authenticator app." });
        return;
      }
      const secret = decryptOnPremSecret(String(row.mfa_secret_enc), deps.encryptionKey);
      if (!verifyTotp(secret, mfaCode)) {
        const attempts = Number(row.failed_attempts ?? 0) + 1;
        await db.query(`UPDATE onprem_password_resets SET failed_attempts = failed_attempts + 1 WHERE id = :id`, { id: resetId });
        if (attempts >= MAX_FAILED_MFA_ATTEMPTS) {
          await db.query(`UPDATE onprem_password_resets SET revoked_at = CURRENT_TIMESTAMP WHERE id = :id`, { id: resetId });
          await writeOnPremAudit(db, {
            tenantId: 0, userId, actorEmail: email, action: "onprem.password_reset.locked_mfa",
            entityType: "onprem_users", entityId: String(userId), ip: clientIp(req),
          });
          res.status(410).json({ ...describeFailure("invalid"), error: "Too many wrong codes. This link was cancelled, request a new one." });
          return;
        }
        res.status(401).json({ code: "MFA_INVALID", mfaRequired: true, error: "That authenticator code is not correct." });
        return;
      }
    }

    // Single use, race-safe: only one concurrent request can flip used_at.
    const [consumed] = await db.query<ResultSetHeader>(
      `UPDATE onprem_password_resets SET used_at = CURRENT_TIMESTAMP
       WHERE id = :id AND used_at IS NULL AND revoked_at IS NULL`,
      { id: resetId },
    );
    if (Number((consumed as ResultSetHeader).affectedRows ?? 0) !== 1) {
      res.status(410).json(describeFailure("used"));
      return;
    }

    const passwordHash = await hashLocalPassword(password);
    await db.query(`UPDATE onprem_users SET password_hash = :h WHERE id = :id`, { h: passwordHash, id: userId });
    await db.query(`UPDATE onprem_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = :id AND revoked_at IS NULL`, { id: userId });
    await db.query(
      `UPDATE onprem_password_resets SET revoked_at = CURRENT_TIMESTAMP
       WHERE user_id = :id AND used_at IS NULL AND revoked_at IS NULL`,
      { id: userId },
    );
    await writeOnPremAudit(db, {
      tenantId: 0, userId, actorEmail: email, action: "onprem.password_reset.completed",
      entityType: "onprem_users", entityId: String(userId), ip: clientIp(req),
      diff: { channel: String(row.channel), sessionsRevoked: true },
    });

    // Best-effort "your password was changed" notice; never blocks or fails the reset.
    track(
      (async () => {
        if (!(await deps.isEmailConfigured())) return;
        const org = await deps.organizationName().catch(() => "") || "Justxsystems ERP";
        await deps.sendMail({
          to: email,
          ...renderPasswordChangedEmail({ org, name: row.name == null ? null : String(row.name), whenIso: new Date().toISOString() }),
        });
      })(),
    );

    res.json({ ok: true, message: "Password updated. Sign in with your new password." });
  });

  return { router, settled: async () => { while (pending.size) await Promise.all([...pending]); } };
}

/**
 * `POST /api/onprem/admin/users/:id/password-reset` - Owner/Admin issues a link for a local user.
 * Admins may only reset staff/viewer accounts; owners and break-glass admins may reset anyone local.
 */
export function createAdminPasswordResetHandler(deps: PasswordResetDeps): RequestHandler {
  const baseUrl = deps.baseUrl ?? resolvePublicBaseUrl;
  return async (req, res) => {
    const actor = req.onpremSession;
    if (!actor) {
      res.status(401).json({ error: "Sign in required" });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid user id" });
      return;
    }
    const [rows] = await deps.db.query<RowDataPacket[]>(
      `SELECT id, email, name, role, active, auth_source, is_local_admin FROM onprem_users WHERE id = :id LIMIT 1`,
      { id },
    );
    const target = Array.isArray(rows) ? rows[0] : null;
    if (!target) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    if (String(target.auth_source || "local") !== "local") {
      res.status(400).json({ code: "SSO_MANAGED", error: "This account signs in through your organization's SSO. Its password is managed there." });
      return;
    }
    if (Number(target.active) !== 1) {
      res.status(400).json({ error: "Enable this user before sending a password reset." });
      return;
    }
    if (!actorMayManageCredentials(actor, { id, role: target.role, isLocalAdmin: target.is_local_admin })) {
      res.status(403).json({ code: "OWNER_REQUIRED", error: "Only an Owner can reset an Admin, Owner or break-glass account." });
      return;
    }

    const { token, expiresAt } = await issueResetToken(deps.db, {
      userId: id,
      channel: "admin",
      ttlMs: RESET_ADMIN_TTL_MS,
      ip: clientIp(req),
      createdByUserId: actor.userId,
    });
    const resetPath = resetPathFor(token);
    const base = baseUrl();
    let emailed = false;
    let emailSkippedReason: string | null = null;
    if (req.body?.sendEmail === true) {
      if (!(await deps.isEmailConfigured())) emailSkippedReason = "Email is not configured on this server (Settings > Email).";
      else if (!base) emailSkippedReason = "ONPREM_PUBLIC_URL is not set, so a clickable link cannot be emailed. Share the link instead.";
      else {
        const org = await deps.organizationName().catch(() => "") || "Justxsystems ERP";
        const mail = renderResetEmail({
          org,
          name: target.name == null ? null : String(target.name),
          url: `${base}${resetPath}`,
          minutes: RESET_ADMIN_TTL_MS / 60_000,
          byAdmin: true,
        });
        const sent = await deps.sendMail({ to: String(target.email), ...mail }).catch(() => ({ delivered: false }));
        emailed = sent.delivered;
        if (!emailed) emailSkippedReason = "The email could not be delivered. Share the link instead.";
      }
    }
    await writeOnPremAudit(deps.db, {
      tenantId: actor.activeTenantId,
      userId: actor.userId,
      actorEmail: actor.email,
      action: "onprem.password_reset.issued_by_admin",
      entityType: "onprem_users",
      entityId: String(id),
      ip: clientIp(req),
      diff: { target: String(target.email), emailed },
    });
    res.status(201).json({
      ok: true,
      email: String(target.email),
      resetPath,
      resetUrl: base ? `${base}${resetPath}` : null,
      expiresAt: expiresAt.toISOString(),
      emailed,
      emailSkippedReason,
    });
  };
}
