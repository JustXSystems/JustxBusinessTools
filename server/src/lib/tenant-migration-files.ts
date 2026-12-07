import crypto from "node:crypto";
import path from "node:path";
import { extractLocalFileKey, readStoredFileBytes, writeStoredFileBytes } from "./storage.js";
import { readOnPremFile, saveOnPremFile } from "../onprem/services.js";

export type TenantMigrationFileBlob = {
  key: string;
  sha256: string;
  mime?: string;
  base64: string;
  sourceUrl?: string;
};

const FILE_URL_RE = /(?:https?:\/\/[^"'\\s]+)?(?:\/jbt)?\/api\/files\/([^\s"'?]+)/gi;
const MAX_FILES = 2_000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function mimeFromKey(key: string): string {
  const ext = path.extname(key).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
  };
  return map[ext] ?? "application/octet-stream";
}

/** Collect unique `/api/files/...` keys referenced in exported row string cells. */
export function collectFileKeysFromTables(
  tables: Array<{ rows: Array<Record<string, unknown>> }>,
): Map<string, string> {
  const found = new Map<string, string>(); // key -> sourceUrl
  for (const tbl of tables) {
    for (const row of tbl.rows) {
      for (const val of Object.values(row)) {
        if (typeof val !== "string" || !val.includes("/api/files/")) continue;
        FILE_URL_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = FILE_URL_RE.exec(val))) {
          const key = decodeURIComponent(m[1] ?? "").replace(/^\/+/, "");
          if (!key || key.includes("..") || found.has(key)) continue;
          const sourceUrl = m[0].startsWith("http") ? m[0].split("?")[0]! : `/api/files/${key}`;
          found.set(key, sourceUrl);
          if (found.size >= MAX_FILES) return found;
        }
      }
    }
  }
  return found;
}

export async function packMigrationFiles(opts: {
  keys: Map<string, string>;
  deployment: "saas" | "onprem";
}): Promise<TenantMigrationFileBlob[]> {
  const out: TenantMigrationFileBlob[] = [];
  for (const [key, sourceUrl] of opts.keys) {
    let buf: Buffer | null = null;
    if (opts.deployment === "onprem") {
      buf = await readOnPremFile(key);
    } else {
      buf = await readStoredFileBytes(key);
    }
    if (!buf || buf.length === 0 || buf.length > MAX_FILE_BYTES) continue;
    out.push({
      key,
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      mime: mimeFromKey(key),
      base64: buf.toString("base64"),
      sourceUrl,
    });
  }
  return out;
}

/**
 * Materialize packed files onto the target deployment and return oldUrl → newUrl map
 * for rewriting string cells after tenant remap.
 */
export async function materializeMigrationFiles(opts: {
  files: TenantMigrationFileBlob[];
  sourceTenantId: number;
  targetTenantId: number;
  deployment: "saas" | "onprem";
  dryRun?: boolean;
}): Promise<{ urlMap: Map<string, string>; filesImported: number; skipped: string[] }> {
  const urlMap = new Map<string, string>();
  const skipped: string[] = [];
  let filesImported = 0;

  for (const file of opts.files) {
    const buf = Buffer.from(file.base64, "base64");
    const expected = crypto.createHash("sha256").update(buf).digest("hex");
    if (expected !== file.sha256) {
      skipped.push(file.key);
      continue;
    }
    if (buf.length > MAX_FILE_BYTES) {
      skipped.push(file.key);
      continue;
    }

    let newKey = file.key;
    if (opts.deployment === "onprem") {
      const prefix = `${opts.sourceTenantId}/`;
      const rest = file.key.startsWith(prefix)
        ? file.key.slice(prefix.length)
        : file.key.includes("/")
          ? file.key.split("/").slice(1).join("/")
          : file.key;
      if (opts.dryRun) {
        newKey = `${opts.targetTenantId}/${rest || path.basename(file.key)}`;
      } else {
        const saved = await saveOnPremFile(
          opts.targetTenantId,
          rest || path.basename(file.key),
          buf,
        );
        newKey = saved.key;
      }
    } else if (!opts.dryRun) {
      // Keep SaaS key shape when possible; rewrite leading numeric tenant folder if present.
      const prefix = `${opts.sourceTenantId}/`;
      newKey = file.key.startsWith(prefix)
        ? `${opts.targetTenantId}/${file.key.slice(prefix.length)}`
        : file.key;
      await writeStoredFileBytes(newKey, buf, file.mime ?? mimeFromKey(newKey));
    }

    const oldUrls = [
      file.sourceUrl,
      `/api/files/${file.key}`,
      extractLocalFileKey(file.sourceUrl ?? "") ? `/api/files/${extractLocalFileKey(file.sourceUrl!)}` : null,
    ].filter(Boolean) as string[];
    const newUrl = `/api/files/${newKey}`;
    for (const old of oldUrls) {
      urlMap.set(old.split("?")[0]!, newUrl);
    }
    filesImported += 1;
  }

  return { urlMap, filesImported, skipped };
}

/** Rewrite `/api/files/...` occurrences inside string cell values using urlMap. */
export function rewriteFileUrlsInTables(
  tables: Array<{ rows: Array<Record<string, unknown>> }>,
  urlMap: Map<string, string>,
): number {
  if (!urlMap.size) return 0;
  let rewritten = 0;
  for (const tbl of tables) {
    for (const row of tbl.rows) {
      for (const [col, val] of Object.entries(row)) {
        if (typeof val !== "string" || !val.includes("/api/files/")) continue;
        let next = val;
        for (const [from, to] of urlMap) {
          if (next.includes(from)) {
            next = next.split(from).join(to);
          }
        }
        if (next !== val) {
          row[col] = next;
          rewritten += 1;
        }
      }
    }
  }
  return rewritten;
}
