/**
 * Uninstaller helper (run inside the `api` container by installer/engine.mjs --uninstall):
 *   docker compose exec -T api npx tsx scripts/onprem-release-license.ts
 * Frees this server's license binding on JBT Online. Prints exactly one JSON line and always exits 0
 * (the uninstaller treats a failure as a warning, never as a blocker).
 */
import { pool } from "../src/db.js";
import { OnPremLicenseClient } from "../src/onprem/license-client.js";

async function main() {
  const client = new OnPremLicenseClient();
  const result = await client.releaseBinding();
  console.log(JSON.stringify(result));
  await pool.end().catch(() => undefined);
}

main().catch((err) => {
  console.log(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  process.exit(0);
});
