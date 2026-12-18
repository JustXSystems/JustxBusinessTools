import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import { INNODB_UTF8MB4_UNICODE } from "./mysql-charset.js";
import {
  getLicenseAuthorityKeyPair,
  issueOnPremLicense,
  rotateOnPremLicenseKey,
} from "./onprem-licenses.js";
import type { LicenseKeyPair, OnPremProduct } from "./onprem-license-crypto.js";
import { decryptOnPremSecret, encryptOnPremSecret } from "../onprem/secrets.js";
import { getToolPackage } from "./tool-packages/index.js";
import { listActiveOnPremToolIds } from "./onprem-tool-licenses.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

export type InstallerPackagePin = {
  toolId: string;
  version: string;
};

/** Display row for an On-Prem–entitled tool/package on the install-kit portal. */
export type InstallerEntitledPackage = {
  toolId: string;
  name: string;
  category: string;
  icon: string;
};

export type InstallerEligibility = {
  eligible: boolean;
  subscribedIms: boolean;
  subscribedBos: boolean;
  /** True when Host kit is unlocked by a-la-carte On-Prem packages (not only IMS/BOS suites). */
  hostPackageEligible: boolean;
  /** On-Prem capable tool ids entitled for this org (suite cores + onprem_tool_licenses). */
  entitledPackageIds: string[];
  /** Same entitlements with display metadata for the install-kit inventory. */
  entitledPackages: InstallerEntitledPackage[];
  recommendedProduct: OnPremProduct | null;
  availableProducts: OnPremProduct[];
  validUntil: string | null;
  organizationId: number;
  organizationName: string;
  businessProfileId: number;
  businessName: string;
  gstin: string | null;
  existingOnPremLicenseCount: number;
};

const SUITE_PACKAGE_FALLBACKS: Record<string, Omit<InstallerEntitledPackage, "toolId">> = {
  imsdealer: {
    name: "Inventory Management System",
    category: "Suites",
    icon: "/icons/IMS/justx-invoice-icon.svg",
  },
  ims: {
    name: "Inventory Management System",
    category: "Suites",
    icon: "/icons/IMS/justx-invoice-icon.svg",
  },
  bos: {
    name: "Business Operating System",
    category: "Suites",
    icon: "/icons/BOS/png/app-light/bos-app-light-64.png",
  },
};

/** Resolve display metadata for an entitled On-Prem tool id. */
export function describeInstallerEntitledPackage(toolId: string): InstallerEntitledPackage {
  const id = String(toolId || "").trim().toLowerCase();
  const pkg = getToolPackage(id);
  if (pkg) {
    return {
      toolId: pkg.toolId,
      name: pkg.name,
      category: pkg.ui.category || "Tools",
      icon: pkg.ui.icon || "/icons/justx-logo.png",
    };
  }
  const fallback = SUITE_PACKAGE_FALLBACKS[id];
  if (fallback) return { toolId: id, ...fallback };
  return {
    toolId: id,
    name: id,
    category: "Tools",
    icon: "/icons/justx-logo.png",
  };
}

