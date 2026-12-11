"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavLauncher } from "@/components/config/ConfigProvider";
import { NavIcon } from "@/components/layout/NavIcon";
import { NavOrbMark } from "@/components/layout/NavOrbMark";
import { useSidebarLayout } from "@/components/layout/SidebarLayoutProvider";
import { useOperatorNav, type OperatorNavSection } from "@/components/layout/useOperatorNav";
import { companyMonogram } from "@/lib/nav-launcher";

const PANEL_WIDTH = 340;
const DRAG_THRESHOLD = 4;

function filterSections(sections: OperatorNavSection[], query: string): OperatorNavSection[] {
  const q = query.trim().toLowerCase();
  if (!q) return sections;
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => i.label.toLowerCase().includes(q)) }))
    .filter((s) => s.items.length > 0);
}

function initials(name: string | null | undefined, email: string | null | undefined) {
  const raw = (name || email || "?").trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return raw.slice(0, 2).toUpperCase();
}

/**
 * Minimized navigation: the page gets the full screen and a small floating launcher (ring, square or breathing
 * company logo — Business Profile → Brand & UI) stays on top. Click it for a command panel with every page and a
 * quick search; drag it anywhere. Ctrl/⌘ + / toggles the panel; ⌘K opens the command palette.
 */
export function NavOrb() {
  const router = useRouter();
  const pathname = usePathname();
  const { style, companyLogo } = useNavLauncher();
  const { sections, planLabel, user, role, organizationName, logout } = useOperatorNav();
  const { floatX, floatY, setAttachment, beginFloatDrag, updateFloatDrag, endFloatDrag } = useSidebarLayout();

  // The panel is open only for the page it was opened on, so navigating closes it.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const [query, setQuery] = useState("");
  const [panelPos, setPanelPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const orbRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const close = useCallback(() => setOpenAt(null), []);
  const toggle = useCallback(() => {
    setQuery("");
    setOpenAt((v) => (v === pathname ? null : pathname));
  }, [pathname]);

  // Drag the launcher; a press without movement is a click.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_THRESHOLD) return;
      if (!d.moved) document.body.classList.add("is-float-dock-dragging");
      d.moved = true;
      updateFloatDrag(e.clientX, e.clientY);
    };
    const onUp = () => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      document.body.classList.remove("is-float-dock-dragging");
      endFloatDrag();
      if (!d.moved) toggle();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [updateFloatDrag, endFloatDrag, toggle]);

  // Keyboard: Ctrl/⌘ + / toggles, Escape closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "/") {
        e.preventDefault();
        toggle();
        return;
      }
      if (e.key === "Escape" && open) {
        close();
        orbRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close, toggle]);

  // Click / tap outside closes.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || orbRef.current?.contains(t)) return;
      close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, close]);

  // Place the panel beside the launcher, on whichever side has room, kept inside the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = orbRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(PANEL_WIDTH, vw - 24);
      const height = Math.min(panelRef.current?.offsetHeight ?? 480, vh - 24);
      const onLeftHalf = rect.left + rect.width / 2 < vw / 2;
      let left = onLeftHalf ? rect.right + 14 : rect.left - 14 - width;
      left = Math.min(vw - width - 12, Math.max(12, left));
      const top = Math.min(vh - height - 12, Math.max(12, rect.top - 8));
      setPanelPos({ left, top });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, floatX, floatY, query]);

  useEffect(() => {
    if (open) searchRef.current?.focus({ preventScroll: true });
  }, [open]);

  const visible = useMemo(() => filterSections(sections, query), [sections, query]);
  const firstMatch = visible[0]?.items[0];
  const monogram = companyMonogram(organizationName);

  return (
    <>
      <button
        ref={orbRef}
        type="button"
        className={`nx-orb no-print${open ? " is-open" : ""}`}
        style={{ left: floatX, top: floatY }}
        aria-label={open ? "Close navigation" : "Open navigation (Ctrl + /)"}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Navigation — click to open, drag to move"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          drag.current = { x: e.clientX, y: e.clientY, moved: false };
          beginFloatDrag(e.clientX, e.clientY);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <NavOrbMark style={style} logoUrl={companyLogo} monogram={monogram} active={open} />
      </button>

      {open
        ? createPortal(
            <div
              ref={panelRef}
              className="nx-panel no-print"
              role="dialog"
              aria-label="Navigation"
              style={{ left: panelPos.left, top: panelPos.top, width: Math.min(PANEL_WIDTH, window.innerWidth - 24) }}
            >
              <div className="nx-panel-head">
                <span className="nx-panel-mark">
                  <NavOrbMark style="logo" logoUrl={companyLogo} monogram={monogram} preview />
                </span>
                <span className="nx-panel-org">
                  <strong title={organizationName}>{organizationName}</strong>
                  <span className="nx-chip">
                    <i className="nx-chip-dot" aria-hidden />
                    {planLabel}
                  </span>
                </span>
                <button type="button" className="nx-icon-btn" aria-label="Close navigation" onClick={close}>
                  <span aria-hidden>✕</span>
                </button>
              </div>

              <label className="nx-search">
                <span className="nx-search-icon" aria-hidden>
                  ⌕
                </span>
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  placeholder="Jump to a page…"
                  aria-label="Search pages"
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && firstMatch) {
                      e.preventDefault();
                      router.push(firstMatch.href);
                      close();
                    }
                  }}
                />
                <kbd className="nx-kbd" aria-hidden>
                  ⌘K
                </kbd>
              </label>

              <nav className="nx-panel-nav" aria-label="Pages">
                {visible.length === 0 ? <p className="nx-empty">No page matches “{query}”.</p> : null}
                {visible.map((section) => (
                  <div key={section.id} className="nx-group">
                    <p className="nx-group-label">{section.label}</p>
                    {section.items.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`nx-link${item.active ? " is-active" : ""}`}
                        aria-current={item.active ? "page" : undefined}
                        onClick={close}
                      >
                        <span className="nx-link-icon">
                          <NavIcon id={item.icon} />
                        </span>
                        <span className="nx-link-label">{item.label}</span>
                        {item.badge}
                      </Link>
                    ))}
                  </div>
                ))}
              </nav>

              <div className="nx-panel-foot">
                <span className="nx-avatar" aria-hidden>
                  {initials(user?.name, user?.email)}
                </span>
                <span className="nx-who">
                  <strong>{user?.name || user?.email || "Account"}</strong>
                  {role ? <span>{role}</span> : null}
                </span>
                <button
                  type="button"
                  className="nx-icon-btn"
                  title="Keep the menu open as a sidebar"
                  aria-label="Dock as sidebar"
                  onClick={() => {
                    close();
                    setAttachment("edge");
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <rect x="3" y="4" width="18" height="16" rx="3" />
                    <path d="M9 4v16" />
                  </svg>
                </button>
                <button type="button" className="nx-icon-btn is-danger" title="Log out" aria-label="Log out" onClick={logout}>
                  <NavIcon id="logout" />
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
