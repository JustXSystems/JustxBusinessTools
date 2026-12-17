/**
 * Shared helpers for the JustTestX BOS seed / wipe scripts.
 * Deterministic UUIDs keep re-runs stable; confirm gates protect production.
 */
import { createHash } from "crypto";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { pool } from "../../src/db.js";

export const MARKER = "justtestx:v1";
export const COMPANY = "JustTestX";
export const ORG_NAME = "JustTestX Organization";

/** Unique GSTIN for this disposable test tenant (must not collide with real profiles). */
export const GSTIN = "29JTXTS0001X1Z5";
export const PAN = "JTXTS0001X";

export type Db = Pool | PoolConnection;

export function tid(key: string): string {
  const h = createHash("sha256").update(`${MARKER}:${key}`).digest();
  const b = Buffer.from(h.subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function requireConfirm(action: string): void {
  if (process.env.JUSTTESTX_CONFIRM === "YES") return;
  console.error(
    [
      "",
      `Refusing to ${action} without confirmation.`,
      "This script writes to the database pointed at by server/.env (often production).",
      "",
      "  PowerShell:  $env:JUSTTESTX_CONFIRM='YES'; npm run db:seed:justtestx -w server",
      "  bash:        JUSTTESTX_CONFIRM=YES npm run db:seed:justtestx -w server",
      "",
    ].join("\n"),
  );
  process.exit(2);
}

export function parseArgs(argv = process.argv.slice(2)): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
      continue;
    }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

export async function q<T extends RowDataPacket[] = RowDataPacket[]>(db: Db, sql: string, params: Record<string, unknown> = {}): Promise<T> {
  const [rows] = await db.query<T>(sql, params);
  return rows;
}

export async function exec(db: Db, sql: string, params: Record<string, unknown> = {}): Promise<ResultSetHeader> {
  const [result] = await db.query<ResultSetHeader>(sql, params);
  return result;
}

export async function withTx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return iso(dt);
}

export function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1 + months, Math.min(d!, 28)));
  return iso(dt);
}

