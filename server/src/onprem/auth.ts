import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { NextFunction, Request, Response } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import type { OnPremLicenseClient, LicenseCheckOutcome } from "./license-client.js";

export type OnPremRole = "owner" | "admin" | "staff" | "viewer";
export type OnPremAllowedProduct = "ims" | "bos";

export function normalizeAllowedProducts(raw: unknown): OnPremAllowedProduct[] | null {
  if (raw === null || raw === undefined || raw === "") return null;
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      arr = raw.split(",").map((s) => s.trim());
    }
  }
  if (!Array.isArray(arr)) return null;
  const out = new Set<OnPremAllowedProduct>();
  for (const item of arr) {
    const v = String(item ?? "").trim().toLowerCase();
    if (v === "ims" || v === "bos") out.add(v);
  }
  if (out.size === 0) return null;
  return (["ims", "bos"] as const).filter((p) => out.has(p));
}

/**
 * Cross-tool ids (as the IMS/BOS connectors know them) that are part of the on-prem suite → the product that licenses
 * them. Anything else (Quotation V1, Site Survey V1 …) isn't shipped on-prem, so it can never be offered here.
 */
export const ONPREM_PRODUCT_FOR_TOOL: Readonly<Record<string, OnPremAllowedProduct>> = { imsdealer: "ims", bos: "bos" };

export function isUserAllowedProduct(
  sess: Pick<OnPremSessionContext, "allowedProducts" | "isLocalAdmin"> | null | undefined,
  product: OnPremAllowedProduct,
): boolean {
  if (!sess) return false;
  if (sess.isLocalAdmin) return true;
  if (!sess.allowedProducts || sess.allowedProducts.length === 0) return true;
  return sess.allowedProducts.includes(product);
}

export type OnPremBranch = {
  id: number;
  businessName: string;
  gstin: string | null;
  isDefault: boolean;
  organizationId: number;
  organizationName: string;
  approvalStatus: "approved";
  archivedAt: null;
};

export type OnPremSessionContext = {
  sessionId: number;
  userId: number;
  email: string;
  name: string | null;
  phone: string | null;
  role: OnPremRole;
  allowedProducts: OnPremAllowedProduct[] | null;
  isLocalAdmin: boolean;
  authSource: "local" | "oidc" | "saml";
  activeTenantId: number;
  organizationName: string;
  branches: OnPremBranch[];
};

declare global {
  namespace Express {
    interface Request {
      onpremSession?: OnPremSessionContext | null;
    }
  }
}

export const ONPREM_SESSION_COOKIE = "jbt_session";

function sessionTtlMs(): number {
  const hours = Number(process.env.ONPREM_SESSION_TTL_HOURS ?? 12);
  return Math.max(1, Math.min(720, Number.isFinite(hours) ? hours : 12)) * 3_600_000;
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function normalizeOnPremRole(raw: unknown): OnPremRole {
  const s = String(raw ?? "viewer").trim().toLowerCase();
  if (s === "owner" || s === "admin" || s === "staff" || s === "viewer") return s;
  return "viewer";
}

export function setOnPremSessionCookie(res: Response, rawToken: string, expiresAt: Date): void {
  const isProd = process.env.NODE_ENV === "production";
  const secure = process.env.COOKIE_SECURE === "true" || (isProd && process.env.COOKIE_SECURE !== "false");
  res.cookie(ONPREM_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    expires: expiresAt,
    path: "/",
  });
}

export function clearOnPremSessionCookie(res: Response): void {
  res.clearCookie(ONPREM_SESSION_COOKIE, { path: "/" });
}

export async function loadUserBranches(db: Pool, userId: number, role: OnPremRole, organizationName: string): Promise<OnPremBranch[]> {
  // Owners and admins can access all active branches; staff/viewer get assigned branches (fallback to default branch).
  const isAllBranchRole = role === "owner" || role === "admin";
  let rows: RowDataPacket[];
  if (isAllBranchRole) {
    const [r] = await db.query<RowDataPacket[]>(
      `SELECT id, business_name, gstin, is_default FROM onprem_tenants WHERE active = 1 ORDER BY is_default DESC, id ASC`,
    );
    rows = Array.isArray(r) ? r : [];
  } else {
    const [r] = await db.query<RowDataPacket[]>(
      `SELECT t.id, t.business_name, t.gstin, t.is_default
       FROM onprem_tenants t
       INNER JOIN onprem_user_tenants ut ON ut.tenant_id = t.id AND ut.user_id = :userId
       WHERE t.active = 1
       ORDER BY t.is_default DESC, t.id ASC`,
      { userId },
    );
    rows = Array.isArray(r) ? r : [];
    if (rows.length === 0) {
      const [fallback] = await db.query<RowDataPacket[]>(
        `SELECT id, business_name, gstin, is_default FROM onprem_tenants WHERE active = 1 ORDER BY is_default DESC, id ASC LIMIT 1`,
      );
      rows = Array.isArray(fallback) ? fallback : [];
    }
  }
  return rows.map((r) => ({
    id: Number(r.id),
    businessName: String(r.business_name ?? ""),
    gstin: r.gstin == null ? null : String(r.gstin),
    isDefault: Number(r.is_default ?? 0) === 1,
    organizationId: 1,
    organizationName,
    approvalStatus: "approved",
    archivedAt: null,
  }));
}

