/**
 * Client / party code on the shared Party Registry.
 * `ims_parties` is a VIEW over `jbt_parties` (since 040) — alter registry, then recreate view.
 * Backfill empty codes from saved IMS and Quotation V1 documents.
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

  async function hasTable(table) {
    const [dbRows] = await q(`SELECT DATABASE() AS db`);
    const db = String(/** @type {{ db: string }[]} */ (dbRows)[0]?.db || "").trim();
    const [rows] = await q(
      `SELECT COUNT(*) AS n FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [db, table],
    );
    return Number(/** @type {{ n: number }[]} */ (rows)[0]?.n) > 0;
  }

  async function hasIndex(table, index) {
    const [dbRows] = await q(`SELECT DATABASE() AS db`);
    const db = String(/** @type {{ db: string }[]} */ (dbRows)[0]?.db || "").trim();
    const [rows] = await q(
      `SELECT COUNT(*) AS n FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      [db, table, index],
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

  const normalize = (raw) =>
    String(raw ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "")
      .slice(0, 24);

  if (!(await hasColumn("jbt_parties", "code"))) {
    await q(`ALTER TABLE jbt_parties ADD COLUMN code VARCHAR(24) NULL AFTER name`);
  }
  if (!(await hasIndex("jbt_parties", "idx_jbt_parties_tenant_code"))) {
    await q(`ALTER TABLE jbt_parties ADD INDEX idx_jbt_parties_tenant_code (tenant_id, code)`);
  }

  if (await isView("ims_parties")) {
    const wanted = [
      "id",
      "tenant_id",
      "kind",
      "name",
      "code",
      "contact_person",
      "mobile",
      "email",
      "gstin",
      "pan",
      "address",
      "city",
      "state",
      "state_code",
      "payment_terms_days",
      "tds_section",
      "tds_rate_pct",
      "credit_limit",
      "opening_balance",
      "account_manager_id",
      "account_manager_name",
      "tags",
      "price_list_id",
      "custom_fields_json",
      "notes",
      "active",
      "created_by",
      "created_at",
      "updated_at",
    ];
    const present = [];
    for (const col of wanted) {
      if (await hasColumn("jbt_parties", col)) present.push(col);
    }
    await q(`CREATE OR REPLACE VIEW ims_parties AS SELECT ${present.join(", ")} FROM jbt_parties`);
  } else if ((await hasTable("ims_parties")) && !(await hasColumn("ims_parties", "code"))) {
    await q(`ALTER TABLE ims_parties ADD COLUMN code VARCHAR(24) NULL AFTER name`);
  }

  /** @type {Map<string, string>} */
  const latest = new Map();
  const remember = (tenantId, partyId, raw) => {
    const code = normalize(raw);
    if (!tenantId || !partyId || !code) return;
    latest.set(`${tenantId}:${partyId}`, code);
  };

  if (await hasTable("ims_quotations")) {
    const [rows] = await q(
      `SELECT tenant_id, party_id, display_json
       FROM ims_quotations
       WHERE party_id IS NOT NULL AND party_id <> ''
       ORDER BY updated_at ASC`,
    );
    for (const row of /** @type {Array<{ tenant_id: number; party_id: string; display_json: unknown }>} */ (rows)) {
      let display = row.display_json;
      if (typeof display === "string") {
        try {
          display = JSON.parse(display);
        } catch {
          display = null;
        }
      }
      const code = display && typeof display === "object" ? /** @type {{ customerCode?: unknown }} */ (display).customerCode : null;
      remember(row.tenant_id, row.party_id, code);
    }
  }

  if (await hasTable("document_records")) {
    const [rows] = await q(
      `SELECT business_profile_id, data
       FROM document_records
       WHERE tool_id = 'quotationv1'
       ORDER BY updated_at ASC`,
    );
    for (const row of /** @type {Array<{ business_profile_id: number; data: unknown }>} */ (rows)) {
      let data = row.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          data = null;
        }
      }
      if (!data || typeof data !== "object") continue;
      const rec = /** @type {{ partyId?: unknown; customer?: { code?: unknown } }} */ (data);
      const partyId = String(rec.partyId ?? "").trim();
      remember(row.business_profile_id, partyId, rec.customer?.code);
    }
  }

  for (const [key, code] of latest) {
    const [tenantId, partyId] = key.split(":");
    await q(
      `UPDATE jbt_parties
       SET code = ?
       WHERE tenant_id = ? AND id = ? AND (code IS NULL OR code = '')`,
      [code, Number(tenantId), partyId],
    );
  }
}
