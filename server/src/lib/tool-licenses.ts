import type { ErpEditions } from "./erp-editions.js";
import { pool } from "../db.js";
import {
  ensureToolSkuSchema,
  listToolSkus,
  paidSkuIds,
  type ToolSku,
} from "./tool-skus.js";
import {
  isLicenseConvertibleOrRenewable,
  resolveSkuPricing,
} from "./pricing-engine.js";
import type { ToolUsageTelemetry } from "./usage-summary.js";
import { notifyLicensesGranted, notifyLicensesRevoked } from "./notification-billing.js";
import { ensureTablesUtf8mb4UnicodeCi, INNODB_UTF8MB4_UNICODE } from "./mysql-charset.js";

export type ToolLicense = {
  toolId: string;
  name: string;
  status: string;
  periodEnd: string | null;
  sourceClaimId: number | null;
  /** Freemium record-cap override for this profile+tool; null = use SKU/plan default */
  recordLimitOverride: number | null;
  businessProfileId: number;
};

let schemaReady: Promise<void> | null = null;
let migrated = false;

async function tryAlter(sql: string): Promise<void> {
  try {
    await pool.query(sql);
  } catch {
    /* column / table already exists */
  }
}

const ORG_LICENSE_MIGRATION_ID = "app_org_tool_licenses_to_profiles_v2";

/**
 * One-time copy of the legacy org-level `org_tool_licenses` into per-profile rows. It must never overwrite a
 * profile row that already exists: this used to run on every server start with an UPDATE-on-duplicate, which
 * silently turned a licence the owner had cancelled (or that had lapsed) back to `active` after any restart or
 * deploy. Existing profile rows are now authoritative; the marker keeps the copy from ever running again.
 */
async function migrateOrgLicensesToProfiles(): Promise<void> {
  if (migrated) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id VARCHAR(128) NOT NULL,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [res] = await pool.query(`INSERT IGNORE INTO schema_migrations (id) VALUES (:id)`, {
      id: ORG_LICENSE_MIGRATION_ID,
    });
    if (Number((res as { affectedRows?: number }).affectedRows ?? 0)) {
      try {
        await pool.query(`
          INSERT IGNORE INTO profile_tool_licenses
            (business_profile_id, tool_id, status, source_claim_id, current_period_end)
          SELECT bp.id, otl.tool_id, otl.status, otl.source_claim_id, otl.current_period_end
          FROM org_tool_licenses otl
          INNER JOIN business_profiles bp ON bp.organization_id = otl.organization_id
        `);
      } catch {
        /* org_tool_licenses may not exist on fresh installs */
      }
    }
  } catch (err) {
    console.warn("[tool-licenses] legacy org licence copy skipped:", err);
  }
  migrated = true;
}

const FREE_LICENSE_BACKFILL_ID = "app_free_tool_license_backfill_v1";

/**
 * One-time: free tools now need an explicit (free) licence like paid ones. So nobody loses the free tools they
 * already had on Home, give each existing profile a free licence for every free tool it currently shows
 * (`home_tool_ids` NULL = all, otherwise the ones it selected). Recorded in `schema_migrations` so a licence an
 * org later removes is never re-granted.
 */
async function backfillFreeToolLicenses(): Promise<void> {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id VARCHAR(128) NOT NULL,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [res] = await pool.query(`INSERT IGNORE INTO schema_migrations (id) VALUES (:id)`, {
      id: FREE_LICENSE_BACKFILL_ID,
    });
    if (!Number((res as { affectedRows?: number }).affectedRows ?? 0)) return; // already done
    try {
      await pool.query(`
        INSERT INTO profile_tool_licenses (business_profile_id, tool_id, status, current_period_end)
        SELECT bp.id, s.tool_id, 'active', NULL
        FROM business_profiles bp
        CROSS JOIN tool_skus s
        WHERE s.available = 1
          AND (s.included_free = 1 OR s.price_inr <= 0)
          AND (bp.home_tool_ids IS NULL OR JSON_CONTAINS(bp.home_tool_ids, JSON_QUOTE(s.tool_id)))
        ON DUPLICATE KEY UPDATE business_profile_id = profile_tool_licenses.business_profile_id
      `);
    } catch (err) {
      // Let the next boot retry rather than silently skipping the backfill.
      await pool.query(`DELETE FROM schema_migrations WHERE id = :id`, { id: FREE_LICENSE_BACKFILL_ID });
      throw err;
    }
  } catch (err) {
    console.warn("[tool-licenses] free licence backfill skipped:", err);
  }
}

