"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Badge,
  BosRoot,
  Button,
  Card,
  DataTable,
  EmptyState,
  Footnote,
  Hero,
  Section,
  StatusLight,
  type BosColumn,
} from "@/components/bos";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { ErpInstallKitCard, type InstallKitProductRequest } from "@/components/subscription/ErpInstallKitCard";
import { OnPremPricingCards } from "@/components/subscription/OnPremPricingCards";
import { api } from "@/lib/api";
import { publicAssetUrl } from "@/lib/base-path";
import {
  INSTALLER_KIT_API,
  formatHostProfileLabel,
  formatStageLabel,
  isHostPackageOnly,
  type InstallerEligibility,
  type InstallerEntitledPackage,
  type InstallerSession,
  type OnPremProduct,
} from "@/lib/installer-kit-helpers";
import "./install-kit.css";

const IMS_ICON = publicAssetUrl("/icons/IMS/justx-invoice-icon.svg");
const BOS_ICON = publicAssetUrl("/icons/BOS/png/app-light/bos-app-light-64.png");
const DEFAULT_JUSTX_LOGO = publicAssetUrl("/icons/justx-logo.png");

const STEPS = [
  {
    num: "01",
    title: "Slim signed launcher",
    desc: "Download a ~12 KB OS kit bound to your On-Premise licences with a 24-hour bootstrap token.",
  },
  {
    num: "02",
    title: "Wizard auto-starts",
    desc: "The launcher bootstraps runtime if needed, verifies Ed25519 signatures, and opens the setup console.",
  },
  {
    num: "03",
    title: "Verified stack bring-up",
    desc: "Streams Host + MySQL images from JBT, writes hardened secrets, and starts the appliance with live telemetry.",
  },
  {
    num: "04",
    title: "Launch instantly",
    desc: "Auto-activates your license, seeds Break-Glass Admin, registers shortcuts, and opens the live Host URL.",
  },
];

function statusTone(status: string): "emerald" | "coral" | "blue" {
  if (status === "completed") return "emerald";
  if (status === "failed" || status === "revoked") return "coral";
  return "blue";
}

function packageIconSrc(pkg: InstallerEntitledPackage): string {
  if (pkg.icon.startsWith("http") || pkg.icon.startsWith("/")) return publicAssetUrl(pkg.icon);
  return publicAssetUrl("/icons/justx-logo.png");
}

function ProfileGlyph({ product }: { product: OnPremProduct }) {
  return (
    <span className="ik-edition-cell" aria-hidden>
      {product === "ims" || product === "suite" ? (
        <span className="ik-logo-zoom">
          <img src={IMS_ICON} alt="" />
        </span>
      ) : null}
      {product === "bos" || product === "suite" ? (
        <span className="ik-logo-zoom">
          <img src={BOS_ICON} alt="" />
        </span>
      ) : null}
    </span>
  );
}