export type InstallerSessionRecord = {
  id: number;
  tokenPrefix: string;
  organizationId: number;
  organizationName: string | null;
  businessProfileId: number;
  businessName: string | null;
  product: OnPremProduct;
  licenseId: number | null;
  status: string;
  currentStage: string | null;
  progressPct: number;
  targetOs: string | null;
  targetArch: string | null;
  targetHostname: string | null;
  installedUrl: string | null;
  lastError: string | null;
  expiresAt: string;
  consumedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type InstallerReleaseManifest = {
  manifestVersion: 1;
  generatedAt: string;
  appVersion: string;
  product: OnPremProduct;
  licenseServerUrl: string;
  publicKeyPem: string;
  kid: string;
  organization: {
    organizationName: string;
    businessName: string;
    gstin: string | null;
    state: string | null;
    stateCode: string | null;
    addressLine1: string | null;
    phone: string | null;
    email: string | null;
  };
  activation: {
    licenseKey: string | null;
    licenseKeyPrefix: string | null;
    autoActivate: boolean;
  };
  dockerImages: {
    api: string;
    web: string;
    mysql: string;
    caddy: string;
  };
  /**
   * Optional read-only registry credentials, present only when the container images are private
   * (ONPREM_REGISTRY_USER + ONPREM_REGISTRY_TOKEN set on the JBT server). The installer runs
   * `docker login` for the pull and logs out right after. Never log or display `token`.
   */
  registry?: { server: string; username: string; token: string };
  /**
   * Package pins for the Justx Host — lease/tool versions the appliance should activate.
   * Host syncs these into `host_tool_packages` after activation.
   */
  packagePins?: InstallerPackagePin[];
  artifacts: {
    bundleUrl: string;
    bundleSha256: string;
    engineUrl: string;
    engineSha256: string | null;
  };
  telemetryUrl: string;
  signature: string;
};

/** Build Host package pins from entitled tool ids (registry versions). */
export function buildInstallerPackagePins(toolIds: ReadonlyArray<string>): InstallerPackagePin[] {
  const pins: InstallerPackagePin[] = [];
  const seen = new Set<string>();
  for (const raw of toolIds) {
    const toolId = String(raw || "").trim();
    if (!toolId || seen.has(toolId)) continue;
    const pkg = getToolPackage(toolId);
    if (!pkg?.deployments.includes("onprem")) continue;
    seen.add(toolId);
    pins.push({ toolId, version: pkg.version });
  }
  return pins.sort((a, b) => a.toolId.localeCompare(b.toolId));
}

let installerSchemaReady = false;

function isoStr(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

export function hashInstallerToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

export function generateInstallerTokenString(): { plaintext: string; prefix: string; hash: string } {
  const hex = crypto.randomBytes(24).toString("hex");
  const plaintext = `jbt_inst_${hex}`;
  return {
    plaintext,
    prefix: plaintext.slice(0, 17),
    hash: hashInstallerToken(plaintext),
  };
}

export async function ensureInstallerKitSchema(db: Pool = pool): Promise<void> {
  if (installerSchemaReady && db === pool) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS onprem_installer_tokens (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      token_prefix VARCHAR(24) NOT NULL,
      token_hash CHAR(64) NOT NULL,
      organization_id INT UNSIGNED NOT NULL,
      business_profile_id INT UNSIGNED NOT NULL,
      created_by_user_id INT UNSIGNED NULL,
      product VARCHAR(16) NOT NULL,
      license_id BIGINT UNSIGNED NULL,
      license_key_enc TEXT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'issued',
      current_stage VARCHAR(64) NULL,
      progress_pct TINYINT UNSIGNED NOT NULL DEFAULT 0,
      target_os VARCHAR(32) NULL,
      target_arch VARCHAR(32) NULL,
      target_hostname VARCHAR(255) NULL,
      installed_url VARCHAR(500) NULL,
      last_error VARCHAR(500) NULL,
      expires_at TIMESTAMP NOT NULL,
      consumed_at TIMESTAMP NULL,
      completed_at TIMESTAMP NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_onprem_installer_token_hash (token_hash),
      KEY idx_onprem_installer_org (organization_id, created_at),
      KEY idx_onprem_installer_status (status, updated_at)
    ) ${INNODB_UTF8MB4_UNICODE}
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS onprem_installer_events (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      token_id BIGINT UNSIGNED NOT NULL,
      stage VARCHAR(64) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'info',
      progress_pct TINYINT UNSIGNED NOT NULL DEFAULT 0,
      message VARCHAR(500) NULL,
      detail_json JSON NULL,
      ip VARCHAR(64) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_onprem_installer_events_token (token_id, created_at)
    ) ${INNODB_UTF8MB4_UNICODE}
  `);
  if (db === pool) installerSchemaReady = true;
}

/**
 * Determine whether the customer's workspace may download the Justx Host Slim Installation Kit.
 * Unlocks via IMS/BOS suite subscription, existing On-Prem license, or a-la-carte On-Prem packages.
 */
export async function resolveSubscribedErpEligibility(input: {
  organizationId: number;
  businessProfileId: number;
  db?: Pool;
}): Promise<InstallerEligibility> {
  const db = input.db ?? pool;
  const [bpRows] = await db.query<RowDataPacket[]>(
    `SELECT bp.id, bp.organization_id, bp.business_name, bp.gstin, o.name AS organization_name
     FROM business_profiles bp
     LEFT JOIN organizations o ON o.id = bp.organization_id
     WHERE bp.id = :profileId LIMIT 1`,
    { profileId: input.businessProfileId },
  );
  const bp = Array.isArray(bpRows) ? bpRows[0] : null;
  const orgId = Number(bp?.organization_id ?? input.organizationId);

  let subscribedIms = false;
  let subscribedBos = false;
  let latestValidUntilMs = 0;
  const entitled = new Set<string>();

  // 1. Active SaaS tool subscriptions on this profile (suite cores unlock Host)
  try {
    const [toolRows] = await db.query<RowDataPacket[]>(
      `SELECT tool_id, current_period_end
       FROM profile_tool_licenses
       WHERE business_profile_id = :profileId
         AND status = 'active'
         AND (current_period_end IS NULL OR current_period_end > CURRENT_TIMESTAMP)`,
      { profileId: input.businessProfileId },
    );
    for (const r of Array.isArray(toolRows) ? toolRows : []) {
      const tid = String(r.tool_id ?? "").toLowerCase();
      if (tid === "imsdealer" || tid === "ims") {
        subscribedIms = true;
        entitled.add("imsdealer");
      }
      if (tid === "bos") {
        subscribedBos = true;
        entitled.add("bos");
      }
      if (r.current_period_end) {
        const ms = new Date(String(r.current_period_end)).getTime();
        if (!Number.isNaN(ms) && ms > latestValidUntilMs) latestValidUntilMs = ms;
      }
    }
  } catch {
    /* ignore if table absent in minimal unit tests */
  }

  // 2. Active On-Premise licenses for this organization
  let existingOnPremLicenseCount = 0;
  try {
    const [licRows] = await db.query<RowDataPacket[]>(
      `SELECT id, product, valid_until
       FROM onprem_licenses
       WHERE organization_id = :orgId
         AND status = 'active'
         AND valid_until > CURRENT_TIMESTAMP`,
      { orgId },
    );
    const activeLics = Array.isArray(licRows) ? licRows : [];
    existingOnPremLicenseCount = activeLics.length;
    for (const l of activeLics) {
      const p = String(l.product ?? "").toLowerCase();
      if (p === "ims" || p === "suite") {
        subscribedIms = true;
        entitled.add("imsdealer");
      }
      if (p === "bos" || p === "suite") {
        subscribedBos = true;
        entitled.add("bos");
      }
      if (l.valid_until) {
        const ms = new Date(String(l.valid_until)).getTime();
        if (!Number.isNaN(ms) && ms > latestValidUntilMs) latestValidUntilMs = ms;
      }
    }
  } catch {
    /* ignore */
  }

  // 3. A-la-carte On-Prem packages (quotationv1, erp-*, etc.) — unlock Host without a suite seat
  try {
    const aLaCarte = await listActiveOnPremToolIds(db, orgId);
    for (const id of aLaCarte) {
      const pkg = getToolPackage(id);
      if (pkg?.deployments.includes("onprem")) entitled.add(id);
    }
  } catch {
    /* ignore if table absent in minimal unit tests */
  }

  const entitledPackageIds = [...entitled].sort();
  const entitledPackages = entitledPackageIds.map(describeInstallerEntitledPackage);
  const hostPackageEligible = entitledPackageIds.some((id) => id !== "imsdealer" && id !== "ims" && id !== "bos");
  const eligible = subscribedIms || subscribedBos || entitledPackageIds.length > 0;

  let recommendedProduct: OnPremProduct | null =
    subscribedIms && subscribedBos ? "suite" : subscribedIms ? "ims" : subscribedBos ? "bos" : null;
  // Native / modular packages only → install Justx Host with IMS shell image (APP_PRODUCT still follows lease).
  if (!recommendedProduct && entitledPackageIds.length > 0) {
    recommendedProduct = "ims";
  }

  const availableProducts: OnPremProduct[] = [];
  if (subscribedIms && subscribedBos) {
    availableProducts.push("suite", "ims", "bos");
  } else if (subscribedIms) {
    availableProducts.push("ims");
  } else if (subscribedBos) {
    availableProducts.push("bos");
  } else if (entitledPackageIds.length > 0) {
    availableProducts.push("ims");
  }

  return {
    eligible,
    subscribedIms,
    subscribedBos,
    hostPackageEligible,
    entitledPackageIds,
    entitledPackages,
    recommendedProduct,
    availableProducts,
    validUntil: latestValidUntilMs > 0 ? new Date(latestValidUntilMs).toISOString() : null,
    organizationId: orgId,
    organizationName: String(bp?.organization_name ?? ""),
    businessProfileId: input.businessProfileId,
    businessName: String(bp?.business_name ?? ""),
    gstin: bp?.gstin == null ? null : String(bp.gstin),
    existingOnPremLicenseCount,
  };
}

/**
 * Create a short-lived (24h) signed bootstrap token for the slim installer kit.
 * Automatically provisions a dedicated On-Premise License Key matching the customer's
 * subscribed SKU & validity window so the installer auto-activates without copy-paste.
 */
export async function generateInstallerKitToken(input: {
  organizationId: number;
  businessProfileId: number;
  actorUserId?: number | null;
  product?: OnPremProduct;
  expiresInHours?: number;
  allowUnverifiedAdmin?: boolean;
  ip?: string | null;
  db?: Pool;
  encryptionKey?: string;
}): Promise<{
  tokenId: number;
  token: string;
  tokenPrefix: string;
  product: OnPremProduct;
  licenseId: number | null;
  licenseKeyPrefix: string | null;
  expiresAt: string;
}> {
  const db = input.db ?? pool;
  await ensureInstallerKitSchema(db);

  const elig = await resolveSubscribedErpEligibility({
    organizationId: input.organizationId,
    businessProfileId: input.businessProfileId,
    db,
  });

  if (!elig.eligible && !input.allowUnverifiedAdmin) {
    throw Object.assign(
      new Error("Subscribe to Inventory Management System, Business Operating System, or Both before downloading the ERP Installation Kit."),
      { status: 403, code: "SUBSCRIPTION_REQUIRED" },
    );
  }

  const product: OnPremProduct = input.product ?? elig.recommendedProduct ?? "ims";
  if (!input.allowUnverifiedAdmin && !elig.availableProducts.includes(product)) {
    throw Object.assign(
      new Error(`Your current subscription does not include ${product.toUpperCase()}.`),
      { status: 403, code: "PRODUCT_NOT_SUBSCRIBED" },
    );
  }

  // Reuse an existing active On-Prem license when possible (avoids license sprawl on every kit download).
  const minValidMs = Date.now() + 30 * 86_400_000;
  const subValidMs = elig.validUntil ? new Date(elig.validUntil).getTime() : Date.now() + 365 * 86_400_000;
  const validUntil = new Date(Math.max(minValidMs, subValidMs));

  let licenseId: number | null = null;
  let licenseKeyPlain: string | null = null;
  let licenseKeyPrefix: string | null = null;

  try {
    const [existingRows] = await db.query<RowDataPacket[]>(
      `SELECT id, product, license_key_prefix
       FROM onprem_licenses
       WHERE organization_id = :orgId
         AND status = 'active'
         AND valid_until > CURRENT_TIMESTAMP
         AND (
           product = :product
           OR (:product IN ('ims', 'bos') AND product = 'suite')
         )
       ORDER BY
         CASE WHEN product = :product THEN 0 ELSE 1 END,
         id DESC
       LIMIT 1`,
      { orgId: elig.organizationId, product },
    );
    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    if (existing) {
      licenseId = Number(existing.id);
      licenseKeyPrefix = existing.license_key_prefix == null ? null : String(existing.license_key_prefix);
      const [priorTok] = await db.query<RowDataPacket[]>(
        `SELECT license_key_enc
         FROM onprem_installer_tokens
         WHERE license_id = :licenseId
           AND license_key_enc IS NOT NULL
           AND license_key_enc <> ''
         ORDER BY id DESC
         LIMIT 1`,
        { licenseId },
      );
      const enc = Array.isArray(priorTok) ? priorTok[0]?.license_key_enc : null;
      if (enc) {
        try {
          licenseKeyPlain = decryptOnPremSecret(String(enc), input.encryptionKey);
        } catch {
          licenseKeyPlain = null;
        }
      }
      // Always keep auto-activation working: rotate key when plaintext cannot be recovered.
      if (!licenseKeyPlain) {
        const rotated = await rotateOnPremLicenseKey(licenseId, {
          actorUserId: input.actorUserId ?? null,
          ip: input.ip ?? null,
          db,
        });
        if (rotated) {
          licenseKeyPlain = rotated.licenseKey;
          licenseKeyPrefix = rotated.license.licenseKeyPrefix;
        }
      }
      // Extend On-Prem validity to match renewed SaaS window.
      await db.query(
        `UPDATE onprem_licenses
         SET valid_until = CASE
           WHEN valid_until IS NULL OR valid_until < :validUntil THEN :validUntil
           ELSE valid_until
         END,
         status = CASE WHEN status = 'suspended' THEN 'active' ELSE status END
         WHERE id = :licenseId`,
        { licenseId, validUntil },
      );
    }
  } catch {
    /* fall through to issue */
  }

  if (licenseId == null) {
    const issuedLic = await issueOnPremLicense(
      {
        businessProfileId: input.businessProfileId,
        product,
        validUntil,
        maxUsers: 25,
        maxBranches: 5,
        graceHours: 24,
        leaseTtlHours: 4,
        label: `Auto-Installer Kit (${product.toUpperCase()})`,
        actorUserId: input.actorUserId ?? null,
        ip: input.ip ?? null,
      },
      db,
    );
    licenseId = issuedLic.license.id;
    licenseKeyPlain = issuedLic.licenseKey;
    licenseKeyPrefix = issuedLic.license.licenseKeyPrefix;
  }

  const gen = generateInstallerTokenString();
  const hours = Math.max(1, Math.min(168, Math.floor(input.expiresInHours ?? 24)));
  const expiresAt = new Date(Date.now() + hours * 3_600_000);
  const licKeyEnc = licenseKeyPlain ? encryptOnPremSecret(licenseKeyPlain, input.encryptionKey) : null;

  const [res] = await db.query(
    `INSERT INTO onprem_installer_tokens
       (token_prefix, token_hash, organization_id, business_profile_id, created_by_user_id,
        product, license_id, license_key_enc, status, current_stage, progress_pct, expires_at)
     VALUES
       (:prefix, :hash, :orgId, :profileId, :actorUserId,
        :product, :licenseId, :licKeyEnc, 'issued', 'kit_generated', 5, :expiresAt)`,
    {
      prefix: gen.prefix,
      hash: gen.hash,
      orgId: elig.organizationId,
      profileId: input.businessProfileId,
      actorUserId: input.actorUserId ?? null,
      product,
      licenseId,
      licKeyEnc,
      expiresAt,
    },
  );
  const tokenId = Number((res as { insertId: number }).insertId);

  await db
    .query(
      `INSERT INTO onprem_installer_events (token_id, stage, status, progress_pct, message, ip)
       VALUES (:tokenId, 'kit_generated', 'ok', 5, :msg, :ip)`,
      {
        tokenId,
        msg: `Installation kit generated for ${product.toUpperCase()}`,
        ip: input.ip ? input.ip.slice(0, 64) : null,
      },
    )
    .catch(() => undefined);

  return {
    tokenId,
    token: gen.plaintext,
    tokenPrefix: gen.prefix,
    product,
    licenseId,
    licenseKeyPrefix,
    expiresAt: expiresAt.toISOString(),
  };
}

const DEPLOY_BUNDLE_FILES = [
  "docker-compose.yml",
  ".env.onprem.example",
  "Caddyfile.example",
  "nginx.onprem.conf.example",
  "upgrade.sh",
] as const;

/** Read the live `deploy/onprem/*` templates (or packaged `installer/onprem-bundle/*` mirror) and compute their deterministic SHA-256 digest. */
export async function buildDeployBundlePayload(): Promise<{
  version: string;
  files: Record<string, string>;
  sha256: string;
}> {
  const candidates = [
    path.join(repoRoot, "deploy", "onprem"),
    path.join(repoRoot, "installer", "onprem-bundle"),
  ];
  const files: Record<string, string> = {};
  for (const dir of candidates) {
    for (const name of DEPLOY_BUNDLE_FILES) {
      if (files[name] !== undefined) continue;
      try {
        files[name] = await readFile(path.join(dir, name), "utf8");
      } catch {
        /* optional file */
      }
    }
    if (files["docker-compose.yml"]) break;
  }
  const version = process.env.ONPREM_LATEST_VERSION?.trim() || "2026.12.0";
  const canonical = JSON.stringify({ version, files });
  const sha256 = crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
  return { version, files, sha256 };
}

/** Read `installer/engine.mjs` source + SHA-256 if present on disk. */
export async function readInstallerEngineAsset(): Promise<{ content: string; sha256: string } | null> {
  try {
    const content = await readFile(path.join(repoRoot, "installer", "engine.mjs"), "utf8");
    const sha256 = crypto.createHash("sha256").update(content, "utf8").digest("hex");
    return { content, sha256 };
  } catch {
    return null;
  }
}

/** Read-only pull credentials for private GHCR images (optional — not needed when packages are public). */
export function registryCredentialsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): { server: string; username: string; token: string } | null {
  const username = env.ONPREM_REGISTRY_USER?.trim();
  const token = env.ONPREM_REGISTRY_TOKEN?.trim();
  if (!username || !token) return null;
  return { server: env.ONPREM_REGISTRY_SERVER?.trim() || "ghcr.io", username, token };
}

export function signManifestPayload(payloadWithoutSig: Omit<InstallerReleaseManifest, "signature">, keyPair: LicenseKeyPair): string {
  const priv = crypto.createPrivateKey(keyPair.privateKeyPem);
  return crypto.sign(null, Buffer.from(JSON.stringify(payloadWithoutSig), "utf8"), priv).toString("base64url");
}

export function verifyManifestSignature(manifest: InstallerReleaseManifest, publicKeyPem: string): boolean {
  try {
    const { signature, ...unsigned } = manifest;
    const pub = crypto.createPublicKey(publicKeyPem);
    return crypto.verify(
      null,
      Buffer.from(JSON.stringify(unsigned), "utf8"),
      pub,
      Buffer.from(signature, "base64url"),
    );
  } catch {
    return false;
  }
}

/**
 * Exchange a short-lived bootstrap token for the Ed25519-signed Release Manifest,
 * SHA-256 verified artifact URLs, org defaults, and one-time activation key.
 */
export async function exchangeBootstrapTokenForManifest(input: {
  token: string;
  baseUrl: string;
  os?: string | null;
  arch?: string | null;
  hostname?: string | null;
  ip?: string | null;
  db?: Pool;
  keyPair?: LicenseKeyPair;
  encryptionKey?: string;
}): Promise<
  | { ok: true; tokenId: number; manifest: InstallerReleaseManifest }
  | { ok: false; status: number; code: string; error: string }
> {
  const db = input.db ?? pool;
  await ensureInstallerKitSchema(db);

  const hash = hashInstallerToken(input.token);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT t.*, bp.business_name, bp.gstin, bp.state, bp.state_code, bp.address_line1, bp.phone, bp.email,
            o.name AS organization_name, l.license_key_prefix
     FROM onprem_installer_tokens t
     LEFT JOIN business_profiles bp ON bp.id = t.business_profile_id
     LEFT JOIN organizations o ON o.id = t.organization_id
     LEFT JOIN onprem_licenses l ON l.id = t.license_id
     WHERE t.token_hash = :hash
     LIMIT 1`,
    { hash },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    return { ok: false, status: 404, code: "INSTALLER_TOKEN_INVALID", error: "Invalid or unknown installation token." };
  }
  if (String(row.status) === "revoked") {
    return { ok: false, status: 403, code: "INSTALLER_TOKEN_REVOKED", error: "This installation kit token has been revoked." };
  }
  const expMs = new Date(String(row.expires_at)).getTime();
  if (Number.isNaN(expMs) || expMs <= Date.now()) {
    return {
      ok: false,
      status: 410,
      code: "INSTALLER_TOKEN_EXPIRED",
      error: "This installation kit token has expired. Download a fresh slim kit from JBT Subscription.",
    };
  }

  const tokenId = Number(row.id);
  const [bundle, engine, keyPair] = await Promise.all([
    buildDeployBundlePayload(),
    readInstallerEngineAsset(),
    input.keyPair ? Promise.resolve(input.keyPair) : getLicenseAuthorityKeyPair(db),
  ]);

  let licenseKey: string | null = null;
  let recoveredPrefix: string | null = null;
  if (row.license_key_enc) {
    try {
      licenseKey = decryptOnPremSecret(String(row.license_key_enc), input.encryptionKey);
    } catch {
      licenseKey = null;
    }
  }
  if (!licenseKey) {
    const recovered = await recoverInstallerLicenseKey(row, db, input.encryptionKey);
    if (recovered) {
      licenseKey = recovered.licenseKey;
      recoveredPrefix = recovered.licenseKeyPrefix;
    }
  }

  const origin = input.baseUrl.replace(/\/+$/, "");

  async function recoverInstallerLicenseKey(
    tokenRow: RowDataPacket,
    conn: Pool,
    encryptionKey?: string,
  ): Promise<{ licenseKey: string; licenseKeyPrefix: string | null } | null> {
    const licenseId = tokenRow.license_id == null ? null : Number(tokenRow.license_id);
    if (!licenseId) return null;
    try {
      const [priorTok] = await conn.query<RowDataPacket[]>(
        `SELECT license_key_enc
         FROM onprem_installer_tokens
         WHERE license_id = :licenseId
           AND id <> :tokenId
           AND license_key_enc IS NOT NULL
           AND license_key_enc <> ''
         ORDER BY id DESC
         LIMIT 1`,
        { licenseId, tokenId: Number(tokenRow.id) },
      );
      const enc = Array.isArray(priorTok) ? priorTok[0]?.license_key_enc : null;
      if (enc) {
        try {
          const licenseKey = decryptOnPremSecret(String(enc), encryptionKey);
          if (licenseKey) {
            await conn.query(`UPDATE onprem_installer_tokens SET license_key_enc = :enc WHERE id = :tokenId`, {
              enc,
              tokenId: Number(tokenRow.id),
            });
            return {
              licenseKey,
              licenseKeyPrefix: tokenRow.license_key_prefix == null ? null : String(tokenRow.license_key_prefix),
            };
          }
        } catch {
          /* sibling ciphertext unreadable; rotate below */
        }
      }
      const rotated = await rotateOnPremLicenseKey(licenseId, { db: conn });
      if (!rotated) return null;
      const freshEnc = encryptOnPremSecret(rotated.licenseKey, encryptionKey);
      await conn.query(`UPDATE onprem_installer_tokens SET license_key_enc = :enc WHERE id = :tokenId`, {
        enc: freshEnc,
        tokenId: Number(tokenRow.id),
      });
      return { licenseKey: rotated.licenseKey, licenseKeyPrefix: rotated.license.licenseKeyPrefix };
    } catch {
      return null;
    }
  }
  const unsigned: Omit<InstallerReleaseManifest, "signature"> = {
    manifestVersion: 1,
    generatedAt: new Date().toISOString(),
    appVersion: bundle.version,
    product: String(row.product || "ims") as OnPremProduct,
    licenseServerUrl: origin,
    publicKeyPem: keyPair.publicKeyPem,
    kid: keyPair.kid,
    organization: {
      organizationName: String(row.organization_name ?? row.business_name ?? ""),
      businessName: String(row.business_name ?? ""),
      gstin: row.gstin == null ? null : String(row.gstin),
      state: row.state == null ? null : String(row.state),
      stateCode: row.state_code == null ? null : String(row.state_code),
      addressLine1: row.address_line1 == null ? null : String(row.address_line1),
      phone: row.phone == null ? null : String(row.phone),
      email: row.email == null ? null : String(row.email),
    },
    activation: {
      licenseKey,
      licenseKeyPrefix: recoveredPrefix ?? (row.license_key_prefix == null ? null : String(row.license_key_prefix)),
      autoActivate: Boolean(licenseKey),
    },
    dockerImages: {
      api: process.env.ONPREM_API_IMAGE?.trim() || "ghcr.io/justxsystems/justx-onprem-api:latest",
      // CI (onprem-build.yml) publishes one web image per SKU: justx-onprem-web:<ims|bos|suite>-latest.
      // There is no bare ":latest" web tag, so pulling it can never succeed.
      web:
        process.env.ONPREM_WEB_IMAGE?.trim() ||
        `ghcr.io/justxsystems/justx-onprem-web:${String(row.product || "ims")}-latest`,
      mysql: "mysql:8.4",
      caddy: "caddy:2-alpine",
    },
    ...(registryCredentialsFromEnv() ? { registry: registryCredentialsFromEnv()! } : {}),
    packagePins: await (async () => {
      try {
        const orgId = Number(row.organization_id ?? 0);
        const aLaCarte = orgId > 0 ? await listActiveOnPremToolIds(db, orgId) : [];
        const product = String(row.product || "ims").toLowerCase();
        const suiteCores: string[] = [];
        if (product === "ims" || product === "suite") suiteCores.push("imsdealer");
        if (product === "bos" || product === "suite") suiteCores.push("bos");
        return buildInstallerPackagePins([...suiteCores, ...aLaCarte]);
      } catch {
        return buildInstallerPackagePins([]);
      }
    })(),
    artifacts: {
      bundleUrl: `${origin}/api/installer/v1/bundle`,
      bundleSha256: bundle.sha256,
      engineUrl: `${origin}/api/installer/v1/engine.mjs`,
      engineSha256: engine?.sha256 ?? null,
    },
    telemetryUrl: `${origin}/api/installer/v1/telemetry`,
  };

  const signature = signManifestPayload(unsigned, keyPair);
  const manifest: InstallerReleaseManifest = { ...unsigned, signature };

  await db
    .query(
      `UPDATE onprem_installer_tokens
       SET status = CASE WHEN status = 'issued' THEN 'downloading' ELSE status END,
           current_stage = 'manifest_verified',
           progress_pct = GREATEST(progress_pct, 10),
           target_os = COALESCE(:os, target_os),
           target_arch = COALESCE(:arch, target_arch),
           target_hostname = COALESCE(:hostname, target_hostname),
           consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP)
       WHERE id = :tokenId`,
      {
        tokenId,
        os: input.os ? input.os.slice(0, 32) : null,
        arch: input.arch ? input.arch.slice(0, 32) : null,
        hostname: input.hostname ? input.hostname.slice(0, 255) : null,
      },
    )
    .catch(() => undefined);

  await db
    .query(
      `INSERT INTO onprem_installer_events (token_id, stage, status, progress_pct, message, ip)
       VALUES (:tokenId, 'manifest_verified', 'ok', 10, 'Installer verified bootstrap token & downloaded signed manifest', :ip)`,
      { tokenId, ip: input.ip ? input.ip.slice(0, 64) : null },
    )
    .catch(() => undefined);

  return { ok: true, tokenId, manifest };
}

/** Record real-time installer progress from the customer's machine back to JBT Online. */
export async function recordInstallerTelemetry(input: {
  token: string;
  stage: string;
  status?: "info" | "ok" | "warn" | "error";
  progressPct?: number;
  message?: string | null;
  os?: string | null;
  arch?: string | null;
  hostname?: string | null;
  installedUrl?: string | null;
  error?: string | null;
  detail?: Record<string, unknown> | null;
  ip?: string | null;
  db?: Pool;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  const db = input.db ?? pool;
  await ensureInstallerKitSchema(db);

  const hash = hashInstallerToken(input.token);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id, status FROM onprem_installer_tokens WHERE token_hash = :hash LIMIT 1`,
    { hash },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return { ok: false, status: 404, error: "Invalid installer token" };

  const tokenId = Number(row.id);
  const pct = Math.max(0, Math.min(100, Math.floor(input.progressPct ?? 0)));
  const isCompleted = input.stage === "completed" || pct === 100;
  const isFailed = input.stage === "failed" || input.status === "error";
  const nextStatus = isCompleted ? "completed" : isFailed ? "failed" : "installing";

  await db.query(
    `UPDATE onprem_installer_tokens
     SET status = :nextStatus,
         current_stage = :stage,
         progress_pct = CASE WHEN :isFailed = 1 THEN progress_pct ELSE GREATEST(progress_pct, :pct) END,
         target_os = COALESCE(:os, target_os),
         target_arch = COALESCE(:arch, target_arch),
         target_hostname = COALESCE(:hostname, target_hostname),
         installed_url = COALESCE(:installedUrl, installed_url),
         last_error = :lastError,
         license_key_enc = license_key_enc,
         completed_at = CASE WHEN :isCompleted = 1 THEN CURRENT_TIMESTAMP ELSE completed_at END
     WHERE id = :tokenId`,
    {
      tokenId,
      nextStatus,
      stage: input.stage.slice(0, 64),
      isFailed: isFailed ? 1 : 0,
      isCompleted: isCompleted ? 1 : 0,
      pct,
      os: input.os ? input.os.slice(0, 32) : null,
      arch: input.arch ? input.arch.slice(0, 32) : null,
      hostname: input.hostname ? input.hostname.slice(0, 255) : null,
      installedUrl: input.installedUrl ? input.installedUrl.slice(0, 500) : null,
      lastError: input.error ? input.error.slice(0, 500) : null,
    },
  );

  await db.query(
    `INSERT INTO onprem_installer_events (token_id, stage, status, progress_pct, message, detail_json, ip)
     VALUES (:tokenId, :stage, :evStatus, :pct, :msg, :detail, :ip)`,
    {
      tokenId,
      stage: input.stage.slice(0, 64),
      evStatus: input.status ?? "info",
      pct,
      msg: input.message ? input.message.slice(0, 500) : null,
      detail: input.detail ? JSON.stringify(input.detail) : null,
      ip: input.ip ? input.ip.slice(0, 64) : null,
    },
  );

  return { ok: true };
}

function mapSessionRow(r: Record<string, unknown>): InstallerSessionRecord {
  return {
    id: Number(r.id),
    tokenPrefix: String(r.token_prefix ?? ""),
    organizationId: Number(r.organization_id),
    organizationName: r.organization_name == null ? null : String(r.organization_name),
    businessProfileId: Number(r.business_profile_id),
    businessName: r.business_name == null ? null : String(r.business_name),
    product: String(r.product || "ims") as OnPremProduct,
    licenseId: r.license_id == null ? null : Number(r.license_id),
    status: String(r.status || "issued"),
    currentStage: r.current_stage == null ? null : String(r.current_stage),
    progressPct: Number(r.progress_pct ?? 0),
    targetOs: r.target_os == null ? null : String(r.target_os),
    targetArch: r.target_arch == null ? null : String(r.target_arch),
    targetHostname: r.target_hostname == null ? null : String(r.target_hostname),
    installedUrl: r.installed_url == null ? null : String(r.installed_url),
    lastError: r.last_error == null ? null : String(r.last_error),
    expiresAt: isoStr(r.expires_at) ?? new Date().toISOString(),
    consumedAt: isoStr(r.consumed_at),
    completedAt: isoStr(r.completed_at),
    createdAt: isoStr(r.created_at) ?? new Date().toISOString(),
    updatedAt: isoStr(r.updated_at) ?? new Date().toISOString(),
  };
}

export async function listOrgInstallerSessions(
  organizationId: number,
  limit = 15,
  db: Pool = pool,
): Promise<InstallerSessionRecord[]> {
  await ensureInstallerKitSchema(db);
  const lim = Math.max(1, Math.min(50, Math.floor(limit)));
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT t.*, bp.business_name, o.name AS organization_name
     FROM onprem_installer_tokens t
     LEFT JOIN business_profiles bp ON bp.id = t.business_profile_id
     LEFT JOIN organizations o ON o.id = t.organization_id
     WHERE t.organization_id = :organizationId
     ORDER BY t.id DESC
     LIMIT ${lim}`,
    { organizationId },
  );
  return (Array.isArray(rows) ? rows : []).map((r) => mapSessionRow(r as Record<string, unknown>));
}

export async function listAllInstallerSessions(
  limit = 50,
  db: Pool = pool,
): Promise<InstallerSessionRecord[]> {
  await ensureInstallerKitSchema(db);
  const lim = Math.max(1, Math.min(200, Math.floor(limit)));
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT t.*, bp.business_name, o.name AS organization_name
     FROM onprem_installer_tokens t
     LEFT JOIN business_profiles bp ON bp.id = t.business_profile_id
     LEFT JOIN organizations o ON o.id = t.organization_id
     ORDER BY t.id DESC
     LIMIT ${lim}`,
  );
  return (Array.isArray(rows) ? rows : []).map((r) => mapSessionRow(r as Record<string, unknown>));
}

