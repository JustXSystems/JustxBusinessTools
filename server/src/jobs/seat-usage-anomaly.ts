import type { Pool, RowDataPacket } from "mysql2/promise";
import { pool } from "../db.js";
import { publishNotification } from "../lib/notification-publish.js";
import { ensureOnPremLicenseSchema } from "../lib/onprem-licenses.js";

export type SeatAnomalySummary = { scanned: number; sent: number; skipped: number };

/** Org Owners cannot open /admin — deep-link into Subscription On-Prem seats (#198). */
export const SEAT_ANOMALY_OWNER_HREF = "/subscription?tab=billing#onprem-licenses";

/**
 * Alert owners/admins when On-Prem seat usage approaches or exceeds max_users (#181).
 * Dedupes per license + reason for 24h via onprem_license_audit.
 */
export async function runSeatUsageAnomalyScan(opts?: {
  db?: Pool;
  notify?: typeof publishNotification;
}): Promise<SeatAnomalySummary> {
  const db = opts?.db ?? pool;
  const notify = opts?.notify ?? publishNotification;
  await ensureOnPremLicenseSchema(db);

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT l.id, l.organization_id, l.business_profile_id, l.product, l.label,
            l.license_key_prefix, l.max_users, l.last_active_users,
            bp.business_name, o.name AS organization_name
     FROM onprem_licenses l
     LEFT JOIN business_profiles bp ON bp.id = l.business_profile_id
     LEFT JOIN organizations o ON o.id = l.organization_id
     WHERE l.status = 'active'
       AND l.last_active_users IS NOT NULL
       AND l.max_users > 0
       AND l.last_active_users >= CEIL(l.max_users * 0.9)`,
  );

  const list = Array.isArray(rows) ? rows : [];
  let sent = 0;
  let skipped = 0;

  for (const r of list) {
    const licenseId = Number(r.id);
    const maxUsers = Number(r.max_users) || 0;
    const active = Number(r.last_active_users) || 0;
    const over = active > maxUsers;
    const reasonCode = over ? "SEAT_OVER" : "SEAT_90";
    const [existing] = await db.query<RowDataPacket[]>(
      `SELECT id FROM onprem_license_audit
       WHERE license_id = :licenseId
         AND event_type = 'seat_anomaly'
         AND reason_code = :reasonCode
         AND created_at >= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 DAY)
       LIMIT 1`,
      { licenseId, reasonCode },
    );
    if (Array.isArray(existing) && existing.length > 0) {
      skipped++;
      continue;
    }

    const orgId = Number(r.organization_id);
    const label = String(r.label || r.business_name || r.license_key_prefix || `License #${licenseId}`);
    const title = over ? `On-Prem seats over limit · ${label}` : `On-Prem seats at 90% · ${label}`;
    const body = over
      ? `${active} active users exceed the licensed max of ${maxUsers} for ${label} (${String(r.product || "").toUpperCase()}). Disable unused users or request a seat upgrade.`
      : `${active} of ${maxUsers} seats are in use for ${label} (${String(r.product || "").toUpperCase()}). Plan a seat upgrade before the next hire wave.`;

    try {
      await notify({
        organizationId: orgId,
        businessProfileId: r.business_profile_id == null ? null : Number(r.business_profile_id),
        eventType: over ? "admin.limit_reached" : "admin.usage_alert",
        title,
        body,
        href: SEAT_ANOMALY_OWNER_HREF,
        targetUserId: null,
        actorRole: "owner",
        dedupeKey: `seat-anomaly:${licenseId}:${reasonCode}`,
      });
      await db.query(
        `INSERT INTO onprem_license_audit
           (license_id, event_type, outcome, reason_code, active_users, detail_json)
         VALUES
           (:licenseId, 'seat_anomaly', :outcome, :reasonCode, :activeUsers, :detailJson)`,
        {
          licenseId,
          outcome: over ? "over" : "warn",
          reasonCode,
          activeUsers: active,
          detailJson: JSON.stringify({ active, maxUsers, product: r.product }),
        },
      );
      sent++;
    } catch {
      skipped++;
    }
  }

  return { scanned: list.length, sent, skipped };
}

let seatAnomalyTimer: NodeJS.Timeout | null = null;

export function startSeatUsageAnomalyScheduler(intervalMs = 6 * 60 * 60_000): void {
  if (seatAnomalyTimer) return;
  const tick = () => {
    void runSeatUsageAnomalyScan().catch(() => undefined);
  };
  tick();
  seatAnomalyTimer = setInterval(tick, Math.max(60_000, intervalMs));
  seatAnomalyTimer.unref?.();
}
