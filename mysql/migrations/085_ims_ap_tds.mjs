/**
 * AP TDS foundation (#230): withhold amount on supplier payments + optional party rate/section.
 * `ims_parties` is a VIEW over `jbt_parties` (since 040) — alter registry, then recreate view.
 *
 * @param {import("mysql2/promise").PoolConnection} conn
 */
export default async function migrate(conn) {
  function q(sql, values = []) {
    return conn.query({ sql, values, namedPlaceholders: false });
  }

  async function hasColumn(table, column) {
    const [dbRows] = await q(`SELECT DATABASE() AS db`);
    const db = String(/** @type {{ db: string }[]} */ (dbRows)[0]?.db || "").trim();
    const [rows] = await q(
      `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [db, table, column],
    );
    return Number(/** @type {{ n: number }[]} */ (rows)[0]?.n) > 0;
  }

  async function isView(table) {
    const [dbRows] = await q(`SELECT DATABASE() AS db`);
    const db = String(/** @type {{ db: string }[]} */ (dbRows)[0]?.db || "").trim();
    const [rows] = await q(
      `SELECT COUNT(*) AS n FROM information_schema.VIEWS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [db, table],
    );
    return Number(/** @type {{ n: number }[]} */ (rows)[0]?.n) > 0;
  }

  if (!(await hasColumn("ims_payments", "tds_amount"))) {
    await q(`ALTER TABLE ims_payments ADD COLUMN tds_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00 AFTER amount`);
  }

  if (!(await hasColumn("jbt_parties", "tds_section"))) {
    await q(`ALTER TABLE jbt_parties ADD COLUMN tds_section VARCHAR(24) NULL AFTER payment_terms_days`);
  }
  if (!(await hasColumn("jbt_parties", "tds_rate_pct"))) {
    await q(`ALTER TABLE jbt_parties ADD COLUMN tds_rate_pct DECIMAL(7, 3) NULL AFTER tds_section`);
  }

  if (await isView("ims_parties")) {
    await q(`
      CREATE OR REPLACE VIEW ims_parties AS
      SELECT
        id, tenant_id, kind, name, contact_person, mobile, email, gstin, pan,
        address, city, state, state_code, payment_terms_days, tds_section, tds_rate_pct,
        credit_limit, opening_balance,
        account_manager_id, account_manager_name, tags, price_list_id, custom_fields_json,
        notes, active, created_by, created_at, updated_at
      FROM jbt_parties
    `);
  } else {
    if (!(await hasColumn("ims_parties", "tds_section"))) {
      await q(`ALTER TABLE ims_parties ADD COLUMN tds_section VARCHAR(24) NULL AFTER payment_terms_days`);
    }
    if (!(await hasColumn("ims_parties", "tds_rate_pct"))) {
      await q(`ALTER TABLE ims_parties ADD COLUMN tds_rate_pct DECIMAL(7, 3) NULL AFTER tds_section`);
    }
  }
}
