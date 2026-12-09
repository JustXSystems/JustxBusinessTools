/**
 * Quality audit for JustTestX IMS seed.
 *   npm run db:audit:justtestx:ims -w server
 */
import "dotenv/config";
import type { RowDataPacket } from "mysql2/promise";
import { pool } from "../../src/db.js";
import { computeTotals, todayISO } from "../../src/ims/logic.js";

const TODAY = todayISO(new Date(), "Asia/Kolkata");
const ok: string[] = [];
const warn: string[] = [];
const fail: string[] = [];
const pass = (m: string) => ok.push(m);
const soft = (m: string) => warn.push(m);
const bad = (m: string) => fail.push(m);

async function one<T extends RowDataPacket = RowDataPacket>(sql: string, p: Record<string, unknown> = {}) {
  const [rows] = await pool.query<T[]>(sql, p);
  return rows[0] ?? null;
}
async function many<T extends RowDataPacket = RowDataPacket>(sql: string, p: Record<string, unknown> = {}) {
  const [rows] = await pool.query<T[]>(sql, p);
  return rows;
}
async function count(sql: string, p: Record<string, unknown> = {}) {
  const r = await one<RowDataPacket & { n?: number }>(sql, p);
  return Number(r?.n ?? 0);
}

async function main() {
  const profile = await one<{ id: number; organization_id: number }>(
    `SELECT id, organization_id FROM business_profiles WHERE business_name = 'JustTestX' ORDER BY id DESC LIMIT 1`,
  );
  if (!profile) {
    console.error("JustTestX profile missing");
    process.exit(1);
  }
  const t = Number(profile.id);
  const orgId = Number(profile.organization_id);
  pass(`Profile id=${t}`);

  const imsOn = await one<{ available: number }>(`SELECT available FROM tool_catalog WHERE organization_id = :o AND tool_id = 'imsdealer'`, { o: orgId });
  if (!imsOn || Number(imsOn.available) !== 1) bad("IMS not enabled in tool_catalog");
  else pass("IMS enabled");

  const settings = await one(`SELECT business_name, business_type FROM ims_settings WHERE tenant_id = :t`, { t });
  if (!settings) bad("ims_settings missing");
  else pass(`settings: ${settings.business_name} (${settings.business_type})`);

  const coverage: Record<string, number> = {};
  for (const [k, table] of [
    ["parties", "ims_parties"],
    ["items", "ims_items"],
    ["movements", "ims_movements"],
    ["pos", "ims_purchase_orders"],
    ["bills", "ims_bills"],
    ["invoices", "ims_invoices"],
    ["payments", "ims_payments"],
    ["returns", "ims_returns"],
    ["checks", "ims_stock_checks"],
    ["expenses", "ims_expenses"],
    ["closings", "ims_daily_closings"],
    ["ar", "ims_ar_activity"],
    ["ledger", "ims_ledger_entries"],
    ["pay_runs", "ims_payment_runs"],
    ["field_tasks", "ims_field_tasks"],
    ["field_visits", "ims_field_visits"],
    ["bank", "ims_bank_txns"],
    ["audit", "ims_audit_items"],
    ["tickets", "ims_tickets"],
    ["reports", "ims_reports"],
    ["bom_packages", "ims_bom_packages"],
    ["bom_docs", "ims_bom_docs"],
    ["bom_dcs", "ims_bom_dcs"],
    ["bom_rate_cards", "ims_bom_rate_cards"],
    ["excise", "ims_excise_records"],
    ["enquiries", "ims_enquiries"],
    ["enquiry_activities", "ims_enquiry_activities"],
    ["enquiry_site_visits", "ims_enquiry_site_visits"],
    ["enquiry_quotations", "ims_enquiry_quotations"],
    ["quotations", "ims_quotations"],
    ["quotation_alerts", "ims_quotation_alerts"],
    ["sales_orders", "ims_sales_orders"],
    ["so_dcs", "ims_so_dcs"],
    ["item_serials", "ims_item_serials"],
    ["recurring_invoices", "ims_recurring_invoices"],
    ["installment_plans", "ims_installment_plans"],
    ["dunning_runs", "ims_dunning_runs"],
    ["crm_accounts", "ims_crm_accounts"],
    ["crm_contacts", "ims_crm_contacts"],
    ["crm_opportunities", "ims_crm_opportunities"],
    ["crm_opp_activities", "ims_crm_opportunity_activities"],
    ["crm_automation_rules", "ims_crm_automation_rules"],
    ["crm_automation_runs", "ims_crm_automation_runs"],
  ] as const) {
    coverage[k] = await count(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = :t`, { t });
    if (coverage[k]! <= 0) bad(`Empty: ${k}`);
    else pass(`${k}=${coverage[k]}`);
  }
  const crmServiceTickets = await count(
    `SELECT COUNT(*) AS n FROM ims_tickets WHERE tenant_id = :t AND ticket_kind = 'customer'`,
    { t },
  );
  coverage.crm_service_tickets = crmServiceTickets;
  if (crmServiceTickets <= 0) bad("Empty: crm_service_tickets");
  else pass(`crm_service_tickets=${crmServiceTickets}`);
  const minInvoices = Number(process.env.JUSTTESTX_IMS_DAYS || process.env.JUSTTESTX_DAYS || 730) < 180 ? 80 : 400;
  if ((coverage.invoices ?? 0) < minInvoices) soft(`Invoice volume only ${coverage.invoices} (want ≥${minInvoices} for everyday high-volume)`);
  else pass(`High-volume invoices=${coverage.invoices}`);
  console.log("\n=== COVERAGE ===");
  console.log(coverage);

  console.log("\n=== STATUS MIX ===");
  for (const [table, col] of [
    ["ims_invoices", "status"],
    ["ims_purchase_orders", "status"],
    ["ims_bills", "status"],
    ["ims_returns", "status"],
    ["ims_stock_checks", "status"],
    ["ims_payment_runs", "status"],
    ["ims_field_tasks", "status"],
    ["ims_bank_txns", "status"],
    ["ims_audit_items", "status"],
    ["ims_tickets", "status"],
    ["ims_bom_docs", "status"],
    ["ims_bom_dcs", "status"],
    ["ims_enquiries", "stage"],
    ["ims_enquiries", "ack_status"],
    ["ims_quotations", "status"],
    ["ims_sales_orders", "status"],
    ["ims_so_dcs", "status"],
    ["ims_item_serials", "status"],
    ["ims_recurring_invoices", "status"],
    ["ims_dunning_runs", "status"],
    ["ims_crm_accounts", "lifecycle_stage"],
    ["ims_crm_accounts", "account_tier"],
    ["ims_crm_contacts", "decision_role"],
    ["ims_crm_opportunities", "stage"],
    ["ims_crm_automation_rules", "trigger_key"],
    ["ims_crm_automation_runs", "status"],
  ] as const) {
    const d = await many<{ k: string; n: number }>(`SELECT ${col} AS k, COUNT(*) AS n FROM ${table} WHERE tenant_id = :t GROUP BY ${col}`, { t });
    console.log(`${table}.${col}:`, d.map((x) => `${x.k}=${x.n}`).join(", ") || "(none)");
  }

  // Invoice totals
  const invs = await many<RowDataPacket>(`SELECT * FROM ims_invoices WHERE tenant_id = :t AND status = 'issued'`, { t });
  let invBad = 0;
  for (const inv of invs) {
    const linesRaw = typeof inv.lines === "string" ? JSON.parse(inv.lines as string) : inv.lines;
    const lines = (linesRaw as Array<Record<string, unknown>>).map((l) => ({
      name: String(l.name ?? ""),
      qty: Number(l.qty),
      rate: Number(l.rate),
      discountPct: Number(l.discountPct ?? 0),
      gstRate: Number(l.gstRate ?? l.gst_rate ?? 18),
    }));
    const roundToRupee = Math.abs(Number(inv.round_off ?? 0)) > 0.001;
    const totals = computeTotals(lines, Number(inv.intra_state) === 1, roundToRupee);
    if (Math.abs(Number(inv.grand_total) - totals.grandTotal) > 1) {
      invBad++;
      if (invBad <= 3) bad(`Invoice total mismatch ${inv.invoice_no}`);
    }
    if (Number(inv.intra_state) === 1 && Number(inv.igst) > 0.01) bad(`Intra has IGST ${inv.invoice_no}`);
    if (Number(inv.intra_state) === 0 && Number(inv.igst) <= 0 && Number(inv.tax_total) > 0) bad(`Inter missing IGST ${inv.invoice_no}`);
    if (Number(inv.amount_paid) - Number(inv.grand_total) > 0.5) bad(`Overpaid ${inv.invoice_no}`);
  }
  if (!invBad) pass(`Issued invoice totals OK (${invs.length})`);

  // Stock: current_stock should match last movement after_qty (date, then created_at tie-break).
  const stockMismatch = await count(
    `SELECT COUNT(*) AS n FROM ims_items i
     WHERE i.tenant_id = :t AND i.active = 1 AND EXISTS (
       SELECT 1 FROM ims_movements m WHERE m.tenant_id = :t AND m.item_id = i.id
     ) AND ABS(i.current_stock - (
       SELECT m.after_qty FROM ims_movements m WHERE m.tenant_id = :t AND m.item_id = i.id
       ORDER BY m.movement_date DESC, m.created_at DESC, m.id DESC LIMIT 1
     )) > 0.01`,
    { t },
  );
  if (stockMismatch) bad(`Stock vs last movement mismatch: ${stockMismatch}`);
  else pass("Item stock matches last movement");

  // Window span ≥ 700 days
  const span = await one<{ mn: string; mx: string }>(
    `SELECT MIN(invoice_date) AS mn, MAX(invoice_date) AS mx FROM ims_invoices WHERE tenant_id = :t AND status = 'issued'`,
    { t },
  );
  if (span?.mn && span?.mx) {
    const days = Math.round((Date.parse(span.mx) - Date.parse(span.mn)) / 86400000);
    const minSpan = Number(process.env.JUSTTESTX_IMS_DAYS || process.env.JUSTTESTX_DAYS || 730) < 180 ? 80 : 600;
    if (days < minSpan) soft(`Invoice span only ${days} days (want ≥ ~${minSpan})`);
    else pass(`Invoice date span ${days} days (${span.mn} → ${span.mx})`);
  }

  // Scenarios
  const need: Array<[string, string]> = [
    ["issued invoices", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND status = 'issued'`],
    ["draft invoices", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND status = 'draft'`],
    ["cancelled invoices", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND status = 'cancelled'`],
    ["IGST invoices", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND intra_state = 0 AND igst > 0`],
    ["partial payments", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND status = 'issued' AND amount_paid > 0 AND amount_paid < grand_total`],
    ["overdue unpaid", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND status = 'issued' AND due_date < :today AND amount_paid < grand_total`],
    ["PO received", `SELECT COUNT(*) AS n FROM ims_purchase_orders WHERE tenant_id = :t AND status = 'received'`],
    ["PO draft/pending", `SELECT COUNT(*) AS n FROM ims_purchase_orders WHERE tenant_id = :t AND status IN ('draft','pending_approval')`],
    ["unmatched bank", `SELECT COUNT(*) AS n FROM ims_bank_txns WHERE tenant_id = :t AND status = 'unmatched'`],
    ["ignored bank", `SELECT COUNT(*) AS n FROM ims_bank_txns WHERE tenant_id = :t AND status = 'ignored'`],
    ["customer returns", `SELECT COUNT(*) AS n FROM ims_returns WHERE tenant_id = :t AND kind = 'customer'`],
    ["supplier returns", `SELECT COUNT(*) AS n FROM ims_returns WHERE tenant_id = :t AND kind = 'supplier'`],
    ["field visits", `SELECT COUNT(*) AS n FROM ims_field_visits WHERE tenant_id = :t`],
    ["audit open", `SELECT COUNT(*) AS n FROM ims_audit_items WHERE tenant_id = :t AND status = 'open'`],
    ["low stock items", `SELECT COUNT(*) AS n FROM ims_items WHERE tenant_id = :t AND active = 1 AND current_stock <= min_stock`],
    ["PO approved", `SELECT COUNT(*) AS n FROM ims_purchase_orders WHERE tenant_id = :t AND status = 'approved'`],
    ["bill cancelled", `SELECT COUNT(*) AS n FROM ims_bills WHERE tenant_id = :t AND status = 'cancelled'`],
    ["BOM draft", `SELECT COUNT(*) AS n FROM ims_bom_docs WHERE tenant_id = :t AND status = 'draft'`],
    ["BOM confirmed", `SELECT COUNT(*) AS n FROM ims_bom_docs WHERE tenant_id = :t AND status = 'confirmed'`],
    ["BOM cancelled", `SELECT COUNT(*) AS n FROM ims_bom_docs WHERE tenant_id = :t AND status = 'cancelled'`],
    ["DC draft", `SELECT COUNT(*) AS n FROM ims_bom_dcs WHERE tenant_id = :t AND status = 'draft'`],
    ["DC verified", `SELECT COUNT(*) AS n FROM ims_bom_dcs WHERE tenant_id = :t AND status = 'verified'`],
    ["DC approved", `SELECT COUNT(*) AS n FROM ims_bom_dcs WHERE tenant_id = :t AND status = 'approved'`],
    ["DC cancelled", `SELECT COUNT(*) AS n FROM ims_bom_dcs WHERE tenant_id = :t AND status = 'cancelled'`],
    ["BOM DC returns", `SELECT COUNT(*) AS n FROM ims_bom_dc_returns WHERE tenant_id = :t`],
    ["BOM rate cards", `SELECT COUNT(*) AS n FROM ims_bom_rate_cards WHERE tenant_id = :t`],
    ["excise rows", `SELECT COUNT(*) AS n FROM ims_excise_records WHERE tenant_id = :t`],
    ["damage/write-off moves", `SELECT COUNT(*) AS n FROM ims_movements WHERE tenant_id = :t AND type IN ('DAMAGE','WRITE_OFF')`],
    ["AR over 90 days", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND status = 'issued' AND grand_total - amount_paid > 0.005 AND due_date < DATE_SUB(:today, INTERVAL 90 DAY)`],
    ["dead-ish idle items", `SELECT COUNT(*) AS n FROM ims_items WHERE tenant_id = :t AND active = 1 AND current_stock > 0 AND last_movement_at < DATE_SUB(:today, INTERVAL 90 DAY)`],
    ["saved reports all types", `SELECT COUNT(DISTINCT report_type) AS n FROM ims_reports WHERE tenant_id = :t`],
    ["field checkins with GPS", `SELECT COUNT(*) AS n FROM ims_field_checkins WHERE tenant_id = :t AND lat IS NOT NULL`],
    ["B2C unregistered invoices", `SELECT COUNT(*) AS n FROM ims_invoices WHERE tenant_id = :t AND status = 'issued' AND (customer_gstin IS NULL OR customer_gstin = '')`],
    ["CRM account tiers A/B/C", `SELECT COUNT(DISTINCT account_tier) AS n FROM ims_crm_accounts WHERE tenant_id = :t`],
    ["CRM lifecycles", `SELECT COUNT(DISTINCT lifecycle_stage) AS n FROM ims_crm_accounts WHERE tenant_id = :t`],
    ["CRM contacts primary", `SELECT COUNT(*) AS n FROM ims_crm_contacts WHERE tenant_id = :t AND is_primary = 1 AND active = 1`],
    ["CRM decision roles", `SELECT COUNT(DISTINCT decision_role) AS n FROM ims_crm_contacts WHERE tenant_id = :t AND active = 1`],
    ["CRM opp qualify", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage = 'qualify'`],
    ["CRM opp propose", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage = 'propose'`],
    ["CRM opp negotiate", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage = 'negotiate'`],
    ["CRM opp verbal_commit", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage = 'verbal_commit'`],
    ["CRM opp won", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage = 'won'`],
    ["CRM opp lost", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage = 'lost'`],
    ["CRM hot deals", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage NOT IN ('won','lost') AND amount >= 100000 AND probability >= 60`],
    ["CRM close-date due", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage NOT IN ('won','lost') AND expected_close_date <= :today`],
    ["CRM overdue follow-ups", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t AND stage NOT IN ('won','lost') AND next_follow_up_at < NOW()`],
    ["enquiry won stage", `SELECT COUNT(*) AS n FROM ims_enquiries WHERE tenant_id = :t AND stage = 'won'`],
    ["CRM service SLA open", `SELECT COUNT(*) AS n FROM ims_tickets WHERE tenant_id = :t AND ticket_kind = 'customer' AND status IN ('open','in_progress','waiting')`],
    ["CRM service SLA breached", `SELECT COUNT(*) AS n FROM ims_tickets WHERE tenant_id = :t AND ticket_kind = 'customer' AND status NOT IN ('resolved','closed') AND sla_due_at < NOW()`],
    ["CRM automation triggers", `SELECT COUNT(DISTINCT trigger_key) AS n FROM ims_crm_automation_rules WHERE tenant_id = :t`],
    ["CRM automation runs ok", `SELECT COUNT(*) AS n FROM ims_crm_automation_runs WHERE tenant_id = :t AND status = 'ok'`],
    ["CRM soft-duplicate GSTIN", `SELECT COUNT(*) AS n FROM (SELECT gstin FROM ims_parties WHERE tenant_id = :t AND kind IN ('customer','both') AND gstin IS NOT NULL AND gstin <> '' GROUP BY gstin HAVING COUNT(*) > 1) d`],
    ["CRM account hierarchy", `SELECT COUNT(*) AS n FROM ims_crm_accounts WHERE tenant_id = :t AND parent_party_id IS NOT NULL`],
    ["CRM settings enabled", `SELECT COUNT(*) AS n FROM ims_settings WHERE tenant_id = :t AND JSON_UNQUOTE(JSON_EXTRACT(module_configs_json, '$.crm.enabled')) = 'true'`],
    ["CRM accounts volume", `SELECT COUNT(*) AS n FROM ims_crm_accounts WHERE tenant_id = :t`],
    ["CRM contacts volume", `SELECT COUNT(*) AS n FROM ims_crm_contacts WHERE tenant_id = :t AND active = 1`],
    ["CRM opportunities volume", `SELECT COUNT(*) AS n FROM ims_crm_opportunities WHERE tenant_id = :t`],
    ["CRM service volume", `SELECT COUNT(*) AS n FROM ims_tickets WHERE tenant_id = :t AND ticket_kind = 'customer'`],
    ["CRM quotes volume", `SELECT COUNT(*) AS n FROM ims_quotations WHERE tenant_id = :t`],
    ["CRM open enquiries desk", `SELECT COUNT(*) AS n FROM ims_enquiries WHERE tenant_id = :t AND stage NOT IN ('quoted','won','lost','disqualified')`],
    ["CRM automation runs volume", `SELECT COUNT(*) AS n FROM ims_crm_automation_runs WHERE tenant_id = :t`],
  ];
  console.log("\n=== SCENARIOS ===");
  for (const [label, sql] of need) {
    const n = await count(sql, { t, today: TODAY });
    const min =
      label === "CRM account tiers A/B/C" || label === "CRM lifecycles"
        ? 3
        : label === "CRM decision roles"
          ? 4
          : label === "CRM automation triggers"
            ? 5
            : label === "CRM accounts volume"
              ? 40
              : label === "CRM contacts volume"
                ? 80
                : label === "CRM opportunities volume"
                  ? 80
                  : label === "CRM service volume"
                    ? 30
                    : label === "CRM quotes volume"
                      ? 40
                      : label === "CRM open enquiries desk"
                        ? 20
                        : label === "CRM automation runs volume"
                          ? 40
                          : 1;
    if (n < min) bad(`Missing: ${label} (got ${n}, want ≥${min})`);
    else pass(`${label}=${n}`);
  }

  // Orphans
  for (const [label, sql] of [
    ["payments→invoices", `SELECT COUNT(*) AS n FROM ims_payments p LEFT JOIN ims_invoices i ON i.id = p.doc_id WHERE p.tenant_id = :t AND p.doc_type = 'invoice' AND i.id IS NULL`],
    ["movements→items", `SELECT COUNT(*) AS n FROM ims_movements m LEFT JOIN ims_items i ON i.id = m.item_id WHERE m.tenant_id = :t AND i.id IS NULL`],
    ["bank→payments", `SELECT COUNT(*) AS n FROM ims_bank_txns b LEFT JOIN ims_payments p ON p.id = b.matched_id WHERE b.tenant_id = :t AND b.status = 'matched' AND b.matched_type = 'payment' AND p.id IS NULL`],
  ] as const) {
    const n = await count(sql, { t });
    if (n) bad(`Orphans ${label}: ${n}`);
    else pass(`No orphans: ${label}`);
  }

  const total = ok.length + warn.length + fail.length;
  const score = total ? Math.round((ok.length / total) * 100) : 0;
  console.log("\n========== IMS QUALITY SUMMARY ==========");
  console.log(`TODAY=${TODAY} tenant=${t}`);
  console.log(`PASS: ${ok.length}  WARN: ${warn.length}  FAIL: ${fail.length}  SCORE: ${score}/100`);
  if (warn.length) warn.forEach((w) => console.log(`  warn: ${w}`));
  if (fail.length) fail.forEach((f) => console.log(`  fail: ${f}`));
  await pool.end();
  process.exit(fail.length ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
