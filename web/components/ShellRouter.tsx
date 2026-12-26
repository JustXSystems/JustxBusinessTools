"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { AdminShell } from "@/components/admin/AdminShell";
import { ConfigProvider } from "@/components/config/ConfigProvider";
import { HostCommandPalette } from "@/components/command-palette/HostCommandPalette";
import { OnPremUpdateGuard } from "@/components/onprem/OnPremUpdateGuard";
import { useAuth } from "@/components/auth/AuthProvider";
import { isPublicHomePreview, isPublicQuoteApprovalPath, isQuotationAppPath } from "@/lib/auth-access";
import { apiUrl } from "@/lib/api-base";
import {
  defaultOnPremLandingPath,
  isBlockedOnPremPath,
  isOnPremDeployment,
  resolveEffectiveOnPremProduct,
} from "@/lib/deployment-mode";

function StandaloneShell({ children }: { children: ReactNode }) {
  return (
    <ConfigProvider>
      <HostCommandPalette />
      {children}
    </ConfigProvider>
  );
}

export function ShellRouter({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, loading } = useAuth();
  const onPrem = isOnPremDeployment() || user?.deploymentMode === "onprem";
  const [setupChecked, setSetupChecked] = useState(!onPrem);

  useEffect(() => {
    if (!onPrem) return;
    if (pathname.startsWith("/setup")) {
      setSetupChecked(true);
      return;
    }
    const knownRuntimeProduct = user?.license?.product ?? user?.product ?? null;
    if (isBlockedOnPremPath(pathname, undefined, knownRuntimeProduct)) {
      router.replace(defaultOnPremLandingPath(resolveEffectiveOnPremProduct(knownRuntimeProduct)));
      return;
    }
    let alive = true;
    fetch(apiUrl("/api/onprem/status"), { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { setupCompleted?: boolean; product?: string; license?: { licensedProduct?: string | null } } | null) => {
        if (!alive) return;
        if (data && data.setupCompleted === false) {
          router.replace("/setup");
          return;
        }
        const liveProduct = data?.license?.licensedProduct ?? data?.product ?? knownRuntimeProduct;
        if (isBlockedOnPremPath(pathname, undefined, liveProduct)) {
          router.replace(defaultOnPremLandingPath(resolveEffectiveOnPremProduct(liveProduct)));
          return;
        }
        setSetupChecked(true);
      })
      .catch(() => {
        if (alive) setSetupChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [onPrem, pathname, router, user?.product, user?.license?.product]);

  if (onPrem && !setupChecked) {
    return null;
  }

  const isPublicPortalPath =
    pathname.startsWith("/setup") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/status") ||
    isPublicQuoteApprovalPath(pathname) ||
    pathname.startsWith("/bom/proposal") ||
    pathname.startsWith("/ims/portal");
  const showUpdateGuard = onPrem && !isPublicPortalPath;
  const wrapOnPrem = (node: ReactNode) =>
    showUpdateGuard ? (
      <>
        <OnPremUpdateGuard />
        {node}
      </>
    ) : (
      node
    );

  if (pathname.startsWith("/setup") || pathname.startsWith("/onprem-admin")) {
    return wrapOnPrem(<ConfigProvider>{children}</ConfigProvider>);
  }

  if (pathname.startsWith("/admin")) {
    return <AdminShell>{children}</AdminShell>;
  }

  // Public marketing home at `/` — guests, platform `?preview=public`, or On-Premise Suite Launcher.
  if (pathname === "/" || pathname === "") {
    if (onPrem || loading || !user || isPublicHomePreview(pathname, searchParams)) {
      return wrapOnPrem(<ConfigProvider>{children}</ConfigProvider>);
    }
    return <AppShell>{children}</AppShell>;
  }

  // Public / gate pages: no operator chrome (login, Impersonate gate, status, standalone BOS / IMS).
  if (
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname === "/enter" ||
    pathname.startsWith("/enter/") ||
    pathname.startsWith("/status") ||
    isPublicQuoteApprovalPath(pathname) ||
    pathname.startsWith("/bom/proposal") ||
    pathname === "/bos" ||
    pathname.startsWith("/bos/") ||
    pathname === "/ims" ||
    pathname.startsWith("/ims/")
  ) {
    return wrapOnPrem(<ConfigProvider>{children}</ConfigProvider>);
  }

  // Standalone consumer apps — no operator chrome, but still get host ⌘K when signed in.
  if (
    isQuotationAppPath(pathname) ||
    pathname === "/googlemaps2mappls" ||
    pathname.startsWith("/googlemaps2mappls/") ||
    pathname === "/pinway" ||
    pathname.startsWith("/pinway/")
  ) {
    return wrapOnPrem(<StandaloneShell>{children}</StandaloneShell>);
  }

  return wrapOnPrem(<AppShell>{children}</AppShell>);
}
