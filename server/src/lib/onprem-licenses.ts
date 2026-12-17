import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import { getOrgFeatureSwitches } from "./feature-switches.js";
import { getProfileImsModules } from "./ims-profile-modules.js";
import { INNODB_UTF8MB4_UNICODE } from "./mysql-charset.js";
import { getLatestOnPremRelease, type OnPremReleaseInfo } from "./onprem-release.js";
import { extractLocalFileKey, isPathInsideRoot, localUploadDir } from "./storage.js";
import {
  decodePemEnv,
  derivePublicKeyPem,
  enabledProductsFor,
  generateEd25519KeyPair,
  generateLicenseKey,
  hashLicenseKey,
  productAllows,
  signLicenseLease,
  type LicenseKeyPair,
  type OnPremLicenseLease,
  type OnPremProduct,
  type OnPremProductMode,
} from "./onprem-license-crypto.js";
import { expandOnPremLicensedToolIds } from "./onprem-launchpad-tools.js";
import { listActiveOnPremToolIds, upsertOnPremToolLicense } from "./onprem-tool-licenses.js";

export type OnPremLicenseStatus = "active" | "suspended" | "revoked";

export type OnPremLicenseRecord = {
  id: number;
  organizationId: number;
  organizationName: string | null;
  businessProfileId: number;
  businessName: string | null;
  gstin: string | null;
  product: OnPremProduct;
  label: string | null;
  licenseKeyPrefix: string;
  status: OnPremLicenseStatus;
  effectiveStatus: OnPremLicenseStatus | "expired";
  validFrom: string;
  validUntil: string;
  maxUsers: number;
  maxBranches: number;
  graceHours: number;
  leaseTtlHours: number;
  boundInstallationId: string | null;
  boundHostname: string | null;
  boundAt: string | null;
  lastVerifiedAt: string | null;
  lastAppVersion: string | null;
  lastActiveUsers: number | null;
  lastIp: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OnPremLicenseAuditRow = {
  id: number;
  licenseId: number;
  eventType: string;
  outcome: string;
  reasonCode: string | null;
  installationId: string | null;
  activeUsers: number | null;
  appVersion: string | null;
  ip: string | null;
  actorUserId: number | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
};

export type OnPremCompanyProfilePush = {
  businessName: string | null;
  gstin: string | null;
  pan: string | null;
  state: string | null;
  stateCode: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  phone: string | null;
  email: string | null;
  logoSha256: string | null;
  logoMime: string | null;
  /** Base64 image data URI pushed whenever client's currentLogoSha256 differs (or omitted). */
  logoDataUrl?: string | null;
  /** External HTTPS logo URL (e.g. S3/CDN) if not stored locally. */
  logoUrl?: string | null;
};

export type VerifyLicenseRequest = {
  licenseKey: string;
  installationId: string;
  fingerprintHash: string;
  hostname?: string | null;
  product: OnPremProductMode;
  activeUserCount?: number;
  branchCount?: number;
  appVersion?: string | null;
  currentLogoSha256?: string | null;
  nonce: string;
  ip?: string | null;
  mode: "activate" | "login" | "heartbeat";
  /** Optional active JBT installer kit token (`jbt_inst_...`) authorizing rebinding during reinstall. */
  installerToken?: string | null;
};

export type VerifyLicenseResponse =
  | {
      valid: true;
      leaseToken: string;
      lease: OnPremLicenseLease;
      publicKeyPem: string;
      kid: string;
      serverTime: string;
      latestAppVersion?: string | null;
      releaseNotesUrl?: string | null;
      latestRelease?: OnPremReleaseInfo | null;
      companyProfile?: OnPremCompanyProfilePush | null;
      registry?: { server: string; username: string; token: string } | null;
    }
  | {
      valid: false;
      code: string;
      error: string;
      serverTime: string;
    };

const KEYPAIR_CONFIG_KEY = "onprem_license_signing_keypair";

let schemaEnsured = false;
let cachedKeyPair: LicenseKeyPair | null = null;

function isoStr(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

export async function ensureOnPremLicenseSchema(db: Pool = pool): Promise<void> {
  if (schemaEnsured && db === pool) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS onprem_licenses (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      organization_id INT UNSIGNED NOT NULL,
      business_profile_id INT UNSIGNED NOT NULL,
      product VARCHAR(16) NOT NULL,
      label VARCHAR(160) NULL,
      license_key_prefix VARCHAR(32) NOT NULL,
      license_key_hash CHAR(64) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      valid_from TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      valid_until TIMESTAMP NOT NULL,
      max_users INT UNSIGNED NOT NULL DEFAULT 15,
      max_branches INT UNSIGNED NOT NULL DEFAULT 1,
      grace_hours INT UNSIGNED NOT NULL DEFAULT 24,
      lease_ttl_hours INT UNSIGNED NOT NULL DEFAULT 4,
      bound_installation_id VARCHAR(64) NULL,
      bound_fingerprint_hash CHAR(64) NULL,
      bound_hostname VARCHAR(255) NULL,
      bound_at TIMESTAMP NULL,
      last_verified_at TIMESTAMP NULL,
      last_app_version VARCHAR(48) NULL,
      last_active_users INT UNSIGNED NULL,
      last_ip VARCHAR(64) NULL,
      created_by_user_id INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_onprem_licenses_key_hash (license_key_hash),
      KEY idx_onprem_licenses_profile (business_profile_id, product),
      KEY idx_onprem_licenses_org (organization_id),
      KEY idx_onprem_licenses_status (status, valid_until),
      KEY idx_onprem_licenses_inst (bound_installation_id)
    ) ${INNODB_UTF8MB4_UNICODE}
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS onprem_license_audit (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      license_id BIGINT UNSIGNED NOT NULL,
      event_type VARCHAR(40) NOT NULL,
      outcome VARCHAR(20) NOT NULL DEFAULT 'ok',
      reason_code VARCHAR(64) NULL,
      installation_id VARCHAR(64) NULL,
      active_users INT UNSIGNED NULL,
      app_version VARCHAR(48) NULL,
      ip VARCHAR(64) NULL,
      actor_user_id INT UNSIGNED NULL,
      detail_json JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_onprem_license_audit_lic (license_id, created_at),
      KEY idx_onprem_license_audit_event (event_type, created_at)
    ) ${INNODB_UTF8MB4_UNICODE}
  `);
  if (db === pool) schemaEnsured = true;
}

/**
 * Load the JBT License Authority Ed25519 keypair.
 * Priority: ONPREM_LICENSE_PRIVATE_KEY_PEM env → persisted platform_config keypair → generate & persist once.
 */
export async function getLicenseAuthorityKeyPair(db: Pool = pool): Promise<LicenseKeyPair> {
  const envPriv = decodePemEnv(process.env.ONPREM_LICENSE_PRIVATE_KEY_PEM);
  const envKid = process.env.ONPREM_LICENSE_KEY_ID?.trim() || "jbt-lic-v1";
  if (envPriv) {
    return {
      kid: envKid,
      privateKeyPem: envPriv,
      publicKeyPem: derivePublicKeyPem(envPriv),
    };
  }
  if (cachedKeyPair && db === pool) return cachedKeyPair;

  try {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT value FROM platform_config WHERE config_key = :k LIMIT 1`,
      { k: KEYPAIR_CONFIG_KEY },
    );
    const raw = Array.isArray(rows) ? rows[0]?.value : null;
    if (raw) {
      const parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<LicenseKeyPair>;
      if (parsed.privateKeyPem && parsed.publicKeyPem) {
        const kp: LicenseKeyPair = {
          kid: parsed.kid || "jbt-lic-v1",
          privateKeyPem: parsed.privateKeyPem,
          publicKeyPem: parsed.publicKeyPem,
        };
        if (db === pool) cachedKeyPair = kp;
        return kp;
      }
    }
  } catch {
    /* platform_config may not exist in isolated unit tests */
  }

  const generated = generateEd25519KeyPair(envKid);
  try {
    await db.query(
      `INSERT INTO platform_config (config_key, value)
       VALUES (:k, CAST(:v AS JSON))
       ON DUPLICATE KEY UPDATE value = value`,
      { k: KEYPAIR_CONFIG_KEY, v: JSON.stringify(generated) },
    );
    // Re-read in case two processes raced on boot
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT value FROM platform_config WHERE config_key = :k LIMIT 1`,
      { k: KEYPAIR_CONFIG_KEY },
    );
    const raw = Array.isArray(rows) ? rows[0]?.value : null;
    if (raw) {
      const parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<LicenseKeyPair>;
      if (parsed.privateKeyPem && parsed.publicKeyPem) {
        const kp: LicenseKeyPair = {
          kid: parsed.kid || envKid,
          privateKeyPem: parsed.privateKeyPem,
          publicKeyPem: parsed.publicKeyPem,
        };
        if (db === pool) cachedKeyPair = kp;
        return kp;
      }
    }
  } catch {
    /* keep in-memory keypair if platform_config unavailable */
  }

  if (db === pool) cachedKeyPair = generated;
  return generated;
}

export function resetLicenseKeyPairCacheForTests(): void {
  cachedKeyPair = null;
}

function mapLicenseRow(r: Record<string, unknown>): OnPremLicenseRecord {
  const status = String(r.status || "active") as OnPremLicenseStatus;
  const validUntil = isoStr(r.valid_until) ?? new Date(0).toISOString();
  const isExpired = status === "active" && new Date(validUntil).getTime() <= Date.now();
  return {
    id: Number(r.id),
    organizationId: Number(r.organization_id),
    organizationName: r.organization_name == null ? null : String(r.organization_name),
    businessProfileId: Number(r.business_profile_id),
    businessName: r.business_name == null ? null : String(r.business_name),
    gstin: r.gstin == null ? null : String(r.gstin),
    product: String(r.product) as OnPremProduct,
    label: r.label == null ? null : String(r.label),
    licenseKeyPrefix: String(r.license_key_prefix),
    status,
    effectiveStatus: isExpired ? "expired" : status,
    validFrom: isoStr(r.valid_from) ?? new Date().toISOString(),
    validUntil,
    maxUsers: Number(r.max_users ?? 15),
    maxBranches: Number(r.max_branches ?? 1),
    graceHours: Number(r.grace_hours ?? 24),
    leaseTtlHours: Number(r.lease_ttl_hours ?? 4),
    boundInstallationId: r.bound_installation_id == null ? null : String(r.bound_installation_id),
    boundHostname: r.bound_hostname == null ? null : String(r.bound_hostname),
    boundAt: isoStr(r.bound_at),
    lastVerifiedAt: isoStr(r.last_verified_at),
    lastAppVersion: r.last_app_version == null ? null : String(r.last_app_version),
    lastActiveUsers: r.last_active_users == null ? null : Number(r.last_active_users),
    lastIp: r.last_ip == null ? null : String(r.last_ip),
    createdAt: isoStr(r.created_at) ?? new Date().toISOString(),
    updatedAt: isoStr(r.updated_at) ?? new Date().toISOString(),
  };
}

async function writeLicenseAudit(
  db: Pool,
  entry: {
    licenseId: number;
    eventType: string;
    outcome: "ok" | "denied";
    reasonCode?: string | null;
    installationId?: string | null;
    activeUsers?: number | null;
    appVersion?: string | null;
    ip?: string | null;
    actorUserId?: number | null;
    detail?: Record<string, unknown> | null;
  },
): Promise<void> {
  await db
    .query(
      `INSERT INTO onprem_license_audit
         (license_id, event_type, outcome, reason_code, installation_id, active_users, app_version, ip, actor_user_id, detail_json)
       VALUES
         (:licenseId, :eventType, :outcome, :reasonCode, :installationId, :activeUsers, :appVersion, :ip, :actorUserId, :detailJson)`,
      {
        licenseId: entry.licenseId,
        eventType: entry.eventType,
        outcome: entry.outcome,
        reasonCode: entry.reasonCode ?? null,
        installationId: entry.installationId ?? null,
        activeUsers: entry.activeUsers ?? null,
        appVersion: entry.appVersion ?? null,
        ip: entry.ip ?? null,
        actorUserId: entry.actorUserId ?? null,
        detailJson: entry.detail ? JSON.stringify(entry.detail) : null,
      },
    )
    .catch(() => undefined);
}

export async function issueOnPremLicense(
  input: {
    businessProfileId: number;
    product: OnPremProduct;
    validUntil: string | Date;
    maxUsers?: number;
    maxBranches?: number;
    graceHours?: number;
    leaseTtlHours?: number;
    label?: string | null;
    /** A-la-carte On-Prem tool ids (e.g. quotationv1, erp-crm) — distinct from SaaS licences. */
    toolIds?: string[] | null;
    actorUserId?: number | null;
    ip?: string | null;
  },
  db: Pool = pool,
): Promise<{ license: OnPremLicenseRecord; licenseKey: string }> {
  await ensureOnPremLicenseSchema(db);
  const [bpRows] = await db.query<RowDataPacket[]>(
    `SELECT bp.id, bp.organization_id, bp.business_name, bp.gstin, o.name AS organization_name,
            COALESCE(m.approval_status, 'approved') AS approval_status, m.archived_at
     FROM business_profiles bp
     LEFT JOIN organizations o ON o.id = bp.organization_id
     LEFT JOIN business_profile_meta m ON m.business_profile_id = bp.id
     WHERE bp.id = :id LIMIT 1`,
    { id: input.businessProfileId },
  );
  const bp = Array.isArray(bpRows) ? bpRows[0] : null;
  if (!bp) {
    throw Object.assign(new Error("Business profile not found"), { status: 404 });
  }
  if (bp.archived_at || String(bp.approval_status ?? "approved") !== "approved") {
    throw Object.assign(new Error("Only approved, non-archived business profiles can be issued on-premise licenses"), {
      status: 409,
    });
  }

  const validUntilDate = input.validUntil instanceof Date ? input.validUntil : new Date(input.validUntil);
  if (Number.isNaN(validUntilDate.getTime()) || validUntilDate.getTime() <= Date.now()) {
    throw Object.assign(new Error("validUntil must be a valid future date"), { status: 400 });
  }

  const maxUsers = Math.max(1, Math.min(100_000, Math.floor(input.maxUsers ?? 15)));
  const maxBranches = Math.max(1, Math.min(500, Math.floor(input.maxBranches ?? 1)));
  const graceHours = Math.max(0, Math.min(720, Math.floor(input.graceHours ?? 24)));
  const leaseTtlHours = Math.max(1, Math.min(72, Math.floor(input.leaseTtlHours ?? 4)));
  const generated = generateLicenseKey(input.product);

  const [result] = await db.query(
    `INSERT INTO onprem_licenses
       (organization_id, business_profile_id, product, label, license_key_prefix, license_key_hash,
        status, valid_until, max_users, max_branches, grace_hours, lease_ttl_hours, created_by_user_id)
     VALUES
       (:orgId, :profileId, :product, :label, :prefix, :hash,
        'active', :validUntil, :maxUsers, :maxBranches, :graceHours, :leaseTtlHours, :actorUserId)`,
    {
      orgId: Number(bp.organization_id),
      profileId: input.businessProfileId,
      product: input.product,
      label: input.label?.trim().slice(0, 160) || null,
      prefix: generated.prefix,
      hash: generated.hash,
      validUntil: validUntilDate,
      maxUsers,
      maxBranches,
      graceHours,
      leaseTtlHours,
      actorUserId: input.actorUserId ?? null,
    },
  );
  const id = Number((result as { insertId: number }).insertId);

  const toolIds = [...new Set((input.toolIds ?? []).map((t) => String(t).trim()).filter(Boolean))];
  for (const toolId of toolIds) {
    if (toolId === "erp-quotation") continue;
    await upsertOnPremToolLicense(db, {
      organizationId: Number(bp.organization_id),
      toolId,
      status: "active",
      periodEnd: validUntilDate,
      sourceOnPremLicenseId: id,
    });
  }

  await writeLicenseAudit(db, {
    licenseId: id,
    eventType: "issued",
    outcome: "ok",
    actorUserId: input.actorUserId ?? null,
    ip: input.ip ?? null,
    detail: {
      product: input.product,
      validUntil: validUntilDate.toISOString(),
      maxUsers,
      maxBranches,
      graceHours,
      leaseTtlHours,
      toolIds,
    },
  });

  const detail = await getOnPremLicenseById(id, db);
  if (!detail) throw Object.assign(new Error("Failed to load issued license"), { status: 500 });
  return { license: detail, licenseKey: generated.plaintext };
}

export async function listOnPremLicenses(
  filters?: { status?: string; product?: string; businessProfileId?: number; organizationId?: number },
  db: Pool = pool,
): Promise<OnPremLicenseRecord[]> {
  await ensureOnPremLicenseSchema(db);
  const where: string[] = [];
  const params: Record<string, string | number> = {};
  if (filters?.status && ["active", "suspended", "revoked"].includes(filters.status)) {
    where.push("l.status = :status");
    params.status = filters.status;
  }
  if (filters?.product && ["ims", "bos", "suite"].includes(filters.product)) {
    where.push("l.product = :product");
    params.product = filters.product;
  }
  if (filters?.businessProfileId) {
    where.push("l.business_profile_id = :profileId");
    params.profileId = filters.businessProfileId;
  }
  if (filters?.organizationId) {
    where.push("l.organization_id = :organizationId");
    params.organizationId = filters.organizationId;
  }
  const sqlWhere = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT l.*, bp.business_name, bp.gstin, o.name AS organization_name
     FROM onprem_licenses l
     LEFT JOIN business_profiles bp ON bp.id = l.business_profile_id
     LEFT JOIN organizations o ON o.id = l.organization_id
     ${sqlWhere}
     ORDER BY l.id DESC`,
    params,
  );
  return (Array.isArray(rows) ? rows : []).map((r) => mapLicenseRow(r as Record<string, unknown>));
}

