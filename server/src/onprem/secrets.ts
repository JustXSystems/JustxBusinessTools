import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "enc:v1:";

function deriveKey(overrideKey?: string): Buffer {
  const raw =
    overrideKey?.trim() ||
    process.env.ONPREM_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    "jbt-onprem-dev-encryption-key-change-in-production";
  return createHash("sha256").update(raw, "utf8").digest();
}

/**
 * Encrypt sensitive on-premise configuration values (license keys, SSO client secrets,
 * SMTP passwords, MFA secrets) at rest using AES-256-GCM.
 */
export function encryptOnPremSecret(plaintext: string, overrideKey?: string): string {
  const key = deriveKey(overrideKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptOnPremSecret(ciphertext: string, overrideKey?: string): string {
  if (!ciphertext.startsWith(PREFIX)) {
    // Allow reading legacy/plain values during dev migrations without crashing
    return ciphertext;
  }
  const rest = ciphertext.slice(PREFIX.length);
  const parts = rest.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted secret");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveKey(overrideKey);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function encryptJsonSecret(obj: Record<string, unknown>, overrideKey?: string): string {
  return encryptOnPremSecret(JSON.stringify(obj), overrideKey);
}

export function decryptJsonSecret<T extends Record<string, unknown> = Record<string, unknown>>(
  ciphertext: string | null | undefined,
  overrideKey?: string,
): T | null {
  if (!ciphertext) return null;
  try {
    const plain = decryptOnPremSecret(ciphertext, overrideKey);
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}
