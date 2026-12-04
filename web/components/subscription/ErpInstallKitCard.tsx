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

const JUSTX_LOGO_DEFAULT = publicAssetUrl("/icons/justx-logo.png");
const IMS_PRODUCT_ICON = publicAssetUrl("/icons/IMS/justx-invoice-icon.svg");
const BOS_PRODUCT_ICON = publicAssetUrl("/icons/BOS/png/mark-dark/bos-mark-dark-64.png");

/** Standard desktop icon size (32 px). Inline style so no page CSS can resize it. */
const ICON_32 = { width: 32, height: 32, maxWidth: 32, maxHeight: 32, flex: "none" } as const;

/** Shared CTA styles — mirror the portal's "Open deploy console →" button. */
const CTA_BASE =
  "inline-flex items-center justify-center gap-2 rounded-[14px] px-[18px] py-3 text-[13.5px] font-bold transition duration-150 hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-200 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0";
const CTA_PRIMARY = `${CTA_BASE} bg-gradient-to-br from-teal-300 via-teal-400 to-teal-500 text-[#042f2e] shadow-[0_14px_36px_rgba(45,212,191,0.28)] hover:brightness-110`;
const CTA_GHOST = `${CTA_BASE} border border-teal-300/25 bg-slate-950/55 text-cyan-50 hover:border-teal-300/60 hover:bg-teal-950/60`;
const CTA_SMALL = "!px-3.5 !py-2 !text-xs";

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
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="flex items-center gap-2.5 text-sm font-bold text-white">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-teal-400/20 text-xs font-bold text-teal-200 ring-1 ring-teal-300/40">
          {num}
        </span>
        {title}
      </h3>
      {hint ? <span className="text-[11px] text-slate-400">{hint}</span> : null}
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
      className={`relative flex w-full items-start gap-3 rounded-2xl border-2 p-4 text-left transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-200 ${
        selected
          ? "border-teal-300 bg-teal-400/[0.14] shadow-[0_0_0_4px_rgba(45,212,191,0.12),0_12px_30px_rgba(45,212,191,0.12)]"
          : "cursor-pointer border-slate-700/80 bg-slate-950/40 hover:-translate-y-px hover:border-slate-400 hover:bg-slate-900/70"
      }`}
    >
      <span
        aria-hidden
        className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-black ${
          selected ? "border-teal-300 bg-teal-300 text-slate-950" : "border-slate-500 text-transparent"
        }`}
      >
        ✓
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex items-center gap-2">
          {icon}
          <span className={`text-sm font-bold ${selected ? "text-white" : "text-slate-200"}`}>{label}</span>
        </span>
        <span className="text-[11.5px] leading-snug text-slate-400">{description}</span>
        {badge ? (
          <span className="w-fit rounded-md bg-slate-800/90 px-2 py-0.5 text-[10px] font-medium text-slate-300">{badge}</span>
        ) : null}
      </span>
      {selected ? (
        <span className="absolute right-3 top-3 rounded-full bg-teal-300 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-950">
          Selected
        </span>
      ) : null}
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
    return fullPage ? (
      <div className="rounded-2xl border border-slate-700/60 bg-slate-950/60 p-6 text-sm text-slate-300">
        Loading your installation kit status…
      </div>
    ) : null;
  }
  if (!eligibility?.eligible && !fullPage && !loadError) return null;

  const latestSession = sessions[0] ?? null;
  const canGenerate = canManageBilling(user);

  return (
    <section
      className={`relative overflow-hidden rounded-2xl border p-5 sm:p-6 text-slate-100 shadow-2xl ${
        fullPage
          ? "border-teal-400/25 bg-gradient-to-br from-slate-950 via-[#071820] to-teal-950/50"
          : "border-teal-400/25 bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950/60"
      }`}
      aria-label="Justxsystems ERP Automated Installation Kit"
    >
      <div className="relative flex flex-col gap-6">
        {!fullPage ? (
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="shrink-0 rounded-lg border border-teal-400/30 bg-slate-900/80 p-1.5 shadow-lg">
                <img src={justxLogo} alt="Justxsystems" width={32} height={32} style={ICON_32} className="rounded object-contain" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-bold tracking-tight text-white">On-Premise ERP Installation Kit</h2>
                <p className="max-w-2xl text-xs sm:text-sm text-slate-300">
                  Install your subscribed ERP on your own server: pick the edition and OS, then download the kit or copy a
                  one-line command.
                </p>
              </div>
            </div>
            <Link href="/install-kit" className={`${CTA_GHOST} ${CTA_SMALL}`}>
              Open installer portal →
            </Link>
          </div>
        ) : (
          <p className="text-sm text-slate-300">
            Three quick steps: choose the ERP edition, choose the server&apos;s operating system, then download the kit or
            copy the one-line command. Setup verifies signatures, starts the stack, activates your license, and opens the
            ERP.
          </p>
        )}

        {loadError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            <span>{loadError}</span>
            <button type="button" className={`${CTA_GHOST} ${CTA_SMALL}`} onClick={() => void loadStatus(false)}>
              Retry →
            </button>
          </div>
        ) : !eligibility?.eligible ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            <span>
              Subscribe to <strong>IMS Dealer ERP</strong>, <strong>BOS Enterprise</strong>, or <strong>both</strong> to
              unlock the On-Premise Installation Kit.
            </span>
            <Link href="/subscription" className={`${CTA_PRIMARY} ${CTA_SMALL}`}>
              Open Tool Market →
            </Link>
          </div>
        ) : (
          <>
            {/* Step 1 — Edition */}
            <div>
              <StepHeading
                num={1}
                title="Choose ERP edition"
                hint={eligibility.availableProducts.length === 1 ? "Only edition in your plan" : "Click a card to select"}
              />
              <div role="radiogroup" aria-label="ERP edition" className="grid gap-3 md:grid-cols-3">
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

            {/* Step 2 — OS */}
            <div>
              <StepHeading num={2} title="Choose your server's operating system" hint="Detected from this browser — change if needed" />
              <div role="radiogroup" aria-label="Server operating system" className="grid gap-3 md:grid-cols-3">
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
                      <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-base">
                        {p.icon}
                      </span>
                    }
                    description={p.badge}
                  />
                ))}
              </div>
            </div>

            {/* Step 3 — Install */}
            <div>
              <StepHeading num={3} title="Install" />
              <div
                className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-teal-300/25 bg-teal-400/[0.07] px-3.5 py-2.5 text-xs text-slate-200"
                aria-live="polite"
              >
                <span className="font-semibold text-slate-400">You&apos;re installing:</span>
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900/80 px-2 py-1 font-bold text-white">
                  <ProductLogos product={selectedProduct} />
                  {formatProductLabel(selectedProduct)}
                </span>
                <span className="text-slate-500">on</span>
                <span className="rounded-lg bg-slate-900/80 px-2.5 py-1.5 font-bold text-white">{platformLabel}</span>
                {activeKit ? (
                  <span className="ml-auto text-[11px] text-teal-200">
                    Kit ready · License {activeKit.licenseKeyPrefix ?? "auto-provisioned"} · valid until{" "}
                    {new Date(activeKit.expiresAt).toLocaleString()}
                  </span>
                ) : null}
              </div>

              {!canGenerate ? (
                <div className="mb-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  Only an organization Owner or Admin can generate an installation kit. Ask one of them to open this page.
                </div>
              ) : null}
              {actionError ? (
                <div role="alert" className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                  {actionError}
                </div>
              ) : null}
              {staleKit ? (
                <div className="mb-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  {kitExpired
                    ? "Your previous kit has expired (24-hour limit)."
                    : `Your previous kit was for ${formatProductLabel(staleKit.product)}.`}{" "}
                  Use one of the buttons below to create one for {formatProductLabel(selectedProduct)}.
                </div>
              ) : null}

              <div className="grid gap-3 lg:grid-cols-2">
                {/* Option A — ZIP */}
                <div className="flex flex-col gap-3 rounded-2xl border border-slate-700/80 bg-slate-950/50 p-4">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-teal-300">Option A</div>
                    <div className="text-sm font-bold text-white">Download the installer kit (.zip)</div>
                  </div>
                  <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-300">
                    {platformInfo.zipSteps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(generating) || !canGenerate}
                      onClick={() => void generateKit("zip")}
                      className={CTA_PRIMARY}
                    >
                      {generating === "zip"
                        ? "Preparing kit…"
                        : activeKit
                          ? `Download ${platformLabel} kit again →`
                          : `Download ${platformLabel} kit (.zip) →`}
                    </button>
                  </div>
                </div>

                {/* Option B — 1-line command */}
                <div className="flex flex-col gap-3 rounded-2xl border border-slate-700/80 bg-slate-950/50 p-4">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-teal-300">Option B</div>
                    <div className="text-sm font-bold text-white">One-line install command</div>
                  </div>
                  <p className="text-xs text-slate-300">{platformInfo.oneLinerWhere}</p>
                  {activeKit ? (
                    <pre
                      aria-label={`${platformLabel} install command`}
                      className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-slate-800 bg-black/70 px-3 py-2.5 font-mono text-[11.5px] text-emerald-300"
                    >
                      {getPlatformOneLiner(activeKit.downloads, platform)}
                    </pre>
                  ) : (
                    <div className="rounded-lg border border-dashed border-slate-700 px-3 py-3 text-[11.5px] text-slate-500">
                      Your personalized {platformLabel} command will appear here.
                    </div>
                  )}
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                    {activeKit ? (
                      <button type="button" onClick={() => void copyCommand()} className={CTA_PRIMARY}>
                        {copied ? "Copied ✓" : `Copy ${platformLabel} command →`}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(generating) || !canGenerate}
                        onClick={() => void generateKit("cmd")}
                        className={CTA_GHOST}
                      >
                        {generating === "cmd" ? "Generating…" : `Generate ${platformLabel} command →`}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {activeKit && canGenerate ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>The same kit works for every OS above for 24 hours.</span>
                  <button
                    type="button"
                    disabled={Boolean(generating)}
                    onClick={() => void generateKit("cmd", true)}
                    className={`${CTA_GHOST} ${CTA_SMALL}`}
                  >
                    Generate a fresh kit →
                  </button>
                </div>
              ) : null}
            </div>

            {/* Live Installation Telemetry Tracker */}
            {latestSession ? (
              <div className="rounded-xl border border-slate-700/80 bg-slate-900/80 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Latest install</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          latestSession.status === "completed"
                            ? "border border-emerald-400/40 bg-emerald-500/20 text-emerald-300"
                            : latestSession.status === "failed"
                              ? "border border-rose-400/40 bg-rose-500/20 text-rose-300"
                              : "border border-cyan-400/40 bg-cyan-500/20 text-cyan-300"
                        }`}
                      >
                        {latestSession.status} · {latestSession.progressPct}%
                      </span>
                    </div>
                    <p className="text-sm font-medium text-white">
                      {formatProductLabel(latestSession.product)} · {formatStageLabel(latestSession.currentStage)}
                      {latestSession.targetHostname ? ` · ${latestSession.targetHostname}` : ""}
                      {latestSession.targetOs ? ` (${latestSession.targetOs}/${latestSession.targetArch ?? ""})` : ""}
                    </p>
                    {latestSession.lastError ? <p className="text-xs text-rose-300">{latestSession.lastError}</p> : null}
                  </div>

                  {latestSession.installedUrl ? (
                    <a
                      href={latestSession.installedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${CTA_PRIMARY} ${CTA_SMALL}`}
                    >
                      Open installed ERP →
                    </a>
                  ) : null}
                </div>

                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      latestSession.status === "completed"
                        ? "bg-gradient-to-r from-emerald-500 to-teal-300"
                        : latestSession.status === "failed"
                          ? "bg-rose-500"
                          : "bg-gradient-to-r from-teal-500 via-cyan-400 to-emerald-300"
                    }`}
                    style={{ width: `${Math.max(4, latestSession.progressPct)}%` }}
                  />
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