export async function ensureLicenseSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await ensureToolSkuSchema();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS profile_tool_licenses (
          business_profile_id INT UNSIGNED NOT NULL,
          tool_id VARCHAR(64) NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'active',
          source_claim_id BIGINT UNSIGNED NULL,
          current_period_end TIMESTAMP NULL,
          record_limit_override INT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (business_profile_id, tool_id),
          KEY idx_ptl_status (status),
          KEY idx_ptl_tool (tool_id)
        ) ${INNODB_UTF8MB4_UNICODE}
      `);
      await ensureTablesUtf8mb4UnicodeCi(["profile_tool_licenses"]);
      await tryAlter(
        `ALTER TABLE profile_tool_licenses ADD COLUMN record_limit_override INT NULL`,
      );
      await tryAlter(
        `ALTER TABLE org_subscription_items ADD COLUMN quantity INT UNSIGNED NOT NULL DEFAULT 1`,
      );
      await migrateOrgLicensesToProfiles();
      await backfillFreeToolLicenses();
    })().catch((err: unknown) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

function mapLicense(r: Record<string, unknown>): ToolLicense {
  return {
    toolId: String(r.tool_id),
    name: String(r.name ?? r.tool_id),
    status: String(r.status),
    periodEnd: r.current_period_end ? String(r.current_period_end) : null,
    sourceClaimId: r.source_claim_id == null ? null : Number(r.source_claim_id),
    recordLimitOverride:
      r.record_limit_override == null ? null : Math.max(0, Number(r.record_limit_override)),
    businessProfileId: Number(r.business_profile_id),
  };
}

export async function listActiveLicenses(profileId: number): Promise<ToolLicense[]> {
  await ensureLicenseSchema();
  const [rows] = await pool.query(
    `SELECT l.business_profile_id, l.tool_id, l.status, l.current_period_end,
            l.source_claim_id, l.record_limit_override, s.name
     FROM profile_tool_licenses l
     LEFT JOIN tool_skus s ON s.tool_id = l.tool_id
     WHERE l.business_profile_id = :profileId
       AND l.status = 'active'
       AND (l.current_period_end IS NULL OR l.current_period_end > NOW())
     ORDER BY s.sort_order, l.tool_id`,
    { profileId },
  );
  return (Array.isArray(rows) ? rows : []).map((row) => mapLicense(row as Record<string, unknown>));
}

/** All entitlement rows for a profile (including cancelled / limit-only overrides). */
export async function listProfileEntitlements(profileId: number): Promise<ToolLicense[]> {
  await ensureLicenseSchema();
  const [rows] = await pool.query(
    `SELECT l.business_profile_id, l.tool_id, l.status, l.current_period_end,
            l.source_claim_id, l.record_limit_override, s.name
     FROM profile_tool_licenses l
     LEFT JOIN tool_skus s ON s.tool_id = l.tool_id
     WHERE l.business_profile_id = :profileId
     ORDER BY s.sort_order, l.tool_id`,
    { profileId },
  );
  return (Array.isArray(rows) ? rows : []).map((row) => mapLicense(row as Record<string, unknown>));
}

/** All active profile licenses under an org (for billing / admin org view). */
export async function listActiveLicensesForOrg(orgId: number): Promise<ToolLicense[]> {
  await ensureLicenseSchema();
  const [rows] = await pool.query(
    `SELECT l.business_profile_id, l.tool_id, l.status, l.current_period_end,
            l.source_claim_id, l.record_limit_override, s.name
     FROM profile_tool_licenses l
     INNER JOIN business_profiles bp ON bp.id = l.business_profile_id
     LEFT JOIN tool_skus s ON s.tool_id = l.tool_id
     WHERE bp.organization_id = :orgId
       AND l.status = 'active'
       AND (l.current_period_end IS NULL OR l.current_period_end > NOW())
     ORDER BY l.business_profile_id, s.sort_order, l.tool_id`,
    { orgId },
  );
  return (Array.isArray(rows) ? rows : []).map((row) => mapLicense(row as Record<string, unknown>));
}

export async function getProfileToolEntitlement(
  profileId: number,
  toolId: string,
): Promise<ToolLicense | null> {
  await ensureLicenseSchema();
  const [rows] = await pool.query(
    `SELECT l.business_profile_id, l.tool_id, l.status, l.current_period_end,
            l.source_claim_id, l.record_limit_override, s.name
     FROM profile_tool_licenses l
     LEFT JOIN tool_skus s ON s.tool_id = l.tool_id
     WHERE l.business_profile_id = :profileId AND l.tool_id = :toolId
     LIMIT 1`,
    { profileId, toolId },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? mapLicense(row as Record<string, unknown>) : null;
}

export async function licensedToolIdSet(profileId: number): Promise<Set<string>> {
  const rows = await listActiveLicenses(profileId);
  return new Set(rows.map((r) => r.toolId));
}

/**
 * Tool IDs that are already actively paid and outside the 7-day early renewal window.
 * Tools currently in a free trial or expiring within 7 days are excluded so users can
 * convert trials to paid or renew early without losing access first.
 */
export async function paidNonExpiringToolIdSet(
  profileId: number,
  orgId?: number | null,
  opts?: { renewalWindowDays?: number },
): Promise<Set<string>> {
  const rows = await listActiveLicenses(profileId);
  const trialTools = new Set<string>();
  const resolvedOrgId = orgId ?? (await orgIdForProfile(profileId));
  if (resolvedOrgId) {
    try {
      const [itemRows] = await pool.query(
        `SELECT tool_id FROM org_subscription_items
         WHERE organization_id = :orgId AND status = 'active' AND source = 'trial'`,
        { orgId: resolvedOrgId },
      );
      for (const r of Array.isArray(itemRows) ? itemRows : []) {
        trialTools.add(String((r as { tool_id: string }).tool_id));
      }
    } catch {
      /* org_subscription_items may not exist on fresh boot */
    }
  }
  const blocked = new Set<string>();
  for (const lic of rows) {
    const isTrial = trialTools.has(lic.toolId);
    if (
      !isLicenseConvertibleOrRenewable({
        isTrial,
        periodEnd: lic.periodEnd,
        renewalWindowDays: opts?.renewalWindowDays,
      })
    ) {
      blocked.add(lic.toolId);
    }
  }
  return blocked;
}

export async function isToolLicensed(profileId: number, toolId: string): Promise<boolean> {
  const set = await licensedToolIdSet(profileId);
  return set.has(toolId);
}

async function profileIdsForOrg(orgId: number): Promise<number[]> {
  const [rows] = await pool.query(
    `SELECT id FROM business_profiles WHERE organization_id = :orgId`,
    { orgId },
  );
  return (Array.isArray(rows) ? rows : []).map((r) => Number((r as { id: number }).id));
}

export async function grantToolLicenses(
  profileId: number,
  toolIds: string[],
  periodEnd: Date,
  sourceClaimId?: number | null,
): Promise<void> {
  await ensureLicenseSchema();
  for (const toolId of toolIds) {
    await pool.query(
      `INSERT INTO profile_tool_licenses
         (business_profile_id, tool_id, status, source_claim_id, current_period_end)
       VALUES (:profileId, :toolId, 'active', :claimId, :periodEnd)
       ON DUPLICATE KEY UPDATE
         status = 'active',
         source_claim_id = COALESCE(:claimId, source_claim_id),
         current_period_end = :periodEnd`,
      { profileId, toolId, claimId: sourceClaimId ?? null, periodEnd },
    );
  }
  const orgId = await orgIdForProfile(profileId);
  if (orgId) {
    await refreshOrgMrr(orgId);
    notifyLicensesGranted({
      organizationId: orgId,
      toolIds,
      periodEnd,
      source: sourceClaimId ? `claim #${sourceClaimId}` : "license grant",
    });
  }
}

