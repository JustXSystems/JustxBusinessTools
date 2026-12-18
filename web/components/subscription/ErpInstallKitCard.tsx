"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { useToast } from "@/components/common/ToastProvider";
import { api } from "@/lib/api";
import { canManageBilling } from "@/lib/auth-access";
import { publicAssetUrl } from "@/lib/base-path";
import {
  INSTALLER_KIT_API,
  detectClientPlatform,
  formatProductLabel,
  formatStageLabel,
  getPlatformDownloadUrl,
  getPlatformOneLiner,
  isActiveInstallSession,
  type GeneratedKitPayload,
  type InstallerEligibility,
  type InstallerPlatform,
  type InstallerSession,
  type OnPremProduct,
} from "@/lib/installer-kit-helpers";
import { OnPremPricingCards } from "@/components/subscription/OnPremPricingCards";
import "./erp-install-kit.css";

const JUSTX_LOGO_DEFAULT = publicAssetUrl("/icons/justx-logo.png");
const IMS_PRODUCT_ICON = publicAssetUrl("/icons/IMS/justx-invoice-icon.svg");
// BOS's own app badge (not the bare "mark", which is just the Justxsystems logo and reads as the brand icon).
const BOS_PRODUCT_ICON = publicAssetUrl("/icons/BOS/png/app-light/bos-app-light-64.png");

/** Standard desktop icon size (32 px). Inline style so no page CSS can resize it. */
const ICON_32 = { width: 32, height: 32, maxWidth: 32, maxHeight: 32, flex: "none" } as const;

/** Theme buttons (pill, accent) — same classes as the rest of JBT. */
const BTN_PRIMARY = "btn btn-primary";
const BTN_PRIMARY_SM = "btn btn-primary btn-sm";
const BTN_SECONDARY_SM = "btn btn-secondary btn-sm";
const BTN_GHOST_SM = "btn btn-ghost btn-sm";

function ProductLogos({ product }: { product: OnPremProduct }) {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {product === "ims" || product === "suite" ? (
        <img src={IMS_PRODUCT_ICON} alt="" width={32} height={32} style={ICON_32} className="rounded-sm object-contain" />
      ) : null}
      {product === "bos" || product === "suite" ? (
        <img src={BOS_PRODUCT_ICON} alt="" width={32} height={32} style={ICON_32} className="rounded-sm object-contain" />
      ) : null}
    </span>
  );
}

const PRODUCT_DESC: Record<OnPremProduct, string> = {
  suite: "IMS and BOS together on one server (recommended when you hold both).",
  ims: "Inventory, sales & dealer management only.",
  bos: "Business operations suite only.",
};

type EligibilityResponse = {
  eligibility: InstallerEligibility;
  sessions: InstallerSession[];
};

type PlatformInfo = {
  id: InstallerPlatform;
  label: string;
  badge: string;
  icon: string;
  /** Exact steps for the downloaded .zip kit. */
  zipSteps: string[];
  /** Where the 1-line command must be pasted. */
  oneLinerWhere: string;
};

const PLATFORMS: PlatformInfo[] = [
  {
    id: "windows",
    label: "Windows",
    badge: "Windows 10/11 & Server",
    icon: "⊞",
    zipSteps: [
      "Right-click the downloaded .zip → Extract All… (do not run it from inside the zip).",
      "Open the extracted folder and double-click Install-Justxsystems-ERP.cmd.",
      "If Windows SmartScreen appears, click More info → Run anyway.",
      "The setup wizard opens in your browser. Docker Desktop must be installed and running.",
    ],
    oneLinerWhere: "Paste into Windows PowerShell or Command Prompt (no admin needed), then press Enter.",
  },
  {
    id: "linux",
    label: "Linux",
    badge: "Ubuntu / Debian / RHEL",
    icon: "🐧",
    zipSteps: [
      "Extract the .zip, then open a terminal in the extracted folder.",
      "Run: bash justxsystems-erp-setup.sh",
      "On a desktop session the setup wizard opens in your browser; over SSH / no display it installs unattended in the terminal.",
      "Docker Engine must be installed and your user must be allowed to run docker.",
    ],
    oneLinerWhere: "Paste into a terminal (works over SSH on a VPS), then press Enter. Needs curl.",
  },
  {
    id: "macos",
    label: "macOS",
    badge: "Apple Silicon & Intel",
    icon: "⌘",
    zipSteps: [
      "Unzip the downloaded file (double-click the .zip in Finder).",
      "Right-click Justxsystems-ERP-Setup.command → Open → Open. (A plain double-click is blocked by Gatekeeper because the file is downloaded.)",
      "A Terminal window runs the installer and the setup wizard opens in your browser.",
      "Docker Desktop must be installed and running.",
    ],
    oneLinerWhere: "Paste into the Terminal app, then press Enter. Needs curl (built in).",
  },
];