export async function getOnPremLicenseById(id: number, db: Pool = pool): Promise<OnPremLicenseRecord | null> {
  await ensureOnPremLicenseSchema(db);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT l.*, bp.business_name, bp.gstin, o.name AS organization_name
     FROM onprem_licenses l
     LEFT JOIN business_profiles bp ON bp.id = l.business_profile_id
     LEFT JOIN organizations o ON o.id = l.organization_id
     WHERE l.id = :id LIMIT 1`,
    { id },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? mapLicenseRow(row as Record<string, unknown>) : null;
}

export async function listOnPremLicenseAudit(
  licenseId: number,
  limit = 50,
  db: Pool = pool,
): Promise<OnPremLicenseAuditRow[]> {
  await ensureOnPremLicenseSchema(db);
  const lim = Math.max(1, Math.min(200, Math.floor(limit)));
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM onprem_license_audit WHERE license_id = :licenseId ORDER BY id DESC LIMIT ${lim}`,
    { licenseId },
  );
  return (Array.isArray(rows) ? rows : []).map((r) => {
    let detail: Record<string, unknown> | null = null;
    if (r.detail_json) {
      if (typeof r.detail_json === "string") {
        try {
          detail = JSON.parse(r.detail_json) as Record<string, unknown>;
        } catch {
          detail = null;
        }
      } else if (typeof r.detail_json === "object") {
        detail = r.detail_json as Record<string, unknown>;
      }
    }
    return {
      id: Number(r.id),
      licenseId: Number(r.license_id),
      eventType: String(r.event_type),
      outcome: String(r.outcome),
      reasonCode: r.reason_code == null ? null : String(r.reason_code),
      installationId: r.installation_id == null ? null : String(r.installation_id),
      activeUsers: r.active_users == null ? null : Number(r.active_users),
      appVersion: r.app_version == null ? null : String(r.app_version),
      ip: r.ip == null ? null : String(r.ip),
      actorUserId: r.actor_user_id == null ? null : Number(r.actor_user_id),
      detail,
      createdAt: isoStr(r.created_at) ?? new Date().toISOString(),
    };
  });
}

