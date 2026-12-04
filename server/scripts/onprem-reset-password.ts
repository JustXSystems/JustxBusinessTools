/**
 * Operator recovery for On-Premise installs: prints a one-time password reset link when nobody can sign in and
 * email recovery is not configured. Run on the server that hosts the ERP:
 *
 *   docker compose exec api npm run onprem:reset-password -- --email owner@company.com
 *   docker compose exec api npm run onprem:reset-password            (lists the break-glass admin accounts)
 *
 * Needs shell access to the server, which is the proof of ownership. The link works once and expires in 30 minutes.
 */
import "dotenv/config";
import type { RowDataPacket } from "mysql2/promise";
import { pool } from "../src/db.js";
import {
  issueResetToken,
  resetPathFor,
  resolvePublicBaseUrl,
  RESET_SELF_TTL_MS,
} from "../src/onprem/password-reset.js";
import { writeOnPremAudit } from "../src/onprem/services.js";

function argValue(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1] ?? "").trim() : "";
}

async function main() {
  const email = argValue("email").toLowerCase();

  if (!email) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT email, role, is_local_admin FROM onprem_users
       WHERE active = 1 AND auth_source = 'local' AND (is_local_admin = 1 OR role = 'owner')
       ORDER BY is_local_admin DESC, id ASC`,
    );
    const list = Array.isArray(rows) ? rows : [];
    if (list.length === 0) {
      console.log("No active local owner / break-glass accounts found.");
    } else {
      console.log("Accounts you can recover:\n");
      for (const r of list) console.log(`  ${r.email}   (${Number(r.is_local_admin) === 1 ? "break-glass admin" : r.role})`);
      console.log('\nRe-run with:  --email <one of the addresses above>');
    }
    return;
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, email, active, auth_source FROM onprem_users WHERE email = :email LIMIT 1`,
    { email },
  );
  const user = Array.isArray(rows) ? rows[0] : null;
  if (!user) throw new Error(`No user with email ${email}.`);
  if (Number(user.active) !== 1) throw new Error("That user is disabled. Enable the user first.");
  if (String(user.auth_source || "local") !== "local") {
    throw new Error("That account signs in through SSO. Its password is managed by your identity provider.");
  }

  const { token, expiresAt } = await issueResetToken(pool, {
    userId: Number(user.id),
    channel: "cli",
    ttlMs: RESET_SELF_TTL_MS,
  });
  await writeOnPremAudit(pool, {
    tenantId: 0,
    userId: Number(user.id),
    actorEmail: "operator-cli",
    action: "onprem.password_reset.issued_by_cli",
    entityType: "onprem_users",
    entityId: String(user.id),
  });

  const base = resolvePublicBaseUrl() ?? "http://localhost:3000";
  console.log(`\nPassword reset link for ${email}`);
  console.log(`Valid until ${expiresAt.toLocaleString()} (single use, signs the user out everywhere):\n`);
  console.log(`  ${base}${resetPathFor(token)}\n`);
  if (!resolvePublicBaseUrl()) console.log("Tip: set ONPREM_PUBLIC_URL so this link uses your real address.\n");
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(`\n${err instanceof Error ? err.message : err}`);
    await pool.end().catch(() => undefined);
    process.exit(1);
  });
