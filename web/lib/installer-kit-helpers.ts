export type InstallerPlatform = "windows" | "linux" | "macos";
export type OnPremProduct = "ims" | "bos" | "suite";

/** Paths for `api()` — do NOT prefix with `/api` (client helper already adds it). */
export const INSTALLER_KIT_API = {
  eligibility: "/subscription/installer-kit/eligibility",
  generate: "/subscription/installer-kit/generate",
  sessions: "/subscription/installer-kit/sessions",
} as const;

export type InstallerEligibility = {
  eligible: boolean;
  subscribedIms: boolean;
  subscribedBos: boolean;
  /** True when Host kit unlocks via a-la-carte On-Prem packages (not only IMS/BOS). */
  hostPackageEligible?: boolean;
  /** Entitled On-Prem capable package ids for this org. */
  entitledPackageIds?: string[];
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
  return "Justxsystems ERP";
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
  health: "Probing Local ERP Health",
  activate: "Auto-Activating License",
  completed: "ERP Installed & Running",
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
