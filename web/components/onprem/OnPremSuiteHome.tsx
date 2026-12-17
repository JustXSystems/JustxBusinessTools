"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, BosRoot, Button, Footnote } from "@/components/bos";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { useNavLauncher } from "@/components/config/ConfigProvider";
import { ErpLaunchpad } from "@/components/erp/ErpLaunchpad";
import { fetchProfile } from "@/lib/api";
import { publicAssetUrl } from "@/lib/base-path";
import { resolveEffectiveOnPremProduct } from "@/lib/deployment-mode";

/**
 * Landing page at `/` when running in On-Premise mode (`NEXT_PUBLIC_DEPLOYMENT_MODE=onprem`).
 * ERP Launchpad is the start point for tools chosen under My Tools on Home.
 */
export function OnPremSuiteHome() {
  const { user, loading, logout } = useAuth();
  const { branding } = usePlatformBranding();
  const { companyLogo } = useNavLauncher();
  const router = useRouter();
  const logoSrc = companyLogo ? publicAssetUrl(companyLogo) : branding.logoUrl;
  const runtimeProduct = user?.license?.product ?? user?.product ?? null;
  const product = resolveEffectiveOnPremProduct(runtimeProduct);
  const [homeToolIds, setHomeToolIds] = useState<string[] | null>(null);

  const loadHomeTools = useCallback(async () => {
    if (!user) return;
    try {
      const p = await fetchProfile();
      setHomeToolIds(p.homeToolIds ?? null);
    } catch {
      // Keep null (legacy show-all) if profile is unavailable.
    }
  }, [user]);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  useEffect(() => {
    void loadHomeTools();
  }, [loadHomeTools]);

  if (loading || !user) {
    return (
      <BosRoot canvas>
        <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
          <p className="bos-text-muted">Loading Justxsystems On-Premise ERP…</p>
        </main>
      </BosRoot>
    );
  }

  const lic = user.license;

  return (
    <BosRoot canvas>
      <main style={{ maxWidth: 1100, margin: "0 auto", padding: "32px 20px 48px", display: "grid", gap: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            {logoSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoSrc}
                alt={user.organizationName || "Company Logo"}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  objectFit: "contain",
                  background: "var(--bos-surface, #ffffff)",
                  border: "1px solid var(--bos-border, rgba(148,163,184,0.28))",
                  padding: 4,
                  flexShrink: 0,
                }}
              />
            ) : null}
            <div>
              <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>
                {user.organizationName || "Justxsystems On-Premise ERP"}
              </h1>
              <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                Signed in as <strong>{user.name || user.email}</strong> ({user.role})
                {user.authSource && user.authSource !== "local" ? ` · via ${user.authSource.toUpperCase()} SSO` : ""}
                {product && product !== "auto" ? ` · ${String(product).toUpperCase()}` : ""}
              </p>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {lic ? (
              <Badge tone={lic.mode === "grace" ? "amber" : "emerald"} auto>
                {lic.mode === "grace"
                  ? `Grace Mode (${lic.graceRemainingHours ?? 0}h left)`
                  : `Licensed until ${lic.validUntil?.slice(0, 10) ?? "Active"}`}
              </Badge>
            ) : null}
            {user.isOnPremAdmin ? (
              <Link href="/onprem-admin" className="bos-btn bos-btn-secondary" style={{ textDecoration: "none" }}>
                IT Admin
              </Link>
            ) : null}
            <Button onClick={() => void logout()}>Sign out</Button>
          </div>
        </div>

        <ErpLaunchpad homeToolIds={homeToolIds} />

        <Footnote>
          Justxsystems On-Premise ERP · Launchpad shows My Tools on Home · Powered by Justxsystems
        </Footnote>
      </main>
    </BosRoot>
  );
}
