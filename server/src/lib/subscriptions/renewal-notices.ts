import { pool } from "../../db.js";
import { orgEqualsSql, orgScopeParams, isPlatformAdmin } from "../platform-admin.js";
import { publishNotificationAsync } from "../notification-publish.js";
import { notifySubscriptionExpired } from "../notification-billing.js";
import { getCommercePolicy } from "../config/commerce-policy.js";
import { annualSavingsFromMonths } from "../annual-savings.js";

export type RenewalCandidate = {
  organizationId: number;
  organizationName: string;
  planId: string;
  planName: string;
  periodEnd: string;
  daysLeft: number;
  mrrInr: number;
  toolId?: string | null;
  toolName?: string | null;
  isTrial?: boolean;
  checkoutHref?: string;
};

/** Pure copy + deep-link builder for org-level and per-tool paid/trial renewal notices. */
export function buildRenewalNotificationCopy(
  c: RenewalCandidate,
  opts?: {
    urgentWarningDays?: number;
    defaultCycle?: "month" | "year";
    annualEnabled?: boolean;
    defaultAnnualMonths?: number;
    stackEarlyRenewalDays?: boolean;
  },
): {
  kind: "renewal" | "trial_ending";
  title: string;
  body: string;
  href: string;
  severity: "urgent" | "attention";
  dedupeKey: string;
} {
  const when = c.daysLeft <= 0 ? "today" : `in ${c.daysLeft} day(s)`;
  const orgLabel = c.organizationName || `Org ${c.organizationId}`;
  const urgentDays = opts?.urgentWarningDays ?? 3;
  const annualEnabled = opts?.annualEnabled !== false;
  const stackEarlyRenewalDays = opts?.stackEarlyRenewalDays !== false;
  const cycle = annualEnabled ? (opts?.defaultCycle ?? "year") : "month";
  const annual = annualSavingsFromMonths(opts?.defaultAnnualMonths ?? 10);
  const showYearlySavings = annualEnabled && annual.savingsPct > 0;
  const severity: "urgent" | "attention" = c.daysLeft <= urgentDays ? "urgent" : "attention";
  if (c.toolId) {
    const label = c.toolName || c.planName || c.toolId;
    const href = `/subscription/checkout?tool=${encodeURIComponent(c.toolId)}&cycle=${cycle}`;
    if (c.isTrial) {
      const savingsClause = showYearlySavings
        ? ` and ${annual.saveLabel.toLowerCase()} on yearly billing`
        : "";
      return {
        kind: "trial_ending",
        title: `${label} trial ends ${when}`,
        body: `${orgLabel} · Your free trial for ${label} ends on ${c.periodEnd}. Convert to paid now${savingsClause}.`,
        href,
        severity,
        dedupeKey: `trial_end:${c.organizationId}:${c.toolId}:${c.periodEnd}`,
      };
    }
    const savingsClause = showYearlySavings
      ? ` (or ${annual.saveLabel.toLowerCase()} yearly)`
      : "";
    const renewAction = stackEarlyRenewalDays
      ? `Renew early to stack remaining days${savingsClause}.`
      : `Renew early to keep uninterrupted access${savingsClause}.`;
    return {
      kind: "renewal",
      title: `${label} renews ${when}`,
      body: `${orgLabel} · ${label} license ends on ${c.periodEnd}. ${renewAction}`,
      href,
      severity,
      dedupeKey: `tool_renewal:${c.organizationId}:${c.toolId}:${c.periodEnd}`,
    };
  }
  return {
    kind: "renewal",
    title: `Renewal due ${when}`,
    body: `${orgLabel} · ${c.planName} renews on ${c.periodEnd}. MRR ₹${Math.round(c.mrrInr)}.`,
    href: `/subscription?cycle=${cycle}`,
    severity,
    dedupeKey: `renewal:${c.organizationId}:${c.periodEnd}`,
  };
}

function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86400000);
}

