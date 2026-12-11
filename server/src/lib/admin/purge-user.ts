import type { PoolConnection } from "mysql2/promise";
import { pool } from "../../db.js";

export type PurgeUserResult = {
  userId: number;
  email: string;
  removedMemberships: number;
  deletedOrgs: number[];
};

export class PurgeUserError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "PurgeUserError";
    this.status = status;
  }
}

type Membership = {
  organization_id: number;
  role: string;
  member_count: number;
  owner_count: number;
};

/**
 * Permanently delete a JBT user so the email can register again.
 * Blocks if they are the sole owner of an org that still has other members,
 * unless `force` is set (promotes the oldest remaining member to owner).
 */
export async function purgeUserAccount(opts: {
  userId: number;
  actorUserId: number | null;
  /** Promote another member when this user is the sole owner of a shared org. */
  force?: boolean;
}): Promise<PurgeUserResult> {
  const userId = opts.userId;
  const force = Boolean(opts.force);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new PurgeUserError("Invalid user", 400);
  }
  if (opts.actorUserId != null && userId === opts.actorUserId) {
    throw new PurgeUserError("You cannot delete your own account from here", 400);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [userRows] = await conn.query(`SELECT id, email FROM users WHERE id = :userId LIMIT 1`, {
      userId,
    });
    const user = Array.isArray(userRows)
      ? (userRows[0] as { id: number; email: string } | undefined)
      : undefined;
    if (!user) throw new PurgeUserError("User not found", 404);

    const [membershipRows] = await conn.query(
      `SELECT m.organization_id, m.role,
              (SELECT COUNT(*) FROM org_members x WHERE x.organization_id = m.organization_id) AS member_count,
              (SELECT COUNT(*) FROM org_members x WHERE x.organization_id = m.organization_id AND x.role = 'owner') AS owner_count
       FROM org_members m
       WHERE m.user_id = :userId`,
      { userId },
    );
    const memberships = (Array.isArray(membershipRows) ? membershipRows : []) as Membership[];

    for (const m of memberships) {
      const orgId = Number(m.organization_id);
      const isOwner = String(m.role) === "owner";
      const memberCount = Number(m.member_count);
      const ownerCount = Number(m.owner_count);
      if (isOwner && ownerCount <= 1 && memberCount > 1) {
        if (!force) {
          throw new PurgeUserError(
            `Cannot delete: sole owner of an organization that still has other members (org #${orgId}). Promote another owner first, or use force.`,
            400,
          );
        }
        const [nextRows] = await conn.query(
          `SELECT user_id FROM org_members
           WHERE organization_id = :orgId AND user_id <> :userId
           ORDER BY created_at ASC, id ASC LIMIT 1`,
          { orgId, userId },
        );
        const next = Array.isArray(nextRows)
          ? (nextRows[0] as { user_id: number } | undefined)
          : undefined;
        if (!next) {
          throw new PurgeUserError(`Cannot force-delete: no teammate to promote in org #${orgId}`, 400);
        }
        await conn.query(
          `UPDATE org_members SET role = 'owner' WHERE organization_id = :orgId AND user_id = :nextId`,
          { orgId, nextId: Number(next.user_id) },
        );
        await conn.query(`UPDATE organizations SET owner_user_id = :nextId WHERE id = :orgId`, {
          orgId,
          nextId: Number(next.user_id),
        });
      }
    }

    await conn.query(`DELETE FROM sessions WHERE user_id = :userId`, { userId });

    const deletedOrgs: number[] = [];
    for (const m of memberships) {
      const orgId = Number(m.organization_id);
      const memberCount = Number(m.member_count);
      await conn.query(`DELETE FROM org_members WHERE organization_id = :orgId AND user_id = :userId`, {
        orgId,
        userId,
      });
      if (memberCount <= 1) {
        await deleteEmptyOrganization(conn, orgId);
        deletedOrgs.push(orgId);
      } else {
        await conn.query(
          `UPDATE organizations SET owner_user_id = NULL WHERE id = :orgId AND owner_user_id = :userId`,
          { orgId, userId },
        );
      }
    }

    await conn.query(`UPDATE organizations SET owner_user_id = NULL WHERE owner_user_id = :userId`, {
      userId,
    });
    await conn.query(`DELETE FROM users WHERE id = :userId`, { userId });

    await conn.commit();
    return {
      userId,
      email: String(user.email),
      removedMemberships: memberships.length,
      deletedOrgs,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function deleteEmptyOrganization(conn: PoolConnection, orgId: number): Promise<void> {
  const [profiles] = await conn.query(`SELECT id FROM business_profiles WHERE organization_id = :orgId`, {
    orgId,
  });
  for (const p of Array.isArray(profiles) ? profiles : []) {
    const profileId = Number((p as { id: number }).id);
    await conn.query(`DELETE FROM sessions WHERE business_profile_id = :profileId`, { profileId });
    await conn.query(`DELETE FROM branch_access WHERE business_profile_id = :profileId`, { profileId });
    try {
      await conn.query(`DELETE FROM subscriptions WHERE business_profile_id = :profileId`, { profileId });
    } catch {
      /* table may not exist in every env */
    }
    await conn.query(`DELETE FROM business_profiles WHERE id = :profileId`, { profileId });
  }
  for (const sql of [
    `DELETE FROM org_subscriptions WHERE organization_id = :orgId`,
    `DELETE FROM org_feature_switches WHERE organization_id = :orgId`,
    `DELETE FROM tool_catalog WHERE organization_id = :orgId`,
  ]) {
    try {
      await conn.query(sql, { orgId });
    } catch {
      /* optional tables */
    }
  }
  await conn.query(`DELETE FROM org_members WHERE organization_id = :orgId`, { orgId });
  await conn.query(`DELETE FROM organizations WHERE id = :orgId`, { orgId });
}

/** If the user has no remaining org memberships, delete the users row so the email can re-register. */
export async function deleteUserIfOrphaned(userId: number): Promise<boolean> {
  const [rows] = await pool.query(`SELECT COUNT(*) AS n FROM org_members WHERE user_id = :userId`, {
    userId,
  });
  const n = Number((Array.isArray(rows) ? (rows[0] as { n: number }) : { n: 0 }).n ?? 0);
  if (n > 0) return false;
  await pool.query(`UPDATE organizations SET owner_user_id = NULL WHERE owner_user_id = :userId`, {
    userId,
  });
  await pool.query(`DELETE FROM sessions WHERE user_id = :userId`, { userId });
  await pool.query(`DELETE FROM users WHERE id = :userId`, { userId });
  return true;
}
