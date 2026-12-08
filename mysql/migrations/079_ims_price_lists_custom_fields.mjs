/**
 * Sales price lists + custom fields foundation (#180).
 *
 * `ims_parties` has been an updatable VIEW over `jbt_parties` since 040 — never ALTER the view.
 * Columns go on `jbt_parties`; the view is recreated to expose them.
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

  await q(`
    CREATE TABLE IF NOT EXISTS ims_price_lists (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      code VARCHAR(40) NULL,
      name VARCHAR(200) NOT NULL,
      currency VARCHAR(8) NOT NULL DEFAULT 'INR',
      active TINYINT(1) NOT NULL DEFAULT 1,
      notes VARCHAR(1000) NULL,
      created_by INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_price_lists_tenant (tenant_id, active, name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_price_list_lines (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      price_list_id CHAR(36) NOT NULL,
      item_id CHAR(36) NOT NULL,
      sku VARCHAR(64) NULL,
      rate DECIMAL(14, 4) NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_ims_pll_item (tenant_id, price_list_id, item_id),
      KEY idx_ims_pll_list (tenant_id, price_list_id, active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Party columns live on the registry base table.
  if (!(await hasColumn("jbt_parties", "price_list_id"))) {
    await q(`ALTER TABLE jbt_parties ADD COLUMN price_list_id CHAR(36) NULL AFTER tags`);
  }
  if (!(await hasColumn("jbt_parties", "custom_fields_json"))) {
    await q(`ALTER TABLE jbt_parties ADD COLUMN custom_fields_json JSON NULL AFTER price_list_id`);
  }

  // Recreate ims_parties view so IMS SELECT * / inserts see the new columns.
  if (await isView("ims_parties")) {
    await q(`
      CREATE OR REPLACE VIEW ims_parties AS
      SELECT
        id, tenant_id, kind, name, contact_person, mobile, email, gstin, pan,
        address, city, state, state_code, payment_terms_days, credit_limit, opening_balance,
        account_manager_id, account_manager_name, tags, price_list_id, custom_fields_json,
        notes, active, created_by, created_at, updated_at
      FROM jbt_parties
    `);
  } else if (!(await hasColumn("ims_parties", "price_list_id"))) {
    // Fresh / pre-040 environments still on a physical ims_parties table.
    await q(`ALTER TABLE ims_parties ADD COLUMN price_list_id CHAR(36) NULL AFTER tags`);
    if (!(await hasColumn("ims_parties", "custom_fields_json"))) {
      await q(`ALTER TABLE ims_parties ADD COLUMN custom_fields_json JSON NULL AFTER price_list_id`);
    }
  }

  await q(`
    CREATE TABLE IF NOT EXISTS ims_custom_field_defs (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      entity VARCHAR(24) NOT NULL,
      field_key VARCHAR(64) NOT NULL,
      label VARCHAR(120) NOT NULL,
      field_type VARCHAR(16) NOT NULL DEFAULT 'text',
      required TINYINT(1) NOT NULL DEFAULT 0,
      show_on_doc TINYINT(1) NOT NULL DEFAULT 0,
      sort_no INT NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_ims_cfd (tenant_id, entity, field_key),
      KEY idx_ims_cfd_entity (tenant_id, entity, active, sort_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  if (!(await hasColumn("ims_invoices", "custom_fields_json"))) {
    await q(`ALTER TABLE ims_invoices ADD COLUMN custom_fields_json JSON NULL AFTER notes`);
  }
  if (!(await hasColumn("ims_quotations", "custom_fields_json"))) {
    await q(
      `ALTER TABLE ims_quotations ADD COLUMN custom_fields_json JSON NULL AFTER billing_milestones_json`,
    );
  }
}