export async function updateOnPremLicense(
  id: number,
  patch: {
    validUntil?: string | Date;
    maxUsers?: number;
    maxBranches?: number;
    graceHours?: number;
    leaseTtlHours?: number;
    label?: string | null;
    product?: OnPremProduct;
    actorUserId?: number | null;
    ip?: string | null;
  },
  db: Pool = pool,
): Promise<OnPremLicenseRecord | null> {
  await ensureOnPremLicenseSchema(db);
  const sets: string[] = [];
  const params: Record<string, string | number | Date | null> = { id };
  if (patch.validUntil !== undefined) {
    const d = patch.validUntil instanceof Date ? patch.validUntil : new Date(patch.validUntil);
    if (Number.isNaN(d.getTime())) throw Object.assign(new Error("Invalid validUntil date"), { status: 400 });
    sets.push("valid_until = :validUntil");
    params.validUntil = d;
  }
  if (patch.maxUsers !== undefined) {
    sets.push("max_users = :maxUsers");
    params.maxUsers = Math.max(1, Math.min(100_000, Math.floor(patch.maxUsers)));
  }
  if (patch.maxBranches !== undefined) {
    sets.push("max_branches = :maxBranches");
    params.maxBranches = Math.max(1, Math.min(500, Math.floor(patch.maxBranches)));
  }
  if (patch.graceHours !== undefined) {
    sets.push("grace_hours = :graceHours");
    params.graceHours = Math.max(0, Math.min(720, Math.floor(patch.graceHours)));
  }
  if (patch.leaseTtlHours !== undefined) {
    sets.push("lease_ttl_hours = :leaseTtlHours");
    params.leaseTtlHours = Math.max(1, Math.min(72, Math.floor(patch.leaseTtlHours)));
  }
  if (patch.label !== undefined) {
    sets.push("label = :label");
    params.label = patch.label?.trim().slice(0, 160) || null;
  }
  if (patch.product !== undefined) {
    sets.push("product = :product");
    params.product = patch.product;
  }
  if (sets.length > 0) {
    await db.query(`UPDATE onprem_licenses SET ${sets.join(", ")} WHERE id = :id`, params);
    await writeLicenseAudit(db, {
      licenseId: id,
      eventType: "updated",
      outcome: "ok",
      actorUserId: patch.actorUserId ?? null,
      ip: patch.ip ?? null,
      detail: { ...patch, actorUserId: undefined, ip: undefined },
    });
  }
  return getOnPremLicenseById(id, db);
}

