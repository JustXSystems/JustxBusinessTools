"use client";

import "@/components/ims/ims-app.css";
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
import { getErpProduct } from "@/lib/erp-products";
import { clearSubscriptionSnapshot } from "@/lib/subscription-cache";
import { clearToolCart } from "@/lib/tool-cart";
import { IMS_LOGO, ImsApp } from "@/components/ims/ImsApp";

function Gate({ children }: { children: ReactNode }) {
  return (
    <BosRoot skin="bos" canvas className="ims-standalone" defaultTheme="light">
      <main className="bos-app-gate ims-gate">
        {children}
        <div className="bos-app-gate-foot">
          <Footnote>Justxsystems ERP · © 2026 Justxsystems. All Rights Reserved.</Footnote>
        </div>
      </main>
    </BosRoot>
  );
}

/**
 * Standalone shell for modular IMS-backed ERP products (CRM, BOM, Quotation, Inventory, …).
 */
export function ErpImsProductStandalone({ productId }: { productId: string }) {
  const product = getErpProduct(productId);
  const { user, loading, refresh } = useAuth();
  const fallbackName = product?.name ?? "ERP Product";
  const productName = useToolName(productId, fallbackName);
  const iconCfg = useToolIconConfig(productId);
  const colorMode = useActiveColorMode();
  const fallbackIcon = product?.icon?.startsWith("/") ? product.icon : IMS_LOGO;
  const resolvedIcon = resolveToolIconSource(iconCfg, fallbackIcon, { theme: colorMode, size: "lg" });
  const logoSrc = isImageIcon(resolvedIcon) ? resolveIconAssetUrl(resolvedIcon) : publicAssetUrl(fallbackIcon);
  const [stage, setStage] = useState<"splash" | "login">("splash");
  useDynamicToolFavicon(productId, "/icons/IMS/favicon.ico");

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

  const next = product?.href ?? "/";

  if (!product || product.runtime.kind !== "ims") {
    return (
      <Gate>
        <div className="bos-login-card">
          <h2 className="bos-login-title">Unknown product</h2>
          <p className="bos-login-sub">This ERP product is not registered.</p>
          <a className="bos-btn bos-btn-primary" href={withBasePath("/")}>
            Back to Launchpad
          </a>
        </div>
      </Gate>
    );
  }

  if (loading) {
    return (
      <Gate>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="bos-splash-logo" src={logoSrc} alt="" />
        <div className="bos-splash-welcome">Welcome to Justxsystems</div>
        <div className="bos-splash-sub">Setting up {productName}…</div>
        <Button variant="primary" className="bos-splash-cta" onClick={() => setStage("login")}>
          Login
        </Button>
      </Gate>
    );
  }

  if (!user) {
    return (
      <Gate>
        {stage === "splash" ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="bos-splash-logo" src={logoSrc} alt="" />
            <div className="bos-splash-welcome">Welcome to Justxsystems</div>
            <div className="bos-splash-sub">Setting up {productName}…</div>
            <Button variant="primary" className="bos-splash-cta" onClick={() => setStage("login")}>
              Login
            </Button>
          </>
        ) : (
          <div className="bos-login-card">
            <h2 className="bos-login-title">Welcome to Justxsystems</h2>
            <p className="bos-login-sub">Sign in to your {productName} workspace.</p>
            <OnPremSsoButtons redirectTo={next} />
            <a className="bos-btn bos-btn-primary bos-btn-block" href={withBasePath(`/login?next=${encodeURIComponent(next)}`)}>
              Sign in
            </a>
          </div>
        )}
      </Gate>
    );
  }

  // On-Prem product gates are IMS/BOS only; modular Launchpad apps inherit IMS access.
  if (user.allowedProducts && !user.allowedProducts.includes("ims")) {
    return (
      <Gate>
        <div className="bos-login-card">
          <h2 className="bos-login-title">Access not assigned</h2>
          <p className="bos-login-sub">
            Your account does not have permission to open {productName}. Ask your administrator to grant access.
          </p>
          <a className="bos-btn bos-btn-primary" href={withBasePath("/")}>
            Back to Launchpad
          </a>
        </div>
      </Gate>
    );
  }

  return (
    <>
      <ImpersonationBanner />
      <OnPremLicenseBanner />
      <ErpWorkspaceBar currentApp="ims" />
      <ImsApp key={`${user.businessProfileId}-${productId}`} mode="standalone" productId={productId} onSignOut={() => void signOut()} />
    </>
  );
}
