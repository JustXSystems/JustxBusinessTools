/**
 * IMS CRM Competitive Wave (W14–W18) — merge audit, cadences, contracts/AMC,
 * custom field defs, playbooks, owner quotas, portal tokens, custom_fields_json.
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

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_merge_audit (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      keep_party_id CHAR(36) NOT NULL,
      merge_party_id CHAR(36) NOT NULL,
      rehomed_json JSON NULL,
      note VARCHAR(500) NULL,
      actor_user_id INT UNSIGNED NULL,
      actor_name VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_merge_tenant (tenant_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_cadences (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      name VARCHAR(160) NOT NULL,
      target_kind VARCHAR(24) NOT NULL DEFAULT 'opportunity',
      active TINYINT(1) NOT NULL DEFAULT 1,
      steps_json JSON NOT NULL,
      created_by_user_id INT UNSIGNED NULL,
      created_by_name VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_cadences_tenant (tenant_id, active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_cadence_enrollments (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      cadence_id CHAR(36) NOT NULL,
      target_kind VARCHAR(24) NOT NULL,
      target_id VARCHAR(64) NOT NULL,
      party_id CHAR(36) NULL,
      step_index INT NOT NULL DEFAULT 0,
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      next_due_at DATETIME NULL,
      last_sent_at DATETIME NULL,
      owner_user_id INT UNSIGNED NULL,
      meta_json JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_enroll_due (tenant_id, status, next_due_at),
      KEY idx_ims_crm_enroll_target (tenant_id, target_kind, target_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_contracts (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      party_id CHAR(36) NOT NULL,
      kind VARCHAR(24) NOT NULL DEFAULT 'amc',
      title VARCHAR(200) NOT NULL,
      serial_no VARCHAR(120) NULL,
      product_name VARCHAR(200) NULL,
      starts_on DATE NULL,
      ends_on DATE NULL,
      amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      notes TEXT NULL,
      created_by_user_id INT UNSIGNED NULL,
      created_by_name VARCHAR(120) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_contracts_party (tenant_id, party_id, status),
      KEY idx_ims_crm_contracts_ends (tenant_id, ends_on, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_playbooks (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      name VARCHAR(160) NOT NULL,
      stage VARCHAR(32) NOT NULL,
      checklist_json JSON NOT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ims_crm_playbooks_stage (tenant_id, stage, active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_owner_quotas (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      owner_user_id INT UNSIGNED NOT NULL,
      owner_name VARCHAR(120) NULL,
      period_ym CHAR(7) NOT NULL,
      target_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
      target_deals INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_ims_crm_quota (tenant_id, owner_user_id, period_ym),
      KEY idx_ims_crm_quota_period (tenant_id, period_ym)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await q(`
    CREATE TABLE IF NOT EXISTS ims_crm_portal_tokens (
      id CHAR(36) NOT NULL,
      tenant_id INT UNSIGNED NOT NULL,
      party_id CHAR(36) NOT NULL,
      token_hash CHAR(64) NOT NULL,
      purpose VARCHAR(40) NOT NULL DEFAULT 'status',
      expires_at DATETIME NULL,
      revoked TINYINT(1) NOT NULL DEFAULT 0,
      created_by_user_id INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_ims_crm_portal_token (token_hash),
      KEY idx_ims_crm_portal_party (tenant_id, party_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  if (!(await hasColumn("ims_crm_accounts", "custom_fields_json"))) {
    await q(`ALTER TABLE ims_crm_accounts ADD COLUMN custom_fields_json JSON NULL`);
  }
  if (!(await hasColumn("ims_crm_contacts", "custom_fields_json"))) {
    await q(`ALTER TABLE ims_crm_contacts ADD COLUMN custom_fields_json JSON NULL`);
  }
  if (!(await hasColumn("ims_crm_opportunities", "custom_fields_json"))) {
    await q(`ALTER TABLE ims_crm_opportunities ADD COLUMN custom_fields_json JSON NULL`);
  }
  if (!(await hasColumn("ims_crm_opportunities", "health_score"))) {
    await q(`ALTER TABLE ims_crm_opportunities ADD COLUMN health_score TINYINT UNSIGNED NULL`);
  }
  if (!(await hasColumn("ims_crm_opportunities", "playbook_progress_json"))) {
    await q(`ALTER TABLE ims_crm_opportunities ADD COLUMN playbook_progress_json JSON NULL`);
  }
  if (!(await hasColumn("ims_tickets", "field_task_id"))) {
    await q(`ALTER TABLE ims_tickets ADD COLUMN field_task_id CHAR(36) NULL`);
  }
}
