"use client";

import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";

/**
 * Non-blocking license status & IT admin shortcut banner rendered inside IMS/BOS
 * ONLY when running in On-Premise mode (`user.deploymentMode === "onprem"`).
 * Renders nothing in JBT SaaS mode.
 */
export function OnPremLicenseBanner() {
  const { user } = useAuth();
  if (!user || user.deploymentMode !== "onprem") return null;

  const lic = user.license;
  const inGrace = lic?.mode === "grace";
  const daysLeft = lic?.validUntil
    ? Math.ceil((new Date(lic.validUntil).getTime() - Date.now()) / 86_400_000)
    : null;
  const expiringSoon = daysLeft !== null && daysLeft <= 14;

  if (!inGrace && !expiringSoon && !user.isOnPremAdmin) return null;

  const toneBg = inGrace
    ? "var(--bos-amber-100, #fdf1e3)"
    : expiringSoon
      ? "var(--bos-amber-100, #fdf1e3)"
      : "var(--bos-surface-2, #fafbfc)";
  const toneBorder = inGrace || expiringSoon ? "var(--bos-amber, #e5a155)" : "var(--bos-border, #e5e8ec)";
  const toneText = inGrace || expiringSoon ? "var(--bos-amber-600, #b97a34)" : "var(--bos-text-muted, #667085)";

  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 10,
        padding: "6px 14px",
        fontSize: 12,
        background: toneBg,
        borderBottom: `1px solid ${toneBorder}`,
        color: toneText,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {inGrace ? (
          <strong>
            Offline License Grace Mode — Justxsystems License Server unreachable (
            {lic?.graceRemainingHours ?? 0}h remaining). Restore outbound HTTPS access to prevent login lockouts.
          </strong>
        ) : expiringSoon ? (
          <strong>
            On-Premise license expires in {Math.max(0, daysLeft ?? 0)} day{daysLeft === 1 ? "" : "s"} (
            {lic?.validUntil?.slice(0, 10)}). Renew in Justxsystems JBT to avoid interruption.
          </strong>
        ) : (
          <span>
            On-Premise Server · License active until <strong>{lic?.validUntil?.slice(0, 10) ?? "—"}</strong>
          </span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {user.product === "suite" ? (
          <Link href="/" style={{ color: "inherit", fontWeight: 600, textDecoration: "underline" }}>
            Suite Home
          </Link>
        ) : null}
        {user.isOnPremAdmin ? (
          <Link href="/onprem-admin" style={{ color: "inherit", fontWeight: 600, textDecoration: "underline" }}>
            On-Premise Admin Console
          </Link>
        ) : null}
      </div>
    </div>
  );
}
