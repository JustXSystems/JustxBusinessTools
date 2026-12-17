"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { BosIcon } from "../icons";
import { cx } from "../cx";
import { revealInline } from "../scroll";
import { BosNavOrb } from "./BosNavOrb";

export type BosNavItem<K extends string = string> = {
  key: K;
  label: string;
  /** Emoji or short glyph shown in the 18px icon slot. */
  icon?: ReactNode;
  /** Group label rendered above the first item of each section. */
  section?: string;
  /** Optional count pill after the label; hidden when 0 or absent. */
  badge?: { count: number; tone?: "coral" | "amber"; label?: string };
};

export type BosAppShellProps<K extends string> = {
  brand?: ReactNode;
  items: ReadonlyArray<BosNavItem<K>>;
  active: K;
  onSelect: (key: K) => void;
  /** Accent for the active item: blue (default) or emerald (Finance). */
  accent?: "blue" | "emerald";
  /** Optional nav search affordance (opens the command palette). */
  onSearch?: () => void;
  searchLabel?: string;
  navLabel?: string;
  footer?: ReactNode;
  /** `fixed` = 480px demo frame, `fill` = fills its parent, default = natural height. */
  size?: "auto" | "fixed" | "fill";
  /** Desktop: collapse the sidebar to icons (or to a floating launcher when `collapseToOrb` is set). */
  collapsible?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /**
   * Advanced corporate glass sidebar that minimizes completely to a draggable glowing floating launcher
   * (ring / square / breathing company logo), freeing 100% of the screen width.
   */
  collapseToOrb?: boolean;
  orbBrandName?: string;
  orbLogoUrl?: string | null;
  orbStorageKey?: string;
  /**
   * Phone floating dock (IMS-style). Default on; set false when the host
   * already mounts its own bottom nav (e.g. IMS standalone `ims-mnav`).
   */
  mobileNav?: boolean;
  children: ReactNode;
  "aria-label"?: string;
};

