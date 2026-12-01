import "dotenv/config";
import { pool } from "../db.js";
import { runPendingMigrations, tracksForOnPremProduct } from "../lib/migrations.js";
import type { OnPremProduct } from "../lib/onprem-license-crypto.js";
import { startTallySyncScheduler } from "../jobs/tally-sync.js";
import { createOnPremImsHost } from "../ims/hosts/onprem.js";
import { createOnPremApp } from "./app.js";

function configuredProduct(): OnPremProduct {
  const p = (process.env.APP_PRODUCT ?? "ims").trim().toLowerCase();
  if (p === "bos" || p === "suite") return p;
  return "ims";
}

async function main(): Promise<void> {
  const product = configuredProduct();
  const port = Number(process.env.PORT ?? 4000);

  console.log(`[onprem] booting standalone Justxsystems On-Premise API (product=${product})...`);
  const tracks = tracksForOnPremProduct(product);
  await runPendingMigrations({ tracks, db: pool });

  const { app, licenseClient } = createOnPremApp({ db: pool, product });
  await licenseClient.ensureInstance();

  app.listen(port, () => {
    console.log(`[onprem] listening on port ${port} (product=${product}, tracks=${tracks.join(",")})`);
    licenseClient.startHeartbeatScheduler();
    if (product === "ims" || product === "suite") {
      startTallySyncScheduler({
        db: pool,
        host: createOnPremImsHost({ db: pool, licenseClient }),
      });
    }
  });
}

main().catch((err) => {
  console.error("[onprem] fatal startup error:", err);
  process.exit(1);
});
