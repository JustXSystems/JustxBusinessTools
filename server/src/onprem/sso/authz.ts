import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  normalizeAllowedProducts,
  normalizeOnPremRole,
  type OnPremAllowedProduct,
  type OnPremRole,
} from "../auth.js";
import type { OnPremLicenseClient } from "../license-client.js";
import { writeOnPremAudit } from "../services.js";
import type { SsoAuthenticatedProfile, SsoProviderRecord } from "./types.js";

const ROLE_WEIGHT: Record<OnPremRole, number> = {
  viewer: 1,
  staff: 2,
  admin: 3,
  owner: 4,
};

export type ResolvedSsoAuthz = {
  matchedAnyRoleRule: boolean;
  role: OnPremRole;
  imsRole: string | null;
  /** `null` = all licensed products allowed; otherwise union of matched rules' `allowedProducts`. */
  allowedProducts: OnPremAllowedProduct[] | null;
  tenantIds: number[];
};

/**
 * Pure authorization resolver: maps an IdP user's group/role claims against the provider's
 * role & branch mapping rules. Highest privilege (or explicit rule `priority`) wins; product scopes union across matched rules.
 */
export function resolveSsoAuthorization(
  provider: Pick<SsoProviderRecord, "roleMapping" | "branchMapping" | "defaultRole" | "defaultTenantId">,
  groups: string[],
  allActiveTenantIds: number[],
): ResolvedSsoAuthz {
  const normSet = new Set(groups.map((g) => g.trim().toLowerCase()).filter(Boolean));

  let bestRole: OnPremRole = provider.defaultRole;
  let bestImsRole: string | null = null;
  let bestScore = -1;
  let matchedAnyRoleRule = false;
  let sawUnrestrictedRule = false;
  const productUnion = new Set<OnPremAllowedProduct>();

  for (const rule of provider.roleMapping) {
    const target = rule.claimValue.trim().toLowerCase();
    if (!target || !normSet.has(target)) continue;
    matchedAnyRoleRule = true;
    const role = normalizeOnPremRole(rule.role);
    const score = (rule.priority ?? 0) * 100 + ROLE_WEIGHT[role];
    if (score > bestScore) {
      bestScore = score;
      bestRole = role;
      bestImsRole = rule.imsRole?.trim() || null;
    }
    const ruleProducts = normalizeAllowedProducts(rule.allowedProducts);
    if (!ruleProducts) {
      sawUnrestrictedRule = true;
    } else {
      for (const p of ruleProducts) productUnion.add(p);
    }
  }

  const allowedProducts: OnPremAllowedProduct[] | null =
    !matchedAnyRoleRule || sawUnrestrictedRule || productUnion.size === 0
      ? null
      : (["ims", "bos"] as const).filter((p) => productUnion.has(p));

  const activeSet = new Set(allActiveTenantIds);
  const mappedTenants = new Set<number>();
  for (const rule of provider.branchMapping) {
    const target = rule.claimValue.trim().toLowerCase();
    if (!target || !normSet.has(target)) continue;
    for (const tid of rule.tenantIds) {
      if (activeSet.has(tid)) mappedTenants.add(tid);
    }
  }

  let tenantIds = Array.from(mappedTenants);
  if (tenantIds.length === 0) {
    if (provider.defaultTenantId && activeSet.has(provider.defaultTenantId)) {
      tenantIds = [provider.defaultTenantId];
    } else if (allActiveTenantIds.length > 0) {
      tenantIds = [allActiveTenantIds[0]];
    }
  }

  return {
    matchedAnyRoleRule,
    role: bestRole,
    imsRole: bestImsRole,
    allowedProducts,
    tenantIds,
  };
}

export type ProvisionResult =
  | { ok: true; userId: number; preferredTenantId: number | null; role: OnPremRole; created: boolean }
  | { ok: false; status: number; code: string; error: string };

/**
 * JIT-provision or update an On-Premise user from an authenticated OIDC/SAML profile.
 * - `sso_synced`: syncs Host role, allowed branches (`onprem_user_tenants`), and optional `ims_members.ims_role` on every login.
 * - `hybrid`: creates new users with default role/branch if JIT is enabled, preserves local RBAC changes on subsequent logins.
 */
