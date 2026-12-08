import { flushDueScheduledEmails } from "../lib/email-outbox.js";

export async function runScheduledEmailFlushTick(): Promise<void> {
  const { sent, failed, skipped } = await flushDueScheduledEmails(50);
  if (sent || failed || skipped) {
    console.log(`[email-schedule] sent=${sent} failed=${failed} skipped=${skipped}`);
  }
}

export function startScheduledEmailFlushScheduler(): void {
  const minutes = Number(process.env.EMAIL_SCHEDULE_INTERVAL_MINUTES ?? 1);
  if (!minutes || minutes <= 0) {
    console.log("[email-schedule] scheduler disabled (set EMAIL_SCHEDULE_INTERVAL_MINUTES>0 to enable)");
    return;
  }

  const tick = () => {
    runScheduledEmailFlushTick().catch((err) => console.error("[email-schedule] tick failed", err));
  };

  console.log(`[email-schedule] flush every ${minutes}m for due Email Outbox rows`);
  setInterval(tick, minutes * 60_000).unref?.();
  setTimeout(tick, 20_000).unref?.();
}
