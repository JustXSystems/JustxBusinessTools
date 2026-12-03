"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { BOS_TOOL_ID, isBosLive } from "@/lib/bos-app/handoff";
import { isProductEnabled } from "@/lib/deployment-mode";
import type { SessionUser } from "@/lib/types/auth";

/** Catalog / licence id of the IMS-Dealer tool (the SKU is `imsdealer`; BOS is `bos`). */
const IMS_TOOL_ID = "imsdealer";

export type WorkspaceNavState = {
  visible: boolean;
  showIms: boolean;
  showBos: boolean;
  showHome: boolean;
  homeLabel: string;
  showOnPremAdmin: boolean;
  branches: Array<{ id: number; businessName: string; gstin: string | null }>;
  showBranchSwitcher: boolean;
};

/** Pure helper computing which switcher controls should render for a signed-in user (SaaS or On-Prem). */
export function computeWorkspaceNavState(input: {
  user: Pick<
    SessionUser,
    "deploymentMode" | "product" | "license" | "allowedProducts" | "isOnPremAdmin" | "isPlatformAdmin" | "branches"
  > | null;
  currentApp: "ims" | "bos";
  catalog?: ReadonlyArray<{ id: string; available: boolean }> | null;
  /**
   * SaaS: tool ids the active business profile is licensed for (`config.licensedToolIds`). The switcher offers the
   * *other* app only when it is in this list — absent/empty means "not licensed". On-Premise ignores it (the signed
   * lease and the user's `allowedProducts` decide there).
   */
  licensedToolIds?: ReadonlyArray<string> | null;
  env?: Record<string, string | undefined>;
}): WorkspaceNavState {
  const { user, currentApp, catalog, licensedToolIds, env } = input;
  if (!user) {
    return {
      visible: false,
      showIms: false,
      showBos: false,
      showHome: false,
      homeLabel: "Home",
      showOnPremAdmin: false,
      branches: [],
      showBranchSwitcher: false,
    };
  }

  const activeBranches = (user.branches ?? []).filter((b) => !b.archivedAt && (!b.approvalStatus || b.approvalStatus === "approved"));
  const showBranchSwitcher = activeBranches.length > 1;
  const isOnPrem = user.deploymentMode === "onprem";

  let showIms = false;
  let showBos = false;

  if (isOnPrem) {
    const runtimeProduct = user.license?.product ?? user.product ?? null;
    const allowed = Array.isArray(user.allowedProducts) ? user.allowedProducts : null;
    showIms = isProductEnabled("ims", env, runtimeProduct) && (!allowed || allowed.includes("ims"));
    showBos = isProductEnabled("bos", env, runtimeProduct) && (!allowed || allowed.includes("bos"));
  } else {
    const imsInCatalog = catalog ? catalog.some((c) => c.id === "imsdealer" && c.available) : true;
    const bosInCatalog = Boolean(user.isPlatformAdmin) || isBosLive(catalog);
    const allowed = Array.isArray(user.allowedProducts) ? user.allowedProducts : null;
    // The app you are in is always yours; the *other* one is offered only when it is licensed for this profile.
    const licensed = (toolId: string) => Boolean(user.isPlatformAdmin) || Boolean(licensedToolIds?.includes(toolId));
    showIms = (currentApp === "ims" || ((imsInCatalog || Boolean(user.isPlatformAdmin)) && licensed(IMS_TOOL_ID))) && (!allowed || allowed.includes("ims"));
    showBos = (currentApp === "bos" || (bosInCatalog && licensed(BOS_TOOL_ID))) && (!allowed || allowed.includes("bos"));
  }

  const hasBothApps = showIms && showBos;
  const showHome = !isOnPrem || hasBothApps;
  const homeLabel = isOnPrem ? "Suite Home" : "JBT Home";
  const showOnPremAdmin = isOnPrem && Boolean(user.isOnPremAdmin);
  const visible = hasBothApps || showBranchSwitcher || showHome || showOnPremAdmin;

  return {
    visible,
    showIms,
    showBos,
    showHome,
    homeLabel,
    showOnPremAdmin,
    branches: activeBranches.map((b) => ({ id: b.id, businessName: b.businessName, gstin: b.gstin })),
    showBranchSwitcher,
  };
}

