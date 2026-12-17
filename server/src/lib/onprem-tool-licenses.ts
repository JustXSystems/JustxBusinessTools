/**
 * On-Premise a-la-carte tool licences — distinct from SaaS profile/org tool licences.
 * These are what the appliance lease embeds as `licensedToolIds` for Launchpad + API gates.
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { INNODB_UTF8MB4_UNICODE, ensureTablesUtf8mb4UnicodeCi } from "./mysql-charset.js";

let schemaReady: Promise<void> | null = null;

export async function ensureOnPremToolLicenseSchema(db: Pool): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS onprem_tool_licenses (
          organization_id INT UNSIGNED NOT NULL,
          tool_id VARCHAR(64) NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'active',
          source_onprem_license_id BIGINT UNSIGNED NULL,
          current_period_end TIMESTAMP NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (organization_id, tool_id),
          KEY idx_optl_org_status (organization_id, status)
        ) ${INNODB_UTF8MB4_UNICODE}
      `);
      await ensureTablesUtf8mb4UnicodeCi(["onprem_tool_licenses"]);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

export async function listActiveOnPremToolIds(db: Pool, organizationId: number): Promise<string[]> {
  await ensureOnPremToolLicenseSchema(db);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT tool_id FROM onprem_tool_licenses
     WHERE organization_id = :orgId
       AND status = 'active'
       AND (current_period_end IS NULL OR current_period_end > UTC_TIMESTAMP())
     ORDER BY tool_id`,
    { orgId: organizationId },
  );
  return (Array.isArray(rows) ? rows : []).map((r) => String(r.tool_id));
}

export async function upsertOnPremToolLicense(
  db: Pool,
  input: {
    organizationId: number;
    toolId: string;
    status?: string;
    periodEnd?: string | Date | null;
    sourceOnPremLicenseId?: number | null;
  },
): Promise<void> {
  await ensureOnPremToolLicenseSchema(db);
  const toolId = String(input.toolId || "").trim();
  if (!toolId) return;
  await db.query(
    `INSERT INTO onprem_tool_licenses
       (organization_id, tool_id, status, source_onprem_license_id, current_period_end)
     VALUES (:orgId, :toolId, :status, :sourceId, :periodEnd)
     ON DUPLICATE KEY UPDATE
       status = VALUES(status),
       source_onprem_license_id = COALESCE(VALUES(source_onprem_license_id), source_onprem_license_id),
       current_period_end = VALUES(current_period_end),
       updated_at = CURRENT_TIMESTAMP`,
    {
      orgId: input.organizationId,
      toolId,
      status: input.status || "active",
      sourceId: input.sourceOnPremLicenseId ?? null,
      periodEnd: input.periodEnd ?? null,
    },
  );
}

export async function revokeOnPremToolLicense(db: Pool, organizationId: number, toolId: string): Promise<void> {
  await ensureOnPremToolLicenseSchema(db);
  await db.query(
    `UPDATE onprem_tool_licenses SET status = 'revoked', updated_at = CURRENT_TIMESTAMP
     WHERE organization_id = :orgId AND tool_id = :toolId`,
    { orgId: organizationId, toolId },
  );
}
