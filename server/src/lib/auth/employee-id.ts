import type { Pool, PoolConnection } from "mysql2/promise";
import { loginLookupParams, requireEmployeeId, requireWorkEmail } from "@jbt/shared";
import { pool } from "../../db.js";

type Queryable = Pool | PoolConnection;

export async function findUserIdByEmployeeId(
  employeeId: string,
  db: Queryable = pool,
): Promise<number | null> {
  const [rows] = await db.query(`SELECT id FROM users WHERE employee_id = :employeeId LIMIT 1`, {
    employeeId,
  });
  const row = Array.isArray(rows) ? (rows[0] as { id: number } | undefined) : undefined;
  return row ? Number(row.id) : null;
}

export async function employeeIdTaken(
  employeeId: string,
  exceptUserId?: number,
  db: Queryable = pool,
): Promise<boolean> {
  const existing = await findUserIdByEmployeeId(employeeId, db);
  if (existing == null) return false;
  return exceptUserId == null || existing !== exceptUserId;
}

export function parseRequiredEmployeeId(raw: unknown): { ok: true; employeeId: string } | { ok: false; error: string } {
  return requireEmployeeId(raw);
}

export function parseRequiredWorkEmail(raw: unknown): { ok: true; email: string } | { ok: false; error: string } {
  return requireWorkEmail(raw);
}

export async function assignEmployeeIdIfMissing(
  userId: number,
  employeeId: string,
  db: Queryable = pool,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (await employeeIdTaken(employeeId, userId, db)) {
    return { ok: false, error: "Employee ID already registered" };
  }
  await db.query(
    `UPDATE users SET employee_id = :employeeId WHERE id = :userId AND (employee_id IS NULL OR employee_id = '')`,
    { employeeId, userId },
  );
  return { ok: true };
}

export function loginIdentifierParams(raw: unknown): { email: string; employeeId: string } {
  return loginLookupParams(raw);
}

/** SaaS login: match work email or Employee ID. */
export const SAAS_LOGIN_LOOKUP_SQL = `SELECT u.id, u.email, u.employee_id, u.password_hash, u.status, m.organization_id, m.role
     FROM users u
     INNER JOIN org_members m ON m.user_id = u.id
     WHERE (u.email = :email AND :email <> '')
        OR (u.employee_id = :employeeId AND :employeeId <> '')
     ORDER BY m.id LIMIT 1`;
