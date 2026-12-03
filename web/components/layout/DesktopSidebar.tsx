"use client";

import Link from "next/link";
import { useEffect } from "react";
import { PlatformBrandMark } from "@/components/branding/PlatformBrandMark";
import { useNavLauncher } from "@/components/config/ConfigProvider";
import { BranchSwitcher } from "@/components/layout/BranchSwitcher";
import { FloatingNavDock } from "@/components/layout/FloatingNavDock";
import { NavIcon } from "@/components/layout/NavIcon";
import { NavOrb } from "@/components/layout/NavOrb";
import { NavOrbMark } from "@/components/layout/NavOrbMark";
import { SidebarResizeHandle } from "@/components/layout/SidebarResizeHandle";
import { useSidebarLayout } from "@/components/layout/SidebarLayoutProvider";
import { useOperatorNav } from "@/components/layout/useOperatorNav";
import { companyMonogram } from "@/lib/nav-launcher";

function initials(name: string | null | undefined, email: string | null | undefined) {
  const raw = (name || email || "?").trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return raw.slice(0, 2).toUpperCase();
}

/**
 * Operator navigation. Expanded: a glass sidebar beside the page (drag its edge to resize). Minimized: the sidebar
 * disappears so the page uses the full screen, and a floating launcher (NavOrb) opens the menu on demand.
 */
export function DesktopSidebar() {
  const { mode, density, floatHorizontal, setAttachment } = useSidebarLayout();
  const { sections, planLabel, user, role, organizationName, logout } = useOperatorNav();
  const { companyLogo } = useNavLauncher();
  const floating = mode === "floating";
  const iconOnly = density === "mini";

  useEffect(() => {
    if (floating) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "/") {
        e.preventDefault();
        setAttachment("floating");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [floating, setAttachment]);

  if (floating) {
    // Short-height landscape phones keep the horizontal dock; everywhere else the launcher.
    if (!floatHorizontal) return <NavOrb />;
    return (
      <FloatingNavDock
        homeHref="/"
        items={sections.flatMap((s) => s.items)}
        footer={
          <button
            type="button"
            className="float-dock-item float-dock-logout"
            aria-label="Log out"
            title="Log out"
            onClick={logout}
          >
            <span className="float-dock-icon">
              <NavIcon id="logout" />
            </span>
          </button>
        }
      />
    );
  }

  return (
    <aside
      className={`desktop-sidebar nx-sidebar no-print sidebar-mode-${mode}`}
      aria-label="Sidebar"
      data-sidebar-mode={mode}
      data-sidebar-density={density}
    >
      <SidebarResizeHandle variant="operator" />

      <div className="nx-side-head">
        <Link href="/" className="nx-side-brand" title={organizationName}>
          <span className="nx-side-mark">
            {companyLogo ? (
              <NavOrbMark style="logo" logoUrl={companyLogo} monogram={companyMonogram(organizationName)} preview />
            ) : (
              <PlatformBrandMark size="sm" showText={false} />
            )}
          </span>
          {!iconOnly ? (
            <span className="nx-side-org">
              <strong>{organizationName}</strong>
              <span className="nx-chip">
                <i className="nx-chip-dot" aria-hidden />
                {planLabel}
              </span>
            </span>
          ) : null}
        </Link>
        <button
          type="button"
          className="nx-icon-btn nx-minimize"
          aria-label="Minimize navigation"
          title="Minimize — use the full screen (Ctrl + /)"
          onClick={() => setAttachment("floating")}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M11 17l-5-5 5-5" />
            <path d="M18 17l-5-5 5-5" />
          </svg>
        </button>
      </div>

      {!iconOnly ? (
        <div className="nx-side-branch">
          <BranchSwitcher />
        </div>
      ) : null}

      <nav className="nx-side-nav" aria-label="Primary">
        {sections.map((section) => (
          <div key={section.id} className="nx-group">
            {!iconOnly ? <p className="nx-group-label">{section.label}</p> : null}
            {section.items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={`nx-link${item.active ? " is-active" : ""}`}
                aria-current={item.active ? "page" : undefined}
                title={item.label}
              >
                <span className="nx-link-icon">
                  <NavIcon id={item.icon} />
                </span>
                {!iconOnly ? <span className="nx-link-label">{item.label}</span> : null}
                {item.badge}
              </Link>
            ))}
          </div>
        ))}
      </nav>

      <div className="nx-side-foot">
        <span className="nx-avatar" aria-hidden>
          {initials(user?.name, user?.email)}
        </span>
        {!iconOnly ? (
          <span className="nx-who" title={[user?.name, role, user?.email].filter(Boolean).join(" · ")}>
            <strong>{user?.name || user?.email || "Account"}</strong>
            {role ? <span>{role}</span> : null}
          </span>
        ) : null}
        <button type="button" className="nx-icon-btn is-danger" title="Log out" aria-label="Log out" onClick={logout}>
          <NavIcon id="logout" />
        </button>
      </div>
    </aside>
  );
}