/** Ensure an auto-installer On-Prem license exists for a paid SaaS/On-Prem purchase (no bootstrap token). */
export async function ensureAutoOnPremLicenseForPurchase(input: {
  organizationId: number;
  businessProfileId: number;
  product: OnPremProduct;
  validUntil: Date;
  actorUserId?: number | null;
  ip?: string | null;
  db?: Pool;
  encryptionKey?: string;
}): Promise<{ licenseId: number; licenseKeyPrefix: string | null; created: boolean }> {
  const db = input.db ?? pool;
  const [existingRows] = await db.query<RowDataPacket[]>(
    `SELECT id, license_key_prefix, status
     FROM onprem_licenses
     WHERE organization_id = :orgId
       AND (
         product = :product
         OR (:product IN ('ims', 'bos') AND product = 'suite')
       )
       AND (
         (status = 'active' AND valid_until > CURRENT_TIMESTAMP)
         OR (status = 'suspended' AND label LIKE 'Auto-Installer%')
       )
     ORDER BY CASE WHEN product = :product THEN 0 ELSE 1 END, id DESC
     LIMIT 1`,
    { orgId: input.organizationId, product: input.product },
  );
  const existing = Array.isArray(existingRows) ? existingRows[0] : null;
  if (existing) {
    const licenseId = Number(existing.id);
    await db.query(
      `UPDATE onprem_licenses
       SET status = 'active',
           valid_until = CASE
             WHEN valid_until IS NULL OR valid_until < :validUntil THEN :validUntil
             ELSE valid_until
           END
       WHERE id = :licenseId`,
      { licenseId, validUntil: input.validUntil },
    );
    return {
      licenseId,
      licenseKeyPrefix: existing.license_key_prefix == null ? null : String(existing.license_key_prefix),
      created: false,
    };
  }
  const issued = await issueOnPremLicense(
    {
      businessProfileId: input.businessProfileId,
      product: input.product,
      validUntil: input.validUntil,
      maxUsers: 25,
      maxBranches: 5,
      graceHours: 24,
      leaseTtlHours: 4,
      label: `Auto-Installer Kit (${input.product.toUpperCase()})`,
      actorUserId: input.actorUserId ?? null,
      ip: input.ip ?? null,
    },
    db,
  );
  return {
    licenseId: issued.license.id,
    licenseKeyPrefix: issued.license.licenseKeyPrefix,
    created: true,
  };
}

export async function lookupActiveInstallerToken(
  token: string,
  db: Pool = pool,
): Promise<
  | { ok: true; product: OnPremProduct; organizationName: string }
  | { ok: false; status: number; error: string }
> {
  await ensureInstallerKitSchema(db);
  const hash = hashInstallerToken(token);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT t.product, t.status, t.expires_at, bp.business_name, o.name AS organization_name
     FROM onprem_installer_tokens t
     LEFT JOIN business_profiles bp ON bp.id = t.business_profile_id
     LEFT JOIN organizations o ON o.id = t.organization_id
     WHERE t.token_hash = :hash
     LIMIT 1`,
    { hash },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return { ok: false, status: 404, error: "Invalid installation kit token." };
  if (String(row.status) === "revoked") return { ok: false, status: 403, error: "Installation kit token revoked." };
  const expMs = new Date(String(row.expires_at)).getTime();
  if (Number.isNaN(expMs) || expMs <= Date.now()) {
    return { ok: false, status: 410, error: "Installation kit token expired." };
  }
  return {
    ok: true,
    product: String(row.product || "ims") as OnPremProduct,
    organizationName: String(row.organization_name || row.business_name || ""),
  };
}
