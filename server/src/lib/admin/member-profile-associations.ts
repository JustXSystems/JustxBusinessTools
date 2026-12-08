import type { AdminProfileOption } from "./tenant-guard.js";

export type MemberProfileAssociation = AdminProfileOption & {
  granted: boolean;
  explicitGrant: boolean;
};

/**
 * Map org Business Profiles to a member's effective associations for Admin Console.
 * Owners/Admins always grant; Staff/Viewer with no explicit rows get all (default onboarding);
 * otherwise only explicitly granted profiles.
 */
export function buildMemberProfileAssociations(
  profiles: AdminProfileOption[],
  branchIds: number[],
  role: string,
): MemberProfileAssociation[] {
  const granted = new Set(branchIds);
  const roleAllAccess = role === "owner" || role === "admin";
  return profiles.map((p) => ({
    ...p,
    granted: roleAllAccess || granted.size === 0 || granted.has(p.id),
    explicitGrant: granted.has(p.id),
  }));
}
