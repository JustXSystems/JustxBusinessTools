"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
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

function statusClass(status: string): string {
  if (status === "completed") return "ik-status ik-status-ok";
  if (status === "failed" || status === "revoked") return "ik-status ik-status-fail";
  return "ik-status ik-status-run";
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
  const manageLabel = eligibility?.eligible
    ? "Manage On-Prem licences"
    : "Browse Tool Market";

  const scrollToConsole = (product?: OnPremProduct) => {
    if (product) setRequestedProduct({ product, nonce: Date.now() });
    document.getElementById("ik-deploy-console")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="ik-portal">
      <div className="ik-inner">
        <div className="ik-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Link href="/subscription" className="ik-back">
              ← Tool Market
            </Link>
            <span className="ik-brand-chip">
              <span className="ik-logo-zoom">
                <img src={justxLogo} alt="Justxsystems" />
              </span>
              Justxsystems
            </span>
          </div>
          <div className="ik-live-pill">
            <i aria-hidden />
            Control plane live
          </div>
        </div>

        <section className="ik-hero" aria-label="On-Premise Host installation hero">
          <div className="ik-hero-scan" aria-hidden />
          <div>
            <h1 className="ik-brand">
              <span>Justxsystems</span>
              On-Premise Host
            </h1>
            <p className="ik-headline">One slim kit. Every licensed tool on your server.</p>
            <p className="ik-support">
              Deploy the Justx Host appliance with your On-Premise licences — suites, modules, and leaf tools —
              via a signed launcher, verified downloads, and zero-touch activation.
            </p>
            <div className="ik-cta-row">
              {!loading && !user ? (
                <Link href="/login" className="ik-cta ik-cta-primary">
                  Sign in to deploy →
                </Link>
              ) : (
                <button type="button" className="ik-cta ik-cta-primary" onClick={() => scrollToConsole()}>
                  Open deploy console →
                </button>
              )}
              <Link href="/subscription" className="ik-cta ik-cta-ghost">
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
                  <button
                    key={prod}
                    type="button"
                    className="ik-cta ik-cta-ghost ik-cta-sm"
                    onClick={() => scrollToConsole(prod)}
                  >
                    {!hostOnly ? <ProfileGlyph product={prod} /> : null}
                    Deploy {formatHostProfileLabel(prod, { hostOnly })} →
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="ik-visual">
            <div className="ik-ring ik-ring-a" aria-hidden />
            <div className="ik-ring ik-ring-b" aria-hidden />
            <span className="ik-node ik-node-1" aria-hidden />
            <span className="ik-node ik-node-2" aria-hidden />
            <span className="ik-node ik-node-3" aria-hidden />
            <div className="ik-core" title="Justxsystems On-Premise Host">
              <span className="ik-logo-zoom">
                <img src={justxLogo} alt="Justxsystems" />
              </span>
              <small>On-Prem</small>
            </div>
          </div>
        </section>

        {user && inventory.length > 0 ? (
          <section className="ik-section" aria-label="Licensed On-Premise inventory">
            <div className="ik-section-head">
              <div>
                <h2>Licensed for On-Premise</h2>
                <p>Suites, modules, and tools entitled on this organization — all run on the Host you deploy below.</p>
              </div>
            </div>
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
                  <span className="ik-inv-held" title="On-Premise licence held">
                    <i aria-hidden />
                    On-Prem
                  </span>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <section className="ik-section" aria-label="Installation sequence">
          <div className="ik-section-head">
            <div>
              <h2>Autonomous install sequence</h2>
              <p>From slim kit to live Host — four deterministic stages.</p>
            </div>
          </div>
          <div className="ik-flow">
            {STEPS.map((st) => (
              <article key={st.num} className="ik-flow-step">
                <div className="ik-flow-num">STAGE {st.num}</div>
                <h3>{st.title}</h3>
                <p>{st.desc}</p>
              </article>
            ))}
          </div>
        </section>

        {!loading && !user ? (
          <div className="ik-auth">
            <h2 className="ik-brand" style={{ fontSize: "1.6rem" }}>
              <span>Access required</span>
              Sign in to generate your kit
            </h2>
            <p>
              Use an organization Owner or Admin session to download a personalized Slim Online Installation Kit for
              Windows, Linux, or macOS — covering every On-Premise licence on your plan.
            </p>
            <Link href="/login" className="ik-cta ik-cta-primary">
              Sign in to JBT →
            </Link>
          </div>
        ) : (
          <>
            <section id="ik-deploy-console" className="ik-console" aria-label="Deploy console">
              <div className="ik-console-bar">
                <h2>Deploy console</h2>
                <span>Ed25519 · SHA-256 · Docker</span>
              </div>
              <div className="ik-console-body">
                <ErpInstallKitCard fullPage requestedProduct={requestedProduct} />
              </div>
            </section>

            <section className="ik-console" aria-label="Installation telemetry">
              <div className="ik-console-bar">
                <h2>Live installation telemetry</h2>
                <span>{sessions.length} run(s)</span>
              </div>
              <div className="ik-console-body">
                {sessions.length === 0 ? (
                  <div className="ik-empty">
                    No installation runs yet. Generate a slim kit above and launch it on your server — progress will
                    stream here in real time.
                  </div>
                ) : (
                  <div className="ik-table-wrap">
                    <table className="ik-table">
                      <thead>
                        <tr>
                          <th>Host profile</th>
                          <th>Host / OS</th>
                          <th>Stage</th>
                          <th>Progress</th>
                          <th>Created</th>
                          <th style={{ textAlign: "right" }}>Open</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sessions.map((s) => (
                          <tr key={s.id}>
                            <td className="ik-strong">
                              <span className="ik-edition-cell">
                                {!hostOnly ? <ProfileGlyph product={s.product} /> : null}
                                {formatHostProfileLabel(s.product, { hostOnly })}
                              </span>
                            </td>
                            <td>
                              {s.targetHostname || "Awaiting launch"}
                              {s.targetOs ? ` · ${s.targetOs}/${s.targetArch ?? ""}` : ""}
                            </td>
                            <td>{formatStageLabel(s.currentStage)}</td>
                            <td>
                              <span className={statusClass(s.status)}>
                                {s.status} · {s.progressPct}%
                              </span>
                            </td>
                            <td>{new Date(s.createdAt).toLocaleString()}</td>
                            <td style={{ textAlign: "right" }}>
                              {s.installedUrl ? (
                                <a
                                  href={s.installedUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn btn-primary btn-sm"
                                >
                                  Open Host →
                                </a>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {!eligibility?.eligible ? (
          <OnPremPricingCards
            className="ik-section"
            heading="On-Premise list prices"
            subheading="License suites or individual On-Prem tools in Tool Market. Support and services are optional extras."
          />
        ) : null}
      </div>
    </div>
  );
}
