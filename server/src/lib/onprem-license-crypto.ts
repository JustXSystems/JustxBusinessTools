import crypto from "node:crypto";

export type OnPremProduct = "ims" | "bos" | "suite";
export type OnPremProductMode = OnPremProduct | "auto";

export function enabledProductsFor(product: OnPremProduct | null | undefined): Array<"ims" | "bos"> {
  if (product === "ims") return ["ims"];
  if (product === "bos") return ["bos"];
  if (product === "suite") return ["ims", "bos"];
  return [];
}

export type OnPremLicenseLease = {
  iss: "jbt-license-authority";
  jti: string;
  licenseId: number;
  installationId: string;
  fingerprintHash: string;
  nonce: string;
  organizationId: number;
  organizationName: string;
  businessProfileId: number;
  businessName: string;
  gstin: string | null;
  product: OnPremProduct;
  status: "active";
  validUntil: string;
  maxUsers: number;
  maxBranches: number;
  graceHours: number;
  leaseTtlHours: number;
  imsModules: string[] | null;
  features: Record<string, boolean>;
  /**
   * On-Premise Launchpad tool entitlements (distinct from SaaS profile/org licences).
   * Older leases may omit this field — appliances fall back to product + features.
   */
  licensedToolIds?: string[];
  iat: number;
  exp: number;
  graceUntil: number;
  serverTime: string;
};

export type LicenseKeyPair = {
  kid: string;
  privateKeyPem: string;
  publicKeyPem: string;
};

export type VerifyLeaseOptions = {
  expectedNonce?: string;
  expectedInstallationId?: string;
  expectedFingerprintHash?: string;
  expectedProduct?: OnPremProductMode;
  /** Unix timestamp in seconds (defaults to current time). */
  nowSec?: number;
  /** Allow an expired short-term lease if still inside its signed graceUntil window. */
  allowGrace?: boolean;
};

export type VerifyLeaseResult =
  | { ok: true; lease: OnPremLicenseLease; inGrace: boolean; kid: string }
  | { ok: false; code: string; error: string };

const ISSUER = "jbt-license-authority" as const;

export function normalizeLicenseKey(raw: string): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

export function hashLicenseKey(raw: string): string {
  return crypto.createHash("sha256").update(normalizeLicenseKey(raw), "utf8").digest("hex");
}

export function generateLicenseKey(product: OnPremProduct): {
  plaintext: string;
  prefix: string;
  hash: string;
} {
  const tag = product === "suite" ? "SUITE" : product.toUpperCase();
  const hex = crypto.randomBytes(10).toString("hex").toUpperCase();
  const parts = [hex.slice(0, 4), hex.slice(4, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20)];
  const plaintext = `JBT-${tag}-${parts.join("-")}`;
  return {
    plaintext,
    prefix: `JBT-${tag}-${parts[0]}`,
    hash: hashLicenseKey(plaintext),
  };
}

export function generateEd25519KeyPair(kid = "jbt-lic-v1"): LicenseKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    kid,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

export function derivePublicKeyPem(privateKeyPem: string): string {
  const priv = crypto.createPrivateKey(privateKeyPem);
  const pub = crypto.createPublicKey(priv);
  return pub.export({ type: "spki", format: "pem" }).toString();
}

export function decodePemEnv(raw: string | undefined): string | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.includes("BEGIN ")) {
    return trimmed.replace(/\\n/g, "\n");
  }
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("utf8");
    if (decoded.includes("BEGIN ")) return decoded;
  } catch {
    /* ignore */
  }
  return null;
}

export function productAllows(licensed: OnPremProduct, requested: OnPremProduct): boolean {
  if (licensed === "suite") return true;
  return licensed === requested;
}

function b64urlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function b64urlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

export function signLicenseLease(
  payload: Omit<OnPremLicenseLease, "iss" | "jti" | "iat" | "exp" | "graceUntil" | "serverTime"> & {
    nowSec?: number;
  },
  keyPair: Pick<LicenseKeyPair, "kid" | "privateKeyPem">,
): { token: string; lease: OnPremLicenseLease } {
  const nowSec = payload.nowSec ?? Math.floor(Date.now() / 1000);
  const ttlHours = Math.max(1, Math.min(72, Math.floor(payload.leaseTtlHours || 4)));
  const graceHours = Math.max(0, Math.min(720, Math.floor(payload.graceHours || 0)));
  const validUntilSec = Math.floor(new Date(payload.validUntil).getTime() / 1000);
  const exp = Math.min(validUntilSec, nowSec + ttlHours * 3600);
  const graceUntil =
    graceHours > 0 ? Math.min(validUntilSec + graceHours * 3600, nowSec + (ttlHours + graceHours) * 3600) : exp;

  const { nowSec: _omit, ...rest } = payload;
  const lease: OnPremLicenseLease = {
    ...rest,
    iss: ISSUER,
    jti: crypto.randomUUID(),
    leaseTtlHours: ttlHours,
    graceHours,
    iat: nowSec,
    exp,
    graceUntil,
    serverTime: new Date(nowSec * 1000).toISOString(),
  };

  const header = { alg: "EdDSA", typ: "JBT-LIC", kid: keyPair.kid };
  const signingInput = `${b64urlEncode(JSON.stringify(header))}.${b64urlEncode(JSON.stringify(lease))}`;
  const privKey = crypto.createPrivateKey(keyPair.privateKeyPem);
  const signature = crypto.sign(null, Buffer.from(signingInput, "utf8"), privKey);
  return {
    token: `${signingInput}.${b64urlEncode(signature)}`,
    lease,
  };
}

