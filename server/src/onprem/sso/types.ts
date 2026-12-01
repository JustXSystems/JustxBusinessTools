import type { OnPremAllowedProduct, OnPremRole } from "../auth.js";

export type SsoProtocol = "oidc" | "saml";
export type SsoAuthzMode = "sso_synced" | "hybrid";

export type OidcProviderConfig = {
  issuerUrl: string;
  clientId: string;
  scopes?: string; // default "openid profile email"
  groupsClaim?: string; // default "groups"
  emailClaim?: string; // default "email"
  nameClaim?: string; // default "name"
  /** Optional explicit endpoints (override OIDC discovery if IdP lacks well-known). */
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
  jwksUri?: string;
  userinfoEndpoint?: string;
  requireMappedGroup?: boolean;
};

export type SamlProviderConfig = {
  idpSsoUrl: string;
  idpEntityId?: string;
  idpCertPem: string;
  spEntityId?: string;
  nameIdFormat?: string;
  emailAttribute?: string;
  nameAttribute?: string;
  groupsAttribute?: string;
  requireMappedGroup?: boolean;
};

export type SsoProviderSecrets = {
  clientSecret?: string;
};

export type SsoRoleMappingRule = {
  claimValue: string;
  role: OnPremRole;
  imsRole?: string | null;
  /** Optional Suite product scope (`["ims"]`, `["bos"]`, or `["ims","bos"]`). Null/omitted = all licensed products. */
  allowedProducts?: OnPremAllowedProduct[] | null;
  priority?: number;
};

export type SsoBranchMappingRule = {
  claimValue: string;
  tenantIds: number[];
};

export type SsoProviderRecord = {
  id: number;
  slug: string;
  name: string;
  protocol: SsoProtocol;
  enabled: boolean;
  isDefault: boolean;
  authzMode: SsoAuthzMode;
  allowJitProvisioning: boolean;
  defaultRole: OnPremRole;
  defaultTenantId: number | null;
  config: OidcProviderConfig | SamlProviderConfig;
  secrets: SsoProviderSecrets;
  roleMapping: SsoRoleMappingRule[];
  branchMapping: SsoBranchMappingRule[];
};

export type SsoAuthenticatedProfile = {
  subject: string;
  email: string;
  name: string | null;
  groups: string[];
  rawClaims: Record<string, unknown>;
};
