import { Router } from "express";
import type { PoolConnection } from "mysql2/promise";
import { pool } from "../db.js";
import { logAudit } from "../lib/audit.js";
import { userHasBranchAccess } from "../lib/auth/branch-access.js";
import {
  findProfileByGstin,
  isValidGstin,
  normalizeGstin,
  panFromGstin,
  publicGstinProfile,
  type GstinProfileRow,
} from "../lib/gstin.js";
import {
  buildGoogleAuthUrl,
  getGoogleOAuthConfig,
  loginOrRegisterWithGoogle,
} from "../lib/auth/google-oauth.js";
import { requestPhoneOtp, verifyPhoneOtp } from "../lib/auth/phone-otp.js";
import {
  createSession,
  destroyOtherSessionsForUser,
  destroySession,
  hashPassword,
  loadSessionUser,
  setSessionCookie,
  clearSessionCookie,
  getTokenFromCookie,
  verifyPassword,
} from "../lib/auth/session.js";
import { validatePasswordChangeInput } from "../lib/auth/change-password.js";
import {
  requireBusinessNameForNewGstin,
  requireHomeToolsForNewBusiness,
  validateRegisterPayload,
} from "../lib/auth/register-input.js";
import {
  employeeIdTaken,
  loginIdentifierParams,
  SAAS_LOGIN_LOOKUP_SQL,
} from "../lib/auth/employee-id.js";
import { requireAuth } from "../middleware/require-auth.js";
import {
  applyRegistrationPlaceholders,
  getRegistrationCopy,
} from "../lib/config/registration-copy.js";
import { publishNotificationAsync } from "../lib/notification-publish.js";
import { getRequestContext } from "../lib/request-context.js";
import { ensureHomeToolIdsColumn, normalizeHomeToolIdsInput } from "../lib/home-tools.js";
import { saveImageUpload } from "../lib/storage.js";
import { webAppUrl } from "../lib/web-public-url.js";
import crypto from "node:crypto";

const router = Router();

function blank(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return s ? s : null;
}

function isDupEntry(err: unknown): boolean {
  const e = err as { code?: string; errno?: number };
  return e.code === "ER_DUP_ENTRY" || e.errno === 1062;
}

async function attachUserToGstinProfile(
  conn: PoolConnection,
  userId: number,
  profile: GstinProfileRow,
): Promise<void> {
  await conn.query(
    `INSERT INTO org_members (organization_id, user_id, role)
     VALUES (:orgId, :userId, 'staff')`,
    { orgId: profile.organizationId, userId },
  );
  await conn.query(
    `INSERT IGNORE INTO branch_access (user_id, business_profile_id) VALUES (:userId, :profileId)`,
    { userId, profileId: profile.id },
  );
}

router.get("/gstin", async (req, res) => {
  const gstin = normalizeGstin(req.query.gstin);
  if (!isValidGstin(gstin)) {
    res.status(400).json({ error: "Enter a valid 15-character GSTIN" });
    return;
  }
  const profile = await findProfileByGstin(gstin);
  if (!profile) {
    res.json({ exists: false, gstin });
    return;
  }
  res.json({ exists: true, gstin, profile: publicGstinProfile(profile) });
});

