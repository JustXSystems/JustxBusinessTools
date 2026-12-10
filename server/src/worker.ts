import "dotenv/config";
import { startAnalyticsRollupScheduler } from "./jobs/analytics-rollup.js";
import { startRenewalNoticeScheduler } from "./jobs/renewal-notices.js";
import { startFollowUpReminderScheduler } from "./jobs/quotation-followup-reminders.js";
import { startCrmDigestScheduler } from "./jobs/crm-digest.js";
import { startScheduledEmailFlushScheduler } from "./jobs/email-outbox-schedule.js";
import { startSeatUsageAnomalyScheduler } from "./jobs/seat-usage-anomaly.js";
import { startTallySyncScheduler } from "./jobs/tally-sync.js";
import { ensureArtifactDeliverySchema } from "./lib/artifact-delivery.js";
import { startArtifactDispatchScheduler } from "./lib/artifact-dispatch.js";
import { startTenantMigrationJobScheduler } from "./lib/tenant-migration-jobs.js";
import { ensureNotificationSchema } from "./lib/notification-schema.js";
import { ensureProfileDriveSchema } from "./lib/profile-drive-oauth.js";
import { getProcessRole, shouldRunBackgroundJobsInWorker } from "./lib/process-role.js";
import { validateServerEnv } from "./lib/env.js";
import { installProcessErrorHandlers } from "./lib/error-reporting.js";
import { log } from "./lib/logging.js";
import { pool } from "./db.js";

try {
  validateServerEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

installProcessErrorHandlers();

const role = getProcessRole();
if (role !== "worker" && role !== "all") {
  console.error(
    `justx-jbt-worker requires JBT_PROCESS_ROLE=worker (or all); got "${role}"`,
  );
  process.exit(1);
}

if (!shouldRunBackgroundJobsInWorker()) {
  console.error("Worker started but background jobs are disabled for this role");
  process.exit(1);
}

void Promise.all([
  ensureArtifactDeliverySchema(),
  ensureNotificationSchema(),
  ensureProfileDriveSchema(),
]).catch((err) => {
  log.warn("worker_schema_setup_failed", {
    detail: err instanceof Error ? err.message : String(err),
  });
});

log.info("worker_start", { role });
startArtifactDispatchScheduler();
startAnalyticsRollupScheduler();
startRenewalNoticeScheduler();
startFollowUpReminderScheduler();
startCrmDigestScheduler();
startScheduledEmailFlushScheduler();
startTallySyncScheduler();
startTenantMigrationJobScheduler(pool);
startSeatUsageAnomalyScheduler();

// Keep process alive; schedulers use setInterval.
setInterval(() => {}, 60_000).unref?.();
