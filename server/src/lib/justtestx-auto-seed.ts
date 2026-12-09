/**
 * Ensure JustTestX IMS (+ CRM) demo data is present after API startup.
 *
 * Default: ON in non-production. Override with:
 *   JUSTTESTX_AUTO_SEED=YES|1|true   force on (even in production — still needs JUSTTESTX_CONFIRM=YES in prod)
 *   JUSTTESTX_AUTO_SEED=0|false|off  force off
 *
 * Production additionally requires JUSTTESTX_CONFIRM=YES so a mis-set flag cannot wipe prod silently.
 */
import { isProductionRuntime } from "./env.js";
import { log } from "./logging.js";

let inFlight: Promise<void> | null = null;

function envFlag(raw: string | undefined): "on" | "off" | "unset" {
  if (raw == null || String(raw).trim() === "") return "unset";
  const v = String(raw).trim().toLowerCase();
  if (["0", "false", "no", "off"].includes(v)) return "off";
  if (["1", "true", "yes", "on"].includes(v)) return "on";
  return "unset";
}

export function shouldAutoSeedJustTestXIms(): boolean {
  const flag = envFlag(process.env.JUSTTESTX_AUTO_SEED);
  if (flag === "off") return false;
  if (flag === "on") {
    if (isProductionRuntime() && process.env.JUSTTESTX_CONFIRM !== "YES") {
      log.warn("justtestx_auto_seed_blocked_prod", {
        reason: "JUSTTESTX_AUTO_SEED is on in production but JUSTTESTX_CONFIRM is not YES",
      });
      return false;
    }
    return true;
  }
  // Default: local / non-prod only
  return !isProductionRuntime();
}

/**
 * Idempotent: skips when coverage is complete; wipe+reseed when ERP/CRM pack is missing or thin.
 * Never ends the shared DB pool.
 */
export async function ensureJustTestXImsOnStartup(): Promise<void> {
  if (!shouldAutoSeedJustTestXIms()) return;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const started = Date.now();
    try {
      const { loadJustTestXImsSeed } = await import("../../scripts/justtestx/seed-ims.js");
      const result = await loadJustTestXImsSeed({
        skipConfirm: true,
        fillIfIncomplete: true,
        reset: false,
      });
      log.info("justtestx_auto_seed", {
        status: result.status,
        profileId: result.profileId ?? null,
        reason: result.reason ?? null,
        ms: Date.now() - started,
        crmAccounts: result.counts?.crm_accounts ?? null,
        crmOpportunities: result.counts?.crm_opportunities ?? null,
        invoices: result.counts?.invoices ?? null,
      });
      if (result.status === "missing_profile" || result.status === "missing_owner") {
        log.warn("justtestx_auto_seed_skipped", { reason: result.reason });
      }
    } catch (err) {
      log.warn("justtestx_auto_seed_failed", {
        error: err instanceof Error ? err.message : String(err),
        ms: Date.now() - started,
      });
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}