/** Module workspace: 236px sidebar + main panel. Under 900px the sidebar is hidden (bottom menu); admin keeps a pill strip. */
export function AppShell<K extends string>({
  brand,
  items,
  active,
  onSelect,
  accent = "blue",
  onSearch,
  searchLabel = "Search…",
  navLabel,
  footer,
  size = "auto",
  collapsible = false,
  collapsed = false,
  onCollapsedChange,
  collapseToOrb = false,
  orbBrandName,
  orbLogoUrl,
  orbStorageKey,
  mobileNav = true,
  children,
  ...aria
}: BosAppShellProps<K>) {
  const navRef = useRef<HTMLElement>(null);
  const mnavRef = useRef<HTMLElement>(null);
  const navLabelText = aria["aria-label"] ?? "Module navigation";
  const orbActive = Boolean(collapsible && collapseToOrb && collapsed);

  useEffect(() => {
    revealInline(navRef.current, navRef.current?.querySelector(".bos-nav-item.is-active"));
  }, [active, collapsed]);

  useEffect(() => {
    revealInline(mnavRef.current, mnavRef.current?.querySelector(".bos-mnav-btn.is-active"));
  }, [active]);

  // Ctrl/⌘ + \ minimizes the expanded glass sidebar into the floating launcher.
  useEffect(() => {
    if (!collapsible || !collapseToOrb || collapsed || !onCollapsedChange) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "\\") {
        e.preventDefault();
        onCollapsedChange(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsible, collapseToOrb, collapsed, onCollapsedChange]);

  return (
    <div
      className={cx(
        "bos-shell",
        size === "fixed" && "bos-shell-fixed",
        size === "fill" && "bos-shell-fill",
        collapseToOrb && "bos-shell-nx",
        collapsible && collapsed && !collapseToOrb && "is-nav-collapsed",
        orbActive && "is-nav-orb",
        mobileNav && items.length >= 2 && "has-bos-mnav",
      )}
    >
      {!orbActive ? (
        <nav
          ref={navRef}
          className={cx("bos-nav", accent === "emerald" && "bos-nav-emerald", collapseToOrb && "bos-nav-nx")}
          aria-label={navLabelText}
        >
          <div className="bos-nav-head">
            {brand ? <div className="bos-nav-brand">{brand}</div> : <span />}
            {collapsible ? (
              <button
                type="button"
                className="bos-nav-collapse"
                onClick={() => onCollapsedChange?.(!collapsed)}
                aria-expanded={!collapsed}
                aria-label={
                  collapseToOrb
                    ? "Minimize navigation to floating launcher"
                    : collapsed
                      ? "Expand navigation"
                      : "Collapse navigation"
                }
                title={
                  collapseToOrb
                    ? "Minimize to full screen (Ctrl + \\)"
                    : collapsed
                      ? "Expand navigation"
                      : "Collapse navigation"
                }
              >
                <BosIcon name={collapsed ? "chevronRight" : "chevronLeft"} width={14} height={14} />
              </button>
            ) : null}
          </div>
          {onSearch ? (
            <button type="button" className="bos-nav-search" onClick={onSearch} aria-label={searchLabel} title={searchLabel}>
              <BosIcon name="search" />
              <span className="bos-nav-search-label">{searchLabel}</span>
            </button>
          ) : null}
          {navLabel ? <div className="bos-nav-label">{navLabel}</div> : null}
          {items.map((item, i) => (
            <Fragment key={item.key}>
              {item.section && item.section !== items[i - 1]?.section ? <div className="bos-nav-label">{item.section}</div> : null}
              <button
                type="button"
                className={cx("bos-nav-item", item.key === active && "is-active")}
                aria-current={item.key === active ? "page" : undefined}
                title={item.label}
                onClick={() => onSelect(item.key)}
              >
                {item.icon ? (
                  <span className="bos-nav-ic" aria-hidden="true">
                    {item.icon}
                  </span>
                ) : null}
                <span className="bos-nav-item-label">{item.label}</span>
                {item.badge && item.badge.count > 0 ? (
                  <span className={cx("bos-nav-badge", item.badge.tone === "amber" && "is-amber")} aria-label={item.badge.label ?? `${item.badge.count} pending`}>
                    {item.badge.count > 99 ? "99+" : item.badge.count}
                  </span>
                ) : null}
              </button>
            </Fragment>
          ))}
          {footer ? <div className="bos-nav-foot">{footer}</div> : null}
        </nav>
      ) : null}
      <main className="bos-shell-main">{children}</main>
      {orbActive ? (
        <BosNavOrb
          items={items}
          active={active}
          onSelect={onSelect}
          onDock={() => onCollapsedChange?.(false)}
          onSearch={onSearch}
          searchLabel={searchLabel}
          brand={brand}
          brandName={orbBrandName}
          logoUrl={orbLogoUrl}
          accent={accent}
          storageKey={orbStorageKey}
          ariaLabel={navLabelText}
        />
      ) : null}
      {mobileNav && items.length >= 2 ? (
        <nav ref={mnavRef} className={cx("bos-mnav", accent === "emerald" && "bos-mnav-emerald")} aria-label={navLabelText}>
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={cx("bos-mnav-btn", item.key === active && "is-active")}
              aria-current={item.key === active ? "page" : undefined}
              title={item.label}
              onClick={() => onSelect(item.key)}
            >
              {item.icon ? (
                <span className="bos-mnav-ic" aria-hidden="true">
                  {item.icon}
                </span>
              ) : null}
              <span className="bos-mnav-label">{item.label}</span>
              {item.badge && item.badge.count > 0 ? (
                <span className={cx("bos-mnav-badge", item.badge.tone === "amber" && "is-amber")} aria-hidden="true">
                  {item.badge.count > 99 ? "99+" : item.badge.count}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

/**
 * Logo + name for the nav header.
 * Customer/tenant `logoSrc` goes in the brand-mark tile; fall back to letter `mark`.
 */
export function NavBrand({ name, logoSrc, mark }: { name: ReactNode; logoSrc?: string; mark?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showLogo = Boolean(logoSrc) && logoSrc !== failedSrc;
  return (
    <>
      {showLogo ? (
        <span className="bos-nav-brand-mark bos-nav-brand-mark--logo" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element -- tenant or product mark under the app base path */}
          <img src={logoSrc} alt="" onError={() => setFailedSrc(logoSrc ?? null)} />
        </span>
      ) : (
        <span className="bos-nav-brand-mark" aria-hidden="true">
          {mark ?? "J"}
        </span>
      )}
      <span className="bos-nav-brand-name">{name}</span>
    </>
  );
}

/** "Employee Management (Directory & profiles)" ……… "Business Operating System" */
export function ModuleHeader({ title, sub, brand = "Business Operating System" }: { title: ReactNode; sub?: ReactNode; brand?: ReactNode }) {
  return (
    <div className="bos-module-head">
      <div>
        <span className="bos-module-title">{title}</span>
        {sub ? <span className="bos-module-sub"> ({sub})</span> : null}
      </div>
      {brand ? <span className="bos-module-brand">{brand}</span> : null}
    </div>
  );
}

export function ModuleToolbar({ children }: { children: ReactNode }) {
  return <div className="bos-module-toolbar">{children}</div>;
}

/** AI insight pill with an optional "Review" action. */
export function AiPill({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="bos-ai-pill" role="note">
      <BosIcon name="sparkle" width={12} height={12} />
      <span className="bos-ai-pill-text">{children}</span>
      {action}
    </div>
  );
}