/** A tool with no price: still needs a (free) licence on the profile, just no payment. */
export function isFreeSku(sku: Pick<ToolSku, "includedFree" | "priceInr">): boolean {
  // Free grant / catalog entitlement is explicit — priceInr === 0 alone is not enough.
  return Boolean(sku.includedFree);
}

/**
 * Take the free licence for free tools: an open-ended `active` licence, no payment, no billing line or notification.
 * Ignores tools that are paid or unknown. Returns the tool ids that are now licensed (newly granted or already held).
 */
export async function grantFreeToolLicenses(profileId: number, toolIds: readonly string[]): Promise<string[]> {
  await ensureLicenseSchema();
  const byId = new Map((await listToolSkus()).map((s) => [s.toolId, s]));
  const granted: string[] = [];
  for (const toolId of new Set(toolIds)) {
    const sku = byId.get(toolId);
    if (!sku || !isFreeSku(sku)) continue;
    await pool.query(
      `INSERT INTO profile_tool_licenses
         (business_profile_id, tool_id, status, source_claim_id, current_period_end)
       VALUES (:profileId, :toolId, 'active', NULL, NULL)
       ON DUPLICATE KEY UPDATE status = 'active', current_period_end = NULL`,
      { profileId, toolId },
    );
    granted.push(toolId);
  }
  return granted;
}