export function verifyLicenseLease(
  token: string,
  publicKeyPem: string,
  opts: VerifyLeaseOptions = {},
): VerifyLeaseResult {
  const parts = String(token ?? "").trim().split(".");
  if (parts.length !== 3) {
    return { ok: false, code: "LEASE_MALFORMED", error: "License lease token is malformed" };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; typ?: string; kid?: string };
  let lease: OnPremLicenseLease;
  try {
    header = JSON.parse(b64urlDecode(headerB64).toString("utf8")) as { alg?: string; typ?: string; kid?: string };
    lease = JSON.parse(b64urlDecode(payloadB64).toString("utf8")) as OnPremLicenseLease;
  } catch {
    return { ok: false, code: "LEASE_MALFORMED", error: "License lease JSON could not be decoded" };
  }

  if (header.alg !== "EdDSA" || header.typ !== "JBT-LIC") {
    return { ok: false, code: "LEASE_UNSUPPORTED_ALG", error: "Unsupported license lease signature algorithm" };
  }

  let sigValid = false;
  try {
    const pubKey = crypto.createPublicKey(publicKeyPem);
    const sigBuf = b64urlDecode(sigB64);
    sigValid = crypto.verify(null, Buffer.from(`${headerB64}.${payloadB64}`, "utf8"), pubKey, sigBuf);
  } catch {
    sigValid = false;
  }

  if (!sigValid) {
    return { ok: false, code: "LEASE_SIGNATURE_INVALID", error: "License lease signature verification failed" };
  }

  if (lease.iss !== ISSUER || lease.status !== "active") {
    return { ok: false, code: "LEASE_INVALID_ISSUER", error: "License lease issuer or status is invalid" };
  }

  if (opts.expectedNonce && lease.nonce !== opts.expectedNonce) {
    return { ok: false, code: "LEASE_NONCE_MISMATCH", error: "License verification challenge nonce mismatch" };
  }

  if (opts.expectedInstallationId && lease.installationId !== opts.expectedInstallationId) {
    return { ok: false, code: "LEASE_INSTALLATION_MISMATCH", error: "License lease does not match this installation" };
  }

  if (opts.expectedFingerprintHash && lease.fingerprintHash !== opts.expectedFingerprintHash) {
    return { ok: false, code: "LEASE_FINGERPRINT_MISMATCH", error: "License lease does not match this server hardware" };
  }

  if (opts.expectedProduct && opts.expectedProduct !== "auto" && !productAllows(lease.product, opts.expectedProduct)) {
    return {
      ok: false,
      code: "LEASE_PRODUCT_MISMATCH",
      error: `License is for ${lease.product.toUpperCase()}, not ${opts.expectedProduct.toUpperCase()}`,
    };
  }

  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const validUntilSec = Math.floor(new Date(lease.validUntil).getTime() / 1000);

  if (nowSec <= lease.exp) {
    if (nowSec > validUntilSec) {
      return { ok: false, code: "LICENSE_EXPIRED", error: `License expired on ${lease.validUntil.slice(0, 10)}` };
    }
    return { ok: true, lease, inGrace: false, kid: header.kid || "jbt-lic-v1" };
  }

  if (opts.allowGrace && lease.graceHours > 0 && nowSec <= lease.graceUntil && nowSec <= validUntilSec + lease.graceHours * 3600) {
    return { ok: true, lease, inGrace: true, kid: header.kid || "jbt-lic-v1" };
  }

  return {
    ok: false,
    code: nowSec > validUntilSec ? "LICENSE_EXPIRED" : "LEASE_EXPIRED",
    error:
      nowSec > validUntilSec
        ? `License expired on ${lease.validUntil.slice(0, 10)}`
        : "Offline license grace period has ended; online verification with Justxsystems is required",
  };
}
