"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { ErpInstallKitCard, type InstallKitProductRequest } from "@/components/subscription/ErpInstallKitCard";
import { OnPremPricingCards } from "@/components/subscription/OnPremPricingCards";
import { api } from "@/lib/api";
import { publicAssetUrl } from "@/lib/base-path";
import {
  INSTALLER_KIT_API,
  formatProductLabel,
  formatStageLabel,
  type InstallerEligibility,
  type InstallerSession,
  type OnPremProduct,
} from "@/lib/installer-kit-helpers";
import "./install-kit.css";

const IMS_ICON = publicAssetUrl("/icons/IMS/justx-invoice-icon.svg");
// 1.2 MB SVG is far too heavy for a 16-24px glyph; use the 32px PNG (~1 KB).
// BOS app badge, not the bare mark (which is just the Justxsystems logo).
const BOS_ICON = publicAssetUrl("/icons/BOS/png/app-light/bos-app-light-64.png");
const DEFAULT_JUSTX_LOGO = publicAssetUrl("/icons/justx-logo.png");

const STEPS = [
  {
    num: "01",
    title: "Slim signed launcher",
    desc: "Download a ~12 KB OS kit bound to your IMS, BOS, or Suite entitlement with a 24-hour bootstrap token.",
  },
  {
    num: "02",
    title: "Wizard auto-starts",
    desc: "The launcher bootstraps runtime if needed, verifies Ed25519 signatures, and opens the interactive setup console.",
  },
  {
    num: "03",
    title: "Verified stack bring-up",
    desc: "Streams ERP + MySQL images from JBT, writes hardened secrets, and starts the appliance with live telemetry.",
  },
  {
    num: "04",
    title: "Launch instantly",
    desc: "Auto-activates your license, seeds Break-Glass Admin, registers shortcuts, and opens the live ERP URL.",
  },
];

function statusClass(status: string): string {
  if (status === "completed") return "ik-status ik-status-ok";
  if (status === "failed" || status === "revoked") return "ik-status ik-status-fail";
  return "ik-status ik-status-run";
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

  const showIms = Boolean(eligibility?.subscribedIms);
  const showBos = Boolean(eligibility?.subscribedBos);
  const manageLabel =
    showIms && showBos
      ? "Manage IMS & BOS licenses"
      : showIms
        ? "Manage IMS license"
        : showBos
          ? "Manage BOS license"
          : "Manage ERP licenses";

  const deployable: OnPremProduct[] = eligibility?.availableProducts ?? [];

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

        <section className="ik-hero" aria-label="Justxsystems installation hero">
          <div className="ik-hero-scan" aria-hidden />
          <div>
            <h1 className="ik-brand">
              <span>Justxsystems</span>
              ERP Deployment
            </h1>
            <p className="ik-headline">Slim online installation that brings your server online automatically.</p>
            <p className="ik-support">
              One command, or extract the kit and run its launcher. Signed manifests, verified downloads, Docker bring-up, and
              zero-touch license activation — so you can open the ERP immediately.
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
            {deployable.length > 0 ? (
              <div className="ik-product-strip" aria-label="Deploy a subscribed ERP edition">
                <span className="ik-product-strip-label">Your plan includes — deploy directly:</span>
                {deployable.map((prod) => (
                  <button
                    key={prod}
                    type="button"
                    className="ik-cta ik-cta-ghost ik-cta-sm"
                    onClick={() => scrollToConsole(prod)}
                  >
                    {prod === "ims" || prod === "suite" ? <img src={IMS_ICON} alt="" className="ik-cta-icon" /> : null}
                    {prod === "bos" || prod === "suite" ? <img src={BOS_ICON} alt="" className="ik-cta-icon" /> : null}
                    Deploy {formatProductLabel(prod)} →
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
            <div className="ik-core" title="Justxsystems On-Premise">
              <span className="ik-logo-zoom">
                <img src={justxLogo} alt="Justxsystems" />
              </span>
              <small>On-Prem</small>
            </div>
          </div>
        </section>

        <OnPremPricingCards
          className="ik-section"
          heading="On-Premise list prices"
          subheading="Buy IMS or BOS alone, or Suite together. Support and services are optional extras."
        />

        <section className="ik-section" aria-label="Installation sequence">
          <div className="ik-section-head">
            <div>
              <h2>Autonomous install sequence</h2>
              <p>From slim kit to live ERP — four deterministic stages.</p>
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
              Windows, Linux, or macOS.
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
                          <th>Edition</th>
                          <th>Host / OS</th>
                          <th>Stage</th>
                          <th>Progress</th>
                          <th>Created</th>
                          <th style={{ textAlign: "right" }}>ERP</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sessions.map((s) => (
                          <tr key={s.id}>
                            <td className="ik-strong">
                              <span className="ik-edition-cell">
                                {(s.product === "ims" || s.product === "suite") ? (
                                  <span className="ik-logo-zoom">
                                    <img src={IMS_ICON} alt="IMS" />
                                  </span>
                                ) : null}
                                {(s.product === "bos" || s.product === "suite") ? (
                                  <span className="ik-logo-zoom">
                                    <img src={BOS_ICON} alt="BOS" />
                                  </span>
                                ) : null}
                                {formatProductLabel(s.product)}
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
                                  Open ERP →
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
      </div>
    </div>
  );
}
