"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BosIcon, BosRoot, Card, type BosIconName } from "@/components/bos";
import { PlatformBrandMark } from "@/components/branding/PlatformBrandMark";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { PoweredByFooter } from "@/components/layout/PoweredByFooter";
import { ApiHealthBanner } from "@/components/layout/ApiHealthBanner";
import "@/components/admin/admin-console.css";
import "./password-reset.css";

export type PrTone = "blue" | "emerald" | "amber" | "coral";

/** Glowing status badge shown at the top of every step. */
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
 * Shared frame for the on-prem password recovery pages: glass card on an animated grid,
 * a progress rail and a trust footer.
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
    <BosRoot canvas className="admin-bos" defaultTheme="dark" skin="bos">
      <div className="admin-cc-login pr-stage">
        <div className="pr-grid" aria-hidden="true" />
        <ApiHealthBanner />
        <Card className="admin-cc-login-card pr-card">
          <div className="admin-cc-login-brand">
            <PlatformBrandMark size="lg" showText={false} />
            <div>
              <h1>{title}</h1>
              <p>{subtitle ?? branding.appName}</p>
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

          <div className="pr-trust" aria-label="Security">
            <span>
              <BosIcon name="lock" /> Encrypted link
            </span>
            <span>
              <BosIcon name="clock" /> Expires fast
            </span>
            <span>
              <BosIcon name="check" /> Single use
            </span>
          </div>
        </Card>
        <PoweredByFooter />
      </div>
    </BosRoot>
  );
}