router.post("/register", async (req, res) => {
  const parsed = validateRegisterPayload(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const { accountType, email, password, name, phone, gstin, employeeId } = parsed.data;

  const [existingUsers] = await pool.query(`SELECT id FROM users WHERE email = :email`, { email });
  if (Array.isArray(existingUsers) && existingUsers[0]) {
    res.status(409).json({ error: accountType === "business" ? "Work email already registered" : "Email already registered" });
    return;
  }
  if (employeeId && (await employeeIdTaken(employeeId))) {
    res.status(409).json({ error: "Employee ID already registered" });
    return;
  }

  const passwordHash = await hashPassword(password);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Individual: basic user details only — lightweight personal workspace (no GSTIN).
    if (accountType === "individual") {
      const displayName = name;
      const [orgResult] = await conn.query(
        `INSERT INTO organizations (name, owner_user_id) VALUES (:name, NULL)`,
        { name: displayName },
      );
      const orgId = Number((orgResult as { insertId: number }).insertId);

      // Match Google OAuth: omit home_tool_ids so NULL = show all tools (no schema race).
      const [profileResult] = await conn.query(
        `INSERT INTO business_profiles
          (organization_id, business_name, phone, email, is_default)
         VALUES
          (:orgId, :name, :phone, :email, 1)`,
        { orgId, name: displayName, phone, email },
      );
      const profileId = Number((profileResult as { insertId: number }).insertId);

      const [userResult] = await conn.query(
        `INSERT INTO users (email, employee_id, password_hash, name, phone, status)
         VALUES (:email, :employeeId, :hash, :name, :phone, 'active')`,
        { email, employeeId: null, hash: passwordHash, name: displayName, phone },
      );
      const userId = Number((userResult as { insertId: number }).insertId);

      await conn.query(
        `INSERT IGNORE INTO user_verifications (user_id, kyc_status) VALUES (:userId, 'unverified')`,
        { userId },
      );
      await conn.query(`UPDATE organizations SET owner_user_id = :userId WHERE id = :orgId`, {
        userId,
        orgId,
      });
      await conn.query(
        `INSERT INTO org_members (organization_id, user_id, role) VALUES (:orgId, :userId, 'owner')`,
        { orgId, userId },
      );
      await conn.query(
        `INSERT IGNORE INTO branch_access (user_id, business_profile_id) VALUES (:userId, :profileId)`,
        { userId, profileId },
      );
      await conn.query(
        `INSERT INTO org_subscriptions (organization_id, plan_id, status) VALUES (:orgId, 'free', 'active')`,
        { orgId },
      );
      await conn.query(
        `INSERT INTO subscriptions (business_profile_id, plan_id, status) VALUES (:profileId, 'free', 'active')`,
        { profileId },
      );

      await conn.commit();

      const { ensureUserPlatformAdminFlag, isPlatformAdminEmail } = await import(
        "../lib/platform-admin.js"
      );
      if (isPlatformAdminEmail(email)) {
        await ensureUserPlatformAdminFlag(userId, email);
      }

      await logAudit(
        "auth.register.individual",
        "user",
        String(userId),
        { email, accountType: "individual", status: "active" },
        req.ip,
      );

      const token = await createSession(userId, orgId, profileId);
      setSessionCookie(res, token);
      const user = await loadSessionUser(userId, orgId, profileId);
      if (!user) {
        res.status(500).json({ error: "Registration succeeded but session could not be created" });
        return;
      }
      res.status(201).json({
        pending: false,
        joinedExisting: false,
        email,
        user,
      });
      return;
    }

    let joinedExisting = false;
    let newBusinessHomeToolIds: string[] = [];
    let orgId: number;
    let profileId: number;
    let userId = 0;
    let existing = await findProfileByGstin(gstin, conn);

    if (existing) {
      const [userResult] = await conn.query(
        `INSERT INTO users (email, employee_id, password_hash, name, phone, status)
         VALUES (:email, :employeeId, :hash, :name, :phone, 'pending')`,
        { email, employeeId, hash: passwordHash, name: name || null, phone },
      );
      userId = Number((userResult as { insertId: number }).insertId);
      await conn.query(
        `INSERT IGNORE INTO user_verifications (user_id, kyc_status) VALUES (:userId, 'unverified')`,
        { userId },
      );
      await attachUserToGstinProfile(conn, userId, existing);
      orgId = existing.organizationId;
      profileId = existing.id;
      joinedExisting = true;
    } else {
      const homeToolIds = normalizeHomeToolIdsInput(req.body?.homeToolIds) ?? [];
      const homeToolsError = requireHomeToolsForNewBusiness(homeToolIds);
      if (homeToolsError) {
        await conn.rollback();
        res.status(400).json({ error: homeToolsError });
        return;
      }
      newBusinessHomeToolIds = homeToolIds;
      const businessNameRaw = req.body?.businessName ?? req.body?.organizationName;
      const businessNameError = requireBusinessNameForNewGstin(businessNameRaw);
      if (businessNameError) {
        await conn.rollback();
        res.status(400).json({ error: businessNameError });
        return;
      }
      const businessName = String(businessNameRaw).trim();

      await ensureHomeToolIdsColumn();
      const pan = blank(req.body?.pan)?.toUpperCase() || panFromGstin(gstin);
      const logoUrl = await saveImageUpload(blank(req.body?.logo), "logos");

      const [orgResult] = await conn.query(
        `INSERT INTO organizations (name, owner_user_id) VALUES (:name, NULL)`,
        { name: businessName },
      );
      orgId = Number((orgResult as { insertId: number }).insertId);

      try {
        const [profileResult] = await conn.query(
          `INSERT INTO business_profiles
            (organization_id, business_name, gstin, pan, address_line1, address_line2,
             state, state_code, phone, email, logo_data_url, home_tool_ids, is_default)
           VALUES
            (:orgId, :name, :gstin, :pan, :a1, :a2, :state, :stateCode, :bizPhone, :bizEmail, :logo, :homeTools, 1)`,
          {
            orgId,
            name: businessName,
            gstin,
            pan,
            a1: blank(req.body?.addressLine1),
            a2: blank(req.body?.addressLine2),
            state: blank(req.body?.state),
            stateCode: blank(req.body?.stateCode),
            bizPhone: blank(req.body?.businessPhone) ?? phone,
            bizEmail: blank(req.body?.businessEmail) ?? email,
            logo: logoUrl,
            homeTools: JSON.stringify(homeToolIds),
          },
        );
        profileId = Number((profileResult as { insertId: number }).insertId);
      } catch (err) {
        if (!isDupEntry(err)) throw err;
        await conn.query(`DELETE FROM organizations WHERE id = :orgId`, { orgId });
        existing = await findProfileByGstin(gstin, conn);
        if (!existing) throw err;
        const [userResult] = await conn.query(
          `INSERT INTO users (email, employee_id, password_hash, name, phone, status)
           VALUES (:email, :employeeId, :hash, :name, :phone, 'pending')`,
          { email, employeeId, hash: passwordHash, name: name || null, phone },
        );
        userId = Number((userResult as { insertId: number }).insertId);
        await conn.query(
          `INSERT IGNORE INTO user_verifications (user_id, kyc_status) VALUES (:userId, 'unverified')`,
          { userId },
        );
        await attachUserToGstinProfile(conn, userId, existing);
        orgId = existing.organizationId;
        profileId = existing.id;
        joinedExisting = true;
      }

      if (!joinedExisting) {
        const [userResult] = await conn.query(
          `INSERT INTO users (email, employee_id, password_hash, name, phone, status)
           VALUES (:email, :employeeId, :hash, :name, :phone, 'active')`,
          { email, employeeId, hash: passwordHash, name: name || null, phone },
        );
        userId = Number((userResult as { insertId: number }).insertId);
        await conn.query(
          `INSERT IGNORE INTO user_verifications (user_id, kyc_status) VALUES (:userId, 'unverified')`,
          { userId },
        );
        await conn.query(`UPDATE organizations SET owner_user_id = :userId WHERE id = :orgId`, {
          userId,
          orgId,
        });
        await conn.query(
          `INSERT INTO org_members (organization_id, user_id, role) VALUES (:orgId, :userId, 'owner')`,
          { orgId, userId },
        );
        await conn.query(
          `INSERT IGNORE INTO branch_access (user_id, business_profile_id) VALUES (:userId, :profileId)`,
          { userId, profileId },
        );
        await conn.query(
          `INSERT INTO org_subscriptions (organization_id, plan_id, status) VALUES (:orgId, 'free', 'active')`,
          { orgId },
        );
        await conn.query(
          `INSERT INTO subscriptions (business_profile_id, plan_id, status) VALUES (:profileId, 'free', 'active')`,
          { profileId },
        );
        // Soft review queue for Justxsystems — does not block Owner login or session.
        await conn.query(
          `INSERT IGNORE INTO business_profile_meta (business_profile_id, approval_status, requested_by)
           VALUES (:profileId, 'pending', :userId)`,
          { profileId, userId },
        );
      }
    }

    await conn.commit();

    // Free tools picked at sign-up take their free licence now (interest recorded; no payment involved).
    if (!joinedExisting && newBusinessHomeToolIds.length > 0) {
      try {
        const { grantFreeToolLicenses } = await import("../lib/tool-licenses.js");
        await grantFreeToolLicenses(profileId, newBusinessHomeToolIds);
      } catch (err) {
        console.warn("[auth] register: could not grant free tool licences:", err);
      }
    }

    const { ensureUserPlatformAdminFlag, isPlatformAdminEmail } = await import(
      "../lib/platform-admin.js"
    );
    if (isPlatformAdminEmail(email)) {
      await ensureUserPlatformAdminFlag(userId, email);
    }

    if (joinedExisting) {
      await logAudit(
        "auth.register.join",
        "user",
        String(userId),
        { email, gstin, joinedExisting: true, status: "pending" },
        req.ip,
      );
      publishNotificationAsync({
        eventType: "team.member_pending",
        title: "New user awaiting approval",
        body: `${email} requested to join GSTIN ${gstin}. Approve as Staff or Viewer in Business Profile → Team.`,
        organizationId: orgId,
        businessProfileId: profileId,
        href: "/profile?tab=team",
        entityType: "user",
        entityId: String(userId),
        targetRoles: ["owner", "admin"],
        targetUserId: null,
        dedupeKey: `auth-reg:${userId}`,
        severity: "attention",
        expiresInHours: 336,
      });
      const copy = await getRegistrationCopy();
      res.status(201).json({
        pending: true,
        joinedExisting: true,
        email,
        title: copy.pendingJoinTitle,
        message: copy.pendingJoinMessage,
        detail: applyRegistrationPlaceholders(copy.pendingJoinDetail, email),
      });
      return;
    }

    // New business Owner: active immediately with session; Justxsystems soft-reviews the Business Profile.
    await logAudit(
      "auth.register",
      "user",
      String(userId),
      { email, gstin, joinedExisting: false, status: "active", profileReview: "pending" },
      req.ip,
    );
    publishNotificationAsync({
      eventType: "admin.business_update",
      title: "New business registered — review recommended",
      body: `${email} registered GSTIN ${gstin} as Owner and can use JBT now. Review or reject the Business Profile if needed.`,
      organizationId: orgId,
      businessProfileId: profileId,
      href: `/admin/approvals?kind=profile`,
      entityType: "business_profile",
      entityId: String(profileId),
      targetRoles: ["admin"],
      dedupeKey: `auth-reg:${userId}`,
      severity: "attention",
      expiresInHours: 336,
    });

    const token = await createSession(userId, orgId, profileId);
    setSessionCookie(res, token);
    const user = await loadSessionUser(userId, orgId, profileId);
    if (!user) {
      res.status(500).json({ error: "Registration succeeded but session could not be created" });
      return;
    }
    res.status(201).json({
      pending: false,
      joinedExisting: false,
      email,
      user,
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});

router.post("/login", async (req, res) => {
  const identifier = loginIdentifierParams(req.body?.email ?? req.body?.login ?? req.body?.identifier);
  const password = String(req.body?.password ?? "").trim();

  if (!identifier.email && !identifier.employeeId) {
    res.status(401).json({ error: "Invalid Employee ID, work email, or password" });
    return;
  }

  const [rows] = await pool.query(SAAS_LOGIN_LOOKUP_SQL, identifier);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    res.status(401).json({ error: "Invalid Employee ID, work email, or password" });
    return;
  }

  const r = row as {
    id: number;
    email: string;
    employee_id: string | null;
    password_hash: string | null;
    status: string;
    organization_id: number;
    role: string;
  };
  const email = String(r.email);

  if (r.status !== "active" || !r.password_hash) {
    const reason =
      r.status === "pending"
        ? "Your account is awaiting approval"
        : r.status === "suspended"
          ? "Your account is suspended"
          : r.status === "rejected"
            ? "Your account request was declined"
            : "Invalid Employee ID, work email, or password";
    res.status(401).json({ error: reason });
    return;
  }

  const ok = await verifyPassword(password, r.password_hash);
  if (!ok) {
    res.status(401).json({ error: "Invalid Employee ID, work email, or password" });
    return;
  }

  const { ensureUserPlatformAdminFlag, isPlatformAdminEmail } = await import(
    "../lib/platform-admin.js"
  );
  if (isPlatformAdminEmail(email)) {
    await ensureUserPlatformAdminFlag(r.id, email);
  }

  const { isMfaEnabled } = await import("../lib/auth/mfa.js");
  const { signMfaChallenge } = await import("../lib/auth/totp.js");
  if (await isMfaEnabled(r.id)) {
    res.json({
      mfaRequired: true,
      mfaToken: signMfaChallenge(r.id),
    });
    return;
  }

  const [profileRows] = await pool.query(
    `SELECT id FROM business_profiles WHERE organization_id = :orgId ORDER BY is_default DESC, id LIMIT 1`,
    { orgId: r.organization_id },
  );
  const profile = Array.isArray(profileRows) ? profileRows[0] : null;
  const profileId = profile ? Number((profile as { id: number }).id) : 1;

  const token = await createSession(r.id, r.organization_id, profileId);
  setSessionCookie(res, token);
  const user = await loadSessionUser(r.id, r.organization_id, profileId);
  if (!user) {
    res.status(500).json({ error: "Login succeeded but user profile could not be loaded" });
    return;
  }
  await logAudit("auth.login", "user", String(r.id), undefined, req.ip);
  res.json({ user });
});

router.post("/mfa/verify", async (req, res) => {
  const mfaToken = String(req.body?.mfaToken ?? "");
  const code = String(req.body?.code ?? "");
  const { verifyMfaChallenge } = await import("../lib/auth/totp.js");
  const { verifyUserTotp } = await import("../lib/auth/mfa.js");
  const userId = verifyMfaChallenge(mfaToken);
  if (!userId) {
    res.status(401).json({ error: "MFA challenge expired — sign in again" });
    return;
  }
  if (!(await verifyUserTotp(userId, code))) {
    res.status(401).json({ error: "Invalid authenticator code" });
    return;
  }
  const [rows] = await pool.query(
    `SELECT m.organization_id FROM org_members m WHERE m.user_id = :userId ORDER BY m.id LIMIT 1`,
    { userId },
  );
  const row = Array.isArray(rows) ? (rows[0] as { organization_id: number } | undefined) : undefined;
  if (!row) {
    res.status(401).json({ error: "No organization membership" });
    return;
  }
  const [profileRows] = await pool.query(
    `SELECT id FROM business_profiles WHERE organization_id = :orgId ORDER BY is_default DESC, id LIMIT 1`,
    { orgId: row.organization_id },
  );
  const profile = Array.isArray(profileRows) ? profileRows[0] : null;
  const profileId = profile ? Number((profile as { id: number }).id) : 1;
  const token = await createSession(userId, row.organization_id, profileId);
  setSessionCookie(res, token);
  const user = await loadSessionUser(userId, row.organization_id, profileId);
  if (!user) {
    res.status(500).json({ error: "MFA ok but user profile could not be loaded" });
    return;
  }
  await logAudit("auth.mfa", "user", String(userId), undefined, req.ip);
  res.json({ user });
});

router.get("/methods", async (_req, res) => {
  const { resolveSmsOtp, resolveGoogleOAuthConfig } = await import("../lib/integrations/resolvers.js");
  const [sms, googleCfg] = await Promise.all([resolveSmsOtp(), resolveGoogleOAuthConfig()]);
  const phoneOtp = Boolean(sms.phoneOtpEnabled);
  res.json({
    password: true,
    phoneOtp,
    google: Boolean(googleCfg),
    mfa: process.env.ENABLE_MFA !== "false",
  });
});

router.get("/mfa/status", requireAuth, async (_req, res) => {
  const ctx = getRequestContext();
  if (!ctx?.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const { isMfaEnabled } = await import("../lib/auth/mfa.js");
  res.json({ enabled: await isMfaEnabled(ctx.userId) });
});

router.post("/mfa/setup", requireAuth, async (req, res) => {
  const ctx = getRequestContext();
  if (!ctx?.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const user = await loadSessionUser(ctx.userId, ctx.organizationId, ctx.businessProfileId);
  const { beginMfaSetup } = await import("../lib/auth/mfa.js");
  const setup = await beginMfaSetup(ctx.userId, user?.email ?? `user-${ctx.userId}`);
  res.json(setup);
});

router.post("/mfa/confirm", requireAuth, async (req, res) => {
  const ctx = getRequestContext();
  if (!ctx?.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const code = String(req.body?.code ?? "");
  const { confirmMfaSetup } = await import("../lib/auth/mfa.js");
  const ok = await confirmMfaSetup(ctx.userId, code);
  if (!ok) {
    res.status(400).json({ error: "Invalid authenticator code" });
    return;
  }
  await logAudit("auth.mfa_enable", "user", String(ctx.userId), undefined, req.ip);
  res.json({ enabled: true });
});

router.post("/mfa/disable", requireAuth, async (req, res) => {
  const ctx = getRequestContext();
  if (!ctx?.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const code = String(req.body?.code ?? "");
  const { disableMfa } = await import("../lib/auth/mfa.js");
  const ok = await disableMfa(ctx.userId, code);
  if (!ok) {
    res.status(400).json({ error: "Invalid authenticator code" });
    return;
  }
  await logAudit("auth.mfa_disable", "user", String(ctx.userId), undefined, req.ip);
  res.json({ enabled: false });
});

/**
 * Self-service password change for any signed-in user.
 * Verifies the current password, optionally MFA, then revokes other sessions.
 */
router.post("/password/change", requireAuth, async (req, res) => {
  const ctx = getRequestContext();
  if (!ctx?.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const parsed = validatePasswordChangeInput(req.body ?? {});
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const [rows] = await pool.query(`SELECT password_hash FROM users WHERE id = :id LIMIT 1`, {
    id: ctx.userId,
  });
  const row = Array.isArray(rows) ? (rows[0] as { password_hash: string | null } | undefined) : null;
  if (!row?.password_hash) {
    res.status(400).json({
      error: "This account has no password to change. Sign in with email & password once, or ask an admin to set one.",
    });
    return;
  }

  const currentOk = await verifyPassword(parsed.currentPassword, row.password_hash);
  if (!currentOk) {
    res.status(401).json({ error: "Current password is incorrect" });
    return;
  }

  const { isMfaEnabled, verifyUserTotp } = await import("../lib/auth/mfa.js");
  if (await isMfaEnabled(ctx.userId)) {
    const code = String(req.body?.mfaCode ?? "").trim();
    if (!code) {
      res.status(400).json({ error: "Authenticator code required", code: "MFA_REQUIRED" });
      return;
    }
    const mfaOk = await verifyUserTotp(ctx.userId, code);
    if (!mfaOk) {
      res.status(401).json({ error: "Invalid authenticator code" });
      return;
    }
  }

  const nextHash = await hashPassword(parsed.newPassword);
  await pool.query(`UPDATE users SET password_hash = :hash WHERE id = :id`, {
    hash: nextHash,
    id: ctx.userId,
  });

  const keepToken = getTokenFromCookie(req.headers.cookie);
  const revoked = await destroyOtherSessionsForUser(ctx.userId, keepToken);

  await logAudit(
    "auth.password_change",
    "user",
    String(ctx.userId),
    { revokedSessions: revoked },
    req.ip,
  );

  res.json({
    ok: true,
    revokedSessions: revoked,
    message: "Password updated. Other signed-in devices were signed out.",
  });
});

router.post("/logout", requireAuth, async (req, res) => {
  const token = getTokenFromCookie(req.headers.cookie);
  if (token) await destroySession(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get("/me", async (req, res) => {
  const ctx = getRequestContext();
  if (!ctx?.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const user = await loadSessionUser(
    ctx.userId,
    ctx.organizationId,
    ctx.businessProfileId,
    ctx.actAsRole ?? null,
  );
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  res.json({ user });
});

router.post("/switch-branch", requireAuth, async (req, res) => {
  const ctx = getRequestContext()!;
  const profileId = Number(req.body?.businessProfileId);
  if (!profileId) {
    res.status(400).json({ error: "businessProfileId required" });
    return;
  }

  const [rows] = await pool.query(
    ctx.isPlatformAdmin
      ? `SELECT id, organization_id FROM business_profiles WHERE id = :id`
      : `SELECT id FROM business_profiles WHERE id = :id AND organization_id = :orgId`,
    { id: profileId, orgId: ctx.organizationId },
  );
  const profileRow = Array.isArray(rows) ? (rows[0] as { id: number; organization_id?: number }) : null;
  if (!profileRow) {
    res.status(404).json({ error: "Branch not found" });
    return;
  }

  const allowed = await userHasBranchAccess(ctx.userId!, profileId, ctx.role);
  if (!allowed) {
    res.status(403).json({ error: "No access to this branch" });
    return;
  }

  const nextOrgId = ctx.isPlatformAdmin && profileRow.organization_id
    ? Number(profileRow.organization_id)
    : ctx.organizationId;

  const {
    parseActAsRole,
    ensureActAsRoleSchema,
    isActAsRoleColumnAvailable,
  } = await import("../lib/auth/session.js");

  // Live org users: never touch act_as_role (BAU branch switch must stay identical).
  let nextActAs: import("../lib/request-context.js").OrgRole | null = null;
  const bodyHasActAs = Object.prototype.hasOwnProperty.call(req.body ?? {}, "actAsRole");
  if (ctx.isPlatformAdmin) {
    try {
      await ensureActAsRoleSchema();
    } catch {
      /* retried below */
    }
    nextActAs = bodyHasActAs
      ? parseActAsRole(req.body?.actAsRole)
      : (ctx.actAsRole ?? null);

    // Setting or clearing act-as requires the column — never pretend it stuck in-memory only.
    if (bodyHasActAs && !isActAsRoleColumnAvailable()) {
      res.status(503).json({
        error:
          "Platform act-as is unavailable (sessions.act_as_role missing). Restart the API after DB is reachable, then retry /enter.",
        code: "ACT_AS_UNAVAILABLE",
      });
      return;
    }

    // Act-as (or keeping act-as while switching profile) only against live profiles.
    if (nextActAs) {
      const [metaRows] = await pool.query(
        `SELECT COALESCE(m.approval_status, 'approved') AS approval_status, m.archived_at
         FROM business_profiles p
         LEFT JOIN business_profile_meta m ON m.business_profile_id = p.id
         WHERE p.id = :id
         LIMIT 1`,
        { id: profileId },
      );
      const meta = Array.isArray(metaRows)
        ? (metaRows[0] as { approval_status?: string; archived_at?: string | Date | null } | undefined)
        : undefined;
      const status = String(meta?.approval_status ?? "approved").toLowerCase();
      if (meta?.archived_at || status !== "approved") {
        res.status(403).json({
          error: "Act-as requires an approved, non-archived Business Profile",
          code: "PROFILE_NOT_LIVE",
        });
        return;
      }
    }
  }

  if (ctx.sessionId) {
    if (ctx.isPlatformAdmin && isActAsRoleColumnAvailable()) {
      await pool.query(
        `UPDATE sessions
         SET business_profile_id = :profileId,
             organization_id = :orgId,
             act_as_role = :actAsRole
         WHERE id = :sessionId`,
        {
          profileId,
          orgId: nextOrgId,
          actAsRole: nextActAs,
          sessionId: ctx.sessionId,
        },
      );
    } else {
      await pool.query(
        `UPDATE sessions
         SET business_profile_id = :profileId, organization_id = :orgId
         WHERE id = :sessionId`,
        { profileId, orgId: nextOrgId, sessionId: ctx.sessionId },
      );
    }
  }

  if (ctx.isPlatformAdmin) {
    await logAudit(
      "auth.act_as",
      "session",
      String(ctx.sessionId ?? ctx.userId),
      { businessProfileId: profileId, organizationId: nextOrgId, actAsRole: nextActAs },
      req.ip,
    );
  }

  const token = getTokenFromCookie(req.headers.cookie);
  if (token) {
    const user = await loadSessionUser(
      ctx.userId!,
      nextOrgId,
      profileId,
      ctx.isPlatformAdmin ? nextActAs : null,
    );
    res.json({ user });
    return;
  }
  res.status(400).json({ error: "No active session" });
});

router.get("/google", async (_req, res) => {
  const state = crypto.randomBytes(16).toString("hex");
  const url = await buildGoogleAuthUrl(state);
  if (!url) {
    res.status(503).json({ error: "Google OAuth is not configured" });
    return;
  }
  res.cookie("jbt_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 600000,
    secure: process.env.NODE_ENV === "production",
  });
  res.redirect(url);
});

router.get("/google/callback", async (req, res) => {
  const cfg = await getGoogleOAuthConfig();
  if (!cfg) {
    res.redirect(`${webAppUrl("/login")}?error=oauth_not_configured`);
    return;
  }

  const stateCookie = req.cookies?.jbt_oauth_state;
  const state = String(req.query.state ?? "");
  if (!stateCookie || stateCookie !== state) {
    res.redirect(`${webAppUrl("/login")}?error=invalid_state`);
    return;
  }

  const code = String(req.query.code ?? "");
  if (!code) {
    res.redirect(`${webAppUrl("/login")}?error=missing_code`);
    return;
  }

  const result = await loginOrRegisterWithGoogle(code, res);
  if (!result.ok) {
    res.redirect(`${webAppUrl("/login")}?error=${encodeURIComponent(result.error)}`);
    return;
  }

  await logAudit("auth.google", "user", String(result.userId), undefined, req.ip);
  res.clearCookie("jbt_oauth_state");

  let land = "/";
  try {
    const { userIsPlatformAdmin } = await import("../lib/platform-admin.js");
    const [userRows] = await pool.query(
      `SELECT email, COALESCE(is_platform_admin, 0) AS is_platform_admin
       FROM users WHERE id = :id LIMIT 1`,
      { id: result.userId },
    );
    const u = Array.isArray(userRows)
      ? (userRows[0] as { email: string; is_platform_admin: number } | undefined)
      : undefined;
    if (u && userIsPlatformAdmin(u.email, u.is_platform_admin)) {
      land = "/admin";
    }
  } catch {
    /* default home */
  }
  res.redirect(webAppUrl(land));
});

router.post("/otp/request", async (req, res) => {
  const phone = String(req.body?.phone ?? "");
  const result = await requestPhoneOtp(phone);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ ok: true, message: "OTP sent" });
});

router.post("/otp/verify", async (req, res) => {
  const phone = String(req.body?.phone ?? "");
  const code = String(req.body?.code ?? "");
  const result = await verifyPhoneOtp(phone, code, res);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  await logAudit("auth.otp", "user", String(result.userId), undefined, req.ip);
  const user = await loadSessionUser(
    result.userId,
    result.organizationId,
    result.businessProfileId,
  );
  res.json({ ok: true, user });
});

export default router;
