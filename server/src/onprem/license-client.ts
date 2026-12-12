import { createHash, randomBytes, randomUUID } from "node:crypto";
import os from "node:os";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import {
  decodePemEnv,
  productAllows,
  verifyLicenseLease,
  type OnPremLicenseLease,
  type OnPremProduct,
  type OnPremProductMode,
} from "../lib/onprem-license-crypto.js";
import {
  applyHybridChange,
  envelopeFromOutbox,
  listPendingHybridOutbox,
  markHybridOutboxStatus,
  type HybridChangeEnvelope,
} from "../lib/hybrid-sync/index.js";
import { normalizeOnPremRelease, type OnPremReleaseInfo } from "../lib/onprem-release.js";
import type { OnPremCompanyProfilePush } from "../lib/onprem-licenses.js";
import { decryptOnPremSecret, encryptOnPremSecret } from "./secrets.js";
import { saveOnPremImageDataUrl } from "./services.js";

export type RegistryPullCredentials = { server: string; username: string; token: string };

export type LicenseVerificationMode = "online" | "grace";

export type LicenseCheckOutcome =
  | {
      allowed: true;
      mode: LicenseVerificationMode;
      lease: OnPremLicenseLease;
      graceRemainingHours: number | null;
      lastOnlineVerifiedAt: string | null;
    }
  | {
      allowed: false;
      code: string;
      error: string;
      status: string;
    };

export type OnPremInstanceInfo = {
  installationId: string;
  fingerprintHash: string;
  product: OnPremProductMode;
  organizationName: string;
  licenseServerUrl: string;
  hasLicenseKey: boolean;
  publicKeyPem: string | null;
  publicKeyKid: string | null;
  setupCompletedAt: string | null;
};

export type LicenseStatusSnapshot = {
  activated: boolean;
  status: string;
  mode: LicenseVerificationMode | "unactivated" | "blocked";
  product: OnPremProductMode;
  effectiveProduct: OnPremProduct | null;
  validUntil: string | null;
  graceUntil: string | null;
  graceRemainingHours: number | null;
  lastOnlineVerifiedAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  currentAppVersion: string;
  latestAppVersion: string | null;
  releaseNotesUrl: string | null;
  updateAvailable: boolean;
  lease: OnPremLicenseLease | null;
};

const CLOCK_SKEW_TOLERANCE_MS = 5 * 60_000;
const DEFAULT_VERIFY_TIMEOUT_MS = 8_000;