export function daysInMonth(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

export function weekday(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0=Sun
}

export function* eachDate(from: string, to: string): Generator<string> {
  let cur = from;
  while (cur <= to) {
    yield cur;
    cur = addDays(cur, 1);
  }
}

export function* eachMonth(fromYm: string, toYm: string): Generator<string> {
  let [y, m] = fromYm.split("-").map(Number) as [number, number];
  const [ey, em] = toYm.split("-").map(Number) as [number, number];
  while (y < ey || (y === ey && m <= em)) {
    yield `${y}-${String(m).padStart(2, "0")}`;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
}

export function fiscalYearLabel(isoDate: string, startMonth = 4): string {
  const [y, m] = isoDate.split("-").map(Number);
  const start = m! >= startMonth ? y! : y! - 1;
  const two = (n: number) => String(n % 100).padStart(2, "0");
  return `${two(start)}-${two(start + 1)}`;
}

export function companyCodeFromName(name: string): string {
  return String(name || "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 3) || "JBT";
}

/** `<CompanyCode>-<DOC_TYPE>-<YYYY>/<MM>-<XXXX>` */
export function formatDocNo(companyCodeOrName: string, docType: string, dateIso: string, seq: number, pad = 4): string {
  const code = companyCodeFromName(companyCodeOrName);
  const type = String(docType || "DOC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8) || "DOC";
  const yyyy = String(dateIso || "").slice(0, 4) || "2026";
  const mm = String(dateIso || "").slice(5, 7) || "01";
  return `${code}-${type}-${yyyy}/${mm}-${String(seq).padStart(pad, "0")}`;
}

export function fingerprint(...parts: Array<string | number>): string {
  return createHash("sha256").update(parts.map(String).join("|")).digest("hex").slice(0, 40);
}

export async function findJustTestXProfile(): Promise<{ profileId: number; orgId: number } | null> {
  const rows = await q(
    pool,
    `SELECT p.id AS profileId, p.organization_id AS orgId
     FROM business_profiles p
     WHERE p.business_name = :name
     ORDER BY p.id DESC
     LIMIT 1`,
    { name: COMPANY },
  );
  if (!rows[0]) return null;
  return { profileId: Number(rows[0].profileId), orgId: Number(rows[0].orgId) };
}

/** Child-first wipe of every bos_* row for a tenant. Safe to call when no BOS data exists. */
export const BOS_WIPE_ORDER = [
  "bos_service_comments",
  "bos_policy_acks",
  "bos_candidate_events",
  "bos_journal_lines",
  "bos_opening_balances",
  "bos_payslips",
  "bos_budget_lines",
  "bos_bank_txns",
  "bos_asset_events",
  "bos_payments",
  "bos_training_enrollments",
  "bos_certifications",
  "bos_kras",
  "bos_promotions",
  "bos_pips",
  "bos_recognitions",
  "bos_leave_requests",
  "bos_profile_changes",
  "bos_attendance",
  "bos_salary_structures",
  "bos_travel_requests",
  "bos_service_requests",
  "bos_agreements",
  "bos_project_tasks",
  "bos_project_milestones",
  "bos_candidates",
  "bos_invoices",
  "bos_bills",
  "bos_expenses",
  "bos_payroll_runs",
  "bos_bank_accounts",
  "bos_budgets",
  "bos_assets",
  "bos_journals",
  "bos_accounts",
  "bos_job_openings",
  "bos_training_programs",
  "bos_policies",
  "bos_compliance_items",
  "bos_items",
  "bos_sales_docs",
  "bos_employees",
  "bos_departments",
  "bos_projects",
  "bos_parties",
  "bos_holidays",
  "bos_links",
  "bos_events",
  "bos_sequences",
  "bos_payroll_settings",
  "bos_accounting_settings",
  "bos_settings",
] as const;

export async function wipeBosTenant(db: Db, tenantId: number): Promise<number> {
  let total = 0;
  for (const table of BOS_WIPE_ORDER) {
    try {
      const r = await exec(db, `DELETE FROM ${table} WHERE tenant_id = :t`, { t: tenantId });
      total += r.affectedRows;
    } catch (err) {
      const e = err as { code?: string; errno?: number };
      // Table may not exist yet on older DBs — skip.
      if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146) continue;
      throw err;
    }
  }
  return total;
}

/** Child-first wipe of every ims_* row for a tenant. */
export const IMS_WIPE_ORDER = [
  "ims_events",
  "ims_sync_log",
  "ims_ar_activity",
  "ims_documents",
  "ims_audit_items",
  "ims_bank_txns",
  "ims_payments",
  "ims_payment_runs",
  "ims_ledger_entries",
  "ims_expenses",
  "ims_daily_closings",
  "ims_crm_automation_runs",
  "ims_crm_automation_rules",
  "ims_crm_cadence_enrollments",
  "ims_crm_cadences",
  "ims_crm_portal_tokens",
  "ims_crm_owner_quotas",
  "ims_crm_playbooks",
  "ims_crm_contracts",
  "ims_crm_merge_audit",
  "ims_crm_opportunity_activities",
  "ims_crm_opportunities",
  "ims_crm_contacts",
  "ims_crm_accounts",
  "ims_enquiry_quotations",
  "ims_enquiry_site_visits",
  "ims_enquiry_activities",
  "ims_enquiries",
  "ims_quotation_alerts",
  "ims_quotations",
  "ims_installment_schedule",
  "ims_installment_plans",
  "ims_dunning_runs",
  "ims_invoice_so_dc_links",
  "ims_so_dcs",
  "ims_sales_orders",
  "ims_recurring_invoices",
  "ims_invoice_dc_links",
  "ims_bom_dc_return_lines",
  "ims_bom_dc_returns",
  "ims_bom_dc_lines",
  "ims_bom_dcs",
  "ims_bom_pdf_blobs",
  "ims_bom_doc_lines",
  "ims_bom_docs",
  "ims_bom_revisions",
  "ims_bom_rate_card_lines",
  "ims_bom_rate_cards",
  "ims_bom_package_lines",
  "ims_bom_packages",
  "ims_item_serials",
  "ims_movements",
  "ims_returns",
  "ims_stock_checks",
  "ims_invoices",
  "ims_bills",
  "ims_purchase_orders",
  "ims_field_visits",
  "ims_field_checkins",
  "ims_field_tasks",
  "ims_excise_records",
  "ims_reports",
  "ims_tickets",
  "ims_links",
  "ims_integrations",
  "ims_items",
  "ims_parties",
  "ims_members",
  "ims_sequences",
  "ims_settings",
] as const;

export async function wipeImsTenant(db: Db, tenantId: number): Promise<number> {
  let total = 0;
  for (const table of IMS_WIPE_ORDER) {
    try {
      const r = await exec(db, `DELETE FROM ${table} WHERE tenant_id = :t`, { t: tenantId });
      total += r.affectedRows;
    } catch (err) {
      const e = err as { code?: string; errno?: number };
      if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146) continue;
      // ims_parties may be a non-updatable view in some envs — clear registry below.
      if (table === "ims_parties" && (e.code === "ER_NON_UPDATABLE_TABLE" || e.errno === 1288)) continue;
      throw err;
    }
  }
  // Shared party registry (CRM Accounts). Safe for disposable JustTestX tenant.
  for (const table of ["jbt_party_origins", "jbt_parties"] as const) {
    try {
      const r = await exec(db, `DELETE FROM ${table} WHERE tenant_id = :t`, { t: tenantId });
      total += r.affectedRows;
    } catch (err) {
      const e = err as { code?: string; errno?: number };
      if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146) continue;
      throw err;
    }
  }
  return total;
}

/** Mark Inventory Management System Live for the org (same effect as Admin → Tools → Visible on home → Live). */
export async function enableImsDealer(
  conn: PoolConnection,
  orgId: number,
  profileId: number,
  userId: number,
  ownerName: string,
): Promise<void> {
  await exec(
    conn,
    `INSERT INTO tool_catalog (organization_id, tool_id, group_name, sort_order, available)
     VALUES (:orgId, 'imsdealer', 'Utilities', 41, 1)
     ON DUPLICATE KEY UPDATE available = 1, group_name = 'Utilities', sort_order = 41`,
    { orgId },
  );
  try {
    await exec(
      conn,
      `INSERT INTO profile_tool_licenses (business_profile_id, tool_id, status)
       VALUES (:profileId, 'imsdealer', 'active')
       ON DUPLICATE KEY UPDATE status = 'active'`,
      { profileId },
    );
  } catch {
    /* license table optional on older DBs */
  }

  // Append imsdealer to every branch home allowlist in the org (null = show all — leave alone).
  const profiles = await q(conn, `SELECT id, home_tool_ids FROM business_profiles WHERE organization_id = :orgId`, { orgId });
  for (const p of profiles) {
    let home: string[] | null = null;
    try {
      const raw = p.home_tool_ids;
      if (raw == null) home = null;
      else home = typeof raw === "string" ? JSON.parse(raw) : Array.isArray(raw) ? (raw as string[]) : [];
    } catch {
      home = [];
    }
    if (home == null) continue;
    if (home.includes("imsdealer")) continue;
    const next = [...home.filter((x) => x !== "imsdealer"), "imsdealer"];
    if (!next.includes("bos")) next.unshift("bos");
    await exec(conn, `UPDATE business_profiles SET home_tool_ids = :h WHERE id = :id`, {
      id: p.id,
      h: JSON.stringify([...new Set(next)]),
    });
  }

  await exec(conn, `UPDATE business_profiles SET config_version = config_version + 1 WHERE organization_id = :orgId`, { orgId });

  await exec(
    conn,
    `INSERT INTO ims_members (tenant_id, user_id, display_name, ims_role, is_account_manager, active)
     VALUES (:t, :userId, :name, 'owner', 1, 1)
     ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), ims_role = 'owner', active = 1`,
    { t: profileId, userId, name: ownerName },
  );
}
