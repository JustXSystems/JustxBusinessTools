/**
 * Party / client codes must be unique per business on the shared Party Registry.
 * Empty codes become NULL so many parties can omit a code. Existing duplicates keep
 * the oldest row and later rows get a numeric suffix so the unique key can be added.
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

  const normalize = (raw) =>
    String(raw ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "")
      .slice(0, 24);

  if (!(await hasColumn("jbt_parties", "code"))) {
    await q(`ALTER TABLE jbt_parties ADD COLUMN code VARCHAR(24) NULL AFTER name`);
  }

  await q(`UPDATE jbt_parties SET code = NULL WHERE code IS NOT NULL AND TRIM(code) = ''`);

  const [rawRows] = await q(`SELECT id, tenant_id, code, created_at FROM jbt_parties WHERE code IS NOT NULL`);
  /** @type {Map<string, Array<{ id: string; tenant_id: number; code: string; created_at: string }>>} */
  const byTenantCode = new Map();
  for (const row of /** @type {Array<{ id: string; tenant_id: number; code: string; created_at: string }>} */ (rawRows)) {
    const code = normalize(row.code);
    if (!code) {
      await q(`UPDATE jbt_parties SET code = NULL WHERE tenant_id = ? AND id = ?`, [row.tenant_id, row.id]);
      continue;
    }
    if (code !== row.code) {
      await q(`UPDATE jbt_parties SET code = ? WHERE tenant_id = ? AND id = ?`, [code, row.tenant_id, row.id]);
    }
    const key = `${row.tenant_id}:${code}`;
    const list = byTenantCode.get(key) ?? [];
    list.push({ ...row, code });
    byTenantCode.set(key, list);
  }

  /** @type {Set<string>} */
  const taken = new Set(byTenantCode.keys());

  const nextFree = (tenantId, base) => {
    for (let n = 2; n < 10000; n += 1) {
      const suffix = `-${n}`;
      const candidate = `${base.slice(0, Math.max(1, 24 - suffix.length))}${suffix}`;
      const key = `${tenantId}:${candidate}`;
      if (!taken.has(key)) {
        taken.add(key);
        return candidate;
      }
    }
    throw new Error(`Could not allocate a unique party code for ${base}`);
  };

  for (const [key, list] of byTenantCode) {
    if (list.length < 2) continue;
    list.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
    const [, ...dupes] = list;
    for (const dupe of dupes) {
      const renamed = nextFree(dupe.tenant_id, dupe.code);
      await q(`UPDATE jbt_parties SET code = ? WHERE tenant_id = ? AND id = ?`, [renamed, dupe.tenant_id, dupe.id]);
    }
  }

  if (await hasIndex("jbt_parties", "idx_jbt_parties_tenant_code")) {
    await q(`ALTER TABLE jbt_parties DROP INDEX idx_jbt_parties_tenant_code`);
  }
  if (!(await hasIndex("jbt_parties", "uq_jbt_parties_tenant_code"))) {
    await q(`ALTER TABLE jbt_parties ADD UNIQUE KEY uq_jbt_parties_tenant_code (tenant_id, code)`);
  }
}
