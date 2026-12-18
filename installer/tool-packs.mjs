/**
 * Optional post-activate import of SaaS tool packs placed under installDir/tool-packs.
 * Primary path remains Host Settings → Migration → Tool packs.
 *
 * Layout:
 *   <installDir>/tool-packs/<toolId>.jbtmig   (or .jbttool)
 *   <installDir>/tool-packs/<toolId>.pass     (optional; else JBT_TOOL_PACK_PASSPHRASE)
 *
 * Auth: pass adminEmail + adminPassword (fresh Break-Glass) or cookieHeader.
 */
import fs from "node:fs";
import path from "node:path";

export function listToolPackFiles(installDir) {
  const dir = path.join(installDir, "tool-packs");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => {
      const lower = name.toLowerCase();
      return lower.endsWith(".jbtmig") || lower.endsWith(".jbttool");
    })
    .map((name) => path.join(dir, name));
}

function resolvePassphrase(packPath, env = process.env) {
  const passFile = packPath.replace(/\.(jbtmig|jbttool)$/i, ".pass");
  if (fs.existsSync(passFile)) {
    return fs.readFileSync(passFile, "utf8").trim();
  }
  return String(env.JBT_TOOL_PACK_PASSPHRASE || "").trim();
}

function cookieFromSetCookie(res) {
  const raw = res.headers.getSetCookie?.() || [];
  if (raw.length) {
    return raw.map((c) => String(c).split(";")[0]).filter(Boolean).join("; ");
  }
  const single = res.headers.get("set-cookie");
  if (!single) return "";
  return String(single).split(",").map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
}

async function resolveSessionCookie(params) {
  const { apiBaseUrl, cookieHeader, adminEmail, adminPassword, fetchImpl } = params;
  if (cookieHeader) return cookieHeader;
  if (!adminEmail || !adminPassword) return "";
  const res = await fetchImpl(`${apiBaseUrl.replace(/\/+$/, "")}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Login failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }
  return cookieFromSetCookie(res);
}

/**
 * Upload each pack to the local Host ERP migration API (JSON + base64).
 * Continues on per-file failure so remaining packs still attempt.
 */
export async function importToolPacksAfterActivate(params) {
  const {
    installDir,
    apiBaseUrl,
    fetchImpl = globalThis.fetch,
    log = () => undefined,
    cookieHeader,
    adminEmail,
    adminPassword,
  } = params;
  const files = listToolPackFiles(installDir);
  if (!files.length) {
    return { attempted: 0, imported: 0, skipped: 0, failures: [] };
  }

  let cookie = "";
  try {
    cookie = await resolveSessionCookie({
      apiBaseUrl,
      cookieHeader,
      adminEmail,
      adminPassword,
      fetchImpl,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`Tool pack auth failed: ${message}`, "warn");
    return {
      attempted: files.length,
      imported: 0,
      skipped: files.length,
      failures: files.map((f) => ({ file: path.basename(f), message: `auth: ${message}` })),
    };
  }
  if (!cookie) {
    log("Tool packs present but no session cookie / admin credentials — import via Host UI", "warn");
    return {
      attempted: files.length,
      imported: 0,
      skipped: files.length,
      failures: [],
    };
  }

  const failures = [];
  let imported = 0;
  let skipped = 0;
  const base = apiBaseUrl.replace(/\/+$/, "");

  for (const file of files) {
    const passphrase = resolvePassphrase(file);
    if (!passphrase) {
      skipped += 1;
      log(`Skip tool pack (no passphrase): ${path.basename(file)}`, "warn");
      continue;
    }
    try {
      const archiveBase64 = fs.readFileSync(file).toString("base64");
      const res = await fetchImpl(`${base}/api/onprem/admin/migration/tools/import`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: JSON.stringify({
          passphrase,
          archiveBase64,
          dryRun: false,
          replaceExisting: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 422) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (data.result && data.result.health && data.result.health.ok === false) {
        throw new Error(
          data.result.rolledBack
            ? "Import rolled back after health failure"
            : "Import failed health checks",
        );
      }
      imported += 1;
      log(`Imported tool pack: ${path.basename(file)}`, "ok");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push({ file: path.basename(file), message });
      log(`Tool pack import failed (${path.basename(file)}): ${message}`, "warn");
    }
  }

  return { attempted: files.length, imported, skipped, failures };
}
