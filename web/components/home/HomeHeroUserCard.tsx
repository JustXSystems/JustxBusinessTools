"use client";

import { useState } from "react";
import Link from "next/link";
import type { SessionUser } from "@/lib/types/auth";
import {
  formatRoleLabel,
  hasVisibleHeroCard,
  userInitials,
  type HomeHeroCardSettings,
} from "@/lib/home-hero-card";

type Props = {
  settings: HomeHeroCardSettings;
  user: Pick<
    SessionUser,
    "name" | "email" | "phone" | "role" | "organizationName" | "businessProfileId" | "isPlatformAdmin" | "actAsRole" | "branches"
  > | null;
  businessName?: string | null;
  gstin?: string | null;
  planLabel?: string | null;
  isAdmin?: boolean;
  /** Preview mode inside Profile settings — disables navigation/copy side effects. */
  preview?: boolean;
};

function formatToday(): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date());
  } catch {
    return new Date().toDateString();
  }
}

function IconMail() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M4 7l8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconPhone() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path
        d="M5.5 4.5h3l1.5 4-2 1.5a11 11 0 005.5 5.5l1.5-2 4 1.5v3a1.5 1.5 0 01-1.5 1.5A14.5 14.5 0 014 6a1.5 1.5 0 011.5-1.5z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconBuilding() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M4 20h16M6 20V5a1 1 0 011-1h10a1 1 0 011 1v15" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M9.5 8h1M13.5 8h1M9.5 12h1M13.5 12h1M10 20v-4h4v4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconBranch() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="10" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <path d="M6 8.5v7M8.5 6.5c4 0 4.5 3.5 7 3.5" strokeLinecap="round" />
    </svg>
  );
}

function IconBadge() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M7 10h6M7 14h10" strokeLinecap="round" />
    </svg>
  );
}

