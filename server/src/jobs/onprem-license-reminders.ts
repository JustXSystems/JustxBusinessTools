import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import { publishNotification } from "../lib/notification-publish.js";
import { ensureOnPremLicenseSchema, recordOnPremLicenseAuditEvent } from "../lib/onprem-licenses.js";

export type ExpiryReminderMilestone = 30 | 14 | 7 | 1 | 0;

/**
 * Map days remaining until `valid_until` to the automated reminder milestone.
 * Returns `null` if more than 30 days remain.
 */
export function determineReminderMilestone(daysLeft: number): ExpiryReminderMilestone | null {
  if (daysLeft <= 0) return 0;
  if (daysLeft <= 1) return 1;
  if (daysLeft <= 7) return 7;
  if (daysLeft <= 14) return 14;
  if (daysLeft <= 30) return 30;
  return null;
}

export type ReminderRunSummary = {
  scanned: number;
  sent: number;
  skipped: number;
};

/**
 * Scan active On-Premise licenses expiring within 30 days (or recently expired) and dispatch
 * deduplicated 30 / 14 / 7 / 1 / 0-day notifications to the customer organization & platform admins.
 */
export async function runOnPremLicenseExpiryReminders(opts?: {
  db?: Pool;
  now?: () => number;
  notify?: typeof publishNotification;
}): Promise<ReminderRunSummary> {
  const db = opts?.db ?? pool;
  const nowMs = (opts?.now ?? (() => Date.now()))();
  const notify = opts?.notify ?? publishNotification;

  await ensureOnPremLicenseSchema(db);

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT l.id, l.organization_id, l.business_profile_id, l.product, l.label,
            l.license_key_prefix, l.valid_until, bp.business_name, o.name AS organization_name
     FROM onprem_licenses l
     LEFT JOIN business_profiles bp ON bp.id = l.business_profile_id
     LEFT JOIN organizations o ON o.id = l.organization_id
     WHERE l.status = 'active'
       AND l.valid_until <= DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 31 DAY)
       AND l.valid_until >= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 7 DAY)`,
  );

  const list = Array.isArray(rows) ? rows : [];
  let sent = 0;
  let skipped = 0;

  for (const r of list) {
    const licenseId = Number(r.id);
    const validUntil = new Date(String(r.valid_until));
    if (Number.isNaN(validUntil.getTime())) continue;

    const daysLeft = Math.ceil((validUntil.getTime() - nowMs) / 86_400_000);
    const milestone = determineReminderMilestone(daysLeft);
    if (milestone === null) {
      skipped++;
      continue;
    }

    const reasonCode = `REMIND_${milestone}D`;
    const [existing] = await db.query<RowDataPacket[]>(
      `SELECT id FROM onprem_license_audit
       WHERE license_id = :licenseId
         AND event_type = 'expiry_reminder'
         AND reason_code = :reasonCode
         AND created_at >= DATE_SUB(:validUntil, INTERVAL 35 DAY)
       LIMIT 1`,
      { licenseId, reasonCode, validUntil },
    );
    if (Array.isArray(existing) && existing.length > 0) {
      skipped++;
      continue;
    }

    const productLabel = String(r.product || "ims").toUpperCase();
    const orgLabel = String(r.organization_name || r.business_name || "Your organization");
    const expiryDateStr = validUntil.toISOString().slice(0, 10);
    const isExpired = milestone === 0;

    await notify({
      eventType: isExpired ? "billing.subscription_expired" : "billing.subscription_renewal",
      title: isExpired
        ? `On-Premise ${productLabel} license expired (${r.license_key_prefix}…)`
        : `On-Premise ${productLabel} license expires in ${milestone} day${milestone === 1 ? "" : "s"}`,
      body: isExpired
        ? `${orgLabel}'s On-Premise ${productLabel} license (${r.license_key_prefix}…) expired on ${expiryDateStr}. New user logins are blocked until renewed in JBT.`
        : `${orgLabel}'s On-Premise ${productLabel} license (${r.license_key_prefix}…) expires on ${expiryDateStr}. Renew in JBT Subscription -> On-Premise Licenses to avoid login interruption.`,
      organizationId: Number(r.organization_id),
      businessProfileId: Number(r.business_profile_id),
      href: "/subscription",
      entityType: "onprem_license",
      entityId: String(licenseId),
      severity: isExpired || milestone <= 7 ? "urgent" : "attention",
      dedupeKey: `onprem-expiry:${licenseId}:${expiryDateStr}:${milestone}`,
      meta: { licenseId, product: r.product, validUntil: expiryDateStr, milestoneDays: milestone },
      expiresInHours: isExpired ? 336 : Math.max(48, milestone * 24),
    });

    await recordOnPremLicenseAuditEvent(
      {
        licenseId,
        eventType: "expiry_reminder",
        outcome: "ok",
        reasonCode,
        detail: { validUntil: expiryDateStr, milestoneDays: milestone, daysLeft },
      },
      db,
    );
    sent++;
  }

  return { scanned: list.length, sent, skipped };
}

export function startOnPremLicenseReminderScheduler(): void {
  const hours = Number(process.env.ONPREM_REMINDER_INTERVAL_HOURS ?? 12);
  if (!hours || hours <= 0) {
    console.log("[onprem-reminders] scheduler disabled (set ONPREM_REMINDER_INTERVAL_HOURS>0 to enable)");
    return;
  }
  const ms = hours * 3_600_000;
  const tick = () => {
    runOnPremLicenseExpiryReminders()
      .then((res) => {
        if (res.sent > 0) {
          console.log(`[onprem-reminders] scanned=${res.scanned} sent=${res.sent} skipped=${res.skipped}`);
        }
      })
      .catch((err) => console.error("[onprem-reminders] scheduler failed", err));
  };
  console.log(`[onprem-reminders] expiry reminder scheduler every ${hours}h (milestones 30/14/7/1/0d)`);
  const t1 = setInterval(tick, ms);
  t1.unref?.();
  const t2 = setTimeout(tick, 30_000);
  t2.unref?.();
}