/** Rotate plaintext activation key for an existing On-Prem license (kit regenerate without sprawl). */
export async function rotateOnPremLicenseKey(
  id: number,
  opts?: { actorUserId?: number | null; ip?: string | null; db?: Pool },
): Promise<{ license: OnPremLicenseRecord; licenseKey: string } | null> {
  const db = opts?.db ?? pool;
  await ensureOnPremLicenseSchema(db);
  const current = await getOnPremLicenseById(id, db);
  if (!current) return null;
  const generated = generateLicenseKey(current.product);
  await db.query(
    `UPDATE onprem_licenses
     SET license_key_prefix = :prefix, license_key_hash = :hash
     WHERE id = :id`,
    { id, prefix: generated.prefix, hash: generated.hash },
  );
  await writeLicenseAudit(db, {
    licenseId: id,
    eventType: "key_rotated",
    outcome: "ok",
    actorUserId: opts?.actorUserId ?? null,
    ip: opts?.ip ?? null,
    detail: { reason: "installer_kit_regenerate" },
  });
  const license = await getOnPremLicenseById(id, db);
  if (!license) return null;
  return { license, licenseKey: generated.plaintext };
}

/**
 * Suspend auto-issued installer On-Prem licenses when complementary SaaS ERP seats are cancelled.
 * Admin-issued / manually labeled licenses are left alone unless they match the installer label.
 */
