import "dotenv/config";
import {
  listPendingMigrations,
  runPendingMigrations,
  tracksForOnPremProduct,
  type MigrationTrack,
} from "../src/lib/migrations.js";
import type { OnPremProduct } from "../src/lib/onprem-license-crypto.js";

const VALID_TRACKS = new Set<MigrationTrack>(["saas", "onprem-core", "shared-erp", "ims", "bos"]);

function parseTracks(): MigrationTrack[] | undefined {
  const prodArg = process.argv.find((a) => a.startsWith("--onprem-product="));
  if (prodArg) {
    const product = prodArg.split("=")[1]?.trim().toLowerCase() as OnPremProduct;
    if (product === "ims" || product === "bos" || product === "suite") {
      return tracksForOnPremProduct(product);
    }
    throw new Error(`Invalid --onprem-product value: ${product} (expected ims | bos | suite)`);
  }
  const trackArg = process.argv.find((a) => a.startsWith("--track="));
  if (trackArg) {
    const list = trackArg
      .split("=")[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean) as MigrationTrack[];
    for (const t of list) {
      if (!VALID_TRACKS.has(t)) {
        throw new Error(`Invalid migration track: ${t}`);
      }
    }
    return list;
  }
  if (process.env.DEPLOYMENT_MODE?.toLowerCase() === "onprem") {
    const product = (process.env.APP_PRODUCT?.toLowerCase() || "ims") as OnPremProduct;
    if (product === "ims" || product === "bos" || product === "suite") {
      return tracksForOnPremProduct(product);
    }
  }
  return undefined;
}

const tracks = parseTracks();

/**
 * `--pending` lists what would run without applying it. Deploy scripts parse the `PENDING_MIGRATIONS=<n>` line;
 * a non-zero exit means the database couldn't be checked.
 */
if (process.argv.includes("--pending")) {
  listPendingMigrations({ tracks })
    .then((pending) => {
      for (const id of pending) console.log(`pending: ${id}`);
      console.log(`PENDING_MIGRATIONS=${pending.length}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
} else {
  runPendingMigrations({ tracks })
    .then((r) => {
      console.log(`Migrations done. applied=${r.applied.length} skipped=${r.skipped.length}`);
      if (r.applied.length) console.log("Applied:", r.applied.join(", "));
      process.exit(0);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