/**
 * Issue an authenticated On-Premise session for a user (used by local password login AND SSO callbacks).
 * ALWAYS runs live JBT Online license verification first before minting any session token.
 */
export async function issueOnPremSession(
  opts: {
    db?: Pool;
    licenseClient: OnPremLicenseClient;
    userId: number;
    authMethod: "local" | "oidc" | "saml";
    preferredTenantId?: number | null;
    ip?: string | null;
    userAgent?: string | null;
  },
): Promise<
  | { ok: true; token: string; expiresAt: Date; session: OnPremSessionContext; license: Extract<LicenseCheckOutcome, { allowed: true }> }
  | { ok: false; status: number; code: string; error: string; licenseBlocked?: boolean }
> {
  const db = opts.db ?? pool;

  // MANDATORY: Live license verification against JBT Online on EVERY login.
  const lic = await opts.licenseClient.verifyForLogin("login");
  if (!lic.allowed) {
    return {
      ok: false,
      status: 403,
      code: lic.code,
      error: lic.error,
      licenseBlocked: true,
    };
  }

  const [uRows] = await db.query<RowDataPacket[]>(
    `SELECT id, email, name, phone, role, allowed_products, is_local_admin, auth_source, active
     FROM onprem_users WHERE id = :userId LIMIT 1`,
    { userId: opts.userId },
  );
  const u = Array.isArray(uRows) ? uRows[0] : null;
  if (!u || Number(u.active) !== 1) {
    return { ok: false, status: 403, code: "USER_INACTIVE", error: "Your user account is inactive or disabled." };
  }

  const inst = await opts.licenseClient.ensureInstance();
  const orgName = inst.organizationName || lic.lease.organizationName || lic.lease.businessName || "On-Premise ERP";
  const role = normalizeOnPremRole(u.role);
  const branches = await loadUserBranches(db, Number(u.id), role, orgName);
  if (branches.length === 0) {
    return { ok: false, status: 500, code: "NO_BRANCH", error: "No active branch/company profile configured on this server." };
  }

  const chosenBranch =
    (opts.preferredTenantId ? branches.find((b) => b.id === opts.preferredTenantId) : null) ??
    branches.find((b) => b.isDefault) ??
    branches[0];

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + sessionTtlMs());

  const [res] = await db.query(
    `INSERT INTO onprem_sessions
       (token_hash, user_id, active_tenant_id, auth_method, license_verified_at, expires_at, ip, user_agent)
     VALUES
       (:tokenHash, :userId, :tenantId, :authMethod, CURRENT_TIMESTAMP, :expiresAt, :ip, :ua)`,
    {
      tokenHash,
      userId: Number(u.id),
      tenantId: chosenBranch.id,
      authMethod: opts.authMethod,
      expiresAt,
      ip: opts.ip ? opts.ip.slice(0, 64) : null,
      ua: opts.userAgent ? opts.userAgent.slice(0, 255) : null,
    },
  );

  await db
    .query(`UPDATE onprem_users SET last_login_at = CURRENT_TIMESTAMP WHERE id = :userId`, { userId: Number(u.id) })
    .catch(() => undefined);

  const sessionId = Number((res as { insertId?: number }).insertId ?? 0);
  const session: OnPremSessionContext = {
    sessionId,
    userId: Number(u.id),
    email: String(u.email),
    name: u.name == null ? null : String(u.name),
    phone: u.phone == null ? null : String(u.phone),
    role,
    allowedProducts: normalizeAllowedProducts(u.allowed_products),
    isLocalAdmin: Number(u.is_local_admin ?? 0) === 1,
    authSource: (String(u.auth_source || "local") as "local" | "oidc" | "saml"),
    activeTenantId: chosenBranch.id,
    organizationName: orgName,
    branches,
  };

  return { ok: true, token: rawToken, expiresAt, session, license: lic };
}

