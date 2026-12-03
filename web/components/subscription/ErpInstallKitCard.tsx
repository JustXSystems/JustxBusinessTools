"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

function ProductLogos({ product }: { product: OnPremProduct }) {
  return (
    <span className="inline-flex items-center gap-1">
      {product === "ims" || product === "suite" ? (
        <img
          src={IMS_PRODUCT_ICON}
          alt="Justxsystems IMS"
          width={32}
          height={32}
          style={ICON_32}
          className="rounded-sm object-contain"
        />
      ) : null}
      {product === "bos" || product === "suite" ? (
        <img
          src={BOS_PRODUCT_ICON}
          alt="Justxsystems BOS"
          width={32}
          height={32}
          style={ICON_32}
          className="rounded-sm object-contain"
        />
      ) : null}
    </span>
  );
}

type EligibilityResponse = {
  eligibility: InstallerEligibility;
  sessions: InstallerSession[];
};

type PlatformInfo = {
  id: InstallerPlatform;
  label: string;
  badge: string;
  hint: string;
  /** Exact steps for the downloaded .zip kit. */
  zipSteps: string[];
  /** Where the 1-line command must be pasted. */
  oneLinerWhere: string;
};

const PLATFORMS: PlatformInfo[] = [
  {
    id: "windows",
    label: "Windows",
    badge: "Win 10/11 & Server",
    hint: "Extract ZIP, run the .cmd — or paste 1 line in PowerShell / CMD",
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
    hint: "Extract ZIP, run with bash — or paste 1 line in a terminal / SSH",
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
    hint: "Unzip, right-click .command → Open — or paste 1 line in Terminal",
    zipSteps: [
      "Unzip the downloaded file (double-click the .zip in Finder).",
      "Right-click Justxsystems-ERP-Setup.command → Open → Open. (A plain double-click is blocked by Gatekeeper because the file is downloaded.)",
      "A Terminal window runs the installer and the setup wizard opens in your browser.",
      "Docker Desktop must be installed and running.",
    ],
    oneLinerWhere: "Paste into the Terminal app, then press Enter. Needs curl (built in).",
  },
];