export function computeMachineFingerprint(installationId: string): string {
  const host = process.env.ONPREM_HOST_ID?.trim() || os.hostname();
  const dbSig = `${process.env.DB_HOST ?? "127.0.0.1"}:${process.env.DB_NAME ?? "justx_onprem"}`;
  const raw = `${installationId}|${host}|${process.platform}|${process.arch}|${dbSig}`;
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function defaultProduct(): OnPremProductMode {
  const p = (process.env.APP_PRODUCT ?? "ims").trim().toLowerCase();
  if (p === "bos" || p === "suite" || p === "auto") return p;
  return "ims";
}

/**
 * The JBT API of justxsystems.com lives under `/jbt` (the bare domain is the marketing site and answers
 * `405`/HTML to license calls). Accept the bare domain too and map it to the real API base.
 */
export function normalizeLicenseServerUrl(raw: string): string {
  const trimmed = String(raw ?? "").trim().replace(/\/+$/, "");
  try {
    const u = new URL(trimmed);
    if (/^(www\.)?justxsystems\.com$/i.test(u.hostname) && (u.pathname === "" || u.pathname === "/")) {
      return `${u.protocol}//${u.host}/jbt`;
    }
  } catch {
    /* not a URL - leave as is */
  }
  return trimmed;
}

function defaultLicenseServerUrl(): string {
  return normalizeLicenseServerUrl(process.env.JBT_LICENSE_SERVER_URL ?? "https://justxsystems.com/jbt");
}

function iso(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

export type LicenseClientOptions = {
  db?: Pool;
  product?: OnPremProductMode;
  licenseServerUrl?: string;
  pinnedPublicKeyPem?: string | null;
  appVersion?: string;
  timeoutMs?: number;
  /** Attempts for a transient license-server failure (timeout, abort, 5xx, network). */
  networkAttempts?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  encryptionKey?: string;
  /** Optional hook fired whenever a fresh signed lease is persisted (e.g., to run pending product DB migrations on upgrade). */
  onLeaseUpdated?: (lease: OnPremLicenseLease) => Promise<void> | void;
  /** Optional hook fired whenever JBT Online returns release / registry metadata on activate/verify/heartbeat. */
  onReleaseDetected?: (info: { release: OnPremReleaseInfo | null; registry: RegistryPullCredentials | null }) => Promise<void> | void;
};

export class OnPremLicenseClient {
  private readonly db: Pool;
  private readonly product: OnPremProductMode;
  private readonly defaultServerUrl: string;
  private readonly pinnedPublicKeyPem: string | null;
  private readonly appVersion: string;
  private readonly timeoutMs: number;
  private readonly networkAttempts: number;
  private readonly retryDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly encryptionKey?: string;
  private onLeaseUpdated?: (lease: OnPremLicenseLease) => Promise<void> | void;
  private onReleaseDetected?: (info: { release: OnPremReleaseInfo | null; registry: RegistryPullCredentials | null }) => Promise<void> | void;
  private latestAppVersion: string | null = null;
  private releaseNotesUrl: string | null = null;
  private latestRelease: OnPremReleaseInfo | null = null;
  private latestRegistry: RegistryPullCredentials | null = null;
  private lastPushedCompanyProfile: OnPremCompanyProfilePush | null = null;
  private memoryCache: { lease: OnPremLicenseLease; expiresAtMs: number; mode: LicenseVerificationMode; graceUntilMs: number } | null = null;

  constructor(opts: LicenseClientOptions = {}) {
    this.db = opts.db ?? pool;
    this.product = opts.product ?? defaultProduct();
    this.defaultServerUrl = normalizeLicenseServerUrl(opts.licenseServerUrl ?? defaultLicenseServerUrl());
    this.pinnedPublicKeyPem =
      opts.pinnedPublicKeyPem !== undefined
        ? opts.pinnedPublicKeyPem
        : decodePemEnv(process.env.JBT_LICENSE_PUBLIC_KEY_PEM);
    this.appVersion = opts.appVersion ?? process.env.JBT_IMAGE_VERSION ?? process.env.APP_VERSION ?? "2026.12.0";
    this.timeoutMs = opts.timeoutMs ?? Number(process.env.JBT_LICENSE_TIMEOUT_MS ?? DEFAULT_VERIFY_TIMEOUT_MS);
    this.networkAttempts = Math.max(1, opts.networkAttempts ?? Number(process.env.JBT_LICENSE_RETRY_ATTEMPTS ?? 3));
    this.retryDelayMs =
      opts.retryDelayMs ??
      (process.env.VITEST || process.env.NODE_ENV === "test"
        ? 0
        : Number(process.env.JBT_LICENSE_RETRY_DELAY_MS ?? 800));
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? (() => Date.now());
    this.encryptionKey = opts.encryptionKey;
    this.onLeaseUpdated = opts.onLeaseUpdated;
    this.onReleaseDetected = opts.onReleaseDetected;
  }

  get configuredProduct(): OnPremProductMode {
    return this.product;
  }

  get currentAppVersion(): string {
    return this.appVersion;
  }

  get lastRegistryCredentials(): RegistryPullCredentials | null {
    return this.latestRegistry;
  }

  get lastDetectedRelease(): OnPremReleaseInfo | null {
    return this.latestRelease;
  }

  setOnLeaseUpdated(cb: ((lease: OnPremLicenseLease) => Promise<void> | void) | undefined): void {
    this.onLeaseUpdated = cb;
  }

  setOnReleaseDetected(
    cb: ((info: { release: OnPremReleaseInfo | null; registry: RegistryPullCredentials | null }) => Promise<void> | void) | undefined,
  ): void {
    this.onReleaseDetected = cb;
  }

  /**
   * Resolve the currently active ERP product SKU:
   * - If pinned to `ims` | `bos` | `suite`, returns that SKU.
   * - If configured as `auto` (universal container), returns the signed license's product (`ims` | `bos` | `suite`), or `null` before activation.
   */
  async getEffectiveProduct(): Promise<OnPremProduct | null> {
    if (this.product !== "auto") return this.product;
    if (this.memoryCache?.lease?.product) return this.memoryCache.lease.product;
    const snap = await this.getStatus();
    if (snap.lease?.product) return snap.lease.product;
    const inst = await this.ensureInstance();
    if (inst.product === "ims" || inst.product === "bos" || inst.product === "suite") {
      return inst.product;
    }
    return null;
  }

  /** Ensure singleton `onprem_instance` and `onprem_license_cache` rows exist. */
  async ensureInstance(): Promise<OnPremInstanceInfo> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM onprem_instance WHERE id = 1 LIMIT 1`,
    );
    let row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
      const installationId = process.env.ONPREM_INSTALLATION_ID?.trim() || `inst-${randomUUID().replace(/-/g, "").slice(0, 24)}`;
      const fingerprintHash = computeMachineFingerprint(installationId);
      await this.db.query(
        `INSERT INTO onprem_instance
           (id, installation_id, fingerprint_hash, product, organization_name, license_server_url, public_key_pem)
         VALUES
           (1, :instId, :fp, :product, '', :serverUrl, :pubKey)
         ON DUPLICATE KEY UPDATE id = id`,
        {
          instId: installationId,
          fp: fingerprintHash,
          product: this.product,
          serverUrl: this.defaultServerUrl,
          pubKey: this.pinnedPublicKeyPem,
        },
      );
      await this.db.query(
        `INSERT INTO onprem_license_cache (id, status) VALUES (1, 'unactivated')
         ON DUPLICATE KEY UPDATE id = id`,
      );
      const [reloaded] = await this.db.query<RowDataPacket[]>(
        `SELECT * FROM onprem_instance WHERE id = 1 LIMIT 1`,
      );
      row = Array.isArray(reloaded) ? reloaded[0] : null;
    }

    return {
      installationId: String(row?.installation_id ?? ""),
      fingerprintHash: String(row?.fingerprint_hash ?? ""),
      product: (String(row?.product ?? this.product) as OnPremProduct),
      organizationName: String(row?.organization_name ?? ""),
      licenseServerUrl: String(row?.license_server_url ?? this.defaultServerUrl).replace(/\/+$/, ""),
      hasLicenseKey: Boolean(row?.license_key_enc),
      publicKeyPem: this.pinnedPublicKeyPem || (row?.public_key_pem ? String(row.public_key_pem) : null),
      publicKeyKid: row?.public_key_kid ? String(row.public_key_kid) : null,
      setupCompletedAt: iso(row?.setup_completed_at),
    };
  }

  private async countActiveUsersAndBranches(): Promise<{ activeUsers: number; branchCount: number }> {
    try {
      const [[uRow], [bRow]] = await Promise.all([
        this.db.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM onprem_users WHERE active = 1`),
        this.db.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM onprem_tenants WHERE active = 1`),
      ]);
      return {
        activeUsers: Number(Array.isArray(uRow) ? uRow[0]?.cnt ?? 0 : 0),
        branchCount: Number(Array.isArray(bRow) ? bRow[0]?.cnt ?? 0 : 0),
      };
    } catch {
      return { activeUsers: 0, branchCount: 0 };
    }
  }

  /**
   * First-run activation (or license key update) against JBT Online.
   * Requires live HTTPS reachability to JBT Online and binds this server's installation ID.
   */
  async activate(input: {
    licenseKey: string;
    installerToken?: string | null;
    licenseServerUrl?: string;
    organizationName?: string;
  }): Promise<LicenseCheckOutcome> {
    const inst = await this.ensureInstance();
    const serverUrl = normalizeLicenseServerUrl(input.licenseServerUrl?.trim() || inst.licenseServerUrl || this.defaultServerUrl);
    let licenseKey = input.licenseKey.trim();
    let installerToken = input.installerToken?.trim() || null;
    if (!licenseKey) {
      return { allowed: false, code: "LICENSE_KEY_REQUIRED", error: "License key is required.", status: "unactivated" };
    }
    // Convenience: the installer's bootstrap token (jbt_inst_...) is accepted too and exchanged for the license key.
    if (/^jbt_inst_/i.test(licenseKey)) {
      if (!installerToken) installerToken = licenseKey;
      const resolved = await this.resolveInstallerToken(serverUrl, licenseKey);
      if (!resolved.ok) {
        return { allowed: false, code: resolved.code, error: resolved.error, status: "unactivated" };
      }
      licenseKey = resolved.licenseKey;
    }

    const counts = await this.countActiveUsersAndBranches();
    const currentLogoSha256 = await this.getCurrentSyncedLogoSha(false);
    let nonce = randomBytes(16).toString("hex");
    let response = await this.callJbtOnline(serverUrl, "activate", {
      licenseKey,
      installationId: inst.installationId,
      fingerprintHash: inst.fingerprintHash,
      hostname: os.hostname(),
      product: this.product,
      activeUserCount: Math.max(1, counts.activeUsers),
      branchCount: Math.max(1, counts.branchCount),
      appVersion: this.appVersion,
      ...(currentLogoSha256 ? { currentLogoSha256 } : {}),
      ...(installerToken ? { installerToken } : {}),
      nonce,
    });

    if (!response.reachable) {
      return {
        allowed: false,
        code: "LICENSE_SERVER_UNREACHABLE",
        error: `Cannot reach Justxsystems License Server (${serverUrl}) to activate: ${response.networkError}`,
        status: "unactivated",
      };
    }

    // A proxy or a restarting license server can answer once with HTML / an empty body. Retry that.
    for (let attempt = 1; attempt < this.networkAttempts; attempt++) {
      const missingLicenseBody = !response.body.valid && !response.body.code && !response.body.error;
      if (!missingLicenseBody) break;
      await this.delay(this.retryDelayMs * attempt);
      nonce = randomBytes(16).toString("hex");
      response = await this.callJbtOnline(serverUrl, "activate", {
        licenseKey,
        installationId: inst.installationId,
        fingerprintHash: inst.fingerprintHash,
        hostname: os.hostname(),
        product: this.product,
        activeUserCount: Math.max(1, counts.activeUsers),
        branchCount: Math.max(1, counts.branchCount),
        appVersion: this.appVersion,
        ...(currentLogoSha256 ? { currentLogoSha256 } : {}),
        ...(installerToken ? { installerToken } : {}),
        nonce,
      });
      if (!response.reachable) {
        return {
          allowed: false,
          code: "LICENSE_SERVER_UNREACHABLE",
          error: `Cannot reach Justxsystems License Server (${serverUrl}) to activate: ${response.networkError}`,
          status: "unactivated",
        };
      }
    }

    if (!response.body.valid) {
      const code = String(response.body.code ?? (response.body.error ? "LICENSE_DENIED" : "LICENSE_SERVER_BAD_RESPONSE"));
      const error = String(
        response.body.error ??
          `The license server at ${serverUrl} answered HTTP ${response.status} without a license response. Check the License Server URL (should be https://justxsystems.com/jbt) and your internet/proxy settings.`,
      );
      await this.recordDenied(code, error);
      return { allowed: false, code, error, status: "denied" };
    }

    const leaseToken = String(response.body.leaseToken ?? "");
    const pubKeyPem = this.pinnedPublicKeyPem || String(response.body.publicKeyPem ?? "");
    const kid = response.body.kid ? String(response.body.kid) : null;

    const verified = verifyLicenseLease(leaseToken, pubKeyPem, {
      expectedNonce: nonce,
      expectedInstallationId: inst.installationId,
      expectedFingerprintHash: inst.fingerprintHash,
      expectedProduct: this.product,
      nowSec: Math.floor(this.now() / 1000),
    });
    if (!verified.ok) {
      return {
        allowed: false,
        code: verified.code,
        error: `License response failed cryptographic verification: ${verified.error}`,
        status: "invalid_signature",
      };
    }

    const resolvedProduct = this.product === "auto" ? verified.lease.product : this.product;
    const orgName = input.organizationName?.trim() || verified.lease.organizationName || verified.lease.businessName;
    const keyEnc = encryptOnPremSecret(licenseKey, this.encryptionKey);
    await this.db.query(
      `UPDATE onprem_instance
       SET license_server_url = :serverUrl,
           license_key_enc = :keyEnc,
           public_key_pem = :pubKey,
           public_key_kid = :kid,
           product = :product,
           organization_name = CASE WHEN :orgName <> '' THEN :orgName ELSE organization_name END
       WHERE id = 1`,
      {
        serverUrl,
        keyEnc,
        pubKey: pubKeyPem,
        kid,
        product: resolvedProduct,
        orgName,
      },
    );

    await this.persistVerifiedLease(leaseToken, verified.lease, this.extractReleaseMeta(response.body));
    const pushedProfile = this.extractCompanyProfile(response.body);
    if (pushedProfile) {
      this.lastPushedCompanyProfile = pushedProfile;
      await this.syncPushedCompanyProfileToTenant(undefined, { force: false }).catch(() => undefined);
    }
    return {
      allowed: true,
      mode: "online",
      lease: verified.lease,
      graceRemainingHours: null,
      lastOnlineVerifiedAt: verified.lease.serverTime,
    };
  }

  /** Exchange an installer bootstrap token (`jbt_inst_...`) for the subscription's license key. */
  private async resolveInstallerToken(
    serverUrl: string,
    token: string,
  ): Promise<{ ok: true; licenseKey: string } | { ok: false; code: string; error: string }> {
    let lastNetworkError = "network error";
    for (let attempt = 1; attempt <= this.networkAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(this.timeoutMs, this.timeoutMs * 2));
      try {
        const res = await this.fetchImpl(`${serverUrl}/api/installer/v1/manifest`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ token, os: os.platform(), arch: os.arch(), hostname: os.hostname() }),
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
          manifest?: { activation?: { licenseKey?: string | null } };
        };
        const key = body.manifest?.activation?.licenseKey;
        if (res.ok && key) return { ok: true, licenseKey: String(key) };
        if (res.status >= 500 && attempt < this.networkAttempts) {
          lastNetworkError = `HTTP ${res.status} from JBT License Server`;
          await this.delay(this.retryDelayMs * attempt);
          continue;
        }
        return {
          ok: false,
          code: body.code ?? "INSTALLER_TOKEN_REJECTED",
          error:
            body.error ??
            "That is an installer token, not a license key, and it could not be exchanged. Generate a fresh kit in JBT, or paste the license key (JBT-...).",
        };
      } catch (err) {
        lastNetworkError = err instanceof Error ? err.message : "network error";
        if (attempt < this.networkAttempts) await this.delay(this.retryDelayMs * attempt);
      } finally {
        clearTimeout(timer);
      }
    }
    return {
      ok: false,
      code: "LICENSE_SERVER_UNREACHABLE",
      error: `Cannot reach the license server (${serverUrl}): ${lastNetworkError}`,
    };
  }

  /**
   * Uninstall hook: asks JBT Online to free this license's hardware binding so a fresh install can activate it.
   * Never throws; returns a machine-readable outcome for the uninstaller.
   */
  async releaseBinding(): Promise<{ ok: boolean; released?: boolean; skipped?: string; error?: string }> {
    try {
      const inst = await this.ensureInstance();
      const [instRows] = await this.db.query<RowDataPacket[]>(
        `SELECT license_key_enc, license_server_url FROM onprem_instance WHERE id = 1 LIMIT 1`,
      );
      const row = Array.isArray(instRows) ? instRows[0] : null;
      if (!row?.license_key_enc) return { ok: true, skipped: "not activated" };
      const licenseKey = decryptOnPremSecret(String(row.license_key_enc), this.encryptionKey);
      const serverUrl = String(row.license_server_url || this.defaultServerUrl).replace(/\/+$/, "");
      const res = await this.callJbtOnline(serverUrl, "deactivate", {
        licenseKey,
        installationId: inst.installationId,
      });
      if (!res.reachable) return { ok: false, error: `Cannot reach license server: ${res.networkError}` };
      if (res.status >= 200 && res.status < 300 && res.body.ok) return { ok: true, released: Boolean(res.body.released) };
      return { ok: false, error: String(res.body.error ?? `License server returned HTTP ${res.status}`) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Mandatory live license check called on EVERY user login (SSO or local) and periodic heartbeat.
   * - Online valid → updates signed lease + advances anti-rollback clock.
   * - Online explicit denial (revoked/suspended/expired/seats/binding) → IMMEDIATE HARD-BLOCK (never grace).
   * - Network unreachable → checks signed cached lease + anti-clock-rollback + grace window.
   */
  async verifyForLogin(
    mode: "login" | "heartbeat" = "login",
    opts?: { forceLogoSync?: boolean },
  ): Promise<LicenseCheckOutcome> {
    const inst = await this.ensureInstance();
    const [instRows] = await this.db.query<RowDataPacket[]>(
      `SELECT license_key_enc, public_key_pem, license_server_url FROM onprem_instance WHERE id = 1 LIMIT 1`,
    );
    const instRow = Array.isArray(instRows) ? instRows[0] : null;
    if (!instRow?.license_key_enc) {
      return {
        allowed: false,
        code: "LICENSE_NOT_ACTIVATED",
        error: "This on-premise server is not activated yet. Complete initial setup with your JBT license key.",
        status: "unactivated",
      };
    }

    const licenseKey = decryptOnPremSecret(String(instRow.license_key_enc), this.encryptionKey);
    const serverUrl = String(instRow.license_server_url || this.defaultServerUrl).replace(/\/+$/, "");
    const pubKeyPem = this.pinnedPublicKeyPem || (instRow.public_key_pem ? String(instRow.public_key_pem) : "");
    const counts = await this.countActiveUsersAndBranches();
    const forceLogoSync = Boolean(opts?.forceLogoSync);
    const currentLogoSha256 = await this.getCurrentSyncedLogoSha(forceLogoSync);
    const nonce = randomBytes(16).toString("hex");

    const response = await this.callJbtOnline(serverUrl, mode === "heartbeat" ? "heartbeat" : "verify", {
      licenseKey,
      installationId: inst.installationId,
      fingerprintHash: inst.fingerprintHash,
      hostname: os.hostname(),
      product: this.product,
      activeUserCount: counts.activeUsers,
      branchCount: counts.branchCount,
      appVersion: this.appVersion,
      ...(currentLogoSha256 ? { currentLogoSha256 } : {}),
      nonce,
    });

    if (response.reachable) {
      if (!response.body.valid) {
        const code = String(response.body.code ?? "LICENSE_DENIED");
        const error = String(response.body.error ?? "License denied by Justxsystems.");
        await this.recordDenied(code, error);
        this.memoryCache = null;
        return { allowed: false, code, error, status: "denied" };
      }

      const leaseToken = String(response.body.leaseToken ?? "");
      const effectivePubKey = pubKeyPem || String(response.body.publicKeyPem ?? "");
      const verified = verifyLicenseLease(leaseToken, effectivePubKey, {
        expectedNonce: nonce,
        expectedInstallationId: inst.installationId,
        expectedFingerprintHash: inst.fingerprintHash,
        expectedProduct: this.product,
        nowSec: Math.floor(this.now() / 1000),
      });
      if (!verified.ok) {
        const error = `License verification signature invalid: ${verified.error}`;
        await this.recordDenied(verified.code, error);
        this.memoryCache = null;
        return { allowed: false, code: verified.code, error, status: "invalid_signature" };
      }

      await this.persistVerifiedLease(leaseToken, verified.lease, this.extractReleaseMeta(response.body));
      const pushedProfile = this.extractCompanyProfile(response.body);
      if (pushedProfile) {
        this.lastPushedCompanyProfile = pushedProfile;
        await this.syncPushedCompanyProfileToTenant(undefined, { force: forceLogoSync }).catch(() => undefined);
      }
      return {
        allowed: true,
        mode: "online",
        lease: verified.lease,
        graceRemainingHours: null,
        lastOnlineVerifiedAt: verified.lease.serverTime,
      };
    }

    // JBT Online unreachable (network outage / timeout / 5xx) → evaluate signed grace lease
    return this.evaluateOfflineGrace(inst, pubKeyPem, response.networkError);
  }

  private async evaluateOfflineGrace(
    inst: OnPremInstanceInfo,
    pubKeyPem: string,
    networkError: string,
  ): Promise<LicenseCheckOutcome> {
    const [cacheRows] = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM onprem_license_cache WHERE id = 1 LIMIT 1`,
    );
    const cache = Array.isArray(cacheRows) ? cacheRows[0] : null;
    if (!cache?.lease_token || !pubKeyPem) {
      return {
        allowed: false,
        code: "LICENSE_SERVER_UNREACHABLE",
        error: `Cannot reach Justxsystems License Server and no valid cached lease exists (${networkError}).`,
        status: "unreachable",
      };
    }

    if (String(cache.status) === "denied") {
      return {
        allowed: false,
        code: String(cache.last_error_code ?? "LICENSE_DENIED"),
        error: String(cache.last_error_message ?? "License was previously denied by Justxsystems."),
        status: "denied",
      };
    }

    const nowMs = this.now();
    const maxSeenStr = iso(cache.max_seen_server_time);
    if (maxSeenStr) {
      const maxSeenMs = new Date(maxSeenStr).getTime();
      if (!Number.isNaN(maxSeenMs) && nowMs < maxSeenMs - CLOCK_SKEW_TOLERANCE_MS) {
        await this.db.query(
          `UPDATE onprem_license_cache
           SET last_error_code = 'CLOCK_TAMPER_DETECTED',
               last_error_message = 'System clock moved backwards past last verified JBT server time.'
           WHERE id = 1`,
        );
        return {
          allowed: false,
          code: "CLOCK_TAMPER_DETECTED",
          error: "Server clock rollback detected. Synchronize NTP time and restore connectivity to Justxsystems.",
          status: "clock_tamper",
        };
      }
    }

    const verified = verifyLicenseLease(String(cache.lease_token), pubKeyPem, {
      expectedInstallationId: inst.installationId,
      expectedFingerprintHash: inst.fingerprintHash,
      expectedProduct: this.product,
      allowGrace: true,
      nowSec: Math.floor(nowMs / 1000),
    });
    if (!verified.ok) {
      return {
        allowed: false,
        code: verified.code,
        error: `Justxsystems License Server is unreachable and cached lease is invalid (${verified.error}).`,
        status: "grace_expired",
      };
    }

    const lease = verified.lease;
    if (lease.graceHours <= 0) {
      return {
        allowed: false,
        code: "LICENSE_SERVER_UNREACHABLE",
        error: "License requires live online verification (grace_hours = 0) and Justxsystems License Server is currently unreachable.",
        status: "unreachable",
      };
    }

    const graceUntilMs = lease.graceUntil * 1000;
    const validUntilMs = new Date(lease.validUntil).getTime();
    const effectiveEndMs = Math.min(graceUntilMs, validUntilMs);
    if (nowMs > effectiveEndMs) {
      return {
        allowed: false,
        code: "LICENSE_GRACE_EXPIRED",
        error: "Offline outage grace period has expired. Restore internet connectivity to Justxsystems License Server.",
        status: "grace_expired",
      };
    }

    const graceRemainingHours = Math.max(0, Math.round(((effectiveEndMs - nowMs) / 3_600_000) * 10) / 10);
    await this.db.query(
      `UPDATE onprem_license_cache
       SET status = 'grace',
           last_error_code = 'LICENSE_SERVER_UNREACHABLE',
           last_error_message = :msg
       WHERE id = 1`,
      { msg: `Using offline grace lease (${graceRemainingHours}h remaining): ${networkError}`.slice(0, 500) },
    );
    this.memoryCache = {
      lease,
      expiresAtMs: effectiveEndMs,
      mode: "grace",
      graceUntilMs: effectiveEndMs,
    };

    return {
      allowed: true,
      mode: "grace",
      lease,
      graceRemainingHours,
      lastOnlineVerifiedAt: iso(cache.last_online_verified_at),
    };
  }

  private extractReleaseMeta(body: Record<string, unknown>): {
    latestAppVersion?: string | null;
    releaseNotesUrl?: string | null;
    latestRelease?: OnPremReleaseInfo | null;
    registry?: RegistryPullCredentials | null;
  } {
    const latestAppVersion = typeof body.latestAppVersion === "string" ? body.latestAppVersion : null;
    const releaseNotesUrl = typeof body.releaseNotesUrl === "string" ? body.releaseNotesUrl : null;
    const latestRelease =
      normalizeOnPremRelease(body.latestRelease) ??
      (latestAppVersion
        ? normalizeOnPremRelease({ version: latestAppVersion, releaseNotesUrl })
        : null);
    const rawReg = body.registry as Record<string, unknown> | null | undefined;
    const registry =
      rawReg &&
      typeof rawReg.server === "string" &&
      typeof rawReg.username === "string" &&
      typeof rawReg.token === "string"
        ? { server: rawReg.server, username: rawReg.username, token: rawReg.token }
        : null;
    return { latestAppVersion, releaseNotesUrl, latestRelease, registry };
  }

  private extractCompanyProfile(body: Record<string, unknown>): OnPremCompanyProfilePush | null {
    const raw = body.companyProfile as Record<string, unknown> | null | undefined;
    if (!raw || typeof raw !== "object") return null;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      businessName: str(raw.businessName),
      gstin: str(raw.gstin),
      pan: str(raw.pan),
      state: str(raw.state),
      stateCode: str(raw.stateCode),
      addressLine1: str(raw.addressLine1),
      addressLine2: str(raw.addressLine2),
      phone: str(raw.phone),
      email: str(raw.email),
      logoSha256: str(raw.logoSha256),
      logoMime: str(raw.logoMime),
      logoDataUrl: str(raw.logoDataUrl),
      logoUrl: str(raw.logoUrl),
    };
  }

  private async readBrandingMeta(): Promise<Record<string, unknown>> {
    try {
      const [rows] = await this.db.query<RowDataPacket[]>(`SELECT branding_json FROM onprem_instance WHERE id = 1 LIMIT 1`);
      const raw = Array.isArray(rows) ? rows[0]?.branding_json : null;
      if (!raw) return {};
      return typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) : (raw as Record<string, unknown>);
    } catch {
      return {};
    }
  }

  private async writeBrandingMeta(patch: Record<string, unknown>): Promise<void> {
    try {
      const cur = await this.readBrandingMeta();
      const next = { ...cur, ...patch };
      await this.db.query(`UPDATE onprem_instance SET branding_json = CAST(:json AS JSON) WHERE id = 1`, {
        json: JSON.stringify(next),
      });
    } catch {
      /* ignore if schema/mock lacks branding_json */
    }
  }

  /** Record whether an On-Premise Admin manually uploaded a custom local logo on the default branch. */
  async markLocalLogoOverride(overridden: boolean): Promise<void> {
    await this.writeBrandingMeta({ localLogoOverride: overridden });
  }

  private async getCurrentSyncedLogoSha(forceLogoSync: boolean): Promise<string | null> {
    if (forceLogoSync) return null;
    try {
      const [tRows] = await this.db.query<RowDataPacket[]>(
        `SELECT logo_url FROM onprem_tenants WHERE active = 1 ORDER BY is_default DESC, id ASC LIMIT 1`,
      );
      const hasLogo = Boolean(Array.isArray(tRows) && tRows[0]?.logo_url && String(tRows[0].logo_url).trim());
      if (!hasLogo) return null;
      const meta = await this.readBrandingMeta();
      return typeof meta.syncedLogoSha256 === "string" && meta.syncedLogoSha256.trim() ? meta.syncedLogoSha256.trim() : null;
    } catch {
      return null;
    }
  }

  /**
   * Persist the company logo & missing profile metadata pushed from JBT Online into the local
   * default `onprem_tenants` row so IMS, BOS, NavOrb, Login, PDFs & invoices mirror SaaS branding.
   */
  async syncPushedCompanyProfileToTenant(
    explicitTenantId?: number,
    opts?: { force?: boolean },
  ): Promise<{ logoSynced: boolean; logoUrl: string | null }> {
    const profile = this.lastPushedCompanyProfile;
    if (!profile) return { logoSynced: false, logoUrl: null };

    const [tRows] = explicitTenantId
      ? await this.db.query<RowDataPacket[]>(
          `SELECT id, logo_url, pan, state, state_code, address_line1, address_line2, phone, email
           FROM onprem_tenants WHERE id = :id LIMIT 1`,
          { id: explicitTenantId },
        )
      : await this.db.query<RowDataPacket[]>(
          `SELECT id, logo_url, pan, state, state_code, address_line1, address_line2, phone, email
           FROM onprem_tenants WHERE active = 1 ORDER BY is_default DESC, id ASC LIMIT 1`,
        );
    const tenant = Array.isArray(tRows) ? tRows[0] : null;
    if (!tenant) return { logoSynced: false, logoUrl: null };

    const tenantId = Number(tenant.id);
    const existingLogo = tenant.logo_url ? String(tenant.logo_url).trim() : "";
    const meta = await this.readBrandingMeta();
    const localOverride = Boolean(meta.localLogoOverride);
    const prevSha = typeof meta.syncedLogoSha256 === "string" ? meta.syncedLogoSha256 : null;

    let nextLogoUrl: string | null = null;
    let logoSynced = false;

    const shouldSyncLogo = Boolean(opts?.force) || !existingLogo || !localOverride;
    if (shouldSyncLogo) {
      if (profile.logoDataUrl && (opts?.force || !existingLogo || profile.logoSha256 !== prevSha)) {
        const saved = await saveOnPremImageDataUrl(tenantId, profile.logoDataUrl, "company-logo");
        if (saved) {
          nextLogoUrl = saved.url;
          logoSynced = true;
        }
      } else if (profile.logoUrl && /^https?:\/\//i.test(profile.logoUrl) && (opts?.force || !existingLogo || profile.logoSha256 !== prevSha)) {
        nextLogoUrl = profile.logoUrl;
        logoSynced = true;
      }
    }

    const updates: string[] = [];
    const params: Record<string, unknown> = { id: tenantId };
    if (nextLogoUrl) {
      updates.push("logo_url = :logoUrl");
      params.logoUrl = nextLogoUrl;
    }
    const backfill = (col: string, key: string, currentVal: unknown, incoming: string | null) => {
      if ((!currentVal || !String(currentVal).trim()) && incoming) {
        updates.push(`${col} = :${key}`);
        params[key] = incoming;
      }
    };
    backfill("pan", "pan", tenant.pan, profile.pan);
    backfill("state", "state", tenant.state, profile.state);
    backfill("state_code", "stateCode", tenant.state_code, profile.stateCode);
    backfill("address_line1", "a1", tenant.address_line1, profile.addressLine1);
    backfill("address_line2", "a2", tenant.address_line2, profile.addressLine2);
    backfill("phone", "phone", tenant.phone, profile.phone);
    backfill("email", "email", tenant.email, profile.email);

    if (updates.length > 0) {
      await this.db.query(`UPDATE onprem_tenants SET ${updates.join(", ")} WHERE id = :id`, params);
    }
    if (logoSynced && profile.logoSha256) {
      await this.writeBrandingMeta({
        syncedLogoSha256: profile.logoSha256,
        localLogoOverride: false,
      });
    }
    return { logoSynced, logoUrl: nextLogoUrl ?? (existingLogo || null) };
  }

  private async persistVerifiedLease(
    leaseToken: string,
    lease: OnPremLicenseLease,
    meta?: {
      latestAppVersion?: string | null;
      releaseNotesUrl?: string | null;
      latestRelease?: OnPremReleaseInfo | null;
      registry?: RegistryPullCredentials | null;
    },
  ): Promise<void> {
    const serverTimeDate = new Date(lease.serverTime);
    const validUntilDate = new Date(lease.validUntil);
    const graceUntilDate = new Date(lease.graceUntil * 1000);

    if (meta?.latestAppVersion !== undefined) this.latestAppVersion = meta.latestAppVersion;
    if (meta?.releaseNotesUrl !== undefined) this.releaseNotesUrl = meta.releaseNotesUrl;
    if (meta?.latestRelease !== undefined) this.latestRelease = meta.latestRelease;
    if (meta?.registry) this.latestRegistry = meta.registry;

    await this.db.query(
      `INSERT INTO onprem_license_cache
         (id, license_id, lease_token, lease_json, status, valid_until, grace_until,
          last_online_verified_at, max_seen_server_time, last_error_code, last_error_message)
       VALUES
         (1, :licenseId, :token, CAST(:leaseJson AS JSON), 'active', :validUntil, :graceUntil,
          :serverTime, :serverTime, NULL, NULL)
       ON DUPLICATE KEY UPDATE
         license_id = VALUES(license_id),
         lease_token = VALUES(lease_token),
         lease_json = VALUES(lease_json),
         status = 'active',
         valid_until = VALUES(valid_until),
         grace_until = VALUES(grace_until),
         last_online_verified_at = VALUES(last_online_verified_at),
         max_seen_server_time = GREATEST(COALESCE(max_seen_server_time, VALUES(max_seen_server_time)), VALUES(max_seen_server_time)),
         last_error_code = NULL,
         last_error_message = NULL`,
      {
        licenseId: lease.licenseId,
        token: leaseToken,
        leaseJson: JSON.stringify(lease),
        validUntil: validUntilDate,
        graceUntil: graceUntilDate,
        serverTime: serverTimeDate,
      },
    );

    if (this.product === "auto") {
      await this.db
        .query(`UPDATE onprem_instance SET product = :product WHERE id = 1`, { product: lease.product })
        .catch(() => undefined);
    }

    if (meta?.latestAppVersion || meta?.releaseNotesUrl) {
      await this.db
        .query(
          `UPDATE onprem_license_cache SET latest_app_version = :ver, release_notes_url = :url WHERE id = 1`,
          { ver: meta.latestAppVersion ?? null, url: meta.releaseNotesUrl ?? null },
        )
        .catch(() => undefined);
    }

    this.memoryCache = {
      lease,
      expiresAtMs: Math.min(validUntilDate.getTime(), graceUntilDate.getTime()),
      mode: "online",
      graceUntilMs: graceUntilDate.getTime(),
    };

    if (this.onLeaseUpdated) {
      await Promise.resolve(this.onLeaseUpdated(lease)).catch((err) => {
        console.warn("[onprem-license] onLeaseUpdated hook error:", err instanceof Error ? err.message : err);
      });
    }
    if (this.onReleaseDetected && (meta?.latestRelease || meta?.registry)) {
      await Promise.resolve(
        this.onReleaseDetected({
          release: meta?.latestRelease ?? null,
          registry: meta?.registry ?? null,
        }),
      ).catch((err) => {
        console.warn("[onprem-license] onReleaseDetected hook error:", err instanceof Error ? err.message : err);
      });
    }
  }

  private async recordDenied(code: string, message: string): Promise<void> {
    await this.db
      .query(
        `INSERT INTO onprem_license_cache (id, status, last_error_code, last_error_message)
         VALUES (1, 'denied', :code, :msg)
         ON DUPLICATE KEY UPDATE
           status = 'denied',
           last_error_code = VALUES(last_error_code),
           last_error_message = VALUES(last_error_message)`,
        { code: code.slice(0, 64), msg: message.slice(0, 500) },
      )
      .catch(() => undefined);
  }

  private delay(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async callJbtOnline(
    serverUrl: string,
    action: "activate" | "verify" | "heartbeat" | "deactivate",
    payload: Record<string, unknown>,
  ): Promise<
    | { reachable: true; status: number; body: Record<string, unknown> }
    | { reachable: false; networkError: string }
  > {
    const attempts = action === "deactivate" ? 1 : this.networkAttempts;
    let lastError = "Network error";
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const result = await this.callJbtOnlineOnce(serverUrl, action, payload);
      if (result.reachable) return result;
      lastError = result.networkError;
      if (attempt < attempts) {
        console.warn(
          `[onprem-license] ${action} attempt ${attempt}/${attempts} failed (${lastError}); retrying`,
        );
        await this.delay(this.retryDelayMs * attempt);
      }
    }
    return { reachable: false, networkError: lastError };
  }

  private async callJbtOnlineOnce(
    serverUrl: string,
    action: "activate" | "verify" | "heartbeat" | "deactivate",
    payload: Record<string, unknown>,
  ): Promise<
    | { reachable: true; status: number; body: Record<string, unknown> }
    | { reachable: false; networkError: string }
  > {
    const timeoutMs = action === "activate" ? Math.max(this.timeoutMs, this.timeoutMs * 2) : this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetchImpl(`${serverUrl}/api/license/v1/${action}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": `JBT-OnPrem/${this.appVersion}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (res.status >= 500) {
        return { reachable: false, networkError: `HTTP ${res.status} from JBT License Server` };
      }
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { reachable: true, status: res.status, body };
    } catch (err) {
      return {
        reachable: false,
        networkError: err instanceof Error ? err.message : "Network error",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Fast snapshot of current license status & entitlements for UI banners and Host Adapters. */
  async getStatus(): Promise<LicenseStatusSnapshot> {
    const inst = await this.ensureInstance();
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT * FROM onprem_license_cache WHERE id = 1 LIMIT 1`,
    );
    const cache = Array.isArray(rows) ? rows[0] : null;
    if (!inst.hasLicenseKey || !cache) {
      const effectiveProduct: OnPremProduct | null = this.product !== "auto" ? this.product : null;
      return {
        activated: false,
        status: "unactivated",
        mode: "unactivated",
        product: this.product,
        effectiveProduct,
        validUntil: null,
        graceUntil: null,
        graceRemainingHours: null,
        lastOnlineVerifiedAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        currentAppVersion: this.appVersion,
        latestAppVersion: this.latestAppVersion,
        releaseNotesUrl: this.releaseNotesUrl,
        updateAvailable: Boolean(this.latestAppVersion && this.latestAppVersion !== this.appVersion),
        lease: null,
      };
    }

    let lease: OnPremLicenseLease | null = null;
    if (cache.lease_json) {
      try {
        lease =
          typeof cache.lease_json === "string"
            ? (JSON.parse(cache.lease_json) as OnPremLicenseLease)
            : (cache.lease_json as OnPremLicenseLease);
      } catch {
        lease = null;
      }
    }

    const status = String(cache.status || "unactivated");
    const validUntil = iso(cache.valid_until);
    const graceUntil = iso(cache.grace_until);
    const nowMs = this.now();
    const graceRemainingHours =
      status === "grace" && graceUntil
        ? Math.max(0, Math.round(((new Date(graceUntil).getTime() - nowMs) / 3_600_000) * 10) / 10)
        : null;

    const mode: LicenseStatusSnapshot["mode"] =
      status === "active"
        ? "online"
        : status === "grace"
          ? "grace"
          : status === "unactivated"
            ? "unactivated"
            : "blocked";

    const effectiveProduct: OnPremProduct | null =
      this.product !== "auto"
        ? this.product
        : lease?.product ?? (inst.product === "ims" || inst.product === "bos" || inst.product === "suite" ? inst.product : null);
    const latestVer =
      this.latestAppVersion || (cache.latest_app_version ? String(cache.latest_app_version) : null);
    const notesUrl =
      this.releaseNotesUrl || (cache.release_notes_url ? String(cache.release_notes_url) : null);

    return {
      activated: Boolean(inst.hasLicenseKey && lease),
      status,
      mode,
      product: this.product,
      effectiveProduct,
      validUntil,
      graceUntil,
      graceRemainingHours,
      lastOnlineVerifiedAt: iso(cache.last_online_verified_at),
      lastErrorCode: cache.last_error_code ? String(cache.last_error_code) : null,
      lastErrorMessage: cache.last_error_message ? String(cache.last_error_message) : null,
      currentAppVersion: this.appVersion,
      latestAppVersion: latestVer,
      releaseNotesUrl: notesUrl,
      updateAvailable: Boolean(latestVer && latestVer !== this.appVersion),
      lease,
    };
  }

  /** Fast entitlement check used by `OnPremImsHost` and `OnPremBosHost` on API requests. */
  async getActiveLeaseForProduct(requiredProduct: "ims" | "bos"): Promise<OnPremLicenseLease | null> {
    const nowMs = this.now();
    if (this.memoryCache && nowMs <= this.memoryCache.expiresAtMs) {
      return productAllows(this.memoryCache.lease.product, requiredProduct) ? this.memoryCache.lease : null;
    }
    const snap = await this.getStatus();
    if (!snap.lease) return null;
    if (snap.mode === "blocked" || snap.mode === "unactivated") return null;
    if (!productAllows(snap.lease.product, requiredProduct)) return null;
    const validUntilMs = new Date(snap.lease.validUntil).getTime();
    if (nowMs > validUntilMs) return null;
    const graceUntilMs = snap.lease.graceUntil * 1000;
    if (snap.mode === "grace" && nowMs > graceUntilMs) return null;
    this.memoryCache = {
      lease: snap.lease,
      expiresAtMs: Math.min(validUntilMs, graceUntilMs),
      mode: snap.mode === "grace" ? "grace" : "online",
      graceUntilMs,
    };
    return snap.lease;
  }

  /**
   * Recheck sooner than the normal heartbeat while the cached license is in grace,
   * unreachable, or grace-expired, so connectivity recovery restores online mode automatically.
   */
  startLicenseSelfHeal(intervalMs = Number(process.env.ONPREM_LICENSE_SELF_HEAL_MS ?? 60_000)): NodeJS.Timeout {
    const ms = Math.max(15_000, intervalMs);
    const tick = () => {
      void this.healConnectivity().catch((err) => {
        console.warn("[onprem-license] connectivity self-heal failed:", err instanceof Error ? err.message : err);
      });
    };
    const timer = setInterval(tick, ms);
    timer.unref?.();
    const kick = setTimeout(tick, Math.min(ms, 20_000));
    kick.unref?.();
    return timer;
  }

  private async healConnectivity(): Promise<void> {
    const snap = await this.getStatus();
    if (!snap.activated) return;
    const needsHeal =
      snap.mode === "grace" ||
      snap.status === "grace" ||
      snap.lastErrorCode === "LICENSE_SERVER_UNREACHABLE" ||
      snap.lastErrorCode === "LICENSE_GRACE_EXPIRED" ||
      snap.status === "grace_expired";
    if (!needsHeal) return;
    const result = await this.verifyForLogin("heartbeat");
    if (result.allowed && result.mode === "online") {
      console.log("[onprem-license] connectivity self-heal restored online license verification");
      await this.syncHybridIfEnabled().catch(() => undefined);
    }
  }

  /** Periodic background re-verification against JBT Online (default every 4 hours). */
  startHeartbeatScheduler(intervalMinutes = Number(process.env.ONPREM_LICENSE_HEARTBEAT_MINUTES ?? 240)): NodeJS.Timeout {
    const ms = Math.max(5, intervalMinutes) * 60_000;
    const timer = setInterval(() => {
      void this.verifyForLogin("heartbeat")
        .then(() => this.syncHybridIfEnabled())
        .catch((err) => {
          console.warn("[onprem-license] periodic heartbeat failed:", err instanceof Error ? err.message : err);
        });
    }, ms);
    timer.unref?.();
    return timer;
  }

  /**
   * Selective Hybrid sync: push local party/item outbox to SaaS, then pull SaaS changes.
   * No-ops when HYBRID_SYNC is off or the SaaS link is not enabled (409).
   */
  async syncHybridIfEnabled(): Promise<{ pushed: number; pulled: number } | null> {
    if (process.env.ONPREM_HYBRID_SYNC === "0") return null;
    const inst = await this.ensureInstance();
    const [instRows] = await this.db.query<RowDataPacket[]>(
      `SELECT license_key_enc, license_server_url FROM onprem_instance WHERE id = 1 LIMIT 1`,
    );
    const instRow = Array.isArray(instRows) ? instRows[0] : null;
    if (!instRow?.license_key_enc) return null;
    const licenseKey = decryptOnPremSecret(String(instRow.license_key_enc), this.encryptionKey);
    const serverUrl = String(instRow.license_server_url || inst.licenseServerUrl || this.defaultServerUrl).replace(/\/+$/, "");
    const localTenantId = Number(process.env.ONPREM_HYBRID_TENANT_ID ?? 1);
    const authBase = {
      licenseKey,
      installationId: inst.installationId,
      fingerprintHash: inst.fingerprintHash,
      hostname: os.hostname(),
      product: inst.product,
      appVersion: this.appVersion,
    };

    let pushed = 0;
    try {
      const localPending = await listPendingHybridOutbox(this.db, localTenantId, 100);
      if (localPending.length) {
        const res = await this.fetchImpl(`${serverUrl}/api/license/v1/hybrid/push`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            ...authBase,
            nonce: randomBytes(16).toString("hex"),
            changes: localPending.map((row) => ({ ...envelopeFromOutbox(row), outboxId: row.id })),
          }),
        });
        if (res.status === 409) return null;
        if (res.ok) {
          const body = (await res.json().catch(() => ({}))) as { results?: Array<{ decision: string }> };
          const okIds = localPending
            .filter((_, i) => {
              const d = body.results?.[i]?.decision ?? "";
              return d === "applied" || d.startsWith("skipped");
            })
            .map((r) => r.id);
          if (okIds.length) await markHybridOutboxStatus(this.db, okIds, "acked");
          pushed = okIds.length;
        }
      }
    } catch (err) {
      console.warn("[hybrid-sync] push failed:", err instanceof Error ? err.message : err);
    }

    let pulled = 0;
    try {
      const qs = new URLSearchParams({
        licenseKey: authBase.licenseKey,
        installationId: authBase.installationId,
        fingerprintHash: authBase.fingerprintHash,
        product: String(authBase.product),
        nonce: randomBytes(16).toString("hex"),
        limit: "100",
      });
      const res = await this.fetchImpl(`${serverUrl}/api/license/v1/hybrid/pull?${qs}`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (res.status === 409) return pushed ? { pushed, pulled: 0 } : null;
      if (!res.ok) return { pushed, pulled: 0 };
      const body = (await res.json().catch(() => ({}))) as {
        changes?: Array<HybridChangeEnvelope & { outboxId?: string }>;
      };
      const changes = body.changes ?? [];
      const acked: string[] = [];
      for (const change of changes) {
        const decision = await applyHybridChange(this.db, localTenantId, change);
        if (change.outboxId && (decision === "applied" || decision.startsWith("skipped"))) acked.push(change.outboxId);
        if (decision === "applied") pulled += 1;
      }
      if (acked.length) {
        await this.fetchImpl(`${serverUrl}/api/license/v1/hybrid/ack`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            ...authBase,
            nonce: randomBytes(16).toString("hex"),
            outboxIds: acked,
            status: "acked",
          }),
        }).catch(() => undefined);
      }
    } catch (err) {
      console.warn("[hybrid-sync] pull failed:", err instanceof Error ? err.message : err);
    }
    return { pushed, pulled };
  }
}
