import { pool } from "../db.js";
import { ensureTablesUtf8mb4UnicodeCi, INNODB_UTF8MB4_UNICODE } from "./mysql-charset.js";
import { normalizeBillingCycle, type BillingCycle } from "./pricing-engine.js";
import { listToolSkus } from "./tool-skus.js";
import { listActiveLicensesForOrg } from "./tool-licenses.js";

export type SubscriptionItem = {
  toolId: string;
  name: string;
  unitPriceInr: number;
  /** Number of business profiles actively licensed for this tool */
  quantity: number;
  status: string;
  source: string | null;
  externalRef: string | null;
  periodEnd: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

let schemaReady: Promise<void> | null = null;

export async function ensureSubscriptionItemsSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS org_subscription_items (
          organization_id INT UNSIGNED NOT NULL,
          tool_id VARCHAR(64) NOT NULL,
          unit_price_inr DECIMAL(12, 2) NOT NULL DEFAULT 0,
          status VARCHAR(20) NOT NULL DEFAULT 'active',
          source VARCHAR(40) NULL,
          external_ref VARCHAR(128) NULL,
          current_period_end TIMESTAMP NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (organization_id, tool_id),
          KEY idx_osi_org_status (organization_id, status)
        ) ${INNODB_UTF8MB4_UNICODE}
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS checkout_intents (
          id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
          organization_id INT UNSIGNED NOT NULL,
          profile_id INT NOT NULL,
          session_id VARCHAR(128) NOT NULL,
          tool_ids JSON NOT NULL,
          amount_inr DECIMAL(12, 2) NOT NULL DEFAULT 0,
          provider VARCHAR(40) NOT NULL DEFAULT 'mock',
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          completed_at TIMESTAMP NULL,
          PRIMARY KEY (id),
          UNIQUE KEY uk_checkout_session (session_id),
          KEY idx_checkout_org (organization_id, status)
        ) ${INNODB_UTF8MB4_UNICODE}
      `);
      await ensureTablesUtf8mb4UnicodeCi([
        "org_subscription_items",
        "checkout_intents",
      ]);
      try {
        await pool.query(
          `ALTER TABLE org_subscription_items ADD COLUMN quantity INT UNSIGNED NOT NULL DEFAULT 1`,
        );
      } catch {
        /* column already exists */
      }
      try {
        await pool.query(
          `ALTER TABLE checkout_intents ADD COLUMN billing_cycle VARCHAR(12) NOT NULL DEFAULT 'month'`,
        );
      } catch {
        /* column already exists */
      }
      try {
        await pool.query(
          `ALTER TABLE checkout_intents ADD COLUMN erp_deployment_mode VARCHAR(16) NULL`,
        );
      } catch {
        /* column already exists */
      }
      try {
        await pool.query(`ALTER TABLE checkout_intents ADD COLUMN promo_code VARCHAR(40) NULL`);
      } catch {
        /* column already exists */
      }
      try {
        await pool.query(
          `ALTER TABLE checkout_intents ADD COLUMN promo_discount_inr DECIMAL(12, 2) NOT NULL DEFAULT 0`,
        );
      } catch {
        /* column already exists */
      }
      try {
        await pool.query(
          `ALTER TABLE checkout_intents ADD COLUMN erp_modes_by_tool VARCHAR(255) NULL`,
        );
      } catch {
        /* column already exists */
      }
      try {
        await pool.query(
          `ALTER TABLE checkout_intents ADD COLUMN onprem_suite_applied TINYINT(1) NOT NULL DEFAULT 0`,
        );
      } catch {
        /* column already exists */
      }
    })().catch((err: unknown) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

export async function listSubscriptionItems(orgId: number): Promise<SubscriptionItem[]> {
  await ensureSubscriptionItemsSchema();
  const [rows] = await pool.query(
    `SELECT i.tool_id, i.unit_price_inr, COALESCE(i.quantity, 1) AS quantity, i.status, i.source,
            i.external_ref, i.current_period_end, i.created_at, i.updated_at, s.name
     FROM org_subscription_items i
     LEFT JOIN tool_skus s ON s.tool_id = i.tool_id
     WHERE i.organization_id = :orgId AND i.status = 'active'
     ORDER BY s.sort_order, i.tool_id`,
    { orgId },
  );
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const r = row as Record<string, unknown>;
    return {
      toolId: String(r.tool_id),
      name: String(r.name ?? r.tool_id),
      unitPriceInr: Number(r.unit_price_inr ?? 0),
      quantity: Math.max(1, Number(r.quantity ?? 1)),
      status: String(r.status),
      source: r.source == null ? null : String(r.source),
      externalRef: r.external_ref == null ? null : String(r.external_ref),
      periodEnd: r.current_period_end ? String(r.current_period_end) : null,
      createdAt: r.created_at ? String(r.created_at) : null,
      updatedAt: r.updated_at ? String(r.updated_at) : null,
    };
  });
}

/**
 * Rebuild active billing line items from active profile licenses + current SKU list prices.
 * Quantity = number of business profiles licensed for that tool (seat count).
 * Keeps org_subscriptions.mrr_inr aligned with the commercial ledger.
 */
export async function syncSubscriptionItemsFromLicenses(
  orgId: number,
  meta?: {
    source?: string | null;
    externalRef?: string | null;
    /** When set, only these tool IDs receive `source` / trial price overrides (avoids wiping paid MRR). */
    activatedToolIds?: string[] | null;
  },
): Promise<SubscriptionItem[]> {
  await ensureSubscriptionItemsSchema();
  const [licenses, skus] = await Promise.all([listActiveLicensesForOrg(orgId), listToolSkus()]);
  const byId = new Map(skus.map((s) => [s.toolId, s]));
  const activated =
    meta?.activatedToolIds && meta.activatedToolIds.length > 0
      ? new Set(meta.activatedToolIds.map((id) => String(id)))
      : null;

  const seats = new Map<
    string,
    { quantity: number; farthestEnd: Date | null }
  >();
  for (const lic of licenses) {
    const cur = seats.get(lic.toolId) ?? { quantity: 0, farthestEnd: null };
    cur.quantity += 1;
    if (lic.periodEnd) {
      const end = new Date(lic.periodEnd);
      if (!cur.farthestEnd || end > cur.farthestEnd) cur.farthestEnd = end;
    }
    seats.set(lic.toolId, cur);
  }

  await pool.query(
    `UPDATE org_subscription_items SET status = 'cancelled'
     WHERE organization_id = :orgId AND status = 'active'`,
    { orgId },
  );

  for (const [toolId, seat] of seats) {
    const sku = byId.get(toolId);
    const listPrice = sku && !sku.includedFree ? sku.priceInr : 0;
    const applyActivationMeta = !activated || activated.has(toolId);
    const source = applyActivationMeta ? (meta?.source ?? null) : null;
    const price = applyActivationMeta && meta?.source === "trial" ? 0 : listPrice;
    await pool.query(
      `INSERT INTO org_subscription_items
         (organization_id, tool_id, unit_price_inr, quantity, status, source, external_ref, current_period_end)
       VALUES (:orgId, :toolId, :price, :quantity, 'active', :source, :externalRef, :periodEnd)
       ON DUPLICATE KEY UPDATE
         unit_price_inr = CASE
           WHEN :applyMeta = 1 AND :source = 'trial' THEN 0
           WHEN :applyMeta = 0 AND source = 'trial' THEN 0
           WHEN :applyMeta = 1 THEN :price
           WHEN source = 'trial' THEN 0
           ELSE COALESCE(NULLIF(unit_price_inr, 0), :price)
         END,
         quantity = :quantity,
         status = 'active',
         source = CASE WHEN :applyMeta = 1 THEN COALESCE(:source, source) ELSE source END,
         external_ref = CASE
           WHEN :applyMeta = 1 THEN COALESCE(:externalRef, external_ref)
           ELSE external_ref
         END,
         current_period_end = :periodEnd`,
      {
        orgId,
        toolId,
        price,
        quantity: seat.quantity,
        source,
        externalRef: applyActivationMeta ? (meta?.externalRef ?? null) : null,
        periodEnd: seat.farthestEnd,
        applyMeta: applyActivationMeta ? 1 : 0,
      },
    );
  }

  return listSubscriptionItems(orgId);
}

/**
 * When platform SKU list price changes, update active billing lines (except trials)
 * and recompute MRR for affected organizations.
 */
export async function repriceActiveItemsForSku(
  toolId: string,
  priceInr: number,
  opts?: { includedFree?: boolean },
): Promise<void> {
  await ensureSubscriptionItemsSchema();
  const nextPrice = opts?.includedFree ? 0 : Math.max(0, Number(priceInr) || 0);
  await pool.query(
    `UPDATE org_subscription_items
     SET unit_price_inr = :price
     WHERE tool_id = :toolId
       AND status = 'active'
       AND (source IS NULL OR source <> 'trial')`,
    { toolId, price: nextPrice },
  );
  await pool.query(
    `UPDATE org_subscriptions os
     SET mrr_inr = COALESCE((
       SELECT COALESCE(SUM(i.unit_price_inr * COALESCE(i.quantity, 1)), 0)
       FROM org_subscription_items i
       WHERE i.organization_id = os.organization_id AND i.status = 'active'
     ), 0)
     WHERE EXISTS (
       SELECT 1 FROM org_subscription_items x
       WHERE x.organization_id = os.organization_id
         AND x.tool_id = :toolId
         AND x.status = 'active'
     )`,
    { toolId },
  );
}

/** Align one org's active non-trial line prices with current SKU list prices. */
export async function alignOrgItemPricesWithSkus(orgId: number): Promise<number> {
  await ensureSubscriptionItemsSchema();
  const skus = await listToolSkus();
  for (const sku of skus) {
    const price = sku.includedFree ? 0 : sku.priceInr;
    await pool.query(
      `UPDATE org_subscription_items
       SET unit_price_inr = :price
       WHERE organization_id = :orgId
         AND tool_id = :toolId
         AND status = 'active'
         AND (source IS NULL OR source <> 'trial')`,
      { orgId, toolId: sku.toolId, price },
    );
  }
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
  try {
    await pool.query(`UPDATE org_subscriptions SET mrr_inr = :mrr WHERE organization_id = :orgId`, {
      mrr,
      orgId,
    });
  } catch {
    /* mrr_inr column may be missing on older DBs */
  }
  return mrr;
}

export async function createCheckoutIntent(input: {
  orgId: number;
  profileId: number;
  sessionId: string;
  toolIds: string[];
  amountInr: number;
  provider: string;
  billingCycle?: BillingCycle;
  erpDeploymentMode?: string | null;
  erpModesByTool?: string | null;
  onPremSuiteApplied?: boolean;
  promoCode?: string | null;
  promoDiscountInr?: number;
}): Promise<void> {
  await ensureSubscriptionItemsSchema();
  const billingCycle = normalizeBillingCycle(input.billingCycle);
  const erpMode = input.erpDeploymentMode ? String(input.erpDeploymentMode).slice(0, 16) : null;
  const erpModesByTool = input.erpModesByTool ? String(input.erpModesByTool).slice(0, 255) : null;
  const onPremSuiteApplied = input.onPremSuiteApplied ? 1 : 0;
  const promoCode = input.promoCode ? String(input.promoCode).trim().toUpperCase().slice(0, 40) : null;
  const promoDiscountInr = Math.max(0, Number(input.promoDiscountInr) || 0);
  await pool.query(
    `INSERT INTO checkout_intents
       (organization_id, profile_id, session_id, tool_ids, amount_inr, provider, billing_cycle, erp_deployment_mode,
        erp_modes_by_tool, onprem_suite_applied, promo_code, promo_discount_inr, status)
     VALUES (:orgId, :profileId, :sessionId, :toolIds, :amount, :provider, :billingCycle, :erpMode,
             :erpModesByTool, :onPremSuiteApplied, :promoCode, :promoDiscount, 'pending')
     ON DUPLICATE KEY UPDATE
       tool_ids = VALUES(tool_ids),
       amount_inr = VALUES(amount_inr),
       billing_cycle = VALUES(billing_cycle),
       erp_deployment_mode = VALUES(erp_deployment_mode),
       erp_modes_by_tool = VALUES(erp_modes_by_tool),
       onprem_suite_applied = VALUES(onprem_suite_applied),
       promo_code = VALUES(promo_code),
       promo_discount_inr = VALUES(promo_discount_inr),
       status = 'pending',
       completed_at = NULL`,
    {
      orgId: input.orgId,
      profileId: input.profileId,
      sessionId: input.sessionId,
      toolIds: JSON.stringify(input.toolIds),
      amount: input.amountInr,
      provider: input.provider,
      billingCycle,
      erpMode,
      erpModesByTool,
      onPremSuiteApplied,
      promoCode,
      promoDiscount: promoDiscountInr,
    },
  );
}

function parseToolIdsJson(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {
      return raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

export async function getCheckoutIntent(sessionId: string): Promise<{
  orgId: number;
  profileId: number;
  toolIds: string[];
  amountInr: number;
  billingCycle: BillingCycle;
  erpDeploymentMode: string | null;
  erpModesByTool: string | null;
  onPremSuiteApplied: boolean;
  promoCode: string | null;
  promoDiscountInr: number;
  status: string;
} | null> {
  await ensureSubscriptionItemsSchema();
  const [rows] = await pool.query(
    `SELECT organization_id, profile_id, tool_ids, amount_inr, billing_cycle, erp_deployment_mode,
            erp_modes_by_tool, onprem_suite_applied, promo_code, promo_discount_inr, status
     FROM checkout_intents WHERE session_id = :sessionId LIMIT 1`,
    { sessionId },
  );
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  if (!row) return null;
  return {
    orgId: Number(row.organization_id),
    profileId: Number(row.profile_id),
    toolIds: parseToolIdsJson(row.tool_ids),
    amountInr: Number(row.amount_inr ?? 0),
    billingCycle: normalizeBillingCycle(row.billing_cycle),
    erpDeploymentMode: row.erp_deployment_mode == null ? null : String(row.erp_deployment_mode),
    erpModesByTool: row.erp_modes_by_tool == null ? null : String(row.erp_modes_by_tool),
    onPremSuiteApplied: Boolean(Number(row.onprem_suite_applied ?? 0)),
    promoCode: row.promo_code == null ? null : String(row.promo_code),
    promoDiscountInr: Math.max(0, Number(row.promo_discount_inr ?? 0)),
    status: String(row.status ?? ""),
  };
}

export async function completeCheckoutIntent(sessionId: string): Promise<{
  orgId: number;
  profileId: number;
  toolIds: string[];
  amountInr: number;
  billingCycle: BillingCycle;
  erpDeploymentMode: string | null;
  erpModesByTool: string | null;
  onPremSuiteApplied: boolean;
} | null> {
  const row = await getCheckoutIntent(sessionId);
  if (!row) return null;
  if (row.status !== "completed") {
    await pool.query(
      `UPDATE checkout_intents SET status = 'completed', completed_at = CURRENT_TIMESTAMP
       WHERE session_id = :sessionId`,
      { sessionId },
    );
  }
  return {
    orgId: row.orgId,
    profileId: row.profileId,
    toolIds: row.toolIds,
    amountInr: row.amountInr,
    billingCycle: row.billingCycle,
    erpDeploymentMode: row.erpDeploymentMode,
    erpModesByTool: row.erpModesByTool,
    onPremSuiteApplied: row.onPremSuiteApplied,
  };
}