/** Grant the same tools to every business profile under an org (All Tools Pack). */
export async function grantToolLicensesToOrg(
  orgId: number,
  toolIds: string[],
  periodEnd: Date,
  sourceClaimId?: number | null,
): Promise<void> {
  await ensureLicenseSchema();
  const profileIds = await profileIdsForOrg(orgId);
  for (const profileId of profileIds) {
    for (const toolId of toolIds) {
      await pool.query(
        `INSERT INTO profile_tool_licenses
           (business_profile_id, tool_id, status, source_claim_id, current_period_end)
         VALUES (:profileId, :toolId, 'active', :claimId, :periodEnd)
         ON DUPLICATE KEY UPDATE
           status = 'active',
           source_claim_id = COALESCE(:claimId, source_claim_id),
           current_period_end = :periodEnd`,
        { profileId, toolId, claimId: sourceClaimId ?? null, periodEnd },
      );
    }
  }
  await refreshOrgMrr(orgId);
  notifyLicensesGranted({
    organizationId: orgId,
    toolIds,
    periodEnd,
    source: sourceClaimId ? `claim #${sourceClaimId}` : "org pack grant",
  });
}

/** Extend an active license (or grant) by N days from max(now, current end). */
export async function extendToolLicenses(
  profileId: number,
  toolIds: string[],
  days: number,
): Promise<Date> {
  const addMs = Math.max(1, days) * 24 * 60 * 60 * 1000;
  await ensureLicenseSchema();
  const existing = await listActiveLicenses(profileId);
  const byId = new Map(existing.map((l) => [l.toolId, l]));
  let farthest = new Date(Date.now() + addMs);
  for (const toolId of toolIds) {
    const cur = byId.get(toolId);
    const base = cur?.periodEnd ? new Date(cur.periodEnd) : new Date();
    const from = base.getTime() > Date.now() ? base : new Date();
    const periodEnd = new Date(from.getTime() + addMs);
    if (periodEnd > farthest) farthest = periodEnd;
    await grantToolLicenses(profileId, [toolId], periodEnd);
  }
  return farthest;
}

/**
 * Raise (or clear) the freemium record cap for a profile+tool without requiring a paid license.
 * Pass null to clear the override.
 */
export async function setRecordLimitOverride(
  profileId: number,
  toolId: string,
  recordLimit: number | null,
): Promise<ToolLicense> {
  await ensureLicenseSchema();
  const limit =
    recordLimit == null || Number.isNaN(Number(recordLimit))
      ? null
      : Math.max(0, Math.floor(Number(recordLimit)));
  await pool.query(
    `INSERT INTO profile_tool_licenses
       (business_profile_id, tool_id, status, record_limit_override)
     VALUES (:profileId, :toolId, 'cancelled', :limit)
     ON DUPLICATE KEY UPDATE
       record_limit_override = :limit`,
    { profileId, toolId, limit },
  );
  const row = await getProfileToolEntitlement(profileId, toolId);
  if (!row) {
    throw Object.assign(new Error("Could not set record limit"), { status: 500 });
  }
  return row;
}

/**
 * "Cancel everything" cancels what the org pays for. Free licences carry no payment and are removed one by one
 * (Remove on the tool), so a blanket cancel / plan downgrade must not strip them from Home.
 */
async function cancelPaidLicensesForProfile(profileId: number): Promise<void> {
  const free = (await listToolSkus()).filter(isFreeSku).map((s) => s.toolId);
  if (free.length === 0) {
    await pool.query(
      `UPDATE profile_tool_licenses SET status = 'cancelled' WHERE business_profile_id = :profileId`,
      { profileId },
    );
    return;
  }
  await pool.query(
    `UPDATE profile_tool_licenses SET status = 'cancelled'
     WHERE business_profile_id = :profileId AND tool_id NOT IN (:free)`,
    { profileId, free },
  );
}

