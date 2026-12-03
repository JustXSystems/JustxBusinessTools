"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Badge, BosRoot, Button, Card, Footnote, Grid } from "@/components/bos";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { useNavLauncher } from "@/components/config/ConfigProvider";
import { publicAssetUrl } from "@/lib/base-path";
import { isProductEnabled, resolveEffectiveOnPremProduct } from "@/lib/deployment-mode";

/**
 * Landing page at `/` when running in On-Premise mode (`NEXT_PUBLIC_DEPLOYMENT_MODE=onprem`).
 * - Single-product installs (`ims` or `bos`, build-time or license-driven via `auto`) redirect immediately to `/ims` or `/bos`.
 * - Suite installs (`suite`) present a clean enterprise launcher for IMS, BOS, and On-Prem Admin.
 */
export function OnPremSuiteHome() {
  const { user, loading, logout } = useAuth();
  const { branding } = usePlatformBranding();
  const { companyLogo } = useNavLauncher();
  const router = useRouter();
  const logoSrc = companyLogo ? publicAssetUrl(companyLogo) : branding.logoUrl;
  const runtimeProduct = user?.license?.product ?? user?.product ?? null;
  const product = resolveEffectiveOnPremProduct(runtimeProduct);
  const allowed =
    Array.isArray(user?.allowedProducts) && user.allowedProducts.length > 0 ? user.allowedProducts : null;
  const imsAllowed = isProductEnabled("ims", undefined, runtimeProduct) && (!allowed || allowed.includes("ims"));
  const bosAllowed = isProductEnabled("bos", undefined, runtimeProduct) && (!allowed || allowed.includes("bos"));

  useEffect(() => {
    if (product === "ims") {
      router.replace("/ims");
    } else if (product === "bos") {
      router.replace("/bos");
    } else if (!loading && !user) {
      router.replace("/login");
    } else if (!loading && user && !user.isOnPremAdmin) {
      if (imsAllowed && !bosAllowed) router.replace("/ims");
      else if (bosAllowed && !imsAllowed) router.replace("/bos");
    }
  }, [product, loading, user, imsAllowed, bosAllowed, router]);

  if (product === "ims" || product === "bos" || loading || !user) {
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
      <main style={{ maxWidth: 960, margin: "0 auto", padding: "40px 20px", display: "grid", gap: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            {logoSrc ? (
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
              <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700 }}>{user.organizationName || "Justxsystems On-Premise Suite"}</h1>
              <p className="bos-text-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                Signed in as <strong>{user.name || user.email}</strong> ({user.role})
                {user.authSource && user.authSource !== "local" ? ` · via ${user.authSource.toUpperCase()} SSO` : ""}
              </p>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {lic ? (
              <Badge tone={lic.mode === "grace" ? "amber" : "emerald"} auto>
                {lic.mode === "grace"
                  ? `Grace Mode (${lic.graceRemainingHours ?? 0}h left)`
                  : `Licensed until ${lic.validUntil?.slice(0, 10) ?? "Active"}`}
              </Badge>
            ) : null}
            <Button onClick={() => void logout()}>Sign out</Button>
          </div>
        </div>

        <Grid cols={user.isOnPremAdmin ? 3 : 2}>
          {imsAllowed ? (
            <Card interactive style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>IMS — Inventory & Billing</h2>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
                Inventory, BOM & delivery challans, GST sales invoicing, purchases, collections, and dealer operations.
              </p>
              <div>
                <Link href="/ims" className="bos-btn bos-btn-primary" style={{ textDecoration: "none" }}>
                  Open IMS
                </Link>
              </div>
            </Card>
          ) : null}

          {bosAllowed ? (
            <Card interactive style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>BOS — Business Operating System</h2>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
                HR, payroll, accounting, budgets, projects, banking, assets, and management approvals.
              </p>
              <div>
                <Link href="/bos" className="bos-btn bos-btn-primary" style={{ textDecoration: "none" }}>
                  Open BOS
                </Link>
              </div>
            </Card>
          ) : null}

          {user.isOnPremAdmin ? (
            <Card interactive style={{ display: "grid", gap: 12 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>IT Admin Console</h2>
              <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
                Manage JBT Online license activation, Corporate SSO (OIDC / SAML 2.0), users, branches, and SMTP.
              </p>
              <div>
                <Link href="/onprem-admin" className="bos-btn bos-btn-secondary" style={{ textDecoration: "none" }}>
                  Open IT Admin
                </Link>
              </div>
            </Card>
          ) : null}
        </Grid>

        <Footnote>Justxsystems On-Premise ERP Suite · Powered by Justxsystems</Footnote>
      </main>
    </BosRoot>
  );
}