function StepHeading({ num, title, hint }: { num: number; title: string; hint?: ReactNode }) {
  return (
    <div className="ik-step-head">
      <h3 className="ik-step-title">
        <span className="ik-step-num">{num}</span>
        {title}
      </h3>
      {hint ? <span className="ik-step-hint">{hint}</span> : null}
    </div>
  );
}

/** Radio-style selectable card: unmistakable checked state (filled ring + check + "Selected" tag). */
function ChoiceCard({
  label,
  selected,
  onSelect,
  icon,
  description,
  badge,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  icon: ReactNode;
  description: string;
  badge?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      onClick={onSelect}
      className={selected ? "ik-choice is-selected" : "ik-choice"}
    >
      <span aria-hidden className={selected ? "ik-choice-mark is-on" : "ik-choice-mark"}>
        ✓
      </span>
      <span className="ik-choice-body">
        <span className="ik-choice-title">
          {icon}
          <span>{label}</span>
        </span>
        <span className="ik-choice-desc">{description}</span>
        {badge ? <span className="ik-choice-badge">{badge}</span> : null}
      </span>
      {selected ? <span className="ik-choice-tag">Selected</span> : null}
    </button>
  );
}

export type InstallKitProductRequest = { product: OnPremProduct; nonce: number };

export function ErpInstallKitCard({
  fullPage = false,
  requestedProduct = null,
}: {
  fullPage?: boolean;
  /** Lets the page preselect an edition (e.g. hero "Deploy BOS →" buttons). */
  requestedProduct?: InstallKitProductRequest | null;
}) {
  const { user } = useAuth();
  const { branding } = usePlatformBranding();
  const { showToast } = useToast();
  const justxLogo = branding?.logoUrl ? publicAssetUrl(branding.logoUrl) : JUSTX_LOGO_DEFAULT;

  const [eligibility, setEligibility] = useState<InstallerEligibility | null>(null);
  const [sessions, setSessions] = useState<InstallerSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [platform, setPlatform] = useState<InstallerPlatform>("windows");
  const [selectedProduct, setSelectedProduct] = useState<OnPremProduct>("ims");
  const [generating, setGenerating] = useState<"zip" | "cmd" | null>(null);
  const [generated, setGenerated] = useState<GeneratedKitPayload | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const productTouched = useRef(false);

  const selectProduct = (prod: OnPremProduct) => {
    productTouched.current = true;
    setSelectedProduct(prod);
    setActionError(null);
  };

  // A generated kit is bound to one edition; never show an IMS kit while BOS/Suite is selected.
  const kitExpired = generated ? new Date(generated.expiresAt).getTime() <= Date.now() : false;
  const activeKit = generated && generated.product === selectedProduct && !kitExpired ? generated : null;
  const staleKit = generated && !activeKit ? generated : null;

  useEffect(() => {
    setPlatform(detectClientPlatform());
  }, []);

  const loadStatus = useCallback(async (silent = false) => {
    try {
      const data = await api<EligibilityResponse>(INSTALLER_KIT_API.eligibility);
      setEligibility(data.eligibility);
      setSessions(data.sessions ?? []);
      setLoadError(null);
      if (!silent && data.eligibility?.recommendedProduct) {
        setSelectedProduct((prev) =>
          productTouched.current && data.eligibility.availableProducts.includes(prev)
            ? prev
            : data.eligibility.recommendedProduct!,
        );
      }
    } catch (err) {
      if (!silent) {
        setEligibility(null);
        setLoadError(err instanceof Error ? err.message : "Could not load installation kit status");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadStatus(false);
  }, [user, loadStatus]);

  useEffect(() => {
    if (!requestedProduct || !eligibility?.availableProducts.includes(requestedProduct.product)) return;
    productTouched.current = true;
    setSelectedProduct(requestedProduct.product);
    setActionError(null);
  }, [requestedProduct, eligibility]);

  // Live poll telemetry while an installation is active or right after generating a kit
  const shouldPoll = useMemo(
    () => Boolean(generated) || sessions.some(isActiveInstallSession),
    [generated, sessions],
  );

  useEffect(() => {
    if (!shouldPoll) return;
    const timer = setInterval(() => {
      void loadStatus(true);
    }, 4000);
    return () => clearInterval(timer);
  }, [shouldPoll, loadStatus]);

  const triggerDownload = (url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const generateKit = async (mode: "zip" | "cmd", fresh = false) => {
    if (generating) return;
    // Reuse the current kit (valid 24 h, all OSes) unless the user asks for a fresh one.
    if (activeKit && !fresh) {
      if (mode === "zip") {
        triggerDownload(getPlatformDownloadUrl(activeKit.downloads, platform));
        showToast(`${platformLabel} kit downloading.`);
      }
      return;
    }
    setGenerating(mode);
    setActionError(null);
    setCopied(false);
    try {
      const res = await api<GeneratedKitPayload>(INSTALLER_KIT_API.generate, {
        method: "POST",
        body: JSON.stringify({ product: selectedProduct }),
      });
      setGenerated(res);
      void loadStatus(true);
      if (mode === "zip") {
        triggerDownload(getPlatformDownloadUrl(res.downloads, platform));
        showToast(`${formatProductLabel(res.product)} kit for ${platformLabel} is downloading.`);
      } else {
        showToast("1-line install command ready (valid 24 hours).");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not generate installation kit";
      setActionError(msg);
      showToast(msg);
    } finally {
      setGenerating(null);
    }
  };

  const copyCommand = async () => {
    if (!activeKit) return;
    const cmd = getPlatformOneLiner(activeKit.downloads, platform);
    let ok = false;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(cmd);
      ok = true;
    } catch {
      // Fallback for non-secure contexts / older browsers.
      try {
        const ta = document.createElement("textarea");
        ta.value = cmd;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch {
        ok = false;
      }
    }
    setCopied(ok);
    showToast(ok ? "Install command copied to clipboard." : "Copy failed — select the command text manually.");
  };

  const platformInfo = PLATFORMS.find((p) => p.id === platform) ?? PLATFORMS[0];
  const platformLabel = platformInfo.label;

  if (loading) {
    return fullPage ? <div className="ik-loading">Loading your installation kit status…</div> : null;
  }
  if (!eligibility?.eligible && !fullPage && !loadError) return null;

  const latestSession = sessions[0] ?? null;
  const canGenerate = canManageBilling(user);
  const telemetryTone =
    latestSession?.status === "completed" ? "is-ok" : latestSession?.status === "failed" ? "is-bad" : "is-run";

  return (
    <section className={`ik-shell${fullPage ? " is-portal" : ""}`} aria-label="Justxsystems ERP Automated Installation Kit">
      <div className="ik-body">
        {!fullPage ? (
          <header className="ik-head">
            <div className="ik-head-brand">
              <div className="ik-head-mark">
                <img src={justxLogo} alt="Justxsystems" width={32} height={32} style={ICON_32} className="rounded object-contain" />
              </div>
              <div className="ik-head-copy">
                <h2>Install On-Premise ERP</h2>
                <p>
                  Put your licensed IMS, BOS, or Suite on your own server. Choose the edition and OS, then download the
                  kit or copy a one-line install command.
                </p>
              </div>
            </div>
            <Link href="/install-kit" className={BTN_SECONDARY_SM}>
              Open installer portal →
            </Link>
          </header>
        ) : (
          <p className="ik-lead">
            Three quick steps: choose the ERP edition, choose the server&apos;s operating system, then download the kit or
            copy the one-line command. Setup verifies signatures, starts the stack, activates your license, and opens the
            ERP.
          </p>
        )}

        {loadError ? (
          <div className="ik-callout is-danger">
            <span>{loadError}</span>
            <button type="button" className={BTN_SECONDARY_SM} onClick={() => void loadStatus(false)}>
              Retry →
            </button>
          </div>
        ) : !eligibility?.eligible ? (
          <div className="ik-grid-2">
            <div className="ik-callout is-warn">
              <span>
                Unlock the Justx Host Installation Kit with an <strong>IMS</strong>, <strong>BOS</strong>, or{" "}
                <strong>Suite</strong> On-Premise plan — or any entitled On-Prem package from Tool Market. Prices are
                set by your Justxsystems administrator.
              </span>
              <Link href="/subscription" className={BTN_PRIMARY_SM}>
                Open Tool Market →
              </Link>
            </div>
            <OnPremPricingCards compact />
          </div>
        ) : (
          <>
            <div>
              <StepHeading
                num={1}
                title="Choose ERP edition"
                hint={eligibility.availableProducts.length === 1 ? "Only edition in your plan" : "Click a card to select"}
              />
              <div role="radiogroup" aria-label="ERP edition" className="ik-grid-3">
                {eligibility.availableProducts.map((prod) => (
                  <ChoiceCard
                    key={prod}
                    label={formatProductLabel(prod)}
                    selected={selectedProduct === prod}
                    onSelect={() => selectProduct(prod)}
                    icon={<ProductLogos product={prod} />}
                    description={PRODUCT_DESC[prod]}
                    badge={prod === eligibility.recommendedProduct ? "Recommended" : undefined}
                  />
                ))}
              </div>
            </div>

            <div>
              <StepHeading num={2} title="Choose your server's operating system" hint="Detected from this browser — change if needed" />
              <div role="radiogroup" aria-label="Server operating system" className="ik-grid-3">
                {PLATFORMS.map((p) => (
                  <ChoiceCard
                    key={p.id}
                    label={p.label}
                    selected={platform === p.id}
                    onSelect={() => {
                      setPlatform(p.id);
                      setCopied(false);
                    }}
                    icon={
                      <span aria-hidden className="ik-os-mark">
                        {p.icon}
                      </span>
                    }
                    description={p.badge}
                  />
                ))}
              </div>
            </div>

            <div>
              <StepHeading num={3} title="Install" />
              <div className="ik-summary" aria-live="polite">
                <strong>You&apos;re installing:</strong>
                <span className="ik-install-chip">
                  <ProductLogos product={selectedProduct} />
                  {formatProductLabel(selectedProduct)}
                </span>
                <span>on</span>
                <span className="ik-install-chip">{platformLabel}</span>
                {activeKit ? (
                  <span className="ik-summary-ready">
                    Kit ready · License {activeKit.licenseKeyPrefix ?? "auto-provisioned"} · valid until{" "}
                    {new Date(activeKit.expiresAt).toLocaleString()}
                  </span>
                ) : null}
              </div>

              {!canGenerate ? (
                <div className="ik-callout is-warn">
                  Only an organization Owner or Admin can generate an installation kit. Ask one of them to open this page.
                </div>
              ) : null}
              {actionError ? (
                <div role="alert" className="ik-callout is-danger">
                  {actionError}
                </div>
              ) : null}
              {staleKit ? (
                <div className="ik-callout is-warn">
                  {kitExpired
                    ? "Your previous kit has expired (24-hour limit)."
                    : `Your previous kit was for ${formatProductLabel(staleKit.product)}.`}{" "}
                  Use one of the buttons below to create one for {formatProductLabel(selectedProduct)}.
                </div>
              ) : null}

              <div className="ik-grid-2">
                <div className="ik-panel">
                  <div>
                    <div className="ik-panel-kicker">Option A</div>
                    <div className="ik-panel-title">Download the installer kit (.zip)</div>
                  </div>
                  <ol>
                    {platformInfo.zipSteps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  <div className="ik-panel-actions">
                    <button
                      type="button"
                      disabled={Boolean(generating) || !canGenerate}
                      onClick={() => void generateKit("zip")}
                      className={BTN_PRIMARY}
                    >
                      {generating === "zip" ? (
                        "Preparing kit…"
                      ) : (
                        <>
                          <span className="tm-cta-full">
                            {activeKit
                              ? `Download ${platformLabel} kit again →`
                              : `Download ${platformLabel} kit (.zip) →`}
                          </span>
                          <span className="tm-cta-short">{activeKit ? "Download again" : "Download kit"}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="ik-panel">
                  <div>
                    <div className="ik-panel-kicker">Option B</div>
                    <div className="ik-panel-title">One-line install command</div>
                  </div>
                  <p>{platformInfo.oneLinerWhere}</p>
                  {activeKit ? (
                    <pre aria-label={`${platformLabel} install command`} className="ik-code">
                      {getPlatformOneLiner(activeKit.downloads, platform)}
                    </pre>
                  ) : (
                    <div className="ik-code-empty">Your personalized {platformLabel} command will appear here.</div>
                  )}
                  <div className="ik-panel-actions">
                    {activeKit ? (
                      <button type="button" onClick={() => void copyCommand()} className={BTN_PRIMARY}>
                        {copied ? (
                          "Copied ✓"
                        ) : (
                          <>
                            <span className="tm-cta-full">Copy {platformLabel} command →</span>
                            <span className="tm-cta-short">Copy command</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(generating) || !canGenerate}
                        onClick={() => void generateKit("cmd")}
                        className={BTN_PRIMARY}
                      >
                        {generating === "cmd" ? (
                          "Generating…"
                        ) : (
                          <>
                            <span className="tm-cta-full">Generate {platformLabel} command →</span>
                            <span className="tm-cta-short">Generate</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {activeKit && canGenerate ? (
                <div className="ik-foot">
                  <span>The same kit works for every OS above for 24 hours.</span>
                  <button
                    type="button"
                    disabled={Boolean(generating)}
                    onClick={() => void generateKit("cmd", true)}
                    className={BTN_GHOST_SM}
                  >
                    Generate a fresh kit →
                  </button>
                </div>
              ) : null}
            </div>

            {latestSession ? (
              <div className="ik-telemetry">
                <div className="ik-telemetry-top">
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="ik-telemetry-label">Latest install</span>
                      <span className={`ik-telemetry-status ${telemetryTone}`}>
                        {latestSession.status} · {latestSession.progressPct}%
                      </span>
                    </div>
                    <p className="ik-telemetry-title">
                      {formatProductLabel(latestSession.product)} · {formatStageLabel(latestSession.currentStage)}
                      {latestSession.targetHostname ? ` · ${latestSession.targetHostname}` : ""}
                      {latestSession.targetOs ? ` (${latestSession.targetOs}/${latestSession.targetArch ?? ""})` : ""}
                    </p>
                    {latestSession.lastError ? <p className="ik-telemetry-error">{latestSession.lastError}</p> : null}
                  </div>

                  {latestSession.installedUrl ? (
                    <a
                      href={latestSession.installedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={BTN_PRIMARY_SM}
                    >
                      Open installed ERP →
                    </a>
                  ) : null}
                </div>

                <div className={`ik-progress ${telemetryTone}`}>
                  <span style={{ width: `${Math.max(4, latestSession.progressPct)}%` }} />
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