export async function suspendAutoIssuedOnPremForSaasTools(
  orgId: number,
  saasToolIds: string[] | undefined,
  opts?: { actorUserId?: number | null; ip?: string | null; db?: Pool },
): Promise<number> {
  const db = opts?.db ?? pool;
  const tools = (saasToolIds ?? []).map((t) => t.toLowerCase());
  const cancelIms = tools.length === 0 || tools.includes("imsdealer") || tools.includes("ims");
  const cancelBos = tools.length === 0 || tools.includes("bos");
  if (!cancelIms && !cancelBos) return 0;

  await ensureOnPremLicenseSchema(db);
  const products: OnPremProduct[] = [];
  if (cancelIms && cancelBos) products.push("ims", "bos", "suite");
  else if (cancelIms) products.push("ims", "suite");
  else if (cancelBos) products.push("bos", "suite");

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id, product, label FROM onprem_licenses
     WHERE organization_id = :orgId
       AND status = 'active'
       AND product IN (${products.map((_, i) => `:p${i}`).join(",")})
       AND (
         label LIKE 'Auto-Installer Kit%'
         OR label LIKE 'Auto-Installer%'
       )`,
    Object.fromEntries([["orgId", orgId], ...products.map((p, i) => [`p${i}`, p])]),
  );
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    // If cancelling only IMS, keep BOS-only licenses; suite suspended when either ERP SaaS seat drops.
    const product = String(row.product) as OnPremProduct;
    if (product === "ims" && !cancelIms) continue;
    if (product === "bos" && !cancelBos) continue;
    await setOnPremLicenseStatus(
      Number(row.id),
      "suspended",
      opts?.actorUserId ?? null,
      opts?.ip ?? null,
      "SaaS ERP subscription cancelled",
      db,
    );
    count += 1;
  }
  return count;
}

/**
 * Reactivate previously suspended auto-issued On-Prem licenses after SaaS ERP seats return.
 */
export async function reactivateAutoIssuedOnPremForSaasTools(
  orgId: number,
  saasToolIds: string[],
  opts?: { validUntil?: Date | null; actorUserId?: number | null; ip?: string | null; db?: Pool },
): Promise<number> {
  const db = opts?.db ?? pool;
  const tools = saasToolIds.map((t) => t.toLowerCase());
  const hasIms = tools.includes("imsdealer") || tools.includes("ims");
  const hasBos = tools.includes("bos");
  if (!hasIms && !hasBos) return 0;
  await ensureOnPremLicenseSchema(db);
  const products: OnPremProduct[] = [];
  if (hasIms) products.push("ims");
  if (hasBos) products.push("bos");
  if (hasIms && hasBos) products.push("suite");

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id FROM onprem_licenses
     WHERE organization_id = :orgId
       AND status = 'suspended'
       AND product IN (${products.map((_, i) => `:p${i}`).join(",")})
       AND (
         label LIKE 'Auto-Installer Kit%'
         OR label LIKE 'Auto-Installer%'
       )`,
    Object.fromEntries([["orgId", orgId], ...products.map((p, i) => [`p${i}`, p])]),
  );
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = Number(row.id);
    await setOnPremLicenseStatus(
      id,
      "active",
      opts?.actorUserId ?? null,
      opts?.ip ?? null,
      "SaaS ERP subscription reactivated",
      db,
    );
    if (opts?.validUntil) {
      await db.query(
        `UPDATE onprem_licenses
         SET valid_until = CASE
           WHEN valid_until IS NULL OR valid_until < :validUntil THEN :validUntil
           ELSE valid_until
         END
         WHERE id = :id`,
        { id, validUntil: opts.validUntil },
      );
    }
    count += 1;
  }
  return count;
}

export async function setOnPremLicenseStatus(
  id: number,
  status: OnPremLicenseStatus,
  actorUserId?: number | null,
  ip?: string | null,
  reason?: string | null,
  db: Pool = pool,
): Promise<OnPremLicenseRecord | null> {
  await ensureOnPremLicenseSchema(db);
  await db.query(`UPDATE onprem_licenses SET status = :status WHERE id = :id`, { id, status });
  const eventType = status === "active" ? "reactivated" : status === "suspended" ? "suspended" : "revoked";
  await writeLicenseAudit(db, {
    licenseId: id,
    eventType,
    outcome: "ok",
    actorUserId: actorUserId ?? null,
    ip: ip ?? null,
    detail: reason ? { reason } : null,
  });
  return getOnPremLicenseById(id, db);
}

export async function resetOnPremLicenseBinding(
  id: number,
  actorUserId?: number | null,
  ip?: string | null,
  reason?: string | null,
  db: Pool = pool,
): Promise<OnPremLicenseRecord | null> {
  await ensureOnPremLicenseSchema(db);
  await db.query(
    `UPDATE onprem_licenses
     SET bound_installation_id = NULL, bound_fingerprint_hash = NULL, bound_hostname = NULL, bound_at = NULL
     WHERE id = :id`,
    { id },
  );
  await writeLicenseAudit(db, {
    licenseId: id,
    eventType: "rebound_reset",
    outcome: "ok",
    actorUserId: actorUserId ?? null,
    ip: ip ?? null,
    detail: reason ? { reason } : null,
  });
  return getOnPremLicenseById(id, db);
}

