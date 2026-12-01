/**
 * Paths that may be accessed without a session when REQUIRE_AUTH=true.
 * Keep in sync across request-context and branch-access middleware.
 */
export function isUnauthenticatedApiPath(pathname: string): boolean {
  const path = pathname.split("?")[0] || "";
  return (
    path === "/api/health" ||
    path === "/api/config/branding" ||
    path === "/api/config/public-home" ||
    path === "/api/config/effective" ||
    path === "/api/config/install-icon.png" ||
    path === "/api/config/favicon.png" ||
    path === "/api/config/favicon.ico" ||
    path === "/api/config/install-icon-meta" ||
    path.startsWith("/api/auth") ||
    path.startsWith("/api/files") ||
    path.startsWith("/api/webhooks") ||
    path.startsWith("/api/public/") ||
    path.startsWith("/api/license/v1/") ||
    path.startsWith("/api/installer/v1/") ||
    path === "/api/profile/drive/callback"
  );
}

/**
 * Public-prefix APIs that still apply their own auth/license checks inside the route.
 * Pinway meta stays open; resolve requires session + trial/subscription.
 */
export const PUBLIC_FREE_TOOL_PREFIXES = ["/api/public/gmap2mappls"] as const;