export function ErpInstallKitCard({ fullPage = false }: { fullPage?: boolean }) {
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
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<GeneratedKitPayload | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const productTouched = useRef(false);

  const selectProduct = (prod: OnPremProduct) => {
    productTouched.current = true;
    setSelectedProduct(prod);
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

  const handleGenerateAndDownload = async (autoDownloadZip: boolean) => {
    if (generating) return;
    setGenerating(true);
    setActionError(null);
    try {
      const res = await api<GeneratedKitPayload>(INSTALLER_KIT_API.generate, {
        method: "POST",
        body: JSON.stringify({ product: selectedProduct }),
      });
      setGenerated(res);
      void loadStatus(true);
      if (autoDownloadZip) {
        const url = getPlatformDownloadUrl(res.downloads, platform);
        const a = document.createElement("a");
        a.href = url;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast(
          `Slim ${formatProductLabel(res.product)} Kit downloading! Extract & open to autostart installation.`,
        );
      } else {
        showToast("Personalized 1-line instant installer command generated (valid 24 hours).");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not generate installation kit";
      setActionError(msg);
      showToast(msg);
    } finally {
      setGenerating(false);
    }
  };

  const copyCommand = async () => {
    if (!activeKit) return;
    const cmd = getPlatformOneLiner(activeKit.downloads, platform);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(cmd);
      showToast("Copied 1-line auto-installer command to clipboard!");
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
        const ok = document.execCommand("copy");
        ta.remove();
        showToast(ok ? "Copied 1-line auto-installer command to clipboard!" : "Copy failed — select the command text manually.");
      } catch {
        showToast("Copy failed — select the command text manually.");
      }
    }
  };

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
  const platformInfo = PLATFORMS.find((p) => p.id === platform);

  return (
    <section
      className={`relative overflow-hidden rounded-2xl border p-5 sm:p-6 text-slate-100 shadow-2xl ${
        fullPage
          ? "border-teal-400/25 bg-gradient-to-br from-slate-950 via-[#071820] to-teal-950/50"
          : "border-indigo-500/30 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950/90"
      }`}
      aria-label="Justxsystems ERP Automated Installation Kit"
    >
      <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-teal-400/15 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-20 -left-12 h-56 w-56 rounded-full bg-cyan-500/15 blur-3xl" />

      <div className="relative flex flex-col gap-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="shrink-0 rounded-lg border border-teal-400/30 bg-slate-900/80 p-1.5 shadow-lg">
              <img
                src={justxLogo}
                alt="Justxsystems"
                width={32}
                height={32}
                style={ICON_32}
                className="rounded object-contain"
              />
            </div>
            <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Unlocked by Your Subscription
              </span>
              {eligibility?.recommendedProduct ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-200">
                  <ProductLogos product={eligibility.recommendedProduct} />
                  {formatProductLabel(eligibility.recommendedProduct)}
                </span>
              ) : null}
              <span className="inline-flex items-center rounded-full border border-teal-400/30 bg-teal-500/15 px-2.5 py-0.5 text-[11px] font-medium text-teal-100">
                Slim Online Kit (~12 KB) · Ed25519 Signed
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">
              {fullPage ? "Generate your personalized slim kit" : "Justxsystems ERP Automated Installation Kit"}
            </h2>
            <p className="max-w-2xl text-xs sm:text-sm text-slate-300">
              {fullPage
                ? "Choose your OS, then either download the kit (.zip) and follow the steps below, or copy the 1-line command. Setup verifies signatures, pulls the stack, activates the license, and opens your ERP."
                : "Chrome-style slim online installer: download a tiny launcher, open it, and the interactive wizard automatically verifies your license, downloads components from JBT, starts the ERP server stack, and opens your live application."}
            </p>
            </div>
          </div>
          {!fullPage ? (
            <Link
              href="/install-kit"
              className="shrink-0 rounded-xl border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-white"
            >
              Open Full Installer Portal &rarr;
            </Link>
          ) : null}
        </div>

        {loadError ? (
          <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-200 flex flex-wrap items-center justify-between gap-3">
            <span>{loadError}</span>
            <button
              type="button"
              className="rounded-lg border border-rose-300/40 px-3 py-1.5 text-xs font-semibold"
              onClick={() => void loadStatus(false)}
            >
              Retry
            </button>
          </div>
        ) : !eligibility?.eligible ? (
          <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            Subscribe to <strong>IMS Dealer ERP</strong>, <strong>BOS Enterprise</strong>, or <strong>Both</strong>{" "}
            on your{" "}
            <Link href="/subscription" className="underline font-semibold text-white">
              Tool Market
            </Link>{" "}
            (Cloud SaaS) to unlock the automated On-Premise ERP Installation Kit.
          </div>
        ) : (
          <>
            {/* Platform & Edition selectors */}
            <div className="grid gap-3 md:grid-cols-3">
              {PLATFORMS.map((p) => {
                const active = platform === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPlatform(p.id)}
                    aria-pressed={active}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      active
                        ? "border-cyan-400 bg-cyan-500/15 shadow-[0_0_24px_rgba(34,211,238,0.18)]"
                        : "border-slate-700/80 bg-slate-900/60 hover:border-slate-500"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-white">{p.label}</span>
                      <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                        {p.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">{p.hint}</p>
                  </button>
                );
              })}
            </div>

            {/* Exact steps for the selected OS */}
            {(() => {
              const info = PLATFORMS.find((p) => p.id === platform);
              if (!info) return null;
              return (
                <div className="rounded-xl border border-slate-700/80 bg-slate-900/60 p-3.5 text-xs text-slate-300">
                  <div className="mb-1.5 font-semibold text-slate-200">
                    {info.label} — option A: download the kit (.zip)
                  </div>
                  <ol className="list-decimal space-y-0.5 pl-5">
                    {info.zipSteps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  <div className="mt-2 font-semibold text-slate-200">Option B: 1-line command</div>
                  <p>{info.oneLinerWhere}</p>
                </div>
              );
            })()}

            {/* Edition switcher when customer has Suite (both IMS + BOS) */}
            {eligibility.availableProducts.length > 1 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-400">ERP Edition to Deploy:</span>
                {eligibility.availableProducts.map((prod) => (
                  <button
                    key={prod}
                    type="button"
                    onClick={() => selectProduct(prod)}
                    aria-pressed={selectedProduct === prod}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-semibold transition ${
                      selectedProduct === prod
                        ? fullPage
                          ? "border-teal-400 bg-teal-500/25 text-white"
                          : "border-indigo-400 bg-indigo-500/25 text-white"
                        : "border-slate-700 bg-slate-900/60 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    <ProductLogos product={prod} />
                    {formatProductLabel(prod)}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Primary Download & 1-Line Terminal CTAs */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={generating || !canGenerate}
                onClick={() => void handleGenerateAndDownload(true)}
                className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-bold transition hover:brightness-110 disabled:opacity-50 ${
                  fullPage
                    ? "bg-gradient-to-r from-teal-400 via-cyan-400 to-emerald-400 text-slate-950 shadow-lg shadow-teal-500/25"
                    : "bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-500 text-white shadow-lg shadow-indigo-500/30"
                }`}
              >
                {generating
                  ? "Packaging Personalized Kit…"
                  : `Download Slim ${platformInfo?.label} Kit (.zip)`}
              </button>

              <button
                type="button"
                disabled={generating || !canGenerate}
                onClick={() => void handleGenerateAndDownload(false)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-600 bg-slate-800/80 px-4 py-3 text-xs sm:text-sm font-semibold text-slate-100 transition hover:border-cyan-400/60 hover:bg-slate-800 disabled:opacity-50"
              >
                Generate 1-Line Terminal Auto-Install
              </button>

              {!canGenerate ? (
                <span className="text-xs text-amber-300">
                  Owner or Admin role is required to generate an installation kit.
                </span>
              ) : null}
            </div>

            {/* Generated 1-Line Terminal Box + Re-Download Link */}
            {actionError ? (
              <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                {actionError}
              </div>
            ) : null}
            {staleKit ? (
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {kitExpired
                  ? "Your previous kit has expired (24-hour limit)."
                  : `Your previous kit was for ${formatProductLabel(staleKit.product)}.`}{" "}
                Click <strong>Download Slim {platformInfo?.label} Kit</strong> or{" "}
                <strong>Generate 1-Line Terminal Auto-Install</strong> to create one for{" "}
                {formatProductLabel(selectedProduct)}.
              </div>
            ) : null}
            {activeKit ? (
              <div className="rounded-xl border border-cyan-500/35 bg-slate-950/90 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-cyan-300">
                    {formatProductLabel(activeKit.product)} · {platformInfo?.label} Slim Kit Ready · License{" "}
                    {activeKit.licenseKeyPrefix ?? "Auto-Provisioned"} · Expires{" "}
                    {new Date(activeKit.expiresAt).toLocaleString()}
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={getPlatformDownloadUrl(activeKit.downloads, platform)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                        fullPage
                          ? "border-teal-400/50 bg-teal-500/20 text-teal-100 hover:bg-teal-500/30"
                          : "border-indigo-400/50 bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30"
                      }`}
                    >
                      Download {platformInfo?.label} .ZIP Again
                    </a>
                    <button
                      type="button"
                      onClick={() => void copyCommand()}
                      className="rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/30"
                    >
                      Copy 1-Line Command
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">
                  {platformInfo?.oneLinerWhere}
                </p>
                <pre className="overflow-x-auto rounded-lg bg-black/70 px-3 py-2.5 font-mono text-[11.5px] text-emerald-300 border border-slate-800">
                  {getPlatformOneLiner(activeKit.downloads, platform)}
                </pre>
              </div>
            ) : null}

            {/* Live Installation Telemetry Tracker */}
            {latestSession ? (
              <div className="rounded-xl border border-slate-700/80 bg-slate-900/80 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Live Setup Status
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          latestSession.status === "completed"
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                            : latestSession.status === "failed"
                              ? "bg-rose-500/20 text-rose-300 border border-rose-400/40"
                              : "bg-cyan-500/20 text-cyan-300 border border-cyan-400/40"
                        }`}
                      >
                        {latestSession.status} · {latestSession.progressPct}%
                      </span>
                    </div>
                    <p className="text-sm font-medium text-white">
                      {formatStageLabel(latestSession.currentStage)}
                      {latestSession.targetHostname ? ` · ${latestSession.targetHostname}` : ""}
                      {latestSession.targetOs ? ` (${latestSession.targetOs}/${latestSession.targetArch ?? ""})` : ""}
                    </p>
                    {latestSession.lastError ? (
                      <p className="text-xs text-rose-300">{latestSession.lastError}</p>
                    ) : null}
                  </div>

                  {latestSession.installedUrl ? (
                    <a
                      href={latestSession.installedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/30 transition hover:bg-emerald-400"
                    >
                      Launch Installed ERP &rarr;
                    </a>
                  ) : null}
                </div>

                {/* Animated Progress Bar */}
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      latestSession.status === "completed"
                        ? "bg-gradient-to-r from-emerald-500 to-teal-300"
                        : latestSession.status === "failed"
                          ? "bg-rose-500"
                          : fullPage
                            ? "bg-gradient-to-r from-teal-500 via-cyan-400 to-emerald-300"
                            : "bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-400"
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
