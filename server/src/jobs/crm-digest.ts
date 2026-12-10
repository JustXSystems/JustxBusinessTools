/**
 * Scheduled CRM owner digest push (W14).
 * Honors moduleConfigs.crm.digestPushEnabled + digestCronEnabled + digestCronHourLocal.
 */
import { pool } from "../db.js";
import { publishNotificationAsync } from "../lib/notification-publish.js";
import {
  buildOwnerDigestSummary,
  shouldPushOwnerDigest,
} from "../ims/crm-logic.js";
import { normalizeModuleConfigs } from "../ims/module-configs.js";
import { one, rows } from "../ims/db.js";

type LocalParts = { date: string; hour: number };

function digestTimeZone(): string {
  return process.env.CRM_DIGEST_TZ?.trim() || process.env.FOLLOWUP_REMINDER_TZ?.trim() || "Asia/Kolkata";
}

export function localDateParts(now: Date, timeZone: string): LocalParts {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "0";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) || 0,
  };
}

export async function pushDigestForTenant(
  tenantId: number,
  today: string,
  opts: { dryRun?: boolean; appHref?: string } = {},
): Promise<{ pushed: number; skipped: number }> {
  const owners = await rows<{ owner_user_id: number; owner_name: string | null }>(
    pool,
    `SELECT DISTINCT owner_user_id, owner_name FROM (
       SELECT owner_user_id, owner_name FROM ims_enquiries
       WHERE tenant_id = :tenantId AND owner_user_id IS NOT NULL AND owner_user_id > 0
         AND stage NOT IN ('quoted','won','lost','disqualified')
       UNION
       SELECT owner_user_id, owner_name FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND owner_user_id IS NOT NULL AND owner_user_id > 0
         AND stage IN ('qualify','propose','negotiate','verbal_commit')
     ) o`,
    { tenantId },
  ).catch(() => []);

  let pushed = 0;
  let skipped = 0;
  const href = opts.appHref || process.env.PUBLIC_APP_URL || "/ims";

  for (const o of owners) {
    const ownerUserId = Number(o.owner_user_id);
    if (!Number.isFinite(ownerUserId) || ownerUserId <= 0) continue;

    const followupOverdue = await one<{ n: number }>(
      pool,
      `SELECT COUNT(*) AS n FROM ims_enquiries
       WHERE tenant_id = :tenantId AND owner_user_id = :ownerUserId
         AND stage NOT IN ('quoted','won','lost','disqualified')
         AND next_follow_up_at IS NOT NULL AND DATE(next_follow_up_at) < :today`,
      { tenantId, ownerUserId, today },
    ).catch(() => ({ n: 0 }));

    const closeDue = await one<{ n: number }>(
      pool,
      `SELECT COUNT(*) AS n FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND owner_user_id = :ownerUserId
         AND stage IN ('qualify','propose','negotiate','verbal_commit')
         AND expected_close_date IS NOT NULL AND expected_close_date <= :today`,
      { tenantId, ownerUserId, today },
    ).catch(() => ({ n: 0 }));

    const hotDeals = await one<{ n: number }>(
      pool,
      `SELECT COUNT(*) AS n FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND owner_user_id = :ownerUserId
         AND stage IN ('qualify','propose','negotiate','verbal_commit')
         AND (amount >= 100000 OR probability >= 60 OR stage = 'verbal_commit')`,
      { tenantId, ownerUserId },
    ).catch(() => ({ n: 0 }));

    const counts = {
      followupOverdue: Number(followupOverdue?.n ?? 0),
      closeDue: Number(closeDue?.n ?? 0),
      collections: 0,
      hotDeals: Number(hotDeals?.n ?? 0),
    };
    const summary = buildOwnerDigestSummary(counts);
    if (!shouldPushOwnerDigest(counts)) {
      skipped += 1;
      continue;
    }
    if (!opts.dryRun) {
      publishNotificationAsync({
        eventType: "activity.staff_major_event",
        title: "CRM morning desk",
        body: summary,
        businessProfileId: tenantId,
        href: `${href}?m=actionDesk`,
        entityType: "crm_digest",
        entityId: `owner-${ownerUserId}`,
        dedupeKey: `crm-digest:${tenantId}:${ownerUserId}:${today}`,
        severity: "attention",
        targetUserId: ownerUserId,
        meta: { source: "ims_crm_digest_cron", counts },
        expiresInHours: 36,
      });
    }
    pushed += 1;
  }
  return { pushed, skipped };
}

export async function runCrmDigestTick(now = new Date()): Promise<void> {
  const { date, hour } = localDateParts(now, digestTimeZone());
  const settingsRows = await rows<{ tenant_id: number; module_configs_json: unknown }>(
    pool,
    `SELECT tenant_id, module_configs_json FROM ims_settings`,
    {},
  ).catch(() => []);

  let tenants = 0;
  let pushed = 0;
  let skipped = 0;

  for (const row of settingsRows) {
    const crm = normalizeModuleConfigs(row.module_configs_json).crm;
    if (!crm.enabled || !crm.digestPushEnabled || !crm.digestCronEnabled) continue;
    if (hour < Number(crm.digestCronHourLocal ?? 9)) continue;
    tenants += 1;
    const r = await pushDigestForTenant(Number(row.tenant_id), date);
    pushed += r.pushed;
    skipped += r.skipped;
  }

  if (tenants || pushed) {
    console.log(
      `[crm-digest] date=${date} hour=${hour} tenants=${tenants} pushed=${pushed} skipped=${skipped}`,
    );
  }
}

export function startCrmDigestScheduler(): void {
  const minutes = Number(process.env.CRM_DIGEST_INTERVAL_MINUTES ?? 15);
  if (!minutes || minutes <= 0) {
    console.log("[crm-digest] scheduler disabled (set CRM_DIGEST_INTERVAL_MINUTES>0 to enable)");
    return;
  }
  const tick = () => {
    runCrmDigestTick().catch((err) => console.error("[crm-digest] scheduler failed", err));
  };
  console.log(`[crm-digest] scheduler every ${minutes}m (${digestTimeZone()})`);
  setInterval(tick, minutes * 60_000).unref?.();
  setTimeout(tick, 45_000).unref?.();
}
