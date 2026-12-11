/** Profile page tabs that can be selected via `?tab=`. */
export const PROFILE_TAB_IDS = [
  "personal",
  "company",
  "brand",
  "send",
  "delivery",
  "tools",
  "team",
  "quotations",
  "legal",
] as const;

export type ProfileTabId = (typeof PROFILE_TAB_IDS)[number];

export function parseProfileTab(raw: string | null | undefined): ProfileTabId | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  return (PROFILE_TAB_IDS as readonly string[]).includes(key) ? (key as ProfileTabId) : null;
}

/** Owner/Admin deep link for Staff/Viewer join approvals. */
export const OWNER_TEAM_APPROVALS_HREF = "/profile?tab=team";
