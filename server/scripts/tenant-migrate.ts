import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pool } from "../src/db.js";
import type { OnPremProduct } from "../src/lib/onprem-license-crypto.js";
import {
  decryptMigrationBundle,
  encryptMigrationBundle,
  exportTenantBundle,
  importTenantBundle,
  preflightTenantMigration,
  summarizeMigrationBundle,
} from "../src/lib/tenant-migration.js";

function getArg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= process.argv.length) return undefined;
  return process.argv[idx + 1];
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function parseScope(raw: string | undefined): OnPremProduct {
  const s = (raw ?? "suite").trim().toLowerCase();
  if (s === "ims" || s === "bos" || s === "suite") return s;
  throw new Error(`Invalid --scope '${raw}'. Must be ims | bos | suite.`);
}

async function main(): Promise<void> {
  const cmd = process.argv[2];
  const passphrase = getArg("passphrase") || process.env.MIGRATION_PASSPHRASE || "";

  if (cmd === "preflight") {
    const tenantId = Number(getArg("tenant") ?? 0);
    const scope = parseScope(getArg("scope"));
    if (!tenantId) throw new Error("Missing --tenant <id>");
    const preflight = await preflightTenantMigration(pool, { tenantId, scope });
    console.log(JSON.stringify(preflight, null, 2));
    return;
  }

  if (cmd === "export") {
    const tenantId = Number(getArg("tenant") ?? 0);
    const scope = parseScope(getArg("scope"));
    const outFile = getArg("out") || `./tenant-${tenantId}-${scope}.jbt-tenant.enc`;
    if (!tenantId) throw new Error("Missing --tenant <id>");
    if (!passphrase) throw new Error("Missing --passphrase <secret> (or MIGRATION_PASSPHRASE env)");

    console.log(`[tenant-migrate] exporting tenant_id=${tenantId} scope=${scope}...`);
    const bundle = await exportTenantBundle(pool, {
      tenantId,
      scope,
      // CLI intentionally bypasses the browser/API sync row budget.
      skipRowBudget: true,
    });
    const encrypted = encryptMigrationBundle(bundle, passphrase);
    const fullPath = path.resolve(outFile);
    await writeFile(fullPath, encrypted);
    const totalRows = Object.values(bundle.tableCounts).reduce((a, b) => a + b, 0);
    console.log(
      `[tenant-migrate] exported ${bundle.tables.length} tables (${totalRows} rows) -> ${fullPath} (${encrypted.length} bytes, sha256=${bundle.sha256.slice(0, 16)}..., schema=${(bundle.schemaFingerprint ?? "").slice(0, 16)}...)`,
    );
    return;
  }

  if (cmd === "inspect") {
    const inFile = getArg("in");
    if (!inFile) throw new Error("Missing --in <file>");
    if (!passphrase) throw new Error("Missing --passphrase <secret>");
    const raw = await readFile(path.resolve(inFile));
    const bundle = decryptMigrationBundle(raw, passphrase);
    console.log(JSON.stringify(summarizeMigrationBundle(bundle), null, 2));
    return;
  }

  if (cmd === "import") {
    const inFile = getArg("in");
    const targetTenantId = Number(getArg("target-tenant") ?? 0);
    const dryRun = hasFlag("dry-run");
    const replaceExisting = hasFlag("replace");
    const forceSchema = hasFlag("force-schema");
    if (!inFile) throw new Error("Missing --in <file>");
    if (!targetTenantId) throw new Error("Missing --target-tenant <id>");
    if (!passphrase) throw new Error("Missing --passphrase <secret>");

    const raw = await readFile(path.resolve(inFile));
    const bundle = decryptMigrationBundle(raw, passphrase);
    const res = await importTenantBundle(pool, bundle, {
      targetTenantId,
      dryRun,
      replaceExisting,
      forceSchema,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.error(
    `Usage:
  npm run tenant:preflight -w server -- --tenant <id> --scope <ims|bos|suite>
  npm run tenant:export    -w server -- --tenant <id> --scope <ims|bos|suite> --out <file> --passphrase <secret>
  npm run tenant:inspect   -w server -- --in <file> --passphrase <secret>
  npm run tenant:import    -w server -- --in <file> --target-tenant <id> --passphrase <secret> [--dry-run] [--replace] [--force-schema]`,
  );
  process.exit(1);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[tenant-migrate] error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
