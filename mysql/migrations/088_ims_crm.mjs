/**
 * IMS CRM Suite — accounts enrichment, contacts, opportunities, service ticket CRM fields,
 * automation rules. Enquiry `won` is a VARCHAR stage vocabulary extension.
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

  async function hasIndex(table, indexName) {
    const [dbRows] = await q(`SELECT DATABASE() AS db`);
    const db = String(/** @type {{ db: string }[]} */ (dbRows)[0]?.db || "").trim();
    const [rows] = await q(
      `SELECT COUNT(*) AS n FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      [db, table, indexName],
    );
    return Number(/** @type {{ n: number }[]} */ (rows)[0]?.n) > 0;
  }

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_accounts (
      party_id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      industry VARCHAR(80) NULL,
      website VARCHAR(240) NULL,
      account_tier VARCHAR(8) NOT NULL DEFAULT 'B',
      parent_party_id CHAR(36) NULL,
      lifecycle_stage VARCHAR(24) NOT NULL DEFAULT 'prospect',
      annual_revenue DECIMAL(14, 2) NULL,
      employee_band VARCHAR(40) NULL,
      notes TEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (party_id),
      KEY idx_ims_crm_accounts_tenant (tenant_id, lifecycle_stage, account_tier),
      KEY idx_ims_crm_accounts_parent (tenant_id, parent_party_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_contacts (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      party_id CHAR(36) NOT NULL,
      full_name VARCHAR(160) NOT NULL,
      title VARCHAR(120) NULL,
      decision_role VARCHAR(24) NOT NULL DEFAULT 'user',
      phone VARCHAR(40) NULL,
      phone_norm VARCHAR(20) NULL,
      email VARCHAR(180) NULL,
      whatsapp_opt_in TINYINT(1) NOT NULL DEFAULT 1,
      is_primary TINYINT(1) NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      notes TEXT NULL,
      created_by_user_id INT UNSIGNED NULL,
      created_by_name VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_contacts_party (tenant_id, party_id, active),
      KEY idx_ims_crm_contacts_phone (tenant_id, phone_norm),
      KEY idx_ims_crm_contacts_email (tenant_id, email)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_opportunities (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      opp_no VARCHAR(64) NOT NULL,
      name VARCHAR(240) NOT NULL,
      stage VARCHAR(32) NOT NULL DEFAULT 'qualify',
      party_id CHAR(36) NULL,
      primary_contact_id CHAR(36) NULL,
      enquiry_id VARCHAR(64) NULL,
      enquiry_no VARCHAR(64) NULL,
      amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
      probability TINYINT UNSIGNED NOT NULL DEFAULT 20,
      expected_close_date DATE NULL,
      currency VARCHAR(8) NOT NULL DEFAULT 'INR',
      owner_user_id INT UNSIGNED NULL,
      owner_name VARCHAR(120) NULL,
      primary_quotation_id VARCHAR(64) NULL,
      primary_quote_no VARCHAR(64) NULL,
      sales_order_id CHAR(36) NULL,
      invoice_id CHAR(36) NULL,
      next_follow_up_at DATETIME NULL,
      next_action VARCHAR(240) NULL,
      lost_reason VARCHAR(160) NULL,
      lost_notes VARCHAR(500) NULL,
      won_at TIMESTAMP NULL,
      closed_at TIMESTAMP NULL,
      tags_json JSON NULL,
      created_by_user_id INT UNSIGNED NULL,
      created_by_name VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_ims_crm_opp_no (tenant_id, opp_no),
      KEY idx_ims_crm_opp_stage (tenant_id, stage, updated_at),
      KEY idx_ims_crm_opp_party (tenant_id, party_id),
      KEY idx_ims_crm_opp_enquiry (tenant_id, enquiry_id),
      KEY idx_ims_crm_opp_owner (tenant_id, owner_user_id, stage),
      KEY idx_ims_crm_opp_followup (tenant_id, next_follow_up_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_opportunity_activities (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      opportunity_id CHAR(36) NOT NULL,
      kind VARCHAR(24) NOT NULL DEFAULT 'note',
      direction VARCHAR(16) NOT NULL DEFAULT 'outbound',
      summary VARCHAR(300) NOT NULL,
      details TEXT NULL,
      meta_json JSON NULL,
      actor_user_id INT UNSIGNED NULL,
      actor_name VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_opp_act (tenant_id, opportunity_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_automation_rules (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      name VARCHAR(160) NOT NULL,
      trigger_key VARCHAR(64) NOT NULL,
      conditions_json JSON NULL,
      actions_json JSON NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      priority SMALLINT NOT NULL DEFAULT 100,
      created_by_user_id INT UNSIGNED NULL,
      created_by_name VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_auto_rules (tenant_id, active, trigger_key, priority)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_automation_runs (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      rule_id CHAR(36) NOT NULL,
      rule_name VARCHAR(160) NOT NULL,
      trigger_key VARCHAR(64) NOT NULL,
      entity_type VARCHAR(32) NOT NULL,
      entity_id VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'ok',
      detail VARCHAR(500) NULL,
      actions_json JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_auto_runs (tenant_id, created_at),
      KEY idx_ims_crm_auto_runs_rule (tenant_id, rule_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const ticketCols = [
    ["party_id", "CHAR(36) NULL AFTER description"],
    ["contact_id", "CHAR(36) NULL AFTER party_id"],
    ["channel", "VARCHAR(24) NOT NULL DEFAULT 'portal' AFTER contact_id"],
    ["ticket_kind", "VARCHAR(16) NOT NULL DEFAULT 'internal' AFTER channel"],
    ["sla_due_at", "TIMESTAMP NULL AFTER ticket_kind"],
  ];
  for (const [col, def] of ticketCols) {
    if (!(await hasColumn("ims_tickets", col))) {
      await q(`ALTER TABLE ims_tickets ADD COLUMN ${col} ${def}`);
    }
  }
  if (!(await hasIndex("ims_tickets", "idx_ims_tickets_party"))) {
    await q(`ALTER TABLE ims_tickets ADD INDEX idx_ims_tickets_party (tenant_id, party_id, status)`);
  }
  if (!(await hasIndex("ims_tickets", "idx_ims_tickets_kind_sla"))) {
    await q(`ALTER TABLE ims_tickets ADD INDEX idx_ims_tickets_kind_sla (tenant_id, ticket_kind, sla_due_at)`);
  }

  if (!(await hasColumn("ims_enquiries", "opportunity_id"))) {
    await q(`ALTER TABLE ims_enquiries ADD COLUMN opportunity_id CHAR(36) NULL AFTER primary_quote_no`);
  }
  if (!(await hasColumn("ims_enquiries", "opportunity_no"))) {
    await q(`ALTER TABLE ims_enquiries ADD COLUMN opportunity_no VARCHAR(64) NULL AFTER opportunity_id`);
  }
  if (!(await hasIndex("ims_enquiries", "idx_ims_enquiries_opp"))) {
    await q(`ALTER TABLE ims_enquiries ADD INDEX idx_ims_enquiries_opp (tenant_id, opportunity_id)`);
  }
}
