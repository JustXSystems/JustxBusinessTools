"use client";

import "./ims-app.css";

import { useEffect, type ReactNode } from "react";
import { BosRoot, Footnote } from "@/components/bos";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToolIconConfig, useToolName } from "@/components/config/ConfigProvider";
import { useActiveColorMode, useDynamicToolFavicon } from "@/components/common/ToolIconMark";
import { isImageIcon, resolveIconAssetUrl, resolveToolIconSource } from "@/lib/tool-icons";
import { ImpersonationBanner } from "@/components/layout/ImpersonationBanner";
import { ErpWorkspaceBar } from "@/components/layout/ErpWorkspaceBar";
import { OnPremLicenseBanner } from "@/components/onprem/OnPremLicenseBanner";
import { OnPremSsoButtons } from "@/components/onprem/OnPremSsoButtons";
import { api } from "@/lib/api";
import { publicAssetUrl, withBasePath } from "@/lib/base-path";
import { clearSubscriptionSnapshot } from "@/lib/subscription-cache";
import { clearToolCart } from "@/lib/tool-cart";
import { IMS_LOGO, ImsApp } from "./ImsApp";

function Gate({ children, productName, logoSrc }: { children: ReactNode; productName: string; logoSrc: string }) {
  return (
    <BosRoot skin="ims" canvas className="ims-standalone">
      <main className="ims-gate">
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset under the app base path */}
        <img className="ims-gate-logo" src={logoSrc} alt={productName} />
        {children}
        <Footnote>{productName} · © 2026 Justxsystems. All Rights Reserved.</Footnote>
      </main>
    </BosRoot>
  );
}

/** `/ims` — Justxsystems IMS-Dealer as a full-screen app. Sign-in is the shared JBT login; access is enforced by `/api/ims`. */
export function ImsStandalone() {
  const { user, loading, refresh } = useAuth();
  const productName = useToolName("imsdealer", "Justxsystems IMS");
  const iconCfg = useToolIconConfig("imsdealer");
  const colorMode = useActiveColorMode();
  const resolvedIcon = resolveToolIconSource(iconCfg, IMS_LOGO, { theme: colorMode, size: "lg" });
  const logoSrc = isImageIcon(resolvedIcon) ? resolveIconAssetUrl(resolvedIcon) : publicAssetUrl(IMS_LOGO);
  useDynamicToolFavicon("imsdealer", "/icons/IMS/favicon.ico");

  useEffect(() => {
    document.title = productName;
  }, [productName]);

  const signOut = async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      clearSubscriptionSnapshot();
      clearToolCart();
      await refresh();
    }
  };

  if (loading) {
    return (
      <Gate productName={productName} logoSrc={logoSrc}>
        <p className="bos-text-muted">Setting up your workspace…</p>
      </Gate>
    );
  }

  if (!user) {
    return (
      <Gate productName={productName} logoSrc={logoSrc}>
        <div className="ims-gate-card" style={{ display: "grid", gap: 12 }}>
          <h2 style={{ margin: "0 0 2px", fontSize: 22, fontWeight: 600 }}>
            Welcome to {productName}
          </h2>
          <p className="bos-text-muted" style={{ margin: "0 0 6px" }}>
            Inventory, purchasing, GST sales and collections for dealers. Sign in to continue.
          </p>
          <OnPremSsoButtons redirectTo="/ims" />
          <a className="bos-btn bos-btn-primary bos-btn-block" href={withBasePath("/login?next=/ims")}>
            Sign in
          </a>
        </div>
      </Gate>
    );
  }

  if (user.allowedProducts && !user.allowedProducts.includes("ims")) {
    return (
      <Gate productName={productName} logoSrc={logoSrc}>
        <div className="ims-gate-card" style={{ display: "grid", gap: 12 }}>
          <h2 style={{ margin: "0 0 2px", fontSize: 20, fontWeight: 600 }}>IMS access not assigned</h2>
          <p className="bos-text-muted" style={{ margin: "0 0 6px" }}>
            Your account does not have permission to open {productName}. Ask your IT administrator to grant IMS access.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
            {user.allowedProducts.includes("bos") ? (
              <a className="bos-btn bos-btn-primary" href={withBasePath("/bos")}>
                Open BOS
              </a>
            ) : null}
            <button type="button" className="bos-btn" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </div>
      </Gate>
    );
  }

  return (
    <>
      <ImpersonationBanner />
      <OnPremLicenseBanner />
      <ErpWorkspaceBar currentApp="ims" />
      <ImsApp key={user.businessProfileId} mode="standalone" onSignOut={() => void signOut()} />
    </>
  );
}