function IconPlan() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M12 3l8 4.5-8 4.5-8-4.5L12 3z" strokeLinejoin="round" />
      <path d="M4 12l8 4.5 8-4.5M4 16.5L12 21l8-4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function HomeHeroUserCard({
  settings,
  user,
  businessName,
  gstin,
  planLabel,
  isAdmin,
  preview = false,
}: Props) {
  const [copiedGstin, setCopiedGstin] = useState(false);

  if (!user || !hasVisibleHeroCard(settings)) return null;

  const { fields } = settings;
  const displayName = (user.name || "").trim() || user.email.split("@")[0] || "Operator";
  const roleLabel = formatRoleLabel(user.role, {
    isPlatformAdmin: user.isPlatformAdmin,
    actAsRole: user.actAsRole,
  });
  const email = (user.email || "").trim();
  const phone = (user.phone || "").trim();
  const orgLabel = (businessName || user.organizationName || "").trim();
  const activeBranch =
    user.branches?.find((b) => b.id === user.businessProfileId) ??
    user.branches?.find((b) => b.isDefault) ??
    user.branches?.[0] ??
    null;
  const branchCount = user.branches?.length ?? 0;
  const branchLabel = activeBranch?.businessName?.trim() || "";
  const cleanGstin = (gstin || activeBranch?.gstin || "").trim();
  const cleanPlan = (planLabel || "").trim();
  const todayLabel = fields.today ? formatToday() : "";

  const showHeader =
    fields.avatar ||
    (fields.name && Boolean(displayName)) ||
    (fields.role && Boolean(roleLabel)) ||
    Boolean(todayLabel);

  const detailCount =
    (fields.email && email ? 1 : 0) +
    (fields.phone && phone ? 1 : 0) +
    (fields.organization && orgLabel ? 1 : 0) +
    (fields.branch && branchLabel ? 1 : 0) +
    (fields.gstin && cleanGstin ? 1 : 0) +
    (fields.plan && cleanPlan ? 1 : 0);

  if (!showHeader && detailCount === 0 && !fields.quickLinks) return null;

  const copyGstin = async () => {
    if (preview || !cleanGstin) return;
    try {
      await navigator.clipboard.writeText(cleanGstin);
      setCopiedGstin(true);
      window.setTimeout(() => setCopiedGstin(false), 1800);
    } catch {
      // Clipboard unavailable (e.g. insecure context); ignore silently.
    }
  };

  return (
    <aside
      className={`home-hero-user-card${preview ? " is-preview" : ""}`}
      aria-label="Signed-in operator details"
    >
      {showHeader ? (
        <div className="hhc-head">
          <div className="hhc-identity">
            {fields.avatar ? (
              <span className="hhc-avatar" aria-hidden>
                <span>{userInitials(user.name, user.email)}</span>
                <i className="hhc-status-dot" />
              </span>
            ) : null}
            {(fields.name && displayName) || (fields.role && roleLabel) ? (
              <div className="hhc-name-block">
                {fields.name && displayName ? <div className="hhc-name">{displayName}</div> : null}
                {fields.role && roleLabel ? <span className="hhc-role-pill">{roleLabel}</span> : null}
              </div>
            ) : null}
          </div>
          {todayLabel ? <span className="hhc-date-chip">{todayLabel}</span> : null}
        </div>
      ) : null}

      {detailCount > 0 ? (
        <dl className="hhc-details">
          {fields.email && email ? (
            <div className="hhc-row">
              <dt className="hhc-dt">
                <IconMail />
                <span>Email</span>
              </dt>
              <dd className="hhc-dd">
                {preview ? (
                  <span className="hhc-val">{email}</span>
                ) : (
                  <a href={`mailto:${email}`} className="hhc-val hhc-link">
                    {email}
                  </a>
                )}
              </dd>
            </div>
          ) : null}

          {fields.phone && phone ? (
            <div className="hhc-row">
              <dt className="hhc-dt">
                <IconPhone />
                <span>Phone</span>
              </dt>
              <dd className="hhc-dd">
                {preview ? (
                  <span className="hhc-val">{phone}</span>
                ) : (
                  <a href={`tel:${phone}`} className="hhc-val hhc-link">
                    {phone}
                  </a>
                )}
              </dd>
            </div>
          ) : null}

          {fields.organization && orgLabel ? (
            <div className="hhc-row">
              <dt className="hhc-dt">
                <IconBuilding />
                <span>Workspace</span>
              </dt>
              <dd className="hhc-dd">
                <span className="hhc-val">{orgLabel}</span>
              </dd>
            </div>
          ) : null}

          {fields.branch && branchLabel ? (
            <div className="hhc-row">
              <dt className="hhc-dt">
                <IconBranch />
                <span>Branch</span>
              </dt>
              <dd className="hhc-dd">
                <span className="hhc-val">{branchLabel}</span>
                {branchCount > 1 ? <span className="hhc-meta-tag">{branchCount} total</span> : null}
              </dd>
            </div>
          ) : null}

          {fields.gstin && cleanGstin ? (
            <div className="hhc-row">
              <dt className="hhc-dt">
                <IconBadge />
                <span>GSTIN</span>
              </dt>
              <dd className="hhc-dd">
                <span className="hhc-val hhc-mono">{cleanGstin}</span>
                {!preview ? (
                  <button
                    type="button"
                    className="hhc-copy-btn"
                    onClick={() => void copyGstin()}
                    aria-label="Copy GSTIN"
                  >
                    {copiedGstin ? "Copied" : "Copy"}
                  </button>
                ) : null}
              </dd>
            </div>
          ) : null}

          {fields.plan && cleanPlan ? (
            <div className="hhc-row">
              <dt className="hhc-dt">
                <IconPlan />
                <span>Plan</span>
              </dt>
              <dd className="hhc-dd">
                {preview ? (
                  <span className="hhc-plan-pill">{cleanPlan}</span>
                ) : (
                  <Link href="/subscription" className="hhc-plan-pill">
                    {cleanPlan}
                  </Link>
                )}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {fields.quickLinks ? (
        <div className="hhc-foot">
          {preview ? (
            <>
              <span className="hhc-foot-chip">Profile &amp; Settings</span>
              <span className="hhc-foot-chip">Tool Market</span>
              {isAdmin ? <span className="hhc-foot-chip">Admin</span> : null}
            </>
          ) : (
            <>
              <Link href="/profile" className="hhc-foot-chip">
                Profile &amp; Settings
              </Link>
              <Link href="/subscription" className="hhc-foot-chip">
                Tool Market
              </Link>
              {isAdmin ? (
                <Link href="/admin" className="hhc-foot-chip">
                  Admin
                </Link>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </aside>
  );
}