/** Orgs + per-tool licenses/trials with period ending within `withinDays` (inclusive of today). */
export async function listRenewalCandidates(withinDays = 14): Promise<RenewalCandidate[]> {
  const days = Math.max(1, Math.min(90, Math.floor(withinDays)));
  const [rows] = await pool.query(
    `SELECT s.organization_id, o.name AS org_name, s.plan_id, p.name AS plan_name,
            s.current_period_end, s.mrr_inr
     FROM org_subscriptions s
     LEFT JOIN organizations o ON o.id = s.organization_id
     LEFT JOIN subscription_plans p ON p.id = s.plan_id
     WHERE s.status = 'active'
       AND s.current_period_end IS NOT NULL
       AND s.current_period_end <= DATE_ADD(CURDATE(), INTERVAL ${days} DAY)
       AND s.current_period_end >= CURDATE()
       AND ${orgEqualsSql("s.organization_id")}
     ORDER BY s.current_period_end ASC`,
    orgScopeParams(),
  );

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const orgCandidates: RenewalCandidate[] = (Array.isArray(rows) ? rows : []).map((row) => {
    const r = row as Record<string, unknown>;
    const end = new Date(String(r.current_period_end));
    return {
      organizationId: Number(r.organization_id),
      organizationName: String(r.org_name ?? ""),
      planId: String(r.plan_id),
      planName: r.plan_name ? String(r.plan_name) : String(r.plan_id),
      periodEnd: String(r.current_period_end).slice(0, 10),
      daysLeft: daysBetween(today, end),
      mrrInr: Number(r.mrr_inr ?? 0),
      checkoutHref: "/subscription?cycle=year",
    };
  });

  // Also scan per-tool paid licenses and active trials expiring soon (live profile_tool_licenses)
  let toolCandidates: RenewalCandidate[] = [];
  try {
    const [toolRows] = await pool.query(
      `SELECT bp.organization_id, o.name AS org_name, l.tool_id,
              COALESCE(sku.name, l.tool_id) AS tool_name,
              COALESCE(sku.price_inr, 0) AS price_inr,
              MAX(CASE WHEN si.source = 'trial' AND si.status = 'active' THEN 1 ELSE 0 END) AS is_trial,
              MIN(l.current_period_end) AS period_end
       FROM profile_tool_licenses l
       INNER JOIN business_profiles bp ON bp.id = l.business_profile_id
       LEFT JOIN organizations o ON o.id = bp.organization_id
       LEFT JOIN tool_skus sku ON sku.tool_id = l.tool_id
       LEFT JOIN org_subscription_items si
         ON si.organization_id = bp.organization_id AND si.tool_id = l.tool_id AND si.status = 'active'
       WHERE l.status = 'active'
         AND l.current_period_end IS NOT NULL
         AND l.current_period_end <= DATE_ADD(CURDATE(), INTERVAL ${days} DAY)
         AND l.current_period_end >= CURDATE()
         AND ${orgEqualsSql("bp.organization_id")}
       GROUP BY bp.organization_id, o.name, l.tool_id, sku.name, sku.price_inr
       ORDER BY period_end ASC
       LIMIT 200`,
      orgScopeParams(),
    );
    toolCandidates = (Array.isArray(toolRows) ? toolRows : []).map((row) => {
      const r = row as Record<string, unknown>;
      const toolId = String(r.tool_id);
      const toolName = String(r.tool_name ?? toolId);
      const isTrial = Number(r.is_trial ?? 0) > 0;
      const end = new Date(String(r.period_end));
      return {
        organizationId: Number(r.organization_id),
        organizationName: String(r.org_name ?? ""),
        planId: isTrial ? `trial:${toolId}` : `tool:${toolId}`,
        planName: isTrial ? `${toolName} (Trial)` : toolName,
        periodEnd: String(r.period_end).slice(0, 10),
        daysLeft: daysBetween(today, end),
        mrrInr: isTrial ? 0 : Number(r.price_inr ?? 0),
        toolId,
        toolName,
        isTrial,
        checkoutHref: `/subscription/checkout?tool=${encodeURIComponent(toolId)}&cycle=year`,
      };
    });
  } catch {
    /* profile_tool_licenses table may not exist on minimal setups */
  }

  return [...orgCandidates, ...toolCandidates].sort((a, b) => a.daysLeft - b.daysLeft);
}

async function existingNotice(
  orgId: number,
  periodEnd: string,
  kind: string,
  titlePrefix?: string,
): Promise<boolean> {
  const [rows] = await pool.query(
    `SELECT id FROM subscription_notices
     WHERE organization_id = :orgId
       AND kind = :kind
       AND DATE(due_at) = DATE(:periodEnd)
       ${titlePrefix ? "AND title = :title" : ""}
     LIMIT 1`,
    { orgId, periodEnd, kind, ...(titlePrefix ? { title: titlePrefix } : {}) },
  );
  return Array.isArray(rows) && rows.length > 0;
}

