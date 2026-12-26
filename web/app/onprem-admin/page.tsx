"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  BosRoot,
  Button,
  Card,
  Dialog,
  Field,
  Footnote,
  FormGrid,
  Grid,
  Input,
  KpiCard,
  Segmented,
  Select,
  Switch,
  Textarea,
  type BosBadgeTone,
} from "@/components/bos";
import { useAuth } from "@/components/auth/AuthProvider";
import { invalidateBrandingCache, usePlatformBranding } from "@/components/branding/BrandingProvider";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { OnPremUpdatesAdminTab } from "@/components/onprem/OnPremUpdatesAdminTab";
import { OnPremMigrationTab } from "@/components/onprem/OnPremMigrationTab";
import { OnPremPackagesAdminTab } from "@/components/onprem/OnPremPackagesAdminTab";
import { UninstallPanel } from "@/components/onprem/UninstallPanel";
import { api } from "@/lib/api";
import { publicAssetUrl, withBasePath } from "@/lib/base-path";
import { apiUrl } from "@/lib/api-base";
import "@/components/auth/password-reset.css";

type Tab = "license" | "packages" | "updates" | "sso" | "users" | "smtp" | "migration" | "uninstall";

type LicenseInfo = {
  installationId: string;
  fingerprintPrefix: string;
  licenseServerUrl: string;
  product: string;
  organizationName: string;
  activeUsers: number;
  activeBranches: number;
  license: {
    activated: boolean;
    status: string;
    mode: string;
    validUntil: string | null;
    graceUntil: string | null;
    graceRemainingHours: number | null;
    lastOnlineVerifiedAt: string | null;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    currentAppVersion?: string;
    latestAppVersion?: string | null;
    releaseNotesUrl?: string | null;
    updateAvailable?: boolean;
    lease: {
      maxUsers: number;
      maxBranches: number;
      graceHours: number;
      product: string;
      imsModules: string[] | null;
    } | null;
  };
};

type SsoProviderItem = {
  id: number;
  slug: string;
  name: string;
  protocol: "oidc" | "saml";
  enabled: boolean;
  isDefault: boolean;
  authzMode: "sso_synced" | "hybrid";
  allowJitProvisioning: boolean;
  defaultRole: string;
  hasClientSecret: boolean;
  roleMapping: Array<{ claimValue: string; role: string; imsRole?: string | null }>;
  branchMapping: Array<{ claimValue: string; tenantIds: number[] }>;
  endpoints: Record<string, string>;
};

type BranchItem = { id: number; businessName: string; gstin: string | null; logoUrl?: string | null; isDefault: boolean; active: boolean };
type UserItem = {
  id: number;
  email: string;
  employeeId?: string | null;
  name: string | null;
  role: string;
  allowedProducts?: Array<"ims" | "bos"> | null;
  isLocalAdmin: boolean;
  authSource: string;
  active: boolean;
  lastLoginAt: string | null;
};
type AuditEntry = {
  id: number;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  ip: string | null;
  created_at: string;
};
type SessionItem = {
  id: number;
  userId: number;
  email: string;
  name: string | null;
  role: string;
  activeTenantId: number;
  authMethod: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  isCurrent: boolean;
};

function licenseTone(mode: string): BosBadgeTone {
  if (mode === "online") return "emerald";
  if (mode === "grace") return "amber";
  return "coral";
}