export async function verifyLocalPassword(plaintext: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) return false;
  return bcrypt.compare(plaintext, hash);
}

export async function hashLocalPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, 10);
}

/** Resolve an incoming request's `jbt_session` cookie (or Bearer token) into an `OnPremSessionContext`. */
export async function resolveOnPremSession(
  req: Request,
  db: Pool = pool,
  licenseClient?: OnPremLicenseClient,
): Promise<OnPremSessionContext | null> {
  const cookieToken = typeof req.cookies?.[ONPREM_SESSION_COOKIE] === "string" ? req.cookies[ONPREM_SESSION_COOKIE] : null;
  const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const rawToken = cookieToken || bearerToken;
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT s.id AS session_id, s.user_id, s.active_tenant_id, s.expires_at, s.revoked_at,
            u.email, u.name, u.phone, u.role, u.allowed_products, u.is_local_admin, u.auth_source, u.active
     FROM onprem_sessions s
     INNER JOIN onprem_users u ON u.id = s.user_id
     WHERE s.token_hash = :tokenHash
     LIMIT 1`,
    { tokenHash },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  if (row.revoked_at || Number(row.active) !== 1) return null;
  const exp = new Date(String(row.expires_at)).getTime();
  if (Number.isNaN(exp) || exp <= Date.now()) return null;

  const orgName = licenseClient
    ? (await licenseClient.ensureInstance().catch(() => null))?.organizationName || "On-Premise ERP"
    : "On-Premise ERP";
  const role = normalizeOnPremRole(row.role);
  const branches = await loadUserBranches(db, Number(row.user_id), role, orgName);
  const requestedTenantId = Number(row.active_tenant_id);
  const validTenant = branches.find((b) => b.id === requestedTenantId) ?? branches[0];
  if (!validTenant) return null;

  return {
    sessionId: Number(row.session_id),
    userId: Number(row.user_id),
    email: String(row.email),
    name: row.name == null ? null : String(row.name),
    phone: row.phone == null ? null : String(row.phone),
    role,
    allowedProducts: normalizeAllowedProducts(row.allowed_products),
    isLocalAdmin: Number(row.is_local_admin ?? 0) === 1,
    authSource: (String(row.auth_source || "local") as "local" | "oidc" | "saml"),
    activeTenantId: validTenant.id,
    organizationName: orgName,
    branches,
  };
}

export function createOnPremSessionMiddleware(db: Pool, licenseClient: OnPremLicenseClient) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      req.onpremSession = await resolveOnPremSession(req, db, licenseClient);
    } catch {
      req.onpremSession = null;
    }
    next();
  };
}

/** Write-permission middleware for On-Premise host adapters (`viewer` cannot mutate). */
export function requireOnPremWrite(req: Request, res: Response, next: NextFunction): void {
  const sess = req.onpremSession;
  if (!sess) {
    res.status(401).json({ error: "Sign in required" });
    return;
  }
  if (sess.role === "viewer") {
    res.status(403).json({ error: "Viewer accounts have read-only access" });
    return;
  }
  next();
}

export function requireOnPremAdmin(req: Request, res: Response, next: NextFunction): void {
  const sess = req.onpremSession;
  if (!sess) {
    res.status(401).json({ error: "Sign in required" });
    return;
  }
  if (sess.role !== "owner" && sess.role !== "admin" && !sess.isLocalAdmin) {
    res.status(403).json({ error: "Owner or Admin access required" });
    return;
  }
  next();
}

/** Shape compatible with `web/lib/types/auth.ts` (`SessionUser`) + on-prem metadata. */
export function toFrontendSessionUser(
  sess: OnPremSessionContext,
  extra?: {
    product?: string;
    license?: {
      status: string;
      mode: string;
      validUntil: string | null;
      graceRemainingHours: number | null;
      maxUsers: number | null;
      maxBranches: number | null;
      product?: string | null;
    };
  },
) {
  return {
    id: sess.userId,
    email: sess.email,
    name: sess.name,
    phone: sess.phone,
    role: sess.role,
    organizationId: 1,
    organizationName: sess.organizationName,
    businessProfileId: sess.activeTenantId,
    isPlatformAdmin: false,
    isOnPremAdmin: sess.role === "owner" || sess.role === "admin" || sess.isLocalAdmin,
    authSource: sess.authSource,
    deploymentMode: "onprem" as const,
    product: extra?.product,
    allowedProducts: sess.allowedProducts,
    license: extra?.license,
    branches: sess.branches,
  };
}
