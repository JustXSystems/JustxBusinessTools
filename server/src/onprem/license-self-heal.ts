import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { decryptOnPremSecret, encryptOnPremSecret } from "./secrets.js";

/** License outcomes that are usually temporary and safe to retry automatically. */
export const TRANSIENT_LICENSE_CODES = new Set([
  "LICENSE_SERVER_UNREACHABLE",
  "LICENSE_SERVER_BAD_RESPONSE",
]);

export function isTransientLicenseFailure(code?: string | null, message?: string | null): boolean {
  if (code && TRANSIENT_LICENSE_CODES.has(code)) return true;
  const text = `${code ?? ""} ${message ?? ""}`;
  return /aborted|timeout|timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|fetch failed|network error|socket hang up/i.test(
    text,
  );
}

export function pendingSetupPath(): string {
  const root = process.env.ONPREM_UPLOAD_DIR?.trim() || path.join(os.tmpdir(), "justx-onprem");
  return path.join(root, ".pending-setup.enc");
}

export async function savePendingSetup(payload: unknown, encryptionKey?: string): Promise<void> {
  const file = pendingSetupPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const sealed = encryptOnPremSecret(JSON.stringify(payload), encryptionKey);
  await fs.writeFile(file, sealed, { mode: 0o600 });
}

export async function loadPendingSetup<T>(encryptionKey?: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(pendingSetupPath(), "utf8");
    if (!raw.trim()) return null;
    return JSON.parse(decryptOnPremSecret(raw.trim(), encryptionKey)) as T;
  } catch {
    return null;
  }
}

export async function clearPendingSetup(): Promise<void> {
  await fs.unlink(pendingSetupPath()).catch(() => undefined);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
