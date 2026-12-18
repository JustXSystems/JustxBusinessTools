import { pool } from "../db.js";
import { ensureTablesUtf8mb4UnicodeCi, INNODB_UTF8MB4_UNICODE } from "./mysql-charset.js";
import {
  cycleDurationDays,
  evaluatePackPersonalCompatibility,
  normalizeBillingCycle,
  periodEndForCycle,
  resolveBundleCyclePricing,
  resolveSkuPricing,
  type BillingCycle,
} from "./pricing-engine.js";
import { listToolSkus, paidSkuIds, type ToolSku } from "./tool-skus.js";

export type ProductBundle = {
  id: string;
  name: string;
  tagline: string | null;
  description: string | null;
  discountPct: number;
  fixedPriceInr: number | null;
  available: boolean;
  highlighted: boolean;
  sortOrder: number;
  toolIds: string[];
  /** Resolved list price before discount (sum of SKUs, or fixed). */
  listPriceInr: number;
  /** Payable after discount / fixed override. */
  priceInr: number;
};

let schemaReady: Promise<void> | null = null;

export async function ensureProductBundleSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS product_bundles (
          id VARCHAR(64) NOT NULL,
          name VARCHAR(120) NOT NULL,
          tagline VARCHAR(160) NULL,
          description TEXT NULL,
          discount_pct DECIMAL(5, 2) NOT NULL DEFAULT 0,
          fixed_price_inr DECIMAL(12, 2) NULL,
          available TINYINT(1) NOT NULL DEFAULT 1,
          highlighted TINYINT(1) NOT NULL DEFAULT 0,
          sort_order INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id)
        ) ${INNODB_UTF8MB4_UNICODE}
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS product_bundle_items (
          bundle_id VARCHAR(64) NOT NULL,
          tool_id VARCHAR(64) NOT NULL,
          PRIMARY KEY (bundle_id, tool_id),
          KEY idx_pbi_tool (tool_id)
        ) ${INNODB_UTF8MB4_UNICODE}
      `);
      await ensureTablesUtf8mb4UnicodeCi(["product_bundles", "product_bundle_items"]);
      try {
        await pool.query(
          `INSERT IGNORE INTO product_bundles
             (id, name, tagline, description, discount_pct, fixed_price_inr, available, highlighted, sort_order)
           VALUES
             ('all_tools', 'All Tools Pack', 'Every paid business tool',
              'Grants a license for every paid tool SKU. A la carte remains available per tool.',
              0, NULL, 1, 1, 0),
             ('sales_pack', 'Sales Pack', 'Quote to order to invoice',
              'Core sales workflow tools for closing and billing.',
              10, NULL, 1, 1, 1),
             ('solar_pack', 'Solar Pack', 'Survey to install to service',
              'Solar delivery tools for site work and after-sales.',
              10, NULL, 1, 0, 2)`,
        );

        // Seed pack membership once (empty packs only).
        const packSeeds: Array<{ id: string; tools: string[] }> = [
          {
            id: "sales_pack",
            tools: ["quotation", "quotationv1", "salesorder", "invoice", "paymenttracker"],
          },
          {
            id: "solar_pack",
            tools: ["sitesurvey", "sitesurveyv1", "installation", "projects", "amc"],
          },
        ];
        for (const pack of packSeeds) {
          const [cntRows] = await pool.query(
            `SELECT COUNT(*) AS cnt FROM product_bundle_items WHERE bundle_id = :id`,
            { id: pack.id },
          );
          const cnt = Number(
            (Array.isArray(cntRows) ? (cntRows[0] as { cnt: number }) : { cnt: 1 }).cnt,
          );
          if (cnt > 0) continue;
          for (const toolId of pack.tools) {
            await pool.query(
              `INSERT IGNORE INTO product_bundle_items (bundle_id, tool_id) VALUES (:id, :toolId)`,
              { id: pack.id, toolId },
            );
          }
        }
      } catch (err) {
        console.warn("[product-bundles] seed skipped:", err);
      }
    })().catch((err: unknown) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

function resolvePrice(toolIds: string[], skus: ToolSku[], discountPct: number, fixed: number | null) {
  const byId = new Map(skus.map((s) => [s.toolId, s]));
  const listPriceInr = toolIds.reduce((sum, id) => {
    const sku = byId.get(id);
    if (!sku || sku.includedFree) return sum;
    return sum + sku.priceInr;
  }, 0);
  if (fixed != null && fixed >= 0) {
    return { listPriceInr, priceInr: fixed };
  }
  const pct = Math.max(0, Math.min(100, discountPct));
  return { listPriceInr, priceInr: Math.round(listPriceInr * (1 - pct / 100)) };
}

async function loadBundleItems(bundleId: string): Promise<string[]> {
  const [rows] = await pool.query(
    `SELECT tool_id FROM product_bundle_items WHERE bundle_id = :id ORDER BY tool_id`,
    { id: bundleId },
  );
  return (Array.isArray(rows) ? rows : []).map((r) => String((r as { tool_id: string }).tool_id));
}

async function proPlanListPriceInr(): Promise<number | null> {
  try {
    const { getUnlimitedPlan } = await import("./subscription-plans.js");
    const plan = await getUnlimitedPlan();
    const price = Number(plan.priceInr ?? 0);
    return price > 0 ? price : null;
  } catch {
    return null;
  }
}

async function mapBundle(
  r: Record<string, unknown>,
  skus: ToolSku[],
  toolIdsOverride?: string[],
): Promise<ProductBundle> {
  const id = String(r.id);
  let toolIds = toolIdsOverride ?? (await loadBundleItems(id));
  if (id === "all_tools" && toolIds.length === 0) {
    toolIds = paidSkuIds(skus);
  }
  const discountPct = Number(r.discount_pct ?? 0);
  let fixedPriceInr = r.fixed_price_inr == null ? null : Number(r.fixed_price_inr);
  // When All Tools Pack has no explicit fixed price, inherit Admin → Pro plan list price.
  if (id === "all_tools" && fixedPriceInr == null) {
    fixedPriceInr = await proPlanListPriceInr();
  }
  const { listPriceInr, priceInr } = resolvePrice(toolIds, skus, discountPct, fixedPriceInr);
  return {
    id,
    name: String(r.name),
    tagline: r.tagline == null ? null : String(r.tagline),
    description: r.description == null ? null : String(r.description),
    discountPct,
    fixedPriceInr,
    available: Boolean(r.available),
    highlighted: Boolean(r.highlighted),
    sortOrder: Number(r.sort_order ?? 0),
    toolIds,
    listPriceInr,
    priceInr,
  };
}

export async function listProductBundles(): Promise<ProductBundle[]> {
  await ensureProductBundleSchema();
  const skus = await listToolSkus();
  const [rows] = await pool.query(`SELECT * FROM product_bundles ORDER BY sort_order, name`);
  const list: ProductBundle[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    list.push(await mapBundle(row as Record<string, unknown>, skus));
  }
  return list;
}

export async function getProductBundle(id: string): Promise<ProductBundle | null> {
  await ensureProductBundleSchema();
  const [rows] = await pool.query(`SELECT * FROM product_bundles WHERE id = :id`, { id });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;
  return mapBundle(row as Record<string, unknown>, await listToolSkus());
}

export async function upsertProductBundle(input: {
  id: string;
  name: string;
  tagline?: string | null;
  description?: string | null;
  discountPct?: number;
  fixedPriceInr?: number | null;
  available?: boolean;
  highlighted?: boolean;
  sortOrder?: number;
  toolIds?: string[];
}): Promise<ProductBundle> {
  await ensureProductBundleSchema();
  const id = String(input.id ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");
  if (!id) throw Object.assign(new Error("bundle id required"), { status: 400 });
  const name = String(input.name ?? "").trim();
  if (!name) throw Object.assign(new Error("bundle name required"), { status: 400 });

  await pool.query(
    `INSERT INTO product_bundles
       (id, name, tagline, description, discount_pct, fixed_price_inr, available, highlighted, sort_order)
     VALUES (:id, :name, :tagline, :description, :discount, :fixed, :available, :highlighted, :sortOrder)
     ON DUPLICATE KEY UPDATE
       name = VALUES(name),
       tagline = VALUES(tagline),
       description = VALUES(description),
       discount_pct = VALUES(discount_pct),
       fixed_price_inr = VALUES(fixed_price_inr),
       available = VALUES(available),
       highlighted = VALUES(highlighted),
       sort_order = VALUES(sort_order)`,
    {
      id,
      name,
      tagline: input.tagline?.trim() || null,
      description: input.description?.trim() || null,
      discount: Math.max(0, Math.min(100, Number(input.discountPct ?? 0))),
      fixed: input.fixedPriceInr == null ? null : Math.max(0, Number(input.fixedPriceInr)),
      available: input.available === false ? 0 : 1,
      highlighted: input.highlighted ? 1 : 0,
      sortOrder: Number(input.sortOrder ?? 0),
    },
  );

  if (Array.isArray(input.toolIds)) {
    await pool.query(`DELETE FROM product_bundle_items WHERE bundle_id = :id`, { id });
    const unique = [...new Set(input.toolIds.map(String).filter(Boolean))];
    for (const toolId of unique) {
      await pool.query(
        `INSERT INTO product_bundle_items (bundle_id, tool_id) VALUES (:id, :toolId)`,
        { id, toolId },
      );
    }
  }

  const bundle = await getProductBundle(id);
  if (!bundle) throw Object.assign(new Error("Bundle save failed"), { status: 500 });
  return bundle;
}

export async function deleteProductBundle(id: string): Promise<void> {
  await ensureProductBundleSchema();
  if (id === "all_tools") {
    throw Object.assign(new Error("Cannot delete the All Tools Pack"), { status: 400 });
  }
  await pool.query(`DELETE FROM product_bundle_items WHERE bundle_id = :id`, { id });
  await pool.query(`DELETE FROM product_bundles WHERE id = :id`, { id });
}

/** Resolve tool ids a pack should grant (all_tools expands to every paid SKU). */
export async function resolveBundleToolIds(bundleId: string): Promise<string[]> {
  const bundle = await getProductBundle(bundleId);
  if (!bundle) throw Object.assign(new Error("Unknown pack"), { status: 404 });
  return bundle.toolIds;
}

export async function listAvailableProductBundles(): Promise<ProductBundle[]> {
  const all = await listProductBundles();
  return all.filter((b) => b.available);
}

export function publicBundlePayload(
  bundle: ProductBundle,
  opts?: {
    skus?: ToolSku[];
    personalUsageMap?: Record<string, boolean>;
    policy?: Parameters<typeof resolveBundleCyclePricing>[0]["policy"];
  },
) {
  const skusById = opts?.skus ? new Map(opts.skus.map((s) => [s.toolId, s])) : null;
  const annualMonths = Math.max(1, Math.min(12, Math.round(opts?.policy?.defaultAnnualMonths ?? 10)));
  const annualPricing = skusById
    ? resolveBundleCyclePricing({
        toolIds: bundle.toolIds,
        skusById,
        discountPct: bundle.discountPct,
        fixedPriceInr: bundle.fixedPriceInr,
        cycle: "year",
        policy: opts?.policy,
      })
    : null;
  const annualPriceInr = annualPricing
    ? annualPricing.totalInr
    : Math.round(bundle.priceInr * annualMonths);
  const annualListPriceInr = annualPricing
    ? annualPricing.listPriceInr
    : Math.round(bundle.listPriceInr * 12);
  const annualSavingsInr = Math.max(0, bundle.priceInr * 12 - annualPriceInr);
  const personalCompat = opts?.personalUsageMap
    ? evaluatePackPersonalCompatibility(bundle.toolIds, opts.personalUsageMap)
    : null;

  return {
    id: bundle.id,
    name: bundle.name,
    tagline: bundle.tagline,
    description: bundle.description,
    discountPct: bundle.discountPct,
    listPriceInr: bundle.listPriceInr,
    priceInr: bundle.priceInr,
    annualListPriceInr,
    annualPriceInr,
    annualSavingsInr,
    highlighted: bundle.highlighted,
    toolIds: bundle.toolIds,
    toolCount: bundle.toolIds.length,
    savingsInr: Math.max(0, bundle.listPriceInr - bundle.priceInr),
    personalCompatible: personalCompat ? personalCompat.personalCompatible : false,
    personalToolCount: personalCompat ? personalCompat.personalToolIds.length : 0,
  };
}

export type BundleCartQuote = {
  lines: Array<{
    toolId: string;
    name: string;
    category: string;
    priceInr: number;
    monthlyPriceInr?: number;
    annualSavingsInr?: number;
    billingInterval: string;
  }>;
  totalInr: number;
  billingInterval: string;
  billingCycle: BillingCycle;
  durationDays: number;
  annualSavingsInr: number;
  periodEndPreview: string;
  bundleId: string;
  packName: string;
  listPriceInr: number;
  savingsInr: number;
};

/**
 * Quote unlicensed tools in a pack with pack discount / fixed price applied
 * only to the remaining (unlicensed) list price, honoring monthly or annual billing cycle.
 */
export async function quoteBundleCart(
  bundleId: string,
  licensedIds: Set<string>,
  billingCycle: BillingCycle = "month",
  policyOpts?: import("./pricing-engine.js").PricingPolicyOpts,
): Promise<BundleCartQuote> {
  const cycle = normalizeBillingCycle(billingCycle);
  const bundle = await getProductBundle(bundleId);
  if (!bundle || !bundle.available) {
    throw Object.assign(new Error("This pack is not available"), { status: 404 });
  }

  const skus = await listToolSkus();
  const byId = new Map(skus.map((s) => [s.toolId, s]));
  const remaining = bundle.toolIds.filter((id) => {
    const sku = byId.get(id);
    // Cart visibility is not the gate — Placement Live is enforced when listing packs.
    if (!sku || sku.includedFree || sku.priceInr <= 0) return false;
    return !licensedIds.has(id);
  });

  if (remaining.length === 0) {
    throw Object.assign(new Error("Every tool in this pack is already licensed"), {
      status: 400,
    });
  }

  const quoted = resolveBundleCyclePricing({
    toolIds: bundle.toolIds,
    skusById: byId,
    discountPct: bundle.discountPct,
    fixedPriceInr: bundle.fixedPriceInr,
    cycle,
    remainingToolIds: remaining,
    policy: policyOpts,
  });
  const monthlyEquivalentQuote =
    cycle === "year"
      ? resolveBundleCyclePricing({
          toolIds: bundle.toolIds,
          skusById: byId,
          discountPct: bundle.discountPct,
          fixedPriceInr: bundle.fixedPriceInr,
          cycle: "month",
          remainingToolIds: remaining,
          policy: policyOpts,
        })
      : null;

  const { listPriceInr, totalInr } = quoted;
  const annualSavingsInr = monthlyEquivalentQuote
    ? Math.max(0, monthlyEquivalentQuote.totalInr * 12 - totalInr)
    : 0;

  // Distribute payable total across lines so checkout UIs stay line-item based.
  const lines = remaining.map((id, index) => {
    const sku = byId.get(id)!;
    const skuCycle = resolveSkuPricing(sku, cycle, policyOpts);
    let priceInr: number;
    if (index === remaining.length - 1) {
      const prior = remaining.slice(0, -1).reduce((sum, tid) => {
        const list = resolveSkuPricing(byId.get(tid)!, cycle, policyOpts).unitPriceInr;
        return sum + (listPriceInr > 0 ? Math.floor((totalInr * list) / listPriceInr) : 0);
      }, 0);
      priceInr = Math.max(0, totalInr - prior);
    } else {
      priceInr =
        listPriceInr > 0 ? Math.floor((totalInr * skuCycle.unitPriceInr) / listPriceInr) : 0;
    }
    return {
      toolId: sku.toolId,
      name: sku.name,
      category: sku.category,
      priceInr,
      monthlyPriceInr: skuCycle.monthlyPriceInr,
      annualSavingsInr: cycle === "year" ? skuCycle.annualSavingsInr : 0,
      billingInterval: cycle,
    };
  });

  return {
    lines,
    totalInr,
    billingInterval: cycle,
    billingCycle: cycle,
    durationDays: cycleDurationDays(cycle, policyOpts),
    annualSavingsInr,
    periodEndPreview: periodEndForCycle(cycle, new Date(), policyOpts).toISOString(),
    bundleId: bundle.id,
    packName: bundle.name,
    listPriceInr,
    savingsInr: Math.max(0, listPriceInr - totalInr),
  };
}
