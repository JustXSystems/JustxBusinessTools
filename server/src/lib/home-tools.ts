import { pool } from "../db.js";
import { DEFAULT_TOOL_SKUS } from "./tool-skus.js";

let ready: Promise<void> | null = null;

/**
 * Opt-in ERP / suite SKUs — seeded Hidden until Admin → Visible on home → Live.
 * (quotationv1 is opt-in on the web side but historically Live in Placement.)
 */
const PLACEMENT_DEFAULT_HIDDEN = new Set([
  "bosdesign",
  "bos",
  "imsdealer",
  "erp-crm",
  "erp-bom",
  "erp-inventory",
  "erp-purchasing",
  "erp-sales",
  "erp-field",
  "erp-hrms",
]);

/** Normalize MySQL TINYINT / Buffer / "0"|"1" into a real boolean. */
export function catalogAvailableFlag(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw === 1;
  if (typeof raw === "bigint") return raw === 1n;
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(raw)) return raw.length > 0 && raw[0] === 1;
  if (typeof raw === "string") {
    const v = raw.trim().toLowerCase();
    return v === "1" || v === "true" || v === "yes";
  }
  return Boolean(Number(raw));
}

export async function ensureHomeToolIdsColumn(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      try {
        await pool.query(
          `ALTER TABLE business_profiles ADD COLUMN home_tool_ids JSON NULL`,
        );
      } catch (err) {
        const e = err as { code?: string; errno?: number };
        if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
      }
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  await ready;
}

export function parseHomeToolIds(raw: unknown): string[] | null {
  if (raw == null) return null;
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value)) return null;
  const ids = value.map((v) => String(v).trim()).filter(Boolean);
  return [...new Set(ids)];
}

export function normalizeHomeToolIdsInput(input: unknown): string[] | null {
  if (input === undefined) return null;
  if (input === null) return null;
  if (!Array.isArray(input)) return null;
  const ids = input.map((v) => String(v).trim()).filter(Boolean);
  return [...new Set(ids)];
}

/**
 * When admin marks a tool Live, add it to every branch home allowlist in the org
 * (profiles with home_tool_ids = NULL already show all tools).
 */
export async function appendToolToOrgHomeSelections(
  orgId: number,
  toolId: string,
): Promise<number> {
  await ensureHomeToolIdsColumn();
  const id = String(toolId || "").trim();
  if (!id) return 0;

  const [rows] = await pool.query(
    `SELECT id, home_tool_ids FROM business_profiles WHERE organization_id = :orgId`,
    { orgId },
  );
  let updated = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const r = row as { id: number; home_tool_ids: unknown };
    const current = parseHomeToolIds(r.home_tool_ids);
    if (current == null) continue; // null = show all
    if (current.includes(id)) continue;
    const next = [...current, id];
    await pool.query(`UPDATE business_profiles SET home_tool_ids = :ids WHERE id = :id`, {
      id: r.id,
      ids: JSON.stringify(next),
    });
    updated += 1;
  }
  return updated;
}

export type OrgCatalogTool = {
  id: string;
  groupName: string;
  sortOrder: number;
  available: boolean;
  /** When true, home opens the full-screen app (`/bos`, `/ims`) in a new window. */
  openStandalone: boolean;
};

const STANDALONE_DEFAULT_TOOLS = new Set([
  "bos",
  "imsdealer",
  "erp-crm",
  "erp-bom",
  "erp-inventory",
  "erp-purchasing",
  "erp-sales",
  "erp-field",
  "erp-hrms",
  "quotationv1",
]);

let openStandaloneReady: Promise<void> | null = null;

/** Migration 048 — safe to call before the column exists. */
export async function ensureOpenStandaloneColumn(): Promise<void> {
  if (!openStandaloneReady) {
    openStandaloneReady = (async () => {
      try {
        await pool.query(
          `ALTER TABLE tool_catalog ADD COLUMN open_standalone TINYINT(1) NOT NULL DEFAULT 0 AFTER available`,
        );
        await pool.query(
          `UPDATE tool_catalog SET open_standalone = 1 WHERE tool_id IN (
            'bos', 'imsdealer',
            'erp-crm', 'erp-bom', 'erp-inventory',
            'erp-purchasing', 'erp-sales', 'erp-field', 'erp-hrms', 'quotationv1'
          )`,
        );
      } catch (err) {
        const e = err as { code?: string; errno?: number };
        if (e.code !== "ER_DUP_FIELDNAME" && e.errno !== 1060) throw err;
      }
    })().catch((err) => {
      openStandaloneReady = null;
      throw err;
    });
  }
  await openStandaloneReady;
}

/**
 * Ensure every commercial SKU has a Placement row for this org.
 * Missing rows are inserted as Live (or Hidden for opt-in ERP). Existing rows are never overwritten —
 * Admin Hidden/Live stays authoritative.
 */
export async function ensureOrgToolCatalog(orgId: number): Promise<void> {
  await ensureOpenStandaloneColumn();
  let order = 0;
  for (const sku of DEFAULT_TOOL_SKUS) {
    if (sku.toolId === "notifications") continue;
    const available = PLACEMENT_DEFAULT_HIDDEN.has(sku.toolId) ? 0 : 1;
    await pool.query(
      `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
       VALUES (:orgId, :toolId, :groupName, :sortOrder, :available)`,
      {
        orgId,
        toolId: sku.toolId,
        groupName: sku.category || "General",
        sortOrder: order++,
        available,
      },
    );
  }
  // Legacy opt-in without a DEFAULT_TOOL_SKUS row.
  await pool.query(
    `INSERT IGNORE INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'bosdesign', 'Utilities', 39, 0)`,
    { orgId },
  );
}

export async function listOrgCatalog(orgId: number): Promise<OrgCatalogTool[]> {
  await ensureOpenStandaloneColumn();
  const [rows] = await pool.query(
    `SELECT tool_id, group_name, sort_order, available, open_standalone
     FROM tool_catalog WHERE organization_id = :orgId
     ORDER BY sort_order, tool_id`,
    { orgId },
  );
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const r = row as Record<string, unknown>;
    const id = String(r.tool_id);
    const raw = r.open_standalone;
    const openStandalone =
      raw == null ? STANDALONE_DEFAULT_TOOLS.has(id) : catalogAvailableFlag(raw);
    return {
      id,
      groupName: String(r.group_name ?? "General"),
      sortOrder: Number(r.sort_order ?? 0),
      available: catalogAvailableFlag(r.available),
      openStandalone,
    };
  });
}

/** Placement Live tool ids (Admin → Tools → Visible on home → Live). */
export function liveOrgCatalogToolIds(
  orgCatalog: Array<{ id: string; available: boolean }>,
): Set<string> {
  return new Set(orgCatalog.filter((t) => t.available === true).map((t) => t.id));
}

type MarketPlacementRow = {
  toolId: string;
};

/**
 * Tool Market allowlist: only Placement Live tools.
 * Admin → Visible on home → Hidden is final — licensed tools are hidden too.
 */
export function filterMarketCatalogByPlacementLive<T extends MarketPlacementRow>(
  catalog: T[],
  orgCatalog: Array<{ id: string; available: boolean }>,
): T[] {
  const live = liveOrgCatalogToolIds(orgCatalog);
  return catalog.filter((row) => live.has(row.toolId));
}
