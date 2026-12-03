"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavLauncher, useOptionalPlatformConfig } from "@/components/config/ConfigProvider";
import { NavOrbMark } from "@/components/layout/NavOrbMark";
import {
  NAV_LAUNCHER_CHANGE_EVENT,
  companyMonogram,
  readLocalNavLauncherStyle,
  type NavLauncherStyle,
} from "@/lib/nav-launcher";
import { cx } from "../cx";
import { BosIcon } from "../icons";
import { BosPortal } from "../theme-context";
import type { BosNavItem } from "./AppShell";

const ORB_SIZE = 56;
const PANEL_WIDTH = 332;
const DRAG_THRESHOLD = 4;
const EDGE_MARGIN = 12;

type Point = { x: number; y: number };

function clampPos(x: number, y: number): Point {
  if (typeof window === "undefined") return { x, y };
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - ORB_SIZE - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - ORB_SIZE - EDGE_MARGIN);
  return {
    x: Math.min(maxX, Math.max(EDGE_MARGIN, Math.round(x))),
    y: Math.min(maxY, Math.max(EDGE_MARGIN, Math.round(y))),
  };
}

function defaultPos(): Point {
  if (typeof window === "undefined") return { x: 20, y: 140 };
  return clampPos(20, window.innerHeight - ORB_SIZE - 28);
}

function readPos(key: string): Point {
  try {
    if (typeof window === "undefined") return defaultPos();
    const raw = window.localStorage.getItem(key);
    if (!raw) return defaultPos();
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return clampPos(parsed.x, parsed.y);
    }
  } catch {
    // ignore storage errors
  }
  return defaultPos();
}

function writePos(key: string, pos: Point) {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(key, JSON.stringify(pos));
    }
  } catch {
    // ignore quota / private mode
  }
}

export type BosNavOrbProps<K extends string> = {
  items: ReadonlyArray<BosNavItem<K>>;
  active: K;
  onSelect: (key: K) => void;
  onDock: () => void;
  onSearch?: () => void;
  searchLabel?: string;
  brand?: ReactNode;
  brandName?: string;
  logoUrl?: string | null;
  accent?: "blue" | "emerald";
  storageKey?: string;
  ariaLabel?: string;
};

/**
 * Minimized IMS / BOS navigation: the workspace claims 100% of the viewport width and this draggable
 * glowing launcher (ring, square, or breathing company logo — configured in Settings) floats on top.
 * Click to open a searchable glass module panel, drag anywhere, or dock back into the sidebar.
 */
