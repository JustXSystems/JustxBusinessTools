"use client";

import "./ims-app.css";
import "@/components/bos-app/bos-app.css";

import { useEffect, useState, type ReactNode } from "react";
import { BosRoot, Button, Footnote } from "@/components/bos";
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

function Gate({ children }: { children: ReactNode }) {
  return (
    <BosRoot skin="bos" canvas className="ims-standalone" defaultTheme="light">
      <main className="bos-app-gate ims-gate">
        {children}
        <div className="bos-app-gate-foot">
          <Footnote>Justxsystems Inventory Management System · © 2026 Justxsystems. All Rights Reserved.</Footnote>
        </div>
      </main>
    </BosRoot>
  );
}

function Splash({ logoSrc, onLogin }: { logoSrc: string; onLogin: () => void }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset under the app base path */}
      <img className="bos-splash-logo" src={logoSrc} alt="Justxsystems" />
      <div className="bos-splash-welcome">Welcome to Justxsystems</div>
      <div className="bos-splash-sub">Setting up your workspace…</div>
      <Button variant="primary" className="bos-splash-cta" onClick={onLogin}>
        Login
      </Button>
    </>
  );
}

/** `/ims` — Justxsystems IMS-Dealer as a full-screen app. Sign-in uses the shared DS login flow. */
export function ImsStandalone() {
  const { user, loading, refresh } = useAuth();
  const productName = useToolName("imsdealer", "Justxsystems Inventory Management System");
  const iconCfg = useToolIconConfig("imsdealer");
  const colorMode = useActiveColorMode();
  const resolvedIcon = resolveToolIconSource(iconCfg, IMS_LOGO, { theme: colorMode, size: "lg" });
  const logoSrc = isImageIcon(resolvedIcon) ? resolveIconAssetUrl(resolvedIcon) : publicAssetUrl(IMS_LOGO);
  const [stage, setStage] = useState<"splash" | "login">("splash");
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
      <Gate>
        <Splash logoSrc={logoSrc} onLogin={() => setStage("login")} />
      </Gate>
    );
  }

  if (!user) {
    return (
      <Gate>
        {stage === "splash" ? (
          <Splash logoSrc={logoSrc} onLogin={() => setStage("login")} />
        ) : (
          <div className="bos-login-card">
            <h2 className="bos-login-title">Welcome to Justxsystems</h2>
            <p className="bos-login-sub">Sign in to your {productName} workspace.</p>
            <OnPremSsoButtons redirectTo="/ims" />
            <a className="bos-btn bos-btn-primary bos-btn-block" href={withBasePath("/login?next=/ims")}>
              Sign in
            </a>
            <div className="bos-login-note" style={{ marginTop: 16 }}>
              Protected by enterprise-grade encryption
            </div>
          </div>
        )}
      </Gate>
    );
  }

  if (user.allowedProducts && !user.allowedProducts.includes("ims")) {
    return (
      <Gate>
        <div className="bos-login-card">
          <h2 className="bos-login-title">IMS access not assigned</h2>
          <p className="bos-login-sub">
            Your account does not have permission to open {productName}. Ask your IT administrator to grant IMS
            access.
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