export default function InstallKitPortalPage() {
  const { user, loading } = useAuth();
  const { branding } = usePlatformBranding();
  const [eligibility, setEligibility] = useState<InstallerEligibility | null>(null);
  const [sessions, setSessions] = useState<InstallerSession[]>([]);
  const [requestedProduct, setRequestedProduct] = useState<InstallKitProductRequest | null>(null);
  const justxLogo = branding?.logoUrl ? publicAssetUrl(branding.logoUrl) : DEFAULT_JUSTX_LOGO;

  useEffect(() => {
    if (!user) return;
    api<{ eligibility: InstallerEligibility; sessions: InstallerSession[] }>(INSTALLER_KIT_API.eligibility)
      .then((d) => {
        setEligibility(d.eligibility ?? null);
        setSessions(d.sessions ?? []);
      })
      .catch(() => {
        setEligibility(null);
        setSessions([]);
      });
  }, [user]);

  const hostOnly = isHostPackageOnly(eligibility);
  const inventory = useMemo(() => {
    if (eligibility?.entitledPackages?.length) return eligibility.entitledPackages;
    const ids = eligibility?.entitledPackageIds ?? [];
    return ids.map((toolId) => ({
      toolId,
      name: toolId,
      category: "Tools",
      icon: "/icons/justx-logo.png",
    }));
  }, [eligibility]);

  const deployable: OnPremProduct[] = eligibility?.availableProducts ?? [];
  const manageLabel = eligibility?.eligible ? "Manage On-Prem licences" : "Browse Tool Market";

  const scrollToConsole = (product?: OnPremProduct) => {
    if (product) setRequestedProduct({ product, nonce: Date.now() });
    document.getElementById("ik-deploy-console")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const sessionColumns: BosColumn<InstallerSession>[] = [
    {
      key: "product",
      header: "Host profile",
      cell: (s) => (
        <span className="ik-edition-cell">
          {!hostOnly ? <ProfileGlyph product={s.product} /> : null}
          {formatHostProfileLabel(s.product, { hostOnly })}
        </span>
      ),
    },
    {
      key: "host",
      header: "Host / OS",
      cell: (s) => (
        <>
          {s.targetHostname || "Awaiting launch"}
          {s.targetOs ? ` · ${s.targetOs}/${s.targetArch ?? ""}` : ""}
        </>
      ),
    },
    { key: "stage", header: "Stage", cell: (s) => formatStageLabel(s.currentStage) },
    {
      key: "progress",
      header: "Progress",
      cell: (s) => (
        <Badge tone={statusTone(s.status)} auto>
          {s.status} · {s.progressPct}%
        </Badge>
      ),
    },
    { key: "createdAt", header: "Created", mono: true, cell: (s) => new Date(s.createdAt).toLocaleString() },
    {
      key: "open",
      header: "Open",
      align: "right",
      cell: (s) =>
        s.installedUrl ? (
          <a href={s.installedUrl} target="_blank" rel="noopener noreferrer" className="bos-btn bos-btn-primary bos-btn-sm">
            Open Host →
          </a>
        ) : (
          "—"
        ),
    },
  ];

  return (
    <BosRoot canvas skin="bos">
      <div className="ik-portal">
        <div className="ik-inner">
          <div className="ik-topbar">
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <Link href="/subscription" className="bos-btn bos-btn-ghost bos-btn-sm ik-back">
                ← Tool Market
              </Link>
              <span className="ik-brand-chip">
                <span className="ik-logo-zoom">
                  <img src={justxLogo} alt="Justxsystems" />
                </span>
                Justxsystems
              </span>
            </div>
            <StatusLight state="on">Control plane live</StatusLight>
          </div>

          <Card className="ik-hero-card">
            <div>
              <Hero
                eyebrow="On-Premise Host"
                title="One slim kit. Every licensed tool on your server."
                lede="Deploy the Justx Host appliance with your On-Premise licences — suites, modules, and leaf tools — via a signed launcher, verified downloads, and zero-touch activation."
              />
              <div className="ik-cta-row">
                {!loading && !user ? (
                  <Link href="/login" className="bos-btn bos-btn-primary">
                    Sign in to deploy →
                  </Link>
                ) : (
                  <Button variant="primary" onClick={() => scrollToConsole()}>
                    Open deploy console →
                  </Button>
                )}
                <Link href="/subscription" className="bos-btn bos-btn-secondary">
                  {manageLabel}
                </Link>
              </div>
              {inventory.length > 0 ? (
                <div className="ik-product-strip" aria-label="Licensed On-Premise products">
                  <span className="ik-product-strip-label">
                    {inventory.length} licensed product{inventory.length === 1 ? "" : "s"} for On-Prem
                    {eligibility?.validUntil
                      ? ` · valid until ${new Date(eligibility.validUntil).toLocaleDateString()}`
                      : ""}
                  </span>
                  {deployable.map((prod) => (
                    <Button key={prod} size="sm" onClick={() => scrollToConsole(prod)}>
                      {!hostOnly ? <ProfileGlyph product={prod} /> : null}
                      Deploy {formatHostProfileLabel(prod, { hostOnly })} →
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="ik-visual">
              <div className="ik-core" title="Justxsystems On-Premise Host">
                <span className="ik-logo-zoom">
                  <img src={justxLogo} alt="Justxsystems" />
                </span>
                <small>On-Prem</small>
              </div>
            </div>
          </Card>

          {user && inventory.length > 0 ? (
            <Section num="01" title="Licensed for On-Premise" description="Suites, modules, and tools entitled on this organization — all run on the Host you deploy below.">
              <div className="ik-inventory">
                {inventory.map((pkg) => (
                  <article key={pkg.toolId} className="ik-inv-card">
                    <span className="ik-inv-icon" aria-hidden>
                      <img src={packageIconSrc(pkg)} alt="" />
                    </span>
                    <div className="ik-inv-body">
                      <strong>{pkg.name}</strong>
                      <span className="ik-inv-meta">{pkg.category}</span>
                    </div>
                    <Badge tone="emerald" auto>
                      On-Prem
                    </Badge>
                  </article>
                ))}
              </div>
            </Section>
          ) : null}

          <Section num="02" title="Autonomous install sequence" description="From slim kit to live Host — four deterministic stages.">
            <div className="ik-flow">
              {STEPS.map((st) => (
                <article key={st.num} className="ik-flow-step">
                  <div className="ik-flow-num">STAGE {st.num}</div>
                  <h3>{st.title}</h3>
                  <p>{st.desc}</p>
                </article>
              ))}
            </div>
          </Section>

          {!loading && !user ? (
            <Card className="ik-auth">
              <Hero
                eyebrow="Access required"
                title="Sign in to generate your kit"
                lede="Use an organization Owner or Admin session to download a personalized Slim Online Installation Kit for Windows, Linux, or macOS — covering every On-Premise licence on your plan."
              />
              <div className="ik-cta-row" style={{ justifyContent: "center" }}>
                <Link href="/login" className="bos-btn bos-btn-primary">
                  Sign in to JBT →
                </Link>
              </div>
            </Card>
          ) : (
            <>
              <Card id="ik-deploy-console">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
                  <h2 className="bos-text-h2" style={{ margin: 0, fontSize: 16 }}>
                    Deploy console
                  </h2>
                  <Badge tone="neutral" auto>
                    Ed25519 · SHA-256 · Docker
                  </Badge>
                </div>
                <ErpInstallKitCard fullPage requestedProduct={requestedProduct} />
              </Card>

              <Card>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Live installation telemetry</h2>
                  <Badge tone="blue" auto>
                    {sessions.length} run(s)
                  </Badge>
                </div>
                {sessions.length === 0 ? (
                  <EmptyState title="No installation runs yet">
                    Generate a slim kit above and launch it on your server — progress will stream here in real time.
                  </EmptyState>
                ) : (
                  <DataTable columns={sessionColumns} rows={sessions} rowKey={(s) => String(s.id)} />
                )}
              </Card>
            </>
          )}

          {!eligibility?.eligible ? (
            <OnPremPricingCards
              heading="On-Premise list prices"
              subheading="License suites or individual On-Prem tools in Tool Market. Support and services are optional extras."
            />
          ) : null}

          <Footnote>Justxsystems On-Premise Host · Signed slim installer · Soft BOS</Footnote>
        </div>
      </div>
    </BosRoot>
  );
}