export async function revokeToolLicenses(profileId: number, toolIds?: string[]): Promise<void> {
  await ensureLicenseSchema();
  if (toolIds && toolIds.length > 0) {
    for (const toolId of toolIds) {
      await pool.query(
        `UPDATE profile_tool_licenses SET status = 'cancelled'
         WHERE business_profile_id = :profileId AND tool_id = :toolId`,
        { profileId, toolId },
      );
    }
  } else {
    await cancelPaidLicensesForProfile(profileId);
  }
  const orgId = await orgIdForProfile(profileId);
  if (orgId) {
    await refreshOrgMrr(orgId);
    notifyLicensesRevoked({ organizationId: orgId, toolIds });
  }
}

export async function revokeToolLicensesForOrg(orgId: number, toolIds?: string[]): Promise<void> {
  await ensureLicenseSchema();
  const profileIds = await profileIdsForOrg(orgId);
  for (const profileId of profileIds) {
    if (toolIds && toolIds.length > 0) {
      for (const toolId of toolIds) {
        await pool.query(
          `UPDATE profile_tool_licenses SET status = 'cancelled'
           WHERE business_profile_id = :profileId AND tool_id = :toolId`,
          { profileId, toolId },
        );
      }
    } else {
      await cancelPaidLicensesForProfile(profileId);
    }
  }
  await refreshOrgMrr(orgId);
  notifyLicensesRevoked({ organizationId: orgId, toolIds });
}

export async function grantAllPaidSkus(orgId: number, periodEnd: Date): Promise<string[]> {
  const skus = await listToolSkus();
  const paid = paidSkuIds(skus);
  await grantToolLicensesToOrg(orgId, paid, periodEnd);
  return paid;
}

/** Idempotent: grant any missing paid SKUs for All Tools Pack (all profiles under org). */
export async function ensureAllPaidLicenses(orgId: number, periodEnd: Date): Promise<string[]> {
  await ensureLicenseSchema();
  const skus = await listToolSkus();
  const paid = paidSkuIds(skus);
  if (paid.length === 0) return [];
  const profileIds = await profileIdsForOrg(orgId);
  const missing = new Set<string>();
  for (const profileId of profileIds) {
    // Only fill in licences that were never granted (new SKU, new branch). A row that already exists is the
    // owner's / admin's decision: a cancelled licence must stay cancelled, and an expired one stays expired.
    // (This heal runs on every subscription read, so reviving existing rows silently undid every cancellation.)
    const existing = await everLicensedToolIdSet(profileId);
    for (const toolId of paid) {
      if (existing.has(toolId)) continue;
      missing.add(toolId);
      await pool.query(
        `INSERT IGNORE INTO profile_tool_licenses
           (business_profile_id, tool_id, status, source_claim_id, current_period_end)
         VALUES (:profileId, :toolId, 'active', NULL, :periodEnd)`,
        { profileId, toolId, periodEnd },
      );
    }
  }
  if (missing.size > 0) await refreshOrgMrr(orgId);
  return [...missing];
}

export async function licensedOrIncluded(
  profileId: number,
  toolId: string,
  sku?: ToolSku | null,
): Promise<boolean> {
  const row = sku ?? (await listToolSkus()).find((s) => s.toolId === toolId) ?? null;
  if (row?.includedFree) return true;
  return isToolLicensed(profileId, toolId);
}

/**
 * Pure: the tool ids usable right now. A tool counts when it is actively licensed for the profile, or is free /
 * included in every plan (same rule as `licensedOrIncluded`). `toolIds` narrows the answer; omit it for every known tool.
 */
export function entitledToolIdSet(
  skus: readonly ToolSku[],
  licensed: ReadonlySet<string>,
  toolIds?: readonly string[],
): Set<string> {
  const byId = new Map(skus.map((s) => [s.toolId, s]));
  const candidates = toolIds ?? [...new Set([...licensed, ...skus.map((s) => s.toolId)])];
  const out = new Set<string>();
  for (const id of candidates) {
    const sku = byId.get(id);
    if (licensed.has(id) || sku?.includedFree) out.add(id);
  }
  return out;
}