async function enqueueInAppOutbox(orgId: number, title: string, body: string): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO notify_outbox
         (channel, destination, subject, body, kind, claim_id, status, error_message)
       VALUES ('in_app', :dest, :subject, :body, 'subscription.renewal', NULL, 'queued', NULL)`,
      {
        dest: `org:${orgId}`,
        subject: title,
        body,
      },
    );
  } catch {
    /* outbox table may be missing on older DBs */
  }
}

/**
 * Create renewal notices + outbox rows for due subscriptions.
 * Idempotent per org + period end date.
 */
export async function runRenewalNoticeJob(withinDays?: number): Promise<{
  scanned: number;
  created: number;
  skipped: number;
  candidates: RenewalCandidate[];
}> {
  const policy = await getCommercePolicy();
  const effectiveWithin = withinDays ?? policy.renewalSweepDays;
  const candidates = await listRenewalCandidates(effectiveWithin);
  let created = 0;
  let skipped = 0;

  for (const c of candidates) {
    const copy = buildRenewalNotificationCopy(c, {
      urgentWarningDays: policy.urgentWarningDays,
      defaultCycle: policy.defaultCheckoutCycleFromNudge,
      annualEnabled: policy.annualEnabled,
      defaultAnnualMonths: policy.defaultAnnualMonths,
      stackEarlyRenewalDays: policy.stackEarlyRenewalDays,
    });
    if (await existingNotice(c.organizationId, c.periodEnd, copy.kind, c.toolId ? copy.title : undefined)) {
      skipped += 1;
      continue;
    }
    await pool.query(
      `INSERT INTO subscription_notices (organization_id, kind, channel, title, body, due_at)
       VALUES (:orgId, :kind, 'in_app', :title, :body, :dueAt)`,
      {
        orgId: c.organizationId,
        kind: copy.kind,
        title: copy.title,
        body: copy.body,
        dueAt: `${c.periodEnd} 09:00:00`,
      },
    );
    await enqueueInAppOutbox(c.organizationId, copy.title, copy.body);
    publishNotificationAsync({
      eventType: "billing.subscription_renewal",
      title: copy.title,
      body: copy.body,
      organizationId: c.organizationId,
      businessProfileId: null,
      href: copy.href,
      entityType: c.toolId ? "org_tool_license" : "org_subscription",
      entityId: c.toolId ? `${c.organizationId}:${c.toolId}` : String(c.organizationId),
      dedupeKey: copy.dedupeKey,
      dueAt: c.periodEnd,
      severity: copy.severity,
      meta: {
        planId: c.planId,
        planName: c.planName,
        toolId: c.toolId ?? null,
        isTrial: Boolean(c.isTrial),
        mrrInr: c.mrrInr,
        daysLeft: c.daysLeft,
      },
      expiresInHours: 336,
    });
    created += 1;
  }

  return { scanned: candidates.length, created, skipped, candidates };
}

/** Notify orgs whose paid period already ended (idempotent per period end). */
export async function runExpiredSubscriptionJob(): Promise<{
  scanned: number;
  created: number;
  skipped: number;
}> {
  const [rows] = await pool.query(
    `SELECT s.organization_id, o.name AS org_name, s.plan_id, p.name AS plan_name, s.current_period_end
     FROM org_subscriptions s
     LEFT JOIN organizations o ON o.id = s.organization_id
     LEFT JOIN subscription_plans p ON p.id = s.plan_id
     WHERE s.status IN ('active', 'past_due')
       AND s.current_period_end IS NOT NULL
       AND s.current_period_end < CURDATE()
       AND ${orgEqualsSql("s.organization_id")}
     ORDER BY s.current_period_end ASC
     LIMIT 200`,
    orgScopeParams(),
  );

  let created = 0;
  let skipped = 0;
  const list = Array.isArray(rows) ? rows : [];

  for (const row of list) {
    const r = row as Record<string, unknown>;
    const orgId = Number(r.organization_id);
    const periodEnd = String(r.current_period_end).slice(0, 10);
    const planName = r.plan_name ? String(r.plan_name) : String(r.plan_id);

    const [existing] = await pool.query(
      `SELECT id FROM subscription_notices
       WHERE organization_id = :orgId AND kind = 'expired' AND DATE(due_at) = DATE(:periodEnd)
       LIMIT 1`,
      { orgId, periodEnd },
    );
    if (Array.isArray(existing) && existing.length > 0) {
      skipped += 1;
      continue;
    }

    const title = "Subscription expired";
    const body = `${String(r.org_name ?? `Org ${orgId}`)} · ${planName} ended on ${periodEnd}.`;
    await pool.query(
      `INSERT INTO subscription_notices (organization_id, kind, channel, title, body, due_at)
       VALUES (:orgId, 'expired', 'in_app', :title, :body, :dueAt)`,
      { orgId, title, body, dueAt: `${periodEnd} 09:00:00` },
    );
    await enqueueInAppOutbox(orgId, title, body);
    notifySubscriptionExpired({ organizationId: orgId, planName, periodEnd });
    await pool.query(
      `UPDATE org_subscriptions SET status = 'past_due'
       WHERE organization_id = :orgId AND status = 'active'`,
      { orgId },
    );
    created += 1;
  }

  return { scanned: list.length, created, skipped };
}

export async function markDueNoticesSent(): Promise<number> {
  const scope = isPlatformAdmin()
    ? { sql: "1=1", params: {} }
    : { sql: "organization_id = :orgId", params: orgScopeParams() };
  const [result] = await pool.query(
    `UPDATE subscription_notices
     SET sent_at = CURRENT_TIMESTAMP
     WHERE sent_at IS NULL
       AND due_at IS NOT NULL
       AND due_at <= NOW()
       AND ${scope.sql}`,
    scope.params,
  );
  return Number((result as { affectedRows?: number }).affectedRows ?? 0);
}
