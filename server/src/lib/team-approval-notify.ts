import type { NotificationAudience } from "./notification-events.js";
import type { OrgRole } from "./request-context.js";

/**
 * Owner-facing Staff/Viewer join approvals live on Business Profile → Team.
 * Pending Org Admin invites stay in Admin Console (platform-only).
 */
export const OWNER_TEAM_APPROVALS_HREF = "/profile?tab=team";

export function pendingMemberNotifyTarget(role: string): {
  href: string;
  /** Explicit audience — empty + null actorRole = platform supers only (inbox bypass). */
  targetRoles: NotificationAudience[];
  /** Personal target; null = roles-only (do not target the pending user who cannot sign in). */
  targetUserId: number | null;
  /**
   * When null, expandAudienceForActor will not fan out to Owner.
   * Use for platform-only pending Org Admin invites.
   */
  actorRole: OrgRole | null;
} {
  const key = String(role ?? "").trim().toLowerCase();
  if (key === "staff" || key === "viewer") {
    return {
      href: OWNER_TEAM_APPROVALS_HREF,
      targetRoles: ["owner", "admin"],
      targetUserId: null,
      actorRole: "admin",
    };
  }
  return {
    href: `/admin/team?filter=pending`,
    targetRoles: [],
    targetUserId: null,
    actorRole: null,
  };
}