export async function recordOnPremLicenseAuditEvent(
  entry: {
    licenseId: number;
    eventType: string;
    outcome: "ok" | "denied";
    reasonCode?: string | null;
    installationId?: string | null;
    activeUsers?: number | null;
    appVersion?: string | null;
    ip?: string | null;
    actorUserId?: number | null;
    detail?: Record<string, unknown> | null;
  },
  db: Pool = pool,
): Promise<void> {
  await ensureOnPremLicenseSchema(db);
  await writeLicenseAudit(db, entry);
}

const LOGO_PUSH_MAX_BYTES = 2 * 1024 * 1024;
const EXT_TO_IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

/**
 * Resolve a SaaS `business_profiles.logo_data_url` into a portable payload that can be pushed
 * to an On-Premise server during license activate / verify / heartbeat.
 * Uses SHA-256 deduplication against `currentLogoSha256` so repeated heartbeats send zero image bytes.
 */
export async function resolveCompanyLogoForPush(
  rawLogo: string | null | undefined,
  opts?: {
    currentLogoSha256?: string | null;
    readLocalFile?: (key: string) => Promise<Buffer | null>;
  },
): Promise<{
  logoSha256: string | null;
  logoMime: string | null;
  logoDataUrl?: string | null;
  logoUrl?: string | null;
}> {
  const trimmed = typeof rawLogo === "string" ? rawLogo.trim() : "";
  if (!trimmed) return { logoSha256: null, logoMime: null };
  const clientSha = typeof opts?.currentLogoSha256 === "string" ? opts.currentLogoSha256.trim().toLowerCase() : "";

  // 1. Inline base64 data URL
  const dataMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(trimmed.replace(/\s/g, ""));
  if (dataMatch) {
    const mime = dataMatch[1].toLowerCase();
    const buf = Buffer.from(dataMatch[2], "base64");
    if (!buf.length || buf.length > LOGO_PUSH_MAX_BYTES) return { logoSha256: null, logoMime: null };
    const sha = createHash("sha256").update(buf).digest("hex");
    if (clientSha && clientSha === sha) {
      return { logoSha256: sha, logoMime: mime };
    }
    return { logoSha256: sha, logoMime: mime, logoDataUrl: `data:${mime};base64,${buf.toString("base64")}` };
  }

  // 2. Local SaaS upload (`/api/files/logos/...`) -> read bytes from local upload dir and inline
  const localKey = extractLocalFileKey(trimmed);
  if (localKey) {
    try {
      let buf: Buffer | null = null;
      if (opts?.readLocalFile) {
        buf = await opts.readLocalFile(localKey);
      } else {
        const root = localUploadDir();
        const abs = path.resolve(root, localKey);
        if (isPathInsideRoot(abs, root)) {
          buf = await readFile(abs);
        }
      }
      if (buf && buf.length > 0 && buf.length <= LOGO_PUSH_MAX_BYTES) {
        const ext = path.extname(localKey).toLowerCase();
        const mime = EXT_TO_IMAGE_MIME[ext] ?? "image/png";
        const sha = createHash("sha256").update(buf).digest("hex");
        if (clientSha && clientSha === sha) {
          return { logoSha256: sha, logoMime: mime };
        }
        return { logoSha256: sha, logoMime: mime, logoDataUrl: `data:${mime};base64,${buf.toString("base64")}` };
      }
    } catch {
      /* file missing on disk -> degrade gracefully without blocking license check */
    }
    return { logoSha256: null, logoMime: null };
  }

  // 3. External HTTPS URL (e.g. S3 / CDN)
  if (/^https?:\/\//i.test(trimmed)) {
    const sha = createHash("sha256").update(trimmed, "utf8").digest("hex");
    return { logoSha256: sha, logoMime: null, logoUrl: trimmed };
  }

  return { logoSha256: null, logoMime: null };
}

export type ReleaseLicenseBindingResult =
  | { ok: true; released: boolean }
  | { ok: false; code: "LICENSE_NOT_FOUND" | "INSTALLATION_MISMATCH"; error: string };

/**
 * Called by the on-prem uninstaller: frees the license's hardware binding so the next fresh install
 * can activate it. Authenticated by possession of the license key + the bound installation id.
 * Idempotent: an already-unbound license returns `released: false`.
 */