export function BosNavOrb<K extends string>({
  items,
  active,
  onSelect,
  onDock,
  onSearch,
  searchLabel = "Command palette…",
  brand,
  brandName,
  logoUrl,
  accent = "blue",
  storageKey = "bos.nav-orb.pos",
  ariaLabel = "Module navigation",
}: BosNavOrbProps<K>) {
  const cfgCtx = useOptionalPlatformConfig();
  const navLauncher = useNavLauncher();
  const [localStyle, setLocalStyle] = useState<NavLauncherStyle | null>(() => readLocalNavLauncherStyle());

  useEffect(() => {
    const sync = () => setLocalStyle(readLocalNavLauncherStyle());
    window.addEventListener(NAV_LAUNCHER_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(NAV_LAUNCHER_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const style: NavLauncherStyle = cfgCtx?.config?.navLauncher?.style ?? localStyle ?? navLauncher.style;
  const effectiveLogo = logoUrl ?? navLauncher.companyLogo ?? null;
  const monogram = companyMonogram(brandName);

  const [pos, setPos] = useState<Point>(() => readPos(storageKey));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [panelPos, setPanelPos] = useState<{ left: number; top: number }>({ left: 16, top: 80 });

  const orbRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    last: Point;
  } | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  const toggle = useCallback(() => {
    setQuery("");
    setOpen((v) => !v);
  }, []);

  // Keep launcher inside viewport on window resize.
  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p.x, p.y));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Dragging with a 4px click threshold.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!d.moved) document.body.classList.add("is-float-dock-dragging");
      d.moved = true;
      const next = clampPos(d.origX + dx, d.origY + dy);
      d.last = next;
      setPos(next);
    };
    const onUp = () => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      document.body.classList.remove("is-float-dock-dragging");
      if (d.moved) writePos(storageKey, d.last);
      else toggle();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [storageKey, toggle]);

  // Escape closes; Ctrl/⌘ + \ toggles the panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "\\") {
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

  // Click outside closes.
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

  // Position panel beside the launcher inside viewport bounds.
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
      const top = Math.min(vh - height - 12, Math.max(12, rect.bottom - height));
      setPanelPos({ left, top });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, pos, query]);

  useEffect(() => {
    if (open) searchRef.current?.focus({ preventScroll: true });
  }, [open]);

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.label.toLowerCase().includes(q) || (i.section && i.section.toLowerCase().includes(q)),
    );
  }, [items, query]);

  const firstMatch = visibleItems[0];

  const handleSelect = (key: K) => {
    onSelect(key);
    close();
  };

  return (
    <BosPortal>
      <div className={cx("bos-orb-scope", accent === "emerald" && "is-emerald")}>
        <button
          ref={orbRef}
          type="button"
          className={cx("nx-orb bos-orb no-print", open && "is-open")}
          style={{ left: pos.x, top: pos.y }}
          aria-label={open ? `Close ${ariaLabel}` : `Open ${ariaLabel} (Ctrl + \\)`}
          aria-expanded={open}
          aria-haspopup="dialog"
          title={`${ariaLabel} — click to open, drag to move`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            drag.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: pos.x,
              origY: pos.y,
              moved: false,
              last: pos,
            };
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggle();
            }
          }}
        >
          <NavOrbMark style={style} logoUrl={effectiveLogo} monogram={monogram} active={open} />
        </button>

        {open ? (
          <div
            ref={panelRef}
            className="bos-orb-panel no-print"
            role="dialog"
            aria-label={ariaLabel}
            style={{ left: panelPos.left, top: panelPos.top, width: PANEL_WIDTH }}
          >
            <div className="bos-orb-panel-head">
              <div className="bos-orb-panel-brand">{brand ?? <span>{brandName || "Navigation"}</span>}</div>
              <button
                type="button"
                className="bos-orb-icon-btn"
                onClick={close}
                aria-label="Close navigation"
                title="Close (Esc)"
              >
                <BosIcon name="x" width={14} height={14} />
              </button>
            </div>

            <div className="bos-orb-search">
              <BosIcon name="search" width={14} height={14} />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && firstMatch) {
                    e.preventDefault();
                    handleSelect(firstMatch.key);
                  }
                }}
                placeholder="Filter modules…"
                aria-label="Filter modules"
              />
              <kbd>Ctrl \</kbd>
            </div>

            <div className="bos-orb-list" role="navigation" aria-label={ariaLabel}>
              {visibleItems.length === 0 ? (
                <div className="bos-orb-empty">No matching modules</div>
              ) : (
                visibleItems.map((item, i) => (
                  <Fragment key={item.key}>
                    {item.section && item.section !== visibleItems[i - 1]?.section ? (
                      <div className="bos-orb-section">{item.section}</div>
                    ) : null}
                    <button
                      type="button"
                      className={cx("bos-orb-item", item.key === active && "is-active")}
                      aria-current={item.key === active ? "page" : undefined}
                      onClick={() => handleSelect(item.key)}
                    >
                      {item.icon ? (
                        <span className="bos-orb-ic" aria-hidden="true">
                          {item.icon}
                        </span>
                      ) : null}
                      <span className="bos-orb-label">{item.label}</span>
                      {item.badge && item.badge.count > 0 ? (
                        <span
                          className={cx("bos-nav-badge", item.badge.tone === "amber" && "is-amber")}
                          aria-label={item.badge.label ?? `${item.badge.count} pending`}
                        >
                          {item.badge.count > 99 ? "99+" : item.badge.count}
                        </span>
                      ) : null}
                    </button>
                  </Fragment>
                ))
              )}
            </div>

            <div className="bos-orb-foot">
              <button
                type="button"
                className="bos-orb-foot-btn is-primary"
                onClick={() => {
                  close();
                  onDock();
                }}
              >
                <BosIcon name="chevronRight" width={13} height={13} />
                <span>Dock sidebar</span>
              </button>
              {onSearch ? (
                <button
                  type="button"
                  className="bos-orb-foot-btn"
                  onClick={() => {
                    close();
                    onSearch();
                  }}
                >
                  <BosIcon name="search" width={13} height={13} />
                  <span>{searchLabel}</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </BosPortal>
  );
}
