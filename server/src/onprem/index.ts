import "dotenv/config";
import { pool } from "../db.js";
import { runPendingMigrations, tracksForOnPremProduct } from "../lib/migrations.js";
import type { OnPremProduct, OnPremProductMode } from "../lib/onprem-license-crypto.js";
import { startTallySyncScheduler } from "../jobs/tally-sync.js";
import { createOnPremImsHost } from "../ims/hosts/onprem.js";
import { createOnPremApp } from "./app.js";

function configuredProduct(): OnPremProductMode {
  const p = (process.env.APP_PRODUCT ?? "auto").trim().toLowerCase();
  if (p === "ims" || p === "bos" || p === "suite" || p === "auto") return p;
  return "auto";
}

async function main(): Promise<void> {
  const product = configuredProduct();
  const port = Number(process.env.PORT ?? 4000);

  console.log(`[onprem] booting standalone Justxsystems On-Premise API (product=${product})...`);
  const tracks = tracksForOnPremProduct(product);
  await runPendingMigrations({ tracks, db: pool });

  const { app, licenseClient, updateManager, startSelfHeal } = createOnPremApp({ db: pool, product });
  await licenseClient.ensureInstance();
  await updateManager.ensureLoaded();

  const migratedProducts = new Set<string>(product === "auto" ? [] : [product]);
  let tallyStarted = false;

  const ensureProductMigrated = async (target: OnPremProduct): Promise<void> => {
    if (!migratedProducts.has(target)) {
      const targetTracks = tracksForOnPremProduct(target);
      console.log(`[onprem] syncing DB schema for licensed product=${target} (tracks=${targetTracks.join(",")})...`);
      await runPendingMigrations({ tracks: targetTracks, db: pool });
      migratedProducts.add(target);
    }
    if (!tallyStarted && (target === "ims" || target === "suite")) {
      tallyStarted = true;
      startTallySyncScheduler({
        db: pool,
        host: createOnPremImsHost({ db: pool, licenseClient }),
      });
    }
  };

  licenseClient.setOnLeaseUpdated(async (lease) => {
    await ensureProductMigrated(lease.product);
  });

  const existingEffective = await licenseClient.getEffectiveProduct();
  if (existingEffective) {
    await ensureProductMigrated(existingEffective);
  }

  app.listen(port, () => {
    console.log(
      `[onprem] listening on port ${port} (configured=${product}, active=${existingEffective ?? "pending-activation"}, v=${updateManager.buildInfo.version}, sha=${updateManager.buildInfo.buildSha?.slice(0, 7) ?? "dev"})`,
    );
    licenseClient.startHeartbeatScheduler();
    startSelfHeal();
    updateManager.startScheduler();
  });
}

main().catch((err) => {
  console.error("[onprem] fatal startup error:", err);
  process.exit(1);
});
