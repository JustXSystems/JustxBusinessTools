export type SessionUser = {
  id: number;
  email: string;
  name: string | null;
  phone?: string | null;
  role: "owner" | "admin" | "staff" | "viewer";
  organizationId: number;
  organizationName: string;
  businessProfileId: number;
  isPlatformAdmin?: boolean;
  /** On-Premise IT admin (owner/admin/local break-glass admin). */
  isOnPremAdmin?: boolean;
  authSource?: "local" | "oidc" | "saml";
  deploymentMode?: "saas" | "onprem";
  product?: string;
  /** Per-user product restriction in Suite mode (`["ims"]`, `["bos"]`, or `["ims", "bos"]`). Null/omitted = all org-enabled products. */
  allowedProducts?: Array<"ims" | "bos"> | null;
  license?: {
    status: string;
    mode: string;
    validUntil: string | null;
    graceRemainingHours: number | null;
    maxUsers: number | null;
    maxBranches: number | null;
    product?: string | null;
  };
  /** Platform super only — operator act-as role for troubleshooting. */
  actAsRole?: "owner" | "admin" | "staff" | "viewer" | null;
  branches: Array<{
    id: number;
    businessName: string;
    gstin: string | null;
    isDefault: boolean;
    organizationId?: number;
    organizationName?: string | null;
    /** From business_profile_meta — used by /enter to hide pending/archived by default. */
    approvalStatus?: string;
    archivedAt?: string | null;
  }>;
};
