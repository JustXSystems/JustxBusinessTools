export type DeploymentMode = "saas" | "onprem";
export type AppProduct = "jbt" | "ims" | "bos" | "suite" | "auto";

// Next.js webpack only inlines `NEXT_PUBLIC_*` into client bundles for literal
// `process.env.NEXT_PUBLIC_*` member expressions — never through an aliased `env` object.
function readEnvDeploymentMode(env?: Record<string, string | undefined>): string | undefined {
  return env ? env.NEXT_PUBLIC_DEPLOYMENT_MODE : process.env.NEXT_PUBLIC_DEPLOYMENT_MODE;
}

function readEnvAppProduct(env?: Record<string, string | undefined>): string | undefined {
  return env ? env.NEXT_PUBLIC_APP_PRODUCT : process.env.NEXT_PUBLIC_APP_PRODUCT;
}

export function getDeploymentMode(env?: Record<string, string | undefined>): DeploymentMode {
  const raw = (readEnvDeploymentMode(env) ?? "saas").trim().toLowerCase();
  return raw === "onprem" ? "onprem" : "saas";
}

export function isOnPremDeployment(env?: Record<string, string | undefined>): boolean {
  return getDeploymentMode(env) === "onprem";
}

export function getAppProduct(env?: Record<string, string | undefined>): AppProduct {
  const mode = getDeploymentMode(env);
  const raw = (readEnvAppProduct(env) ?? (mode === "onprem" ? "auto" : "jbt")).trim().toLowerCase();
  if (raw === "ims" || raw === "bos" || raw === "suite" || raw === "jbt" || raw === "auto") return raw;
  return mode === "onprem" ? "auto" : "jbt";
}

/**
 * Resolve the effective On-Premise product SKU combining build-time `NEXT_PUBLIC_APP_PRODUCT`
 * with the live license product returned by `/api/onprem/status` or `/api/auth/me`.
 */
export function resolveEffectiveOnPremProduct(
  runtimeProduct?: string | null,
  env?: Record<string, string | undefined>,
): AppProduct {
  const buildProduct = getAppProduct(env);
  if (!isOnPremDeployment(env)) return buildProduct;
  const rt = String(runtimeProduct ?? "").trim().toLowerCase();
  if (rt === "ims" || rt === "bos" || rt === "suite") {
    if (buildProduct === "auto") return rt;
    if (buildProduct === "suite") return rt;
    return buildProduct;
  }
  return buildProduct;
}

export function isProductEnabled(
  product: "ims" | "bos",
  env?: Record<string, string | undefined>,
  runtimeProduct?: string | null,
): boolean {
  if (!isOnPremDeployment(env)) return true;
  const app = resolveEffectiveOnPremProduct(runtimeProduct, env);
  if (app === "suite" || app === "jbt" || app === "auto") return true;
  return app === product;
}

/** On-Prem start point is always the ERP Launchpad at `/` (licensed tools open from there). */
export function defaultOnPremLandingPath(_product: AppProduct = getAppProduct()): string {
  return "/";
}

const SAAS_ONLY_PREFIXES = [
  "/admin",
  "/subscription",
  "/register",
  "/enter",
  "/googlemaps2mappls",
  "/pinway",
  "/sync",
  "/email-outbox",
  "/install-kit",
  // `/tools` stays available so licensed JBT tools can open from the Launchpad when the appliance hosts them.
  "/profile",
  "/tasks",
  "/invoices",
  "/expenses",
  "/clients",
  "/settings",
];

/** Returns true if `pathname` should be blocked in On-Premise mode for the configured/licensed product. */
export function isBlockedOnPremPath(
  pathname: string,
  env?: Record<string, string | undefined>,
  runtimeProduct?: string | null,
): boolean {
  if (!isOnPremDeployment(env)) return false;
  const p = pathname || "/";
  if (SAAS_ONLY_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`))) {
    return true;
  }
  const app = resolveEffectiveOnPremProduct(runtimeProduct, env);
  if (app === "ims" && (p === "/bos" || p.startsWith("/bos/") || p === "/hrms" || p.startsWith("/hrms/"))) {
    return true;
  }
  if (app === "bos") {
    // Public customer portals under /bom/proposal stay reachable without an IMS lease.
    if (p === "/bom/proposal" || p.startsWith("/bom/proposal/")) return false;
    if (
      p === "/ims" ||
      p.startsWith("/ims/") ||
      p === "/crm" ||
      p.startsWith("/crm/") ||
      p === "/bom" ||
      p.startsWith("/bom/") ||
      p === "/quotation" ||
      p.startsWith("/quotation/") ||
      p === "/inventory" ||
      p.startsWith("/inventory/") ||
      p === "/purchasing" ||
      p.startsWith("/purchasing/") ||
      p === "/sales" ||
      p.startsWith("/sales/") ||
      p === "/field" ||
      p.startsWith("/field/")
    ) {
      return true;
    }
  }
  return false;
}

export function formatLicenseErrorMessage(code: string | null | undefined, fallback?: string): string {
  switch (code) {
    case "LICENSE_EXPIRED":
      return fallback || "Your Justxsystems license has expired. Renew your license in JBT to restore login access.";
    case "LICENSE_REVOKED":
      return fallback || "This server license has been revoked by Justxsystems. Contact your administrator or Justxsystems support.";
    case "LICENSE_SUSPENDED":
      return fallback || "This server license is suspended. Contact Justxsystems billing or support to reactivate.";
    case "SEAT_LIMIT_EXCEEDED":
      return fallback || "Active user seats have reached the license limit. Ask your IT admin to deactivate unused accounts or upgrade seats.";
    case "LICENSE_SERVER_UNREACHABLE":
      return fallback || "Cannot reach Justxsystems License Server to validate your license. Check outbound HTTPS connectivity.";
    case "LICENSE_GRACE_EXPIRED":
      return fallback || "Offline outage grace window has expired. Restore internet access to Justxsystems License Server.";
    case "CLOCK_TAMPER_DETECTED":
      return fallback || "Server clock rollback detected. Synchronize NTP time on the host server and reconnect to Justxsystems.";
    case "SSO_REQUIRED":
      return fallback || "Local password login is disabled by your organization. Sign in using your Corporate SSO button.";
    case "SSO_GROUP_NOT_AUTHORIZED":
      return fallback || "Your SSO account is not assigned to an authorized ERP group. Contact your IT administrator.";
    default:
      return fallback || "Sign-in was blocked. Contact your IT administrator.";
  }
}