export async function releaseOnPremLicenseBinding(
  req: { licenseKey: string; installationId: string; ip?: string | null },
  db: Pool = pool,
): Promise<ReleaseLicenseBindingResult> {
  await ensureOnPremLicenseSchema(db);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id, bound_installation_id FROM onprem_licenses WHERE license_key_hash = :hash LIMIT 1`,
    { hash: hashLicenseKey(req.licenseKey) },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    return { ok: false, code: "LICENSE_NOT_FOUND", error: "Invalid license key." };
  }
  const licenseId = Number(row.id);
  const bound = row.bound_installation_id ? String(row.bound_installation_id) : null;
  if (!bound) return { ok: true, released: false };
  if (bound !== req.installationId) {
    return {
      ok: false,
      code: "INSTALLATION_MISMATCH",
      error: "This license is bound to a different server installation; it cannot be released from here.",
    };
  }
  await db.query(
    `UPDATE onprem_licenses
     SET bound_installation_id = NULL, bound_fingerprint_hash = NULL, bound_hostname = NULL, bound_at = NULL
     WHERE id = :id`,
    { id: licenseId },
  );
  await writeLicenseAudit(db, {
    licenseId,
    eventType: "binding_released",
    outcome: "ok",
    installationId: req.installationId,
    ip: req.ip ?? null,
    detail: { reason: "uninstaller" },
  });
  return { ok: true, released: true };
}

/**
 * Core live verification engine executed on activation, every customer login, and periodic heartbeats.
 */
export async function verifyOnPremLicenseRequest(
  req: VerifyLicenseRequest,
  opts?: {
    db?: Pool;
    keyPair?: LicenseKeyPair;
    loadImsModules?: (profileId: number) => Promise<string[] | null>;
    loadFeatures?: (orgId: number) => Promise<Record<string, boolean>>;
    readLocalFile?: (key: string) => Promise<Buffer | null>;
  },
): Promise<VerifyLicenseResponse> {
  const db = opts?.db ?? pool;
  const serverTime = new Date().toISOString();
  await ensureOnPremLicenseSchema(db);

  const keyHash = hashLicenseKey(req.licenseKey);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT l.*, bp.business_name, bp.gstin, bp.pan, bp.state, bp.state_code,
            bp.address_line1, bp.address_line2, bp.phone, bp.email, bp.logo_data_url,
            o.name AS organization_name,
            COALESCE(m.approval_status, 'approved') AS approval_status, m.archived_at
     FROM onprem_licenses l
     LEFT JOIN business_profiles bp ON bp.id = l.business_profile_id
     LEFT JOIN organizations o ON o.id = l.organization_id
     LEFT JOIN business_profile_meta m ON m.business_profile_id = l.business_profile_id
     WHERE l.license_key_hash = :hash
     LIMIT 1`,
    { hash: keyHash },
  );

  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    return {
      valid: false,
      code: "LICENSE_NOT_FOUND",
      error: "Invalid license key. Verify the key issued in JBT Admin Console.",
      serverTime,
    };
  }

  const licenseId = Number(row.id);
  const deny = async (code: string, error: string): Promise<VerifyLicenseResponse> => {
    await writeLicenseAudit(db, {
      licenseId,
      eventType: "denied",
      outcome: "denied",
      reasonCode: code,
      installationId: req.installationId,
      activeUsers: req.activeUserCount ?? null,
      appVersion: req.appVersion ?? null,
      ip: req.ip ?? null,
      detail: { mode: req.mode, requestedProduct: req.product },
    });
    return { valid: false, code, error, serverTime };
  };

  const status = String(row.status || "active") as OnPremLicenseStatus;
  if (status === "revoked") {
    return deny("LICENSE_REVOKED", "This license has been revoked by Justxsystems. Contact support.");
  }
  if (status === "suspended") {
    return deny("LICENSE_SUSPENDED", "This license is currently suspended. Contact Justxsystems billing or support.");
  }

  if (row.archived_at || String(row.approval_status ?? "approved") !== "approved") {
    return deny("PROFILE_INACTIVE", "The associated JBT Business Profile is inactive or archived.");
  }

  const validUntil = isoStr(row.valid_until) ?? new Date(0).toISOString();
  if (new Date(validUntil).getTime() <= Date.now()) {
    return deny("LICENSE_EXPIRED", `Your Justxsystems license expired on ${validUntil.slice(0, 10)}. Renew in JBT to restore login access.`);
  }

  const licensedProduct = String(row.product) as OnPremProduct;
  if (req.product !== "auto" && !productAllows(licensedProduct, req.product)) {
    return deny(
      "PRODUCT_MISMATCH",
      `This license is issued for ${licensedProduct.toUpperCase()} and cannot run ${req.product.toUpperCase()}.`,
    );
  }

  const boundInst = row.bound_installation_id ? String(row.bound_installation_id) : null;
  const boundFp = row.bound_fingerprint_hash ? String(row.bound_fingerprint_hash) : null;

  if (!boundInst) {
    if (req.mode !== "activate") {
      return deny("LICENSE_NOT_ACTIVATED", "This license has not been activated on this server yet. Complete first-run setup.");
    }
    await db.query(
      `UPDATE onprem_licenses
       SET bound_installation_id = :inst, bound_fingerprint_hash = :fp, bound_hostname = :host, bound_at = CURRENT_TIMESTAMP
       WHERE id = :id AND bound_installation_id IS NULL`,
      {
        id: licenseId,
        inst: req.installationId.slice(0, 64),
        fp: req.fingerprintHash.slice(0, 64),
        host: req.hostname ? req.hostname.slice(0, 255) : null,
      },
    );
  } else if (boundInst !== req.installationId || (boundFp && boundFp !== req.fingerprintHash)) {
    let authorizedRebindTokenId: number | null = null;
    if (req.mode === "activate" && req.installerToken?.trim()) {
      try {
        const tokHash = createHash("sha256").update(req.installerToken.trim(), "utf8").digest("hex");
        const [tokRows] = await db.query<RowDataPacket[]>(
          `SELECT id, organization_id, business_profile_id, license_id, status, expires_at
           FROM onprem_installer_tokens
           WHERE token_hash = :tokHash
           LIMIT 1`,
          { tokHash },
        );
        const tok = Array.isArray(tokRows) ? tokRows[0] : null;
        if (tok && String(tok.status) !== "revoked") {
          const expMs = new Date(String(tok.expires_at)).getTime();
          const matchesLicense =
            (tok.license_id != null && Number(tok.license_id) === licenseId) ||
            (Number(tok.organization_id) === Number(row.organization_id) &&
              Number(tok.business_profile_id) === Number(row.business_profile_id));
          if (!Number.isNaN(expMs) && expMs > Date.now() && matchesLicense) {
            authorizedRebindTokenId = Number(tok.id);
          }
        }
      } catch {
        authorizedRebindTokenId = null;
      }
    }

    if (authorizedRebindTokenId != null) {
      await db.query(
        `UPDATE onprem_licenses
         SET bound_installation_id = :inst, bound_fingerprint_hash = :fp, bound_hostname = :host, bound_at = CURRENT_TIMESTAMP
         WHERE id = :id`,
        {
          id: licenseId,
          inst: req.installationId.slice(0, 64),
          fp: req.fingerprintHash.slice(0, 64),
          host: req.hostname ? req.hostname.slice(0, 255) : null,
        },
      );
      await writeLicenseAudit(db, {
        licenseId,
        eventType: "binding_transferred",
        outcome: "ok",
        installationId: req.installationId,
        ip: req.ip ?? null,
        detail: {
          reason: "installer_token_rebind",
          previousInstallationId: boundInst,
          installerTokenId: authorizedRebindTokenId,
        },
      });
    } else {
      return deny(
        req.mode === "activate" ? "LICENSE_ALREADY_BOUND" : "INSTALLATION_MISMATCH",
        "This license is bound to a different server installation. Ask a JBT Platform Admin to reset hardware binding for server migration.",
      );
    }
  }

  const maxUsers = Number(row.max_users ?? 15);
  const activeUsers = Math.max(0, Math.floor(req.activeUserCount ?? 0));
  if (activeUsers > maxUsers) {
    return deny(
      "SEAT_LIMIT_EXCEEDED",
      `Active users (${activeUsers}) exceed your licensed seat limit (${maxUsers}). Deactivate unused accounts or upgrade seats in JBT.`,
    );
  }

  const maxBranches = Number(row.max_branches ?? 1);
  const branchCount = Math.max(0, Math.floor(req.branchCount ?? 0));
  if (branchCount > maxBranches) {
    return deny(
      "BRANCH_LIMIT_EXCEEDED",
      `Configured branches (${branchCount}) exceed your licensed limit (${maxBranches}).`,
    );
  }

  const orgId = Number(row.organization_id);
  const profileId = Number(row.business_profile_id);
  const [imsModules, features, onPremToolIds, keyPair] = await Promise.all([
    opts?.loadImsModules
      ? opts.loadImsModules(profileId)
      : getProfileImsModules(db, profileId).catch(() => null),
    opts?.loadFeatures
      ? opts.loadFeatures(orgId)
      : getOrgFeatureSwitches(orgId).catch(() => ({} as Record<string, boolean>)),
    listActiveOnPremToolIds(db, orgId).catch(() => [] as string[]),
    opts?.keyPair ? Promise.resolve(opts.keyPair) : getLicenseAuthorityKeyPair(db),
  ]);

  const licensedToolIds = expandOnPremLicensedToolIds(enabledProductsFor(licensedProduct), {
    onPremToolIds,
    features,
  });

  const { token, lease } = signLicenseLease(
    {
      licenseId,
      installationId: req.installationId,
      fingerprintHash: req.fingerprintHash,
      nonce: req.nonce,
      organizationId: orgId,
      organizationName: String(row.organization_name ?? ""),
      businessProfileId: profileId,
      businessName: String(row.business_name ?? ""),
      gstin: row.gstin == null ? null : String(row.gstin),
      product: licensedProduct,
      status: "active",
      validUntil,
      maxUsers,
      maxBranches,
      graceHours: Number(row.grace_hours ?? 24),
      leaseTtlHours: Number(row.lease_ttl_hours ?? 4),
      imsModules,
      features,
      licensedToolIds,
    },
    keyPair,
  );

  await db
    .query(
      `UPDATE onprem_licenses
       SET last_verified_at = CURRENT_TIMESTAMP,
           last_app_version = COALESCE(:appVersion, last_app_version),
           last_active_users = :activeUsers,
           last_ip = COALESCE(:ip, last_ip)
       WHERE id = :id`,
      {
        id: licenseId,
        appVersion: req.appVersion ? req.appVersion.slice(0, 48) : null,
        activeUsers,
        ip: req.ip ? req.ip.slice(0, 64) : null,
      },
    )
    .catch(() => undefined);

  await writeLicenseAudit(db, {
    licenseId,
    eventType: req.mode === "activate" ? "activated" : req.mode === "heartbeat" ? "heartbeat" : "verified",
    outcome: "ok",
    installationId: req.installationId,
    activeUsers,
    appVersion: req.appVersion ?? null,
    ip: req.ip ?? null,
    detail: { mode: req.mode, requestedProduct: req.product },
  });

  const [latestRelease, logoPush] = await Promise.all([
    getLatestOnPremRelease(db).catch(() => null),
    resolveCompanyLogoForPush(row.logo_data_url == null ? null : String(row.logo_data_url), {
      currentLogoSha256: req.currentLogoSha256 ?? null,
      readLocalFile: opts?.readLocalFile,
    }).catch(() => ({ logoSha256: null, logoMime: null })),
  ]);

  const companyProfile: OnPremCompanyProfilePush = {
    businessName: row.business_name == null ? null : String(row.business_name),
    gstin: row.gstin == null ? null : String(row.gstin),
    pan: row.pan == null ? null : String(row.pan),
    state: row.state == null ? null : String(row.state),
    stateCode: row.state_code == null ? null : String(row.state_code),
    addressLine1: row.address_line1 == null ? null : String(row.address_line1),
    addressLine2: row.address_line2 == null ? null : String(row.address_line2),
    phone: row.phone == null ? null : String(row.phone),
    email: row.email == null ? null : String(row.email),
    ...logoPush,
  };

  const regUser = process.env.ONPREM_REGISTRY_USER?.trim();
  const regToken = process.env.ONPREM_REGISTRY_TOKEN?.trim();
  const registry =
    regUser && regToken
      ? { server: process.env.ONPREM_REGISTRY_SERVER?.trim() || "ghcr.io", username: regUser, token: regToken }
      : null;

  return {
    valid: true,
    leaseToken: token,
    lease,
    publicKeyPem: keyPair.publicKeyPem,
    kid: keyPair.kid,
    serverTime: lease.serverTime,
    latestAppVersion: latestRelease?.version ?? process.env.ONPREM_LATEST_VERSION?.trim() ?? null,
    releaseNotesUrl: latestRelease?.releaseNotesUrl ?? process.env.ONPREM_RELEASE_NOTES_URL?.trim() ?? null,
    latestRelease,
    companyProfile,
    ...(registry ? { registry } : {}),
  };
}