/**
 * Compact cross-app (IMS <-> BOS) & multi-branch switcher bar rendered at the top of
 * standalone IMS and BOS apps in both JBT SaaS and On-Premise deployments.
 */
export function ErpWorkspaceBar({ currentApp }: { currentApp: "ims" | "bos" }) {
  const { user, switchBranch } = useAuth();
  const { config } = usePlatformConfig();
  const [switching, setSwitching] = useState(false);

  const nav = computeWorkspaceNavState({
    user,
    currentApp,
    catalog: config?.catalog ?? null,
    licensedToolIds: config?.licensedToolIds ?? null,
  });

  if (!user || !nav.visible) return null;

  const onBranchChange = async (nextId: number) => {
    if (!nextId || nextId === user.businessProfileId || switching) return;
    setSwitching(true);
    try {
      await switchBranch(nextId);
    } finally {
      setSwitching(false);
    }
  };

  const pillStyle = (active: boolean) => ({
    padding: "3px 10px",
    borderRadius: 6,
    fontSize: 12,
    fontWeight: active ? 700 : 500,
    textDecoration: "none",
    background: active ? "var(--bos-accent, #0f172a)" : "transparent",
    color: active ? "#ffffff" : "var(--bos-text, #1e293b)",
    border: active ? "1px solid transparent" : "1px solid var(--bos-border, #cbd5e1)",
    lineHeight: "18px",
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
  });

  return (
    <nav
      aria-label="ERP Workspace Switcher"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 8,
        padding: "5px 14px",
        fontSize: 12,
        background: "var(--bos-surface, #ffffff)",
        borderBottom: "1px solid var(--bos-border, #e2e8f0)",
        color: "var(--bos-text, #0f172a)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        {user.organizationName ? (
          <span
            style={{
              fontWeight: 600,
              color: "var(--bos-text-muted, #475569)",
              marginRight: 4,
            }}
          >
            {user.organizationName}
          </span>
        ) : null}

        {nav.showIms && nav.showBos ? (
          <>
            <Link href="/ims" style={pillStyle(currentApp === "ims")} aria-current={currentApp === "ims" ? "page" : undefined}>
              IMS
            </Link>
            <Link href="/bos" style={pillStyle(currentApp === "bos")} aria-current={currentApp === "bos" ? "page" : undefined}>
              BOS
            </Link>
          </>
        ) : null}

        {nav.showHome ? (
          <Link href="/" style={pillStyle(false)}>
            {nav.homeLabel}
          </Link>
        ) : null}

        {nav.showOnPremAdmin ? (
          <Link href="/onprem-admin" style={pillStyle(false)}>
            IT Admin
          </Link>
        ) : null}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {nav.showBranchSwitcher ? (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <span style={{ color: "var(--bos-text-muted, #64748b)" }}>Branch:</span>
            <select
              aria-label="Active branch"
              value={String(user.businessProfileId)}
              disabled={switching}
              onChange={(e) => void onBranchChange(Number(e.target.value))}
              style={{
                fontSize: 12,
                padding: "3px 8px",
                borderRadius: 6,
                border: "1px solid var(--bos-border, #cbd5e1)",
                background: "var(--bos-surface, #ffffff)",
                color: "inherit",
                maxWidth: 260,
              }}
            >
              {nav.branches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.businessName}
                  {b.gstin ? ` (${b.gstin})` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : nav.branches.length === 1 ? (
          <span style={{ color: "var(--bos-text-muted, #64748b)", fontSize: 12 }}>
            {nav.branches[0].businessName}
            {nav.branches[0].gstin ? ` · ${nav.branches[0].gstin}` : ""}
          </span>
        ) : null}
      </div>
    </nav>
  );
}
