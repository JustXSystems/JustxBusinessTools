/**
 * Permanently delete a JBT user by email so they can register again.
 *
 *   npx tsx scripts/purge-user.ts --email santhosh.hs@justxsystems.com
 *   npx tsx scripts/purge-user.ts --email someone@example.com --yes
 *   npx tsx scripts/purge-user.ts --email someone@example.com --yes --force
 */
import "dotenv/config";
import { pool } from "../src/db.js";
import { PurgeUserError, purgeUserAccount } from "../src/lib/admin/purge-user.js";

function arg(flag: string): string | null {
  const i = process.argv.indexOf(flag);
  if (i < 0) return null;
  return process.argv[i + 1] ?? null;
}

async function main() {
  const email = (arg("--email") ?? process.argv[2] ?? "").trim().toLowerCase();
  const yes = process.argv.includes("--yes");
  const force = process.argv.includes("--force");
  if (!email || !email.includes("@")) {
    console.error("Usage: npx tsx scripts/purge-user.ts --email user@example.com [--yes] [--force]");
    process.exit(1);
  }

  const [rows] = await pool.query(`SELECT id, email, status FROM users WHERE email = :email LIMIT 1`, {
    email,
  });
  const user = Array.isArray(rows)
    ? (rows[0] as { id: number; email: string; status: string } | undefined)
    : undefined;
  if (!user) {
    console.log(`No user with email ${email}`);
    await pool.end();
    return;
  }

  const [memberships] = await pool.query(
    `SELECT m.organization_id AS orgId, o.name AS orgName, m.role,
            (SELECT COUNT(*) FROM org_members x WHERE x.organization_id = m.organization_id) AS members
     FROM org_members m
     JOIN organizations o ON o.id = m.organization_id
     WHERE m.user_id = :userId`,
    { userId: user.id },
  );
  console.log(`Found user id=${user.id} email=${user.email} status=${user.status}`);
  console.log("Memberships:", memberships);

  if (!yes) {
    console.log("Re-run with --yes to permanently delete this account (add --force to auto-promote a teammate when sole owner).");
    await pool.end();
    return;
  }

  try {
    const result = await purgeUserAccount({ userId: user.id, actorUserId: null, force });
    console.log("Purged:", result);
  } catch (err) {
    if (err instanceof PurgeUserError) {
      console.error(err.message);
      process.exitCode = 1;
    } else {
      throw err;
    }
  } finally {
    await pool.end();
  }
}

main().catch(async (err) => {
  console.error(err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