export default function OnPremAdminPage() {
  const { user, loading: authLoading, logout } = useAuth();
  const { branding, refresh: refreshBranding } = usePlatformBranding();
  const { refresh: refreshConfig } = usePlatformConfig();
  const [logoBusyBranchId, setLogoBusyBranchId] = useState<number | null>(null);
  const searchParams = useSearchParams();
  const initialTab = (() => {
    const q = searchParams?.get("tab");
    if (
      q === "updates" ||
      q === "packages" ||
      q === "sso" ||
      q === "users" ||
      q === "smtp" ||
      q === "migration" ||
      q === "license" ||
      q === "uninstall"
    ) {
      return q;
    }
    return "license";
  })();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [notice, setNotice] = useState<{ tone: "emerald" | "coral"; title: string; text?: string } | null>(null);

  const [licInfo, setLicInfo] = useState<LicenseInfo | null>(null);
  const [newLicenseKey, setNewLicenseKey] = useState("");
  const [providers, setProviders] = useState<SsoProviderItem[]>([]);
  const [ssoOnly, setSsoOnly] = useState(false);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [users, setUsers] = useState<UserItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);

  // Break-Glass TOTP MFA state
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [mfaSecret, setMfaSecret] = useState("");
  const [mfaOtpauthUrl, setMfaOtpauthUrl] = useState("");
  const [mfaCode, setMfaCode] = useState("");

  // SMTP state
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("587");
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUsername, setSmtpUsername] = useState("");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [smtpHasPassword, setSmtpHasPassword] = useState(false);
  const [smtpWebhookUrl, setSmtpWebhookUrl] = useState("");
  const [smtpFromEmail, setSmtpFromEmail] = useState("");
  const [smtpFromName, setSmtpFromName] = useState("");
  const [smtpTestTo, setSmtpTestTo] = useState("");

  // WhatsApp Cloud API state
  const [waPhoneNumberId, setWaPhoneNumberId] = useState("");
  const [waAccessToken, setWaAccessToken] = useState("");
  const [waHasAccessToken, setWaHasAccessToken] = useState(false);
  const [waApiVersion, setWaApiVersion] = useState("v21.0");
  const [waCountryCode, setWaCountryCode] = useState("91");
  const [waWebhookUrl, setWaWebhookUrl] = useState("");
  const [waTestPhone, setWaTestPhone] = useState("");

  // Add SSO Provider dialog
  const [ssoDialogOpen, setSsoDialogOpen] = useState(false);
  const [ssoProtocol, setSsoProtocol] = useState<"oidc" | "saml">("oidc");
  const [ssoSlug, setSsoSlug] = useState("");
  const [ssoName, setSsoName] = useState("");
  const [ssoAuthzMode, setSsoAuthzMode] = useState<"sso_synced" | "hybrid">("sso_synced");
  const [ssoDefaultRole, setSsoDefaultRole] = useState<"viewer" | "staff" | "admin" | "owner">("viewer");
  const [oidcIssuer, setOidcIssuer] = useState("");
  const [oidcClientId, setOidcClientId] = useState("");
  const [oidcClientSecret, setOidcClientSecret] = useState("");
  const [oidcGroupsClaim, setOidcGroupsClaim] = useState("groups");
  const [samlIdpSsoUrl, setSamlIdpSsoUrl] = useState("");
  const [samlIdpEntityId, setSamlIdpEntityId] = useState("");
  const [samlCertPem, setSamlCertPem] = useState("");
  const [roleMappingText, setRoleMappingText] = useState("ERP-Admins=admin\nERP-Staff=staff");

  // Add User dialog
  const [userDialogOpen, setUserDialogOpen] = useState(false);
  const [uName, setUName] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uEmployeeId, setUEmployeeId] = useState("");
  const [uRole, setURole] = useState<"viewer" | "staff" | "admin" | "owner">("staff");
  const [uProductScope, setUProductScope] = useState<"all" | "ims" | "bos">("all");
  const [uPassword, setUPassword] = useState("");

  // Password reset dialog
  const [resetTarget, setResetTarget] = useState<UserItem | null>(null);
  const [resetEmailAvailable, setResetEmailAvailable] = useState(false);
  const [resetSendEmail, setResetSendEmail] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetCopied, setResetCopied] = useState(false);
  const [resetResult, setResetResult] = useState<{
    link: string;
    expiresAt: string;
    emailed: boolean;
    skipped: string | null;
  } | null>(null);

  // Add Branch dialog
  const [branchDialogOpen, setBranchDialogOpen] = useState(false);
  const [bName, setBName] = useState("");
  const [bGstin, setBGstin] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const [licRes, ssoProvRes, ssoSetRes, brRes, usRes, sessRes, mfaRes, smtpRes, waRes, audRes] = await Promise.all([
        api<LicenseInfo>("/onprem/admin/license"),
        api<{ providers: SsoProviderItem[] }>("/onprem/admin/sso/providers"),
        api<{ ssoOnly: boolean }>("/onprem/admin/sso/settings"),
        api<{ branches: BranchItem[] }>("/onprem/admin/branches"),
        api<{ users: UserItem[] }>("/onprem/admin/users"),
        api<{ sessions: SessionItem[] }>("/onprem/admin/sessions").catch(() => ({ sessions: [] })),
        api<{ mfaEnabled: boolean }>("/auth/mfa/status").catch(() => ({ mfaEnabled: false })),
        api<{
          smtp: {
            host: string;
            port: number;
            secure: boolean;
            username: string;
            hasPassword: boolean;
            webhookUrl: string;
            fromEmail: string;
            fromName: string;
          };
        }>("/onprem/admin/smtp"),
        api<{
          whatsapp: {
            phoneNumberId: string;
            hasAccessToken: boolean;
            apiVersion: string;
            defaultCountryCode: string;
            webhookUrl: string;
          };
        }>("/onprem/admin/whatsapp").catch(() => ({
          whatsapp: { phoneNumberId: "", hasAccessToken: false, apiVersion: "v21.0", defaultCountryCode: "91", webhookUrl: "" },
        })),
        api<{ entries: AuditEntry[] }>("/onprem/admin/audit?limit=40"),
      ]);
      setLicInfo(licRes);
      setProviders(ssoProvRes.providers ?? []);
      setSsoOnly(Boolean(ssoSetRes.ssoOnly));
      setBranches(brRes.branches ?? []);
      setUsers(usRes.users ?? []);
      setSessions(sessRes.sessions ?? []);
      setMfaEnabled(Boolean(mfaRes.mfaEnabled));
      setSmtpHost(smtpRes.smtp?.host ?? "");
      setSmtpPort(String(smtpRes.smtp?.port ?? 587));
      setSmtpSecure(Boolean(smtpRes.smtp?.secure));
      setSmtpUsername(smtpRes.smtp?.username ?? "");
      setSmtpHasPassword(Boolean(smtpRes.smtp?.hasPassword));
      setSmtpWebhookUrl(smtpRes.smtp?.webhookUrl ?? "");
      setSmtpFromEmail(smtpRes.smtp?.fromEmail ?? "");
      setSmtpFromName(smtpRes.smtp?.fromName ?? "");
      setWaPhoneNumberId(waRes.whatsapp?.phoneNumberId ?? "");
      setWaHasAccessToken(Boolean(waRes.whatsapp?.hasAccessToken));
      setWaApiVersion(waRes.whatsapp?.apiVersion ?? "v21.0");
      setWaCountryCode(waRes.whatsapp?.defaultCountryCode ?? "91");
      setWaWebhookUrl(waRes.whatsapp?.webhookUrl ?? "");
      setAudit(audRes.entries ?? []);
    } catch (err) {
      setNotice({
        tone: "coral",
        title: "Failed to load On-Premise Admin data",
        text: err instanceof Error ? err.message : undefined,
      });
    }
  }, []);

  useEffect(() => {
    if (!authLoading && user?.isOnPremAdmin) {
      void loadAll();
    }
  }, [authLoading, user, loadAll]);

  const refreshLicense = async () => {
    setNotice(null);
    try {
      await api("/onprem/admin/license/refresh", { method: "POST" });
      setNotice({ tone: "emerald", title: "Live license verification succeeded against Justxsystems." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "License verification failed", text: err instanceof Error ? err.message : undefined });
    }
  };

  const replaceLicenseKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!newLicenseKey.trim()) return;
    setNotice(null);
    try {
      await api("/onprem/admin/license/activate", {
        method: "POST",
        body: JSON.stringify({ licenseKey: newLicenseKey.trim() }),
      });
      setNewLicenseKey("");
      setNotice({ tone: "emerald", title: "License key updated & verified online." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Activation rejected", text: err instanceof Error ? err.message : undefined });
    }
  };

  const toggleSsoOnly = async (next: boolean) => {
    try {
      await api("/onprem/admin/sso/settings", { method: "PUT", body: JSON.stringify({ ssoOnly: next }) });
      setSsoOnly(next);
      setNotice({
        tone: "emerald",
        title: next
          ? "SSO-Only mode enabled (break-glass local admin still accessible via /login?local=1)."
          : "Local email/password login re-enabled.",
      });
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not update SSO policy", text: err instanceof Error ? err.message : undefined });
    }
  };

  const createSsoProvider = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const roleMapping = roleMappingText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [claimValue, rest] = line.split("=").map((s) => s.trim());
        const [rolePart, scopePart] = (rest || "viewer").split("@").map((s) => s.trim());
        const [role, imsRole] = (rolePart || "viewer").split(":").map((s) => s.trim());
        const scope = scopePart?.toLowerCase();
        const allowedProducts =
          scope === "ims" ? ["ims"] : scope === "bos" ? ["bos"] : scope === "both" || scope === "suite" ? ["ims", "bos"] : undefined;
        return { claimValue, role, ...(imsRole ? { imsRole } : {}), ...(allowedProducts ? { allowedProducts } : {}) };
      })
      .filter((r) => r.claimValue);

    const config =
      ssoProtocol === "oidc"
        ? { issuerUrl: oidcIssuer.trim(), clientId: oidcClientId.trim(), groupsClaim: oidcGroupsClaim.trim() || "groups" }
        : {
            idpSsoUrl: samlIdpSsoUrl.trim(),
            idpEntityId: samlIdpEntityId.trim() || undefined,
            idpCertPem: samlCertPem.trim(),
          };

    try {
      await api("/onprem/admin/sso/providers", {
        method: "POST",
        body: JSON.stringify({
          slug: ssoSlug.trim().toLowerCase(),
          name: ssoName.trim(),
          protocol: ssoProtocol,
          enabled: true,
          isDefault: providers.length === 0,
          authzMode: ssoAuthzMode,
          allowJitProvisioning: true,
          defaultRole: ssoDefaultRole,
          config,
          ...(ssoProtocol === "oidc" && oidcClientSecret ? { clientSecret: oidcClientSecret } : {}),
          roleMapping,
        }),
      });
      setSsoDialogOpen(false);
      setNotice({ tone: "emerald", title: `SSO provider '${ssoName}' created.` });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not create SSO provider", text: err instanceof Error ? err.message : undefined });
    }
  };

  const testSsoProvider = async (id: number) => {
    setNotice(null);
    try {
      const res = await api<{ ok: boolean; issuer?: string; subject?: string; error?: string }>(
        `/onprem/admin/sso/providers/${id}/test`,
        { method: "POST" },
      );
      setNotice({
        tone: "emerald",
        title: "SSO Connection Test Passed",
        text: res.issuer ? `Verified OIDC Discovery & JWKS for ${res.issuer}` : `Verified X.509 IdP certificate (${res.subject ?? ""})`,
      });
    } catch (err) {
      setNotice({ tone: "coral", title: "SSO Connection Test Failed", text: err instanceof Error ? err.message : undefined });
    }
  };

  const deleteSsoProvider = async (id: number) => {
    setNotice(null);
    try {
      await api(`/onprem/admin/sso/providers/${id}`, { method: "DELETE" });
      setNotice({ tone: "emerald", title: "SSO provider removed." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not remove SSO provider", text: err instanceof Error ? err.message : undefined });
    }
  };

  const createUser = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const allowedProducts = uProductScope === "all" ? null : [uProductScope];
      await api("/onprem/admin/users", {
        method: "POST",
        body: JSON.stringify({
          name: uName.trim(),
          email: uEmail.trim(),
          employeeId: uEmployeeId.trim(),
          role: uRole,
          allowedProducts,
          ...(uPassword ? { password: uPassword } : {}),
        }),
      });
      setUserDialogOpen(false);
      setUName("");
      setUEmail("");
      setUEmployeeId("");
      setUProductScope("all");
      setUPassword("");
      setNotice({ tone: "emerald", title: "User created." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not create user", text: err instanceof Error ? err.message : undefined });
    }
  };

  const updateUserProducts = async (u: UserItem, scope: "all" | "ims" | "bos") => {
    setNotice(null);
    try {
      await api(`/onprem/admin/users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify({ allowedProducts: scope === "all" ? null : [scope] }),
      });
      setNotice({ tone: "emerald", title: `Updated app access for ${u.email}.` });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not update app access", text: err instanceof Error ? err.message : undefined });
    }
  };

  const openPasswordReset = (u: UserItem) => {
    setResetTarget(u);
    setResetResult(null);
    setResetSendEmail(false);
    setResetCopied(false);
    fetch(apiUrl("/api/auth/password-reset/options"), { credentials: "include" })
      .then((r) => (r.ok ? (r.json() as Promise<{ emailEnabled?: boolean }>) : null))
      .then((o) => {
        const ok = Boolean(o?.emailEnabled);
        setResetEmailAvailable(ok);
        setResetSendEmail(ok);
      })
      .catch(() => setResetEmailAvailable(false));
  };

  const issuePasswordReset = async () => {
    if (!resetTarget) return;
    setResetBusy(true);
    try {
      const out = await api<{
        resetPath: string;
        resetUrl: string | null;
        expiresAt: string;
        emailed: boolean;
        emailSkippedReason: string | null;
      }>(`/onprem/admin/users/${resetTarget.id}/password-reset`, {
        method: "POST",
        body: JSON.stringify({ sendEmail: resetSendEmail }),
      });
      setResetResult({
        link: out.resetUrl ?? `${window.location.origin}${withBasePath(out.resetPath)}`,
        expiresAt: out.expiresAt,
        emailed: out.emailed,
        skipped: out.emailSkippedReason,
      });
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not create reset link", text: err instanceof Error ? err.message : undefined });
      setResetTarget(null);
    } finally {
      setResetBusy(false);
    }
  };

  const copyResetLink = async () => {
    if (!resetResult) return;
    try {
      await navigator.clipboard.writeText(resetResult.link);
      setResetCopied(true);
      setTimeout(() => setResetCopied(false), 2000);
    } catch {
      setResetCopied(false);
    }
  };

  const toggleUserActive = async (u: UserItem) => {
    setNotice(null);
    try {
      await api(`/onprem/admin/users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !u.active }),
      });
      setNotice({ tone: "emerald", title: `${u.email} ${!u.active ? "activated" : "deactivated"}.` });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not update user status", text: err instanceof Error ? err.message : undefined });
    }
  };

  const createBranch = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/onprem/admin/branches", {
        method: "POST",
        body: JSON.stringify({ businessName: bName.trim(), gstin: bGstin.trim() || null }),
      });
      setBranchDialogOpen(false);
      setBName("");
      setBGstin("");
      setNotice({ tone: "emerald", title: "Branch added." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not add branch", text: err instanceof Error ? err.message : undefined });
    }
  };

  const saveSmtp = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/onprem/admin/smtp", {
        method: "PUT",
        body: JSON.stringify({
          host: smtpHost.trim(),
          port: Number(smtpPort) || 587,
          secure: smtpSecure,
          username: smtpUsername.trim(),
          ...(smtpPassword ? { password: smtpPassword } : {}),
          webhookUrl: smtpWebhookUrl.trim(),
          fromEmail: smtpFromEmail.trim(),
          fromName: smtpFromName.trim(),
        }),
      });
      setSmtpPassword("");
      setNotice({ tone: "emerald", title: "SMTP / Email delivery settings saved." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not save SMTP settings", text: err instanceof Error ? err.message : undefined });
    }
  };

  const sendTestSmtp = async () => {
    setNotice(null);
    try {
      const res = await api<{ ok: boolean; via: string; to: string }>("/onprem/admin/smtp/test", {
        method: "POST",
        body: JSON.stringify({ to: smtpTestTo.trim() || user?.email }),
      });
      setNotice({ tone: "emerald", title: `Test email sent to ${res.to} via ${res.via.toUpperCase()}.` });
    } catch (err) {
      setNotice({ tone: "coral", title: "Test email failed", text: err instanceof Error ? err.message : undefined });
    }
  };

  const saveWhatsApp = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/onprem/admin/whatsapp", {
        method: "PUT",
        body: JSON.stringify({
          phoneNumberId: waPhoneNumberId.trim(),
          ...(waAccessToken ? { accessToken: waAccessToken.trim() } : {}),
          apiVersion: waApiVersion.trim() || "v21.0",
          defaultCountryCode: waCountryCode.trim() || "91",
          webhookUrl: waWebhookUrl.trim(),
        }),
      });
      setWaAccessToken("");
      setNotice({ tone: "emerald", title: "WhatsApp Cloud API settings saved (encrypted at rest)." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not save WhatsApp settings", text: err instanceof Error ? err.message : undefined });
    }
  };

  const downloadDiagnostics = async () => {
    setNotice(null);
    try {
      const diag = await api<Record<string, unknown>>("/onprem/admin/diagnostics");
      const blob = new Blob([JSON.stringify(diag, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `justx-onprem-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({ tone: "emerald", title: "Redacted diagnostics bundle downloaded (zero business data or secrets)." });
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not export diagnostics", text: err instanceof Error ? err.message : undefined });
    }
  };

  const revokeSession = async (sessionId: number) => {
    setNotice(null);
    try {
      await api(`/onprem/admin/sessions/${sessionId}`, { method: "DELETE" });
      setNotice({ tone: "emerald", title: `Session #${sessionId} revoked.` });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not revoke session", text: err instanceof Error ? err.message : undefined });
    }
  };

  const revokeAllOtherSessions = async () => {
    setNotice(null);
    try {
      await api("/onprem/admin/sessions/revoke-all", {
        method: "POST",
        body: JSON.stringify({ keepCurrent: true }),
      });
      setNotice({ tone: "emerald", title: "All other active sessions have been revoked." });
      await loadAll();
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not revoke sessions", text: err instanceof Error ? err.message : undefined });
    }
  };

  const startMfaSetup = async () => {
    setNotice(null);
    try {
      const res = await api<{ secret: string; otpauthUrl: string }>("/auth/mfa/setup", { method: "POST" });
      setMfaSecret(res.secret);
      setMfaOtpauthUrl(res.otpauthUrl);
      setMfaCode("");
    } catch (err) {
      setNotice({ tone: "coral", title: "MFA setup failed", text: err instanceof Error ? err.message : undefined });
    }
  };

  const confirmMfaEnable = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await api("/auth/mfa/enable", {
        method: "POST",
        body: JSON.stringify({ code: mfaCode.trim() }),
      });
      setMfaEnabled(true);
      setMfaSecret("");
      setMfaOtpauthUrl("");
      setMfaCode("");
      setNotice({ tone: "emerald", title: "TOTP MFA enabled on your Break-Glass Admin account." });
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not enable MFA", text: err instanceof Error ? err.message : undefined });
    }
  };

  const disableMfa = async () => {
    setNotice(null);
    try {
      await api("/auth/mfa/disable", { method: "POST" });
      setMfaEnabled(false);
      setMfaSecret("");
      setMfaOtpauthUrl("");
      setNotice({ tone: "emerald", title: "TOTP MFA disabled on your account." });
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not disable MFA", text: err instanceof Error ? err.message : undefined });
    }
  };

  const sendTestWhatsApp = async () => {
    if (!waTestPhone.trim()) return;
    setNotice(null);
    try {
      const res = await api<{ ok: boolean; via: string; sent: string[] }>("/onprem/admin/whatsapp/test", {
        method: "POST",
        body: JSON.stringify({ phone: waTestPhone.trim() }),
      });
      setNotice({ tone: "emerald", title: `Test WhatsApp delivered to ${res.sent.join(", ")} via ${res.via}.` });
    } catch (err) {
      setNotice({ tone: "coral", title: "Test WhatsApp failed", text: err instanceof Error ? err.message : undefined });
    }
  };

  if (authLoading) {
    return (
      <BosRoot canvas>
        <main style={{ padding: 32 }}>Loading…</main>
      </BosRoot>
    );
  }

  if (!user || !user.isOnPremAdmin) {
    return (
      <BosRoot canvas>
        <main style={{ maxWidth: 560, margin: "64px auto", padding: 20 }}>
          <Alert tone="coral" title="IT Admin Access Required">
            Only On-Premise Owners and Admins can access this console.{" "}
            <Link href="/login?local=1" style={{ textDecoration: "underline" }}>
              Sign in as Admin
            </Link>
          </Alert>
        </main>
      </BosRoot>
    );
  }

  const uploadBranchLogo = async (branchId: number, file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      setNotice({ tone: "coral", title: "Logo must be 2 MB or smaller" });
      return;
    }
    setLogoBusyBranchId(branchId);
    setNotice(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read image file"));
        reader.readAsDataURL(file);
      });
      await api(`/onprem/admin/branches/${branchId}`, {
        method: "PUT",
        body: JSON.stringify({ logoDataUrl: dataUrl }),
      });
      invalidateBrandingCache();
      await Promise.all([loadAll(), refreshBranding(), refreshConfig()]);
      setNotice({ tone: "emerald", title: "Company logo updated" });
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not upload logo", text: err instanceof Error ? err.message : undefined });
    } finally {
      setLogoBusyBranchId(null);
    }
  };

  const clearBranchLogo = async (branchId: number) => {
    setLogoBusyBranchId(branchId);
    setNotice(null);
    try {
      await api(`/onprem/admin/branches/${branchId}`, {
        method: "PUT",
        body: JSON.stringify({ clearLogo: true }),
      });
      invalidateBrandingCache();
      await Promise.all([loadAll(), refreshBranding(), refreshConfig()]);
      setNotice({ tone: "emerald", title: "Branch logo cleared" });
    } catch (err) {
      setNotice({ tone: "coral", title: "Could not remove logo", text: err instanceof Error ? err.message : undefined });
    } finally {
      setLogoBusyBranchId(null);
    }
  };

  const syncLogoFromJbtOnline = async () => {
    setLogoBusyBranchId(-1);
    setNotice(null);
    try {
      await api("/onprem/admin/license/refresh", {
        method: "POST",
        body: JSON.stringify({ forceLogoSync: true }),
      });
      invalidateBrandingCache();
      await Promise.all([loadAll(), refreshBranding(), refreshConfig()]);
      setNotice({ tone: "emerald", title: "Synced company logo from JBT Online" });
    } catch (err) {
      setNotice({ tone: "coral", title: "Logo sync failed", text: err instanceof Error ? err.message : undefined });
    } finally {
      setLogoBusyBranchId(null);
    }
  };

  return (
    <BosRoot canvas>
      <main style={{ maxWidth: 1120, margin: "0 auto", padding: "28px 20px", display: "grid", gap: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={licInfo?.organizationName || "Company Logo"}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 10,
                  objectFit: "contain",
                  background: "var(--bos-surface, #ffffff)",
                  border: "1px solid var(--bos-border, rgba(148,163,184,0.28))",
                  padding: 4,
                }}
              />
            ) : null}
            <div>
              <h1 style={{ margin: 0, fontSize: 23, fontWeight: 700 }}>On-Premise IT Admin Console</h1>
              <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                {licInfo?.organizationName || user.organizationName} · Product: <strong>{(licInfo?.product || user.product || "ims").toUpperCase()}</strong>
              </p>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Link href="/" className="bos-btn bos-btn-secondary" style={{ textDecoration: "none" }}>
              Back to ERP
            </Link>
            <Button onClick={() => void logout()}>Sign out</Button>
          </div>
        </div>

        {notice ? (
          <Alert tone={notice.tone} title={notice.title}>
            {notice.text}
          </Alert>
        ) : null}

        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: "license", label: "License & Seats" },
            { value: "packages", label: "Packages" },
            { value: "updates", label: "Updates & Auto-Restart" },
            { value: "sso", label: "Organization SSO (OIDC / SAML)" },
            { value: "users", label: "Users & Branches" },
            { value: "smtp", label: "Email & Audit Log" },
            { value: "migration", label: "Data Migration" },
            { value: "uninstall", label: "Uninstall" },
          ]}
        />

        {tab === "packages" ? <OnPremPackagesAdminTab /> : null}

        {tab === "updates" ? <OnPremUpdatesAdminTab onNotice={setNotice} /> : null}

        {tab === "migration" ? (
          <OnPremMigrationTab
            tenantId={user.branches.find((b) => b.isDefault)?.id ?? user.branches[0]?.id}
          />
        ) : null}

        {tab === "uninstall" ? <UninstallPanel endpoint="/api/onprem/admin/uninstall" allowKeepData /> : null}

        {tab === "license" && licInfo ? (
          <div style={{ display: "grid", gap: 16 }}>
            {licInfo.license.updateAvailable ? (
              <Alert
                tone="blue"
                title={`Server Update Available: v${licInfo.license.latestAppVersion}`}
                actions={
                  <Button size="sm" variant="primary" onClick={() => setTab("updates")}>
                    Open Automated Updates
                  </Button>
                }
              >
                You are running v{licInfo.license.currentAppVersion || "—"}. Use{" "}
                <strong>Updates &amp; Auto-Restart</strong> for 1-click Docker update &amp; daily auto-updates, or run{" "}
                <code>./upgrade.sh</code> on the host.
                {licInfo.license.releaseNotesUrl ? (
                  <>
                    {" "}
                    <a href={licInfo.license.releaseNotesUrl} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>
                      View release notes
                    </a>
                  </>
                ) : null}
              </Alert>
            ) : null}
            <Grid cols={4}>
              <KpiCard
                label="License Status"
                value={
                  <Badge tone={licenseTone(licInfo.license.mode)} auto>
                    {licInfo.license.status} ({licInfo.license.mode})
                  </Badge>
                }
              />
              <KpiCard label="Valid Until" value={licInfo.license.validUntil?.slice(0, 10) ?? "—"} />
              <KpiCard
                label="Active Seats"
                value={`${licInfo.activeUsers} / ${licInfo.license.lease?.maxUsers ?? "—"}`}
              />
              <KpiCard
                label="Active Branches"
                value={`${licInfo.activeBranches} / ${licInfo.license.lease?.maxBranches ?? "—"}`}
              />
            </Grid>

            <Card style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>Live JBT Online License Binding &amp; Diagnostics</h2>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Button onClick={() => void downloadDiagnostics()}>
                    Download Redacted Diagnostics
                  </Button>
                  <Button variant="primary" onClick={() => void refreshLicense()}>
                    Re-verify with Justxsystems Now
                  </Button>
                </div>
              </div>
              <div style={{ fontSize: 13, display: "grid", gap: 4 }}>
                <div>
                  Installation ID: <code>{licInfo.installationId}</code> · Hardware Fingerprint:{" "}
                  <code>{licInfo.fingerprintPrefix}…</code>
                </div>
                <div>
                  License Server: <code>{licInfo.licenseServerUrl}</code> · Outage Grace Window:{" "}
                  <strong>{licInfo.license.lease?.graceHours ?? 0} hours</strong>
                </div>
                <div>
                  Last Online Verification:{" "}
                  <strong>
                    {licInfo.license.lastOnlineVerifiedAt
                      ? new Date(licInfo.license.lastOnlineVerifiedAt).toLocaleString()
                      : "Never"}
                  </strong>
                </div>
              </div>
              <form onSubmit={replaceLicenseKey} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 300px" }}>
                  <Field label="Update / Renew Activation Key">
                    {({ id }) => (
                      <Input
                        id={id}
                        value={newLicenseKey}
                        onChange={(e) => setNewLicenseKey(e.target.value)}
                        placeholder="JBT-IMS-XXXX-XXXX-XXXX-XXXX"
                      />
                    )}
                  </Field>
                </div>
                <Button type="submit">Activate New Key</Button>
              </form>
            </Card>
          </div>
        ) : null}

        {tab === "sso" ? (
          <div style={{ display: "grid", gap: 16 }}>
            <Card style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 15 }}>Require Corporate SSO for Employees (SSO-Only Mode)</h2>
                <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 12 }}>
                  When enabled, standard users must sign in via OIDC or SAML 2.0. Break-glass local admins can always sign in via <code>/login?local=1</code>.
                </p>
              </div>
              <Switch checked={ssoOnly} onChange={(v) => void toggleSsoOnly(v)} aria-label="Enable SSO-Only mode" />
            </Card>

            <Card style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 15 }}>
                    Break-Glass Admin Two-Factor Authentication (TOTP MFA){" "}
                    <Badge tone={mfaEnabled ? "emerald" : "amber"} auto>
                      {mfaEnabled ? "Enabled" : "Not Enabled"}
                    </Badge>
                  </h2>
                  <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 12 }}>
                    Protect your local emergency break-glass account with Google Authenticator, Microsoft Authenticator, or 1Password.
                  </p>
                </div>
                {mfaEnabled ? (
                  <Button size="sm" variant="destructive" onClick={() => void disableMfa()}>
                    Disable MFA
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" onClick={() => void startMfaSetup()}>
                    Enroll Authenticator App
                  </Button>
                )}
              </div>
              {mfaSecret ? (
                <form onSubmit={confirmMfaEnable} style={{ display: "grid", gap: 10, paddingTop: 8, borderTop: "1px solid var(--bos-border, #e2e8f0)" }}>
                  <div style={{ fontSize: 13 }}>
                    1. Add this setup key to your Authenticator app: <code>{mfaSecret}</code>
                  </div>
                  <div style={{ fontSize: 12, wordBreak: "break-all" }} className="bos-text-muted">
                    otpauth URI: <code>{mfaOtpauthUrl}</code>
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <Input
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="Enter 6-digit code"
                      maxLength={8}
                      required
                      style={{ maxWidth: 180 }}
                      aria-label="6-digit TOTP verification code"
                    />
                    <Button type="submit" variant="primary" size="sm">
                      Verify &amp; Activate MFA
                    </Button>
                  </div>
                </form>
              ) : null}
            </Card>

            <Card style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>Configured Identity Providers</h2>
                <Button variant="primary" onClick={() => setSsoDialogOpen(true)}>
                  + Add OIDC / SAML Provider
                </Button>
              </div>
              {providers.length === 0 ? (
                <p className="bos-text-muted" style={{ fontSize: 13 }}>
                  No SSO providers configured yet. Add Microsoft Entra ID, Google Workspace, Okta, Keycloak, or any SAML 2.0 IdP.
                </p>
              ) : (
                <div style={{ display: "grid", gap: 12 }}>
                  {providers.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        padding: 14,
                        borderRadius: 10,
                        border: "1px solid var(--bos-border, #e2e8f0)",
                        display: "grid",
                        gap: 8,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <strong>{p.name}</strong>
                          <Badge tone="blue" auto>
                            {p.protocol.toUpperCase()}
                          </Badge>
                          <Badge tone="neutral" auto>
                            AuthZ: {p.authzMode === "sso_synced" ? "Full SSO Group Sync" : "Hybrid (Local RBAC)"}
                          </Badge>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <Button size="sm" onClick={() => void testSsoProvider(p.id)}>
                            Test Connection
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => void deleteSsoProvider(p.id)}>
                            Remove
                          </Button>
                        </div>
                      </div>
                      <div style={{ fontSize: 12, display: "grid", gap: 2 }}>
                        {Object.entries(p.endpoints).map(([k, v]) => (
                          <div key={k}>
                            {k}: <code>{v}</code>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        ) : null}

        {tab === "users" ? (
          <div style={{ display: "grid", gap: 16 }}>
            <Card style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>Company Branches / Tenants &amp; Logo</h2>
                <div style={{ display: "flex", gap: 8 }}>
                  <Button
                    size="sm"
                    disabled={logoBusyBranchId !== null}
                    onClick={() => void syncLogoFromJbtOnline()}
                  >
                    {logoBusyBranchId === -1 ? "Syncing…" : "Sync Logo from JBT Online"}
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => setBranchDialogOpen(true)}>
                    + Add Branch
                  </Button>
                </div>
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e5e7eb)" }}>
                    <th style={{ padding: 8 }}>Logo</th>
                    <th style={{ padding: 8 }}>Branch Name</th>
                    <th style={{ padding: 8 }}>GSTIN</th>
                    <th style={{ padding: 8 }}>Status</th>
                    <th style={{ padding: 8 }}>Company Logo</th>
                  </tr>
                </thead>
                <tbody>
                  {branches.map((b) => (
                    <tr key={b.id} style={{ borderBottom: "1px solid var(--bos-border-subtle, #f1f5f9)" }}>
                      <td style={{ padding: 8, width: 52 }}>
                        {b.logoUrl ? (
                          <img
                            src={publicAssetUrl(b.logoUrl)}
                            alt={b.businessName}
                            style={{
                              width: 36,
                              height: 36,
                              objectFit: "contain",
                              borderRadius: 8,
                              background: "#fff",
                              border: "1px solid var(--bos-border, #e5e7eb)",
                              padding: 3,
                            }}
                          />
                        ) : (
                          <span className="bos-text-muted" style={{ fontSize: 11 }}>None</span>
                        )}
                      </td>
                      <td style={{ padding: 8 }}>
                        <strong>{b.businessName}</strong> {b.isDefault ? "(Default)" : ""}
                      </td>
                      <td style={{ padding: 8 }}>{b.gstin || "—"}</td>
                      <td style={{ padding: 8 }}>
                        <Badge tone={b.active ? "emerald" : "neutral"}>{b.active ? "active" : "inactive"}</Badge>
                      </td>
                      <td style={{ padding: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <label
                            className="bos-btn bos-btn-secondary"
                            style={{ cursor: logoBusyBranchId === b.id ? "wait" : "pointer", fontSize: 12, padding: "4px 10px" }}
                          >
                            {logoBusyBranchId === b.id ? "Saving…" : b.logoUrl ? "Replace Logo" : "Upload Logo"}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                              style={{ display: "none" }}
                              disabled={logoBusyBranchId !== null}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                if (f) void uploadBranchLogo(b.id, f);
                              }}
                            />
                          </label>
                          {b.logoUrl ? (
                            <Button
                              size="sm"
                              disabled={logoBusyBranchId !== null}
                              onClick={() => void clearBranchLogo(b.id)}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            <Card style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>Users (Local & SSO Provisioned)</h2>
                <Button size="sm" variant="primary" onClick={() => setUserDialogOpen(true)}>
                  + Add Local User
                </Button>
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e5e7eb)" }}>
                    <th style={{ padding: 8 }}>Name</th>
                    <th style={{ padding: 8 }}>Employee ID</th>
                    <th style={{ padding: 8 }}>Work email</th>
                    <th style={{ padding: 8 }}>Role</th>
                    <th style={{ padding: 8 }}>Apps</th>
                    <th style={{ padding: 8 }}>Auth Source</th>
                    <th style={{ padding: 8 }}>Status</th>
                    <th style={{ padding: 8 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const scopeVal: "all" | "ims" | "bos" =
                      u.allowedProducts?.length === 1 ? u.allowedProducts[0] : "all";
                    return (
                    <tr key={u.id} style={{ borderBottom: "1px solid var(--bos-border-subtle, #f1f5f9)" }}>
                      <td style={{ padding: 8 }}>
                        {u.name || "—"} {u.isLocalAdmin ? <Badge tone="amber" auto>Break-Glass</Badge> : null}
                      </td>
                      <td style={{ padding: 8 }}>{u.employeeId || "—"}</td>
                      <td style={{ padding: 8 }}>{u.email}</td>
                      <td style={{ padding: 8 }}>{u.role}</td>
                      <td style={{ padding: 8 }}>
                        {u.isLocalAdmin ? (
                          <Badge tone="neutral" auto>All</Badge>
                        ) : (
                          <Select
                            aria-label={`App access for ${u.email}`}
                            value={scopeVal}
                            onChange={(e) => void updateUserProducts(u, e.target.value as "all" | "ims" | "bos")}
                          >
                            <option value="all">All Licensed</option>
                            <option value="ims">IMS Only</option>
                            <option value="bos">BOS Only</option>
                          </Select>
                        )}
                      </td>
                      <td style={{ padding: 8 }}>{u.authSource.toUpperCase()}</td>
                      <td style={{ padding: 8 }}>
                        <Badge tone={u.active ? "emerald" : "coral"}>{u.active ? "active" : "disabled"}</Badge>
                      </td>
                      <td style={{ padding: 8 }}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {u.authSource === "local" &&
                          u.active &&
                          (user?.role === "owner" ||
                            u.id === user?.id ||
                            !(u.role === "owner" || u.role === "admin" || u.isLocalAdmin)) ? (
                            <Button size="sm" onClick={() => openPasswordReset(u)}>
                              Reset password
                            </Button>
                          ) : null}
                          {!u.isLocalAdmin ? (
                            <Button size="sm" onClick={() => void toggleUserActive(u)}>
                              {u.active ? "Disable" : "Enable"}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>

            <Card style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16 }}>Active User Sessions ({sessions.length})</h2>
                  <p className="bos-text-muted" style={{ margin: "2px 0 0", fontSize: 12 }}>
                    Instantly terminate stolen or stale sessions. Disabling a user also revokes all their sessions automatically.
                  </p>
                </div>
                {sessions.length > 1 ? (
                  <Button size="sm" variant="destructive" onClick={() => void revokeAllOtherSessions()}>
                    Revoke All Other Sessions
                  </Button>
                ) : null}
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e5e7eb)" }}>
                    <th style={{ padding: 6 }}>User</th>
                    <th style={{ padding: 6 }}>Method</th>
                    <th style={{ padding: 6 }}>IP</th>
                    <th style={{ padding: 6 }}>Expires</th>
                    <th style={{ padding: 6 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} style={{ borderBottom: "1px solid var(--bos-border-subtle, #f1f5f9)" }}>
                      <td style={{ padding: 6 }}>
                        <strong>{s.email}</strong> ({s.role}){" "}
                        {s.isCurrent ? <Badge tone="emerald" auto>Current</Badge> : null}
                      </td>
                      <td style={{ padding: 6 }}>{s.authMethod.toUpperCase()}</td>
                      <td style={{ padding: 6 }}>{s.ip || "—"}</td>
                      <td style={{ padding: 6 }}>{s.expiresAt ? new Date(s.expiresAt).toLocaleString() : "—"}</td>
                      <td style={{ padding: 6 }}>
                        {!s.isCurrent ? (
                          <Button size="sm" variant="destructive" onClick={() => void revokeSession(s.id)}>
                            Revoke
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        ) : null}

        {tab === "smtp" ? (
          <div style={{ display: "grid", gap: 16 }}>
            <Card style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Direct SMTP (TLS / STARTTLS) & Email Relay</h2>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 12 }}>
                Connect directly to your corporate SMTP server (Microsoft 365, Google Workspace, Amazon SES, Postfix) with zero JBT cloud dependency, or specify an internal email relay webhook.
              </p>
              <form onSubmit={saveSmtp} style={{ display: "grid", gap: 12 }}>
                <FormGrid>
                  <Field label="SMTP Host">
                    {({ id }) => <Input id={id} value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.office365.com" />}
                  </Field>
                  <Field label="SMTP Port">
                    {({ id }) => <Input id={id} type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} placeholder="587" />}
                  </Field>
                  <Field label="SMTP Username">
                    {({ id }) => <Input id={id} value={smtpUsername} onChange={(e) => setSmtpUsername(e.target.value)} placeholder="erp@company.com" />}
                  </Field>
                  <Field label={smtpHasPassword ? "SMTP Password (saved — leave blank to keep)" : "SMTP Password"}>
                    {({ id }) => <Input id={id} type="password" value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value)} />}
                  </Field>
                  <Field label="From Email">
                    {({ id }) => <Input id={id} type="email" value={smtpFromEmail} onChange={(e) => setSmtpFromEmail(e.target.value)} />}
                  </Field>
                  <Field label="From Name">
                    {({ id }) => <Input id={id} value={smtpFromName} onChange={(e) => setSmtpFromName(e.target.value)} />}
                  </Field>
                  <Field label="Fallback Email Relay Webhook URL (optional)" full>
                    {({ id }) => (
                      <Input
                        id={id}
                        value={smtpWebhookUrl}
                        onChange={(e) => setSmtpWebhookUrl(e.target.value)}
                        placeholder="https://mail-relay.internal/send"
                      />
                    )}
                  </Field>
                </FormGrid>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Switch checked={smtpSecure} onChange={setSmtpSecure} aria-label="Use implicit TLS (port 465)" />
                  <span style={{ fontSize: 13 }}>Use implicit TLS/SSL (Port 465; leave off for STARTTLS on Port 587)</span>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <Button type="submit" variant="primary">
                    Save Email Settings
                  </Button>
                  <Input
                    value={smtpTestTo}
                    onChange={(e) => setSmtpTestTo(e.target.value)}
                    placeholder={user.email}
                    style={{ maxWidth: 240 }}
                    aria-label="Test email recipient"
                  />
                  <Button type="button" onClick={() => void sendTestSmtp()}>
                    Send Test Email
                  </Button>
                </div>
              </form>
            </Card>

            <Card style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Customer-Owned WhatsApp Business Cloud API</h2>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 12 }}>
                Connect your own Meta WhatsApp Business Cloud API credentials to send IMS quotations, invoices, and PDFs directly from this server.
              </p>
              <form onSubmit={saveWhatsApp} style={{ display: "grid", gap: 12 }}>
                <FormGrid>
                  <Field label="Meta Phone Number ID">
                    {({ id }) => <Input id={id} value={waPhoneNumberId} onChange={(e) => setWaPhoneNumberId(e.target.value)} placeholder="102938475610293" />}
                  </Field>
                  <Field label={waHasAccessToken ? "Permanent Access Token (saved — blank to keep)" : "Permanent Access Token"}>
                    {({ id }) => <Input id={id} type="password" value={waAccessToken} onChange={(e) => setWaAccessToken(e.target.value)} placeholder="EAAG..." />}
                  </Field>
                  <Field label="Graph API Version">
                    {({ id }) => <Input id={id} value={waApiVersion} onChange={(e) => setWaApiVersion(e.target.value)} placeholder="v21.0" />}
                  </Field>
                  <Field label="Default Country Code">
                    {({ id }) => <Input id={id} value={waCountryCode} onChange={(e) => setWaCountryCode(e.target.value)} placeholder="91" />}
                  </Field>
                  <Field label="Alternative Internal WhatsApp Gateway Webhook (optional)" full>
                    {({ id }) => <Input id={id} value={waWebhookUrl} onChange={(e) => setWaWebhookUrl(e.target.value)} placeholder="https://wa-gateway.internal/send" />}
                  </Field>
                </FormGrid>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <Button type="submit" variant="primary">
                    Save WhatsApp Settings
                  </Button>
                  <Input
                    value={waTestPhone}
                    onChange={(e) => setWaTestPhone(e.target.value)}
                    placeholder="9876543210"
                    style={{ maxWidth: 200 }}
                    aria-label="Test WhatsApp phone number"
                  />
                  <Button type="button" onClick={() => void sendTestWhatsApp()}>
                    Send Test WhatsApp
                  </Button>
                </div>
              </form>
            </Card>

            <Card style={{ display: "grid", gap: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Recent On-Premise Audit Log</h2>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--bos-border, #e5e7eb)" }}>
                    <th style={{ padding: 6 }}>Time</th>
                    <th style={{ padding: 6 }}>Actor</th>
                    <th style={{ padding: 6 }}>Action</th>
                    <th style={{ padding: 6 }}>Entity</th>
                    <th style={{ padding: 6 }}>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id} style={{ borderBottom: "1px solid var(--bos-border-subtle, #f1f5f9)" }}>
                      <td style={{ padding: 6 }}>{new Date(a.created_at).toLocaleString()}</td>
                      <td style={{ padding: 6 }}>{a.actor_email || "system"}</td>
                      <td style={{ padding: 6 }}>{a.action}</td>
                      <td style={{ padding: 6 }}>
                        {a.entity_type} #{a.entity_id}
                      </td>
                      <td style={{ padding: 6 }}>{a.ip || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        ) : null}

        {/* Add SSO Provider Dialog */}
        <Dialog open={ssoDialogOpen} onClose={() => setSsoDialogOpen(false)} title="Add Organization SSO Provider" wide>
          <form onSubmit={createSsoProvider} style={{ display: "grid", gap: 12 }}>
            <FormGrid>
              <Field label="Protocol">
                {({ id }) => (
                  <Select id={id} value={ssoProtocol} onChange={(e) => setSsoProtocol(e.target.value as "oidc" | "saml")}>
                    <option value="oidc">OIDC (Entra ID / Google Workspace / Okta / Keycloak)</option>
                    <option value="saml">SAML 2.0 (ADFS / Okta / Entra Enterprise App)</option>
                  </Select>
                )}
              </Field>
              <Field label="Slug (URL key)">
                {({ id }) => <Input id={id} value={ssoSlug} onChange={(e) => setSsoSlug(e.target.value)} placeholder="entra" required />}
              </Field>
              <Field label="Display Name">
                {({ id }) => <Input id={id} value={ssoName} onChange={(e) => setSsoName(e.target.value)} placeholder="Microsoft Entra ID" required />}
              </Field>
              <Field label="Authorization Mode">
                {({ id }) => (
                  <Select id={id} value={ssoAuthzMode} onChange={(e) => setSsoAuthzMode(e.target.value as "sso_synced" | "hybrid")}>
                    <option value="sso_synced">Full SSO Sync (Map IdP Groups → Roles & Branches)</option>
                    <option value="hybrid">Hybrid (SSO Login + Local ERP RBAC)</option>
                  </Select>
                )}
              </Field>
              <Field label="Default Fallback Role">
                {({ id }) => (
                  <Select id={id} value={ssoDefaultRole} onChange={(e) => setSsoDefaultRole(e.target.value as "viewer" | "staff" | "admin" | "owner")}>
                    <option value="viewer">Viewer</option>
                    <option value="staff">Staff</option>
                    <option value="admin">Admin</option>
                    <option value="owner">Owner</option>
                  </Select>
                )}
              </Field>

              {ssoProtocol === "oidc" ? (
                <>
                  <Field label="OIDC Issuer URL" full>
                    {({ id }) => (
                      <Input
                        id={id}
                        type="url"
                        value={oidcIssuer}
                        onChange={(e) => setOidcIssuer(e.target.value)}
                        placeholder="https://login.microsoftonline.com/<tenant-id>/v2.0"
                        required
                      />
                    )}
                  </Field>
                  <Field label="Client ID">
                    {({ id }) => <Input id={id} value={oidcClientId} onChange={(e) => setOidcClientId(e.target.value)} required />}
                  </Field>
                  <Field label="Client Secret">
                    {({ id }) => <Input id={id} type="password" value={oidcClientSecret} onChange={(e) => setOidcClientSecret(e.target.value)} />}
                  </Field>
                  <Field label="Groups Claim Name">
                    {({ id }) => <Input id={id} value={oidcGroupsClaim} onChange={(e) => setOidcGroupsClaim(e.target.value)} />}
                  </Field>
                </>
              ) : (
                <>
                  <Field label="IdP SSO URL (HTTP-Redirect)" full>
                    {({ id }) => <Input id={id} type="url" value={samlIdpSsoUrl} onChange={(e) => setSamlIdpSsoUrl(e.target.value)} required />}
                  </Field>
                  <Field label="IdP Entity ID (optional)" full>
                    {({ id }) => <Input id={id} value={samlIdpEntityId} onChange={(e) => setSamlIdpEntityId(e.target.value)} />}
                  </Field>
                  <Field label="IdP X.509 Signing Certificate (PEM)" full>
                    {({ id }) => <Textarea id={id} rows={4} value={samlCertPem} onChange={(e) => setSamlCertPem(e.target.value)} required />}
                  </Field>
                </>
              )}

              <Field label="Group → Role Mappings (one per line: Group=role, Group=role:ims_role, or Group=role@ims|bos)" full>
                {({ id }) => <Textarea id={id} rows={3} value={roleMappingText} onChange={(e) => setRoleMappingText(e.target.value)} />}
              </Field>
            </FormGrid>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" onClick={() => setSsoDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Save SSO Provider
              </Button>
            </div>
          </form>
        </Dialog>

        {/* Add Local User Dialog */}
        <Dialog open={userDialogOpen} onClose={() => setUserDialogOpen(false)} title="Add Local User">
          <form onSubmit={createUser} style={{ display: "grid", gap: 12 }}>
            <FormGrid>
              <Field label="Full Name">
                {({ id }) => <Input id={id} value={uName} onChange={(e) => setUName(e.target.value)} required />}
              </Field>
              <Field label="Employee ID">
                {({ id }) => <Input id={id} value={uEmployeeId} onChange={(e) => setUEmployeeId(e.target.value)} required />}
              </Field>
              <Field label="Work email">
                {({ id }) => <Input id={id} type="email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} required />}
              </Field>
              <Field label="Role">
                {({ id }) => (
                  <Select id={id} value={uRole} onChange={(e) => setURole(e.target.value as "viewer" | "staff" | "admin" | "owner")}>
                    <option value="viewer">Viewer</option>
                    <option value="staff">Staff</option>
                    <option value="admin">Admin</option>
                    <option value="owner">Owner</option>
                  </Select>
                )}
              </Field>
              <Field label="Allowed Apps (Suite Mode)">
                {({ id }) => (
                  <Select id={id} value={uProductScope} onChange={(e) => setUProductScope(e.target.value as "all" | "ims" | "bos")}>
                    <option value="all">All Licensed Apps</option>
                    <option value="ims">IMS Only</option>
                    <option value="bos">BOS Only</option>
                  </Select>
                )}
              </Field>
              <Field label="Password (min 8 chars)" full>
                {({ id }) => <Input id={id} type="password" minLength={8} value={uPassword} onChange={(e) => setUPassword(e.target.value)} required />}
              </Field>
            </FormGrid>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" onClick={() => setUserDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Create User
              </Button>
            </div>
          </form>
        </Dialog>

        {/* Reset Password Dialog */}
        <Dialog
          open={Boolean(resetTarget)}
          onClose={() => setResetTarget(null)}
          title={resetResult ? "Reset link ready" : "Reset password"}
          description={
            resetTarget
              ? resetResult
                ? `Share this one-time link with ${resetTarget.email}. It works once and signs them out everywhere when used.`
                : `Create a secure one-time link so ${resetTarget.email} can choose a new password.`
              : undefined
          }
          icon={{ tone: resetResult ? "emerald" : "blue", name: resetResult ? "check" : "lock" }}
          actions={
            resetResult ? (
              <>
                <Button onClick={() => setResetTarget(null)}>Done</Button>
                <Button variant="primary" onClick={() => void copyResetLink()}>
                  {resetCopied ? "Copied" : "Copy link"}
                </Button>
              </>
            ) : (
              <>
                <Button onClick={() => setResetTarget(null)}>Cancel</Button>
                <Button variant="primary" disabled={resetBusy} onClick={() => void issuePasswordReset()}>
                  {resetBusy ? "Creating…" : resetSendEmail ? "Create & email link" : "Create link"}
                </Button>
              </>
            )
          }
        >
          <div className="pr-dialog-body">
            {resetResult ? (
              <>
                <div className="pr-code">
                  <code>{resetResult.link}</code>
                </div>
                <p className="pr-dialog-meta">
                  Valid until {new Date(resetResult.expiresAt).toLocaleString()}. Anyone with this link can set the password, so
                  send it privately.
                </p>
                {resetResult.emailed ? (
                  <Alert tone="emerald" title="Emailed">
                    A copy was sent to {resetTarget?.email}.
                  </Alert>
                ) : null}
                {resetResult.skipped ? (
                  <Alert tone="amber" title="Not emailed">
                    {resetResult.skipped}
                  </Alert>
                ) : null}
              </>
            ) : resetEmailAvailable ? (
              <label className="pr-dialog-check">
                <input type="checkbox" checked={resetSendEmail} onChange={(e) => setResetSendEmail(e.target.checked)} />
                Email the link to {resetTarget?.email}
              </label>
            ) : (
              <p className="pr-dialog-meta">Email delivery is not configured, so you will get a link to share yourself.</p>
            )}
          </div>
        </Dialog>

        {/* Add Branch Dialog */}
        <Dialog open={branchDialogOpen} onClose={() => setBranchDialogOpen(false)} title="Add Company Branch">
          <form onSubmit={createBranch} style={{ display: "grid", gap: 12 }}>
            <FormGrid>
              <Field label="Branch / Entity Name" full>
                {({ id }) => <Input id={id} value={bName} onChange={(e) => setBName(e.target.value)} required />}
              </Field>
              <Field label="GSTIN (optional)" full>
                {({ id }) => <Input id={id} value={bGstin} onChange={(e) => setBGstin(e.target.value)} />}
              </Field>
            </FormGrid>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" onClick={() => setBranchDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Add Branch
              </Button>
            </div>
          </form>
        </Dialog>

        <Footnote>Justxsystems On-Premise IT Administration Console</Footnote>
      </main>
    </BosRoot>
  );
}