/** Which of `toolIds` this business profile may use (licensed, in a live trial, or included free). One round trip. */
export async function entitledToolIds(profileId: number, toolIds: readonly string[]): Promise<Set<string>> {
  const [skus, licensed] = await Promise.all([listToolSkus(), licensedToolIdSet(profileId)]);
  return entitledToolIdSet(skus, licensed, toolIds);
}

export async function hasEverLicensedTool(profileId: number, toolId: string): Promise<boolean> {
  await ensureLicenseSchema();
  const [rows] = await pool.query(
    `SELECT 1 AS ok FROM profile_tool_licenses
     WHERE business_profile_id = :profileId AND tool_id = :toolId
     LIMIT 1`,
    { profileId, toolId },
  );
  return Array.isArray(rows) && rows.length > 0;
}

export async function everLicensedToolIdSet(profileId: number): Promise<Set<string>> {
  await ensureLicenseSchema();
  const [rows] = await pool.query(
    `SELECT tool_id FROM profile_tool_licenses WHERE business_profile_id = :profileId`,
    { profileId },
  );
  return new Set(
    (Array.isArray(rows) ? rows : []).map((r) => String((r as { tool_id: string }).tool_id)),
  );
}

/**
 * Tools that already used a trial or any commercial billing row for this profile/org.
 * Blocks re-trial after Trial→Pay(card)→Cancel and Buy(card)→Cancel.
 * Pure admin grants with no period_end and no ledger row do not block a fresh trial.
 */
export async function trialConsumedToolIdSet(profileId: number): Promise<Set<string>> {
  await ensureLicenseSchema();
  try {
    const { ensureSubscriptionItemsSchema } = await import("./subscription-items.js");
    await ensureSubscriptionItemsSchema();
    const orgId = await orgIdForProfile(profileId);
    if (!orgId) return everLicensedToolIdSet(profileId);
    const [rows] = await pool.query(
      `SELECT DISTINCT tool_id FROM profile_tool_licenses
       WHERE business_profile_id = :profileId
         AND (
           status = 'active'
           OR source_claim_id IS NOT NULL
           OR current_period_end IS NOT NULL
         )`,
      { profileId },
    );
    const fromLicenses = new Set(
      (Array.isArray(rows) ? rows : []).map((r) => String((r as { tool_id: string }).tool_id)),
    );
    // Any commercial ledger row (trial, webhook, UPI, pack, etc.) consumes the free trial.
    const [itemRows] = await pool.query(
      `SELECT DISTINCT tool_id FROM org_subscription_items
       WHERE organization_id = :orgId`,
      { orgId },
    );
    for (const r of Array.isArray(itemRows) ? itemRows : []) {
      fromLicenses.add(String((r as { tool_id: string }).tool_id));
    }
    return fromLicenses;
  } catch {
    return everLicensedToolIdSet(profileId);
  }
}

async function orgIdForProfile(profileId: number): Promise<number | null> {
  const [rows] = await pool.query(
    `SELECT organization_id FROM business_profiles WHERE id = :id LIMIT 1`,
    { id: profileId },
  );
  const row = Array.isArray(rows) ? (rows[0] as { organization_id: number } | undefined) : undefined;
  return row?.organization_id != null ? Number(row.organization_id) : null;
}

export async function refreshOrgMrr(orgId: number): Promise<number> {
  try {
    const { syncSubscriptionItemsFromLicenses } = await import("./subscription-items.js");
    await syncSubscriptionItemsFromLicenses(orgId);
    const [sumRows] = await pool.query(
      `SELECT COALESCE(SUM(unit_price_inr * COALESCE(quantity, 1)), 0) AS mrr
       FROM org_subscription_items
       WHERE organization_id = :orgId AND status = 'active'`,
      { orgId },
    );
    const raw = Number(
      (Array.isArray(sumRows) ? (sumRows[0] as { mrr: number }) : { mrr: 0 }).mrr ?? 0,
    );
    const mrr = Number.isFinite(raw) ? Math.max(0, raw) : 0;
    await pool.query(`UPDATE org_subscriptions SET mrr_inr = :mrr WHERE organization_id = :orgId`, {
      mrr,
      orgId,
    });
    return mrr;
  } catch {
    const licenses = await listActiveLicensesForOrg(orgId);
    const skus = await listToolSkus();
    const byId = new Map(skus.map((s) => [s.toolId, s]));
    const seats = new Map<string, number>();
    for (const lic of licenses) {
      seats.set(lic.toolId, (seats.get(lic.toolId) ?? 0) + 1);
    }
    let mrr = 0;
    for (const [toolId, qty] of seats) {
      const sku = byId.get(toolId);
      if (!sku || sku.includedFree) continue;
      const line = Number(sku.priceInr) * qty;
      if (Number.isFinite(line)) mrr += line;
    }
    await pool.query(`UPDATE org_subscriptions SET mrr_inr = :mrr WHERE organization_id = :orgId`, {
      mrr,
      orgId,
    });
    return mrr;
  }
}

