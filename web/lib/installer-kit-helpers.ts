export type InstallerPlatform = "windows" | "linux" | "macos";
export type OnPremProduct = "ims" | "bos" | "suite";

/** Paths for `api()` — do NOT prefix with `/api` (client helper already adds it). */
export const INSTALLER_KIT_API = {
  eligibility: "/subscription/installer-kit/eligibility",
  generate: "/subscription/installer-kit/generate",
  sessions: "/subscription/installer-kit/sessions",
} as const;

export type InstallerEntitledPackage = {
  toolId: string;
  name: string;
  category: string;
  icon: string;
};

export type InstallerEligibility = {
  eligible: boolean;
  subscribedIms: boolean;
  subscribedBos: boolean;
  /** True when Host kit unlocks via a-la-carte On-Prem packages (not only IMS/BOS). */
  hostPackageEligible?: boolean;
  /** Entitled On-Prem capable package ids for this org. */
  entitledPackageIds?: string[];
  /** Display rows for the install-kit license inventory. */
  entitledPackages?: InstallerEntitledPackage[];
  recommendedProduct: OnPremProduct | null;
  availableProducts: OnPremProduct[];
  validUntil: string | null;
  organizationId: number;
  organizationName: string;
  businessProfileId: number;
  businessName: string;
  gstin: string | null;
  existingOnPremLicenseCount: number;
};

export type InstallerSession = {
  id: number;
  tokenPrefix: string;
  organizationId: number;
  organizationName: string | null;
  businessProfileId: number;
  businessName: string | null;
  product: OnPremProduct;
  licenseId: number | null;
  status: string;
  currentStage: string | null;
  progressPct: number;
  targetOs: string | null;
  targetArch: string | null;
  targetHostname: string | null;
  installedUrl: string | null;
  lastError: string | null;
  expiresAt: string;
  consumedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type GeneratedKitPayload = {
  tokenId: number;
  token: string;
  tokenPrefix: string;
  product: OnPremProduct;
  licenseId: number | null;
  licenseKeyPrefix: string | null;
  expiresAt: string;
  downloads: {
    windowsZip: string;
    linuxZip: string;
    macosZip: string;
    windowsCmd: string;
    linuxCmd: string;
    macosCmd: string;
  };
};

export function detectClientPlatform(userAgent?: string): InstallerPlatform {
  const ua = (userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "")).toLowerCase();
  if (ua.includes("mac os") || ua.includes("macintosh") || ua.includes("darwin")) return "macos";
  if (ua.includes("linux") && !ua.includes("android")) return "linux";
  return "windows";
}

export function formatProductLabel(product: OnPremProduct | null | undefined): string {
  if (product === "suite") return "IMS + BOS Suite";
  if (product === "bos") return "BOS Enterprise";
  if (product === "ims") return "IMS Dealer ERP";
  return "Justx Host";
}

/** True when kit unlock is package-only (no IMS/BOS suite seat). */
export function isHostPackageOnly(
  elig: Pick<InstallerEligibility, "subscribedIms" | "subscribedBos" | "hostPackageEligible"> | null | undefined,
): boolean {
  return Boolean(elig?.hostPackageEligible && !elig.subscribedIms && !elig.subscribedBos);
}

/**
 * Host profile label for the deploy console.
 * Package-only orgs see "Justx Host" even though generate still uses product `ims`.
 */
export function formatHostProfileLabel(
  product: OnPremProduct | null | undefined,
  opts?: { hostOnly?: boolean },
): string {
  if (opts?.hostOnly && (product === "ims" || product == null)) return "Justx Host";
  return formatProductLabel(product);
}

export function hostProfileDescription(
  product: OnPremProduct,
  opts?: { hostOnly?: boolean },
): string {
  if (opts?.hostOnly && product === "ims") {
    return "Deploys Justxsystems On-Premise Host with your licensed tools and packages.";
  }
  if (product === "suite") return "IMS and BOS together on one Host (recommended when you hold both).";
  if (product === "ims") return "Inventory, sales & dealer management Host profile.";
  if (product === "bos") return "Business operations Host profile.";
  return "Justxsystems On-Premise Host.";
}

const STAGE_LABELS: Record<string, string> = {
  kit_generated: "Slim Kit Generated — Ready to Run",
  manifest_verified: "Ed25519 Manifest Verified",
  manifest: "Verifying Subscription Manifest",
  preflight: "Checking Hardware, Ports & Docker",
  download: "Downloading Verified Bundle",
  configure: "Generating Secrets & .env",
  pull: "Pulling Container Images",
  bringup: "Starting MySQL, API & Web Stack",
  health: "Probing Local Host Health",
  activate: "Auto-Activating License",
  completed: "Host Installed & Running",
  failed: "Setup Interrupted",
};

export function formatStageLabel(stage: string | null | undefined): string {
  if (!stage) return "Waiting for Launcher";
  return STAGE_LABELS[stage] ?? stage.replace(/_/g, " ");
}

export function getPlatformDownloadUrl(
  downloads: GeneratedKitPayload["downloads"],
  platform: InstallerPlatform,
): string {
  if (platform === "linux") return downloads.linuxZip;
  if (platform === "macos") return downloads.macosZip;
  return downloads.windowsZip;
}

export function getPlatformOneLiner(
  downloads: GeneratedKitPayload["downloads"],
  platform: InstallerPlatform,
): string {
  if (platform === "linux") return downloads.linuxCmd;
  if (platform === "macos") return downloads.macosCmd;
  return downloads.windowsCmd;
}

export function isActiveInstallSession(s: InstallerSession): boolean {
  return s.status === "issued" || s.status === "downloading" || s.status === "installing";
}
