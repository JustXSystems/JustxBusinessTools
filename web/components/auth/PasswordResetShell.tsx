"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BosIcon, BosRoot, Footnote, type BosIconName } from "@/components/bos";
import { PlatformBrandMark } from "@/components/branding/PlatformBrandMark";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { ApiHealthBanner } from "@/components/layout/ApiHealthBanner";
import "@/components/bos-app/bos-app.css";
import "./password-reset.css";

export type PrTone = "blue" | "emerald" | "amber" | "coral";

/** Status badge shown at the top of every step. */
export function PrOrb({ tone = "blue", icon, spin }: { tone?: PrTone; icon: BosIconName; spin?: boolean }) {
  return (
    <div className={`pr-orb pr-orb-${tone}${spin ? " is-spinning" : ""}`} aria-hidden="true">
      <span className="pr-orb-ring" />
      <span className="pr-orb-core">
        <BosIcon name={icon} />
      </span>
    </div>
  );
}

/**
 * Shared frame for password recovery: soft BOS single-column card matching Login & Onboarding.
 */
export function PasswordResetShell({
  title,
  subtitle,
  steps,
  activeStep,
  children,
}: {
  title: string;
  subtitle?: string;
  steps: string[];
  /** Index into `steps`; steps before it render as complete. Use steps.length for "all done". */
  activeStep: number;
  children: ReactNode;
}) {
  const { branding } = usePlatformBranding();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return <div className="login-page" />;
  return (
    <BosRoot canvas className="bos-app-standalone jbt-login-root" defaultTheme="light" skin="bos">
      <main className="bos-app-gate jbt-login-gate">
        <ApiHealthBanner />
        <div className="bos-login-card pr-card">
          <div className="pr-brand">
            <PlatformBrandMark size="md" showText={false} />
            <div>
              <h2 className="bos-login-title">{title}</h2>
              <p className="bos-login-sub" style={{ marginBottom: 0 }}>
                {subtitle ?? branding.appName}
              </p>
            </div>
          </div>

          <ol className="pr-steps" aria-label="Progress">
            {steps.map((label, i) => {
              const state = i < activeStep ? "done" : i === activeStep ? "active" : "todo";
              return (
                <li key={label} className={`pr-step is-${state}`} aria-current={state === "active" ? "step" : undefined}>
                  <span className="pr-step-dot">{state === "done" ? <BosIcon name="check" /> : i + 1}</span>
                  <span className="pr-step-label">{label}</span>
                </li>
              );
            })}
          </ol>

          {children}

          <div className="bos-login-note" aria-label="Security">
            <BosIcon name="lock" />
            Encrypted · expires fast · single use
          </div>
        </div>
        <div className="bos-app-gate-foot">
          <Footnote>
            {branding.appName || "Justxsystems"} · © {new Date().getFullYear()} Justxsystems. All Rights
            Reserved.
          </Footnote>
        </div>
      </main>
    </BosRoot>
  );
}
