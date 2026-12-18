import crypto from "node:crypto";
import zlib from "node:zlib";
import {
  assertMigrationPassphrase,
  MIGRATION_MIN_PASSPHRASE,
} from "../tenant-migration.js";
import type { ToolMigrationPack, ToolMigrationSlice } from "./types.js";

export { MIGRATION_MIN_PASSPHRASE };

const MAGIC_PREFIX = Buffer.from("JBT-TMIG-V1:", "ascii");

export function computeToolPackChecksum(
  pack: Pick<ToolMigrationPack, "formatVersion" | "toolId" | "sourceOrgId" | "sourceProfileId" | "slices">,
): string {
  const payload = JSON.stringify({
    formatVersion: pack.formatVersion,
    toolId: pack.toolId,
    sourceOrgId: pack.sourceOrgId,
    sourceProfileId: pack.sourceProfileId,
    slices: pack.slices,
  });
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

export function finalizeToolPack(
  partial: Omit<ToolMigrationPack, "sha256"> & { sha256?: string },
): ToolMigrationPack {
  const sliceCounts: Record<string, number> = {};
  for (const s of partial.slices) {
    sliceCounts[s.name] = s.rows.length;
  }
  const base: Omit<ToolMigrationPack, "sha256"> = {
    formatVersion: 3,
    toolId: partial.toolId,
    exportedAt: partial.exportedAt,
    sourceOrgId: partial.sourceOrgId,
    sourceProfileId: partial.sourceProfileId,
    schemaFingerprint: partial.schemaFingerprint,
    sliceCounts,
    slices: partial.slices,
  };
  return { ...base, sha256: computeToolPackChecksum(base) };
}

export function validateToolPack(raw: unknown): ToolMigrationPack {
  if (!raw || typeof raw !== "object") {
    throw Object.assign(new Error("Invalid tool migration pack"), { status: 400, code: "INVALID_PACK" });
  }
  const p = raw as Partial<ToolMigrationPack>;
  if (p.formatVersion !== 3) {
    throw Object.assign(new Error("Unsupported tool migration pack formatVersion (need 3)"), {
      status: 400,
      code: "UNSUPPORTED_FORMAT",
    });
  }
  if (!p.toolId || typeof p.toolId !== "string") {
    throw Object.assign(new Error("Invalid tool migration pack: toolId"), { status: 400, code: "INVALID_PACK" });
  }
  if (!Number.isInteger(p.sourceOrgId) || !Number.isInteger(p.sourceProfileId)) {
    throw Object.assign(new Error("Invalid tool migration pack: source ids"), { status: 400, code: "INVALID_PACK" });
  }
  if (!Array.isArray(p.slices)) {
    throw Object.assign(new Error("Invalid tool migration pack: slices[]"), { status: 400, code: "INVALID_PACK" });
  }
  for (const s of p.slices as ToolMigrationSlice[]) {
    if (!s || typeof s.name !== "string" || !Array.isArray(s.rows)) {
      throw Object.assign(new Error("Invalid tool migration pack: slice shape"), {
        status: 400,
        code: "INVALID_PACK",
      });
    }
  }
  if (typeof p.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(p.sha256)) {
    throw Object.assign(new Error("Invalid tool migration pack: sha256"), { status: 400, code: "INVALID_PACK" });
  }
  const expected = computeToolPackChecksum(p as ToolMigrationPack);
  if (p.sha256 !== expected) {
    throw Object.assign(new Error("TOOL_PACK_CHECKSUM_MISMATCH"), {
      status: 400,
      code: "TOOL_PACK_CHECKSUM_MISMATCH",
    });
  }
  return p as ToolMigrationPack;
}

export function encryptToolPack(pack: ToolMigrationPack, passphrase: string): Buffer {
  assertMigrationPassphrase(passphrase);
  validateToolPack(pack);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(pack), "utf8"), { level: 6 });
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC_PREFIX, salt, iv, tag, ciphertext]);
}

export function decryptToolPack(encrypted: Buffer, passphrase: string): ToolMigrationPack {
  assertMigrationPassphrase(passphrase);
  if (!Buffer.isBuffer(encrypted) || encrypted.length < MAGIC_PREFIX.length + 16 + 12 + 16) {
    throw Object.assign(new Error("Invalid tool migration archive"), { status: 400, code: "INVALID_ARCHIVE" });
  }
  const magic = encrypted.subarray(0, MAGIC_PREFIX.length);
  if (!magic.equals(MAGIC_PREFIX)) {
    throw Object.assign(new Error("Invalid tool migration archive: unrecognized header (need JBT-TMIG-V1)"), {
      status: 400,
      code: "INVALID_ARCHIVE",
    });
  }
  let offset = MAGIC_PREFIX.length;
  const salt = encrypted.subarray(offset, offset + 16);
  offset += 16;
  const iv = encrypted.subarray(offset, offset + 12);
  offset += 12;
  const tag = encrypted.subarray(offset, offset + 16);
  offset += 16;
  const ciphertext = encrypted.subarray(offset);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  let compressed: Buffer;
  try {
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw Object.assign(new Error("Failed to decrypt tool pack: wrong passphrase or corrupted file"), {
      status: 400,
      code: "DECRYPT_FAILED",
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(zlib.gunzipSync(compressed).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Failed to decompress tool pack"), { status: 400, code: "INVALID_ARCHIVE" });
  }
  return validateToolPack(parsed);
}

export function isToolMigrationArchive(buf: Buffer): boolean {
  return Buffer.isBuffer(buf) && buf.length >= MAGIC_PREFIX.length && buf.subarray(0, MAGIC_PREFIX.length).equals(MAGIC_PREFIX);
}