export async function provisionAndSyncSsoUser(opts: {
  db: Pool;
  licenseClient: OnPremLicenseClient;
  provider: SsoProviderRecord;
  profile: SsoAuthenticatedProfile;
  ip?: string | null;
}): Promise<ProvisionResult> {
  const { db, licenseClient, provider, profile } = opts;

  const [tRows] = await db.query<RowDataPacket[]>(
    `SELECT id FROM onprem_tenants WHERE active = 1 ORDER BY is_default DESC, id ASC`,
  );
  const allActiveTenantIds = (Array.isArray(tRows) ? tRows : []).map((r) => Number(r.id));
  if (allActiveTenantIds.length === 0) {
    return { ok: false, status: 500, code: "NO_BRANCH", error: "No active branch configured on this server." };
  }

  const resolved = resolveSsoAuthorization(provider, profile.groups, allActiveTenantIds);
  const requireMappedGroup = Boolean(provider.config.requireMappedGroup);
  if (provider.authzMode === "sso_synced" && requireMappedGroup && !resolved.matchedAnyRoleRule) {
    return {
      ok: false,
      status: 403,
      code: "SSO_GROUP_NOT_AUTHORIZED",
      error: "Your organization SSO account is not a member of any group authorized to access this ERP.",
    };
  }

  // Find existing user by (sso_provider_id, external_subject) or email
  const [existingRows] = await db.query<RowDataPacket[]>(
    `SELECT id, email, role, active, is_local_admin
     FROM onprem_users
     WHERE (sso_provider_id = :pid AND external_subject = :sub) OR email = :email
     LIMIT 1`,
    { pid: provider.id, sub: profile.subject, email: profile.email },
  );
  const existing = Array.isArray(existingRows) ? existingRows[0] : null;

  let userId: number;
  let effectiveRole: OnPremRole;
  let created = false;

  if (!existing) {
    if (!provider.allowJitProvisioning) {
      return {
        ok: false,
        status: 403,
        code: "SSO_USER_NOT_PROVISIONED",
        error: "Your account has not been pre-provisioned in this ERP. Ask your IT administrator to grant access.",
      };
    }

    // Check license seat limit before JIT creating a new active user
    const lic = await licenseClient.getStatus();
    const maxUsers = lic.lease?.maxUsers ?? 15;
    const [cntRows] = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM onprem_users WHERE active = 1`);
    const currentUsers = Number(Array.isArray(cntRows) ? cntRows[0]?.cnt ?? 0 : 0);
    if (currentUsers >= maxUsers) {
      return {
        ok: false,
        status: 403,
        code: "SEAT_LIMIT_EXCEEDED",
        error: `Cannot auto-provision new SSO user: active seats (${currentUsers}/${maxUsers}) reached license limit.`,
      };
    }

    effectiveRole = resolved.role;
    const allowedProductsJson = resolved.allowedProducts ? JSON.stringify(resolved.allowedProducts) : null;
    const [ins] = await db.query(
      `INSERT INTO onprem_users
         (email, name, role, allowed_products, is_local_admin, auth_source, sso_provider_id, external_subject, active)
       VALUES
         (:email, :name, :role, :allowedProducts, 0, :authSource, :pid, :sub, 1)`,
      {
        email: profile.email,
        name: profile.name || profile.email.split("@")[0],
        role: effectiveRole,
        allowedProducts: allowedProductsJson,
        authSource: provider.protocol,
        pid: provider.id,
        sub: profile.subject,
      },
    );
    userId = Number((ins as { insertId: number }).insertId);
    created = true;

    for (const tid of resolved.tenantIds) {
      await db.query(`INSERT IGNORE INTO onprem_user_tenants (user_id, tenant_id) VALUES (:userId, :tid)`, {
        userId,
        tid,
      });
    }
  } else {
    if (Number(existing.active) !== 1) {
      return { ok: false, status: 403, code: "USER_INACTIVE", error: "Your ERP account has been deactivated." };
    }
    userId = Number(existing.id);

    if (provider.authzMode === "sso_synced" && Number(existing.is_local_admin ?? 0) !== 1) {
      effectiveRole = resolved.role;
      const allowedProductsJson = resolved.allowedProducts ? JSON.stringify(resolved.allowedProducts) : null;
      await db.query(
        `UPDATE onprem_users
         SET name = COALESCE(:name, name),
             role = :role,
             allowed_products = :allowedProducts,
             auth_source = :authSource,
             sso_provider_id = :pid,
             external_subject = :sub
         WHERE id = :userId`,
        {
          userId,
          name: profile.name,
          role: effectiveRole,
          allowedProducts: allowedProductsJson,
          authSource: provider.protocol,
          pid: provider.id,
          sub: profile.subject,
        },
      );
      await db.query(`DELETE FROM onprem_user_tenants WHERE user_id = :userId`, { userId });
      for (const tid of resolved.tenantIds) {
        await db.query(`INSERT IGNORE INTO onprem_user_tenants (user_id, tenant_id) VALUES (:userId, :tid)`, {
          userId,
          tid,
        });
      }
    } else {
      // Hybrid mode (or local break-glass admin): keep local ERP role & branches intact, link subject/name
      effectiveRole = normalizeOnPremRole(existing.role);
      await db.query(
        `UPDATE onprem_users
         SET name = COALESCE(:name, name),
             sso_provider_id = COALESCE(sso_provider_id, :pid),
             external_subject = COALESCE(external_subject, :sub)
         WHERE id = :userId`,
        {
          userId,
          name: profile.name,
          pid: provider.id,
          sub: profile.subject,
        },
      );
    }
  }

  // Optional granular IMS role sync (`ims_members`) when in `sso_synced` mode and IMS table exists
  if (provider.authzMode === "sso_synced" && resolved.imsRole) {
    for (const tid of resolved.tenantIds) {
      await db
        .query(
          `INSERT INTO ims_members (tenant_id, user_id, ims_role)
           VALUES (:tenantId, :userId, :imsRole)
           ON DUPLICATE KEY UPDATE ims_role = VALUES(ims_role)`,
          { tenantId: tid, userId, imsRole: resolved.imsRole },
        )
        .catch(() => undefined); // table may not exist on BOS-only installs
    }
  }

  await writeOnPremAudit(db, {
    tenantId: resolved.tenantIds[0] ?? 0,
    userId,
    actorEmail: profile.email,
    action: created ? "sso.user.jit_provisioned" : "sso.user.authenticated",
    entityType: "onprem_users",
    entityId: String(userId),
    diff: {
      providerSlug: provider.slug,
      protocol: provider.protocol,
      authzMode: provider.authzMode,
      role: effectiveRole,
      groups: profile.groups,
      tenantIds: resolved.tenantIds,
    },
    ip: opts.ip ?? null,
  });

  return {
    ok: true,
    userId,
    preferredTenantId: resolved.tenantIds[0] ?? null,
    role: effectiveRole,
    created,
  };
}