export function catalogPayload(
  skus: ToolSku[],
  licensed: Set<string>,
  trialConsumed: Set<string> = new Set(),
  opts?: {
    personalUsageMap?: Record<string, boolean>;
    usageByTool?: Record<string, ToolUsageTelemetry>;
    /** IMS / BOS Cloud-SaaS vs On-Premise holdings, attached to those two catalog rows. */
    erpEditions?: ErpEditions[];
    /** Active On-Prem a-la-carte tool ids for the org (Host package entitlements). */
    onPremToolIds?: ReadonlyArray<string> | null;
    /** Optional period end for SaaS licence rows (ISO), keyed by toolId. */
    saasUntilByTool?: Record<string, string | null> | null;
    pricingPolicy?: import("./pricing-engine.js").PricingPolicyOpts;
  },
) {
  const pricingPolicy = opts?.pricingPolicy;
  const onPremSet = new Set((opts?.onPremToolIds ?? []).map(String));
  // Do not filter on tool_skus.available (Cart visibility) — Tool Market allowlist is
  // Admin → Tools → Visible on home → Live via filterMarketCatalogByPlacementLive.
  return skus.map((s) => {
    const includedFree = s.includedFree;
    const saasHeld = licensed.has(s.toolId);
    const isLicensed = saasHeld || includedFree;
    const annualPricing = resolveSkuPricing(s, "year", pricingPolicy);
    const personalUsage = opts?.personalUsageMap
      ? Boolean(opts.personalUsageMap[s.toolId])
      : undefined;
    const usage = opts?.usageByTool?.[s.toolId];
    const erp = opts?.erpEditions?.find((e) => e.toolId === s.toolId);
    const deploymentMode = s.deploymentMode ?? "both";
    const onpremHeld = erp ? erp.onprem.held : onPremSet.has(s.toolId);
    const editions = {
      saas: {
        held: erp ? erp.saas.held : saasHeld,
        until: erp?.saas.until ?? opts?.saasUntilByTool?.[s.toolId] ?? null,
      },
      onprem: {
        held: onpremHeld,
        until: erp?.onprem.until ?? null,
      },
    };
    const canConvertOrRenew =
      !includedFree &&
      licensed.has(s.toolId) &&
      Boolean(
        usage &&
          isLicenseConvertibleOrRenewable({
            isTrial: usage.isTrial,
            periodEnd: usage.periodEnd,
            renewalWindowDays: pricingPolicy?.earlyRenewalWindowDays,
          }),
      );
    return {
      toolId: s.toolId,
      name: s.name,
      category: s.category,
      tagline: s.tagline,
      description: s.description ?? null,
      priceInr: s.priceInr,
      annualPriceInr: s.annualPriceInr,
      resolvedAnnualPriceInr: annualPricing.annualPriceInr,
      annualSavingsInr: annualPricing.annualSavingsInr,
      annualSavingsPct: annualPricing.annualSavingsPct,
      billingInterval: s.billingInterval,
      includedFree,
      accessPolicy: s.accessPolicy,
      unlicensedRecordLimit: s.unlicensedRecordLimit,
      featured: s.featured,
      trialDays: s.trialDays,
      deploymentMode,
      editions,
      licensed: isLicensed || onpremHeld,
      /** The profile actually holds a licence row (free tools count as `licensed` without one). */
      licenseHeld: saasHeld,
      canConvertOrRenew,
      trialEligible:
        !includedFree &&
        !isLicensed &&
        !onpremHeld &&
        s.trialDays > 0 &&
        !trialConsumed.has(s.toolId),
      ...(personalUsage !== undefined ? { personalUsage } : {}),
      ...(usage ? { usage } : {}),
      ...(erp ? { erp: { product: erp.product, saas: erp.saas, onprem: erp.onprem } } : {}),
    };
  });
}
