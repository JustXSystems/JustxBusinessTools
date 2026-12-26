"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  readActiveHostColorScheme,
  setHostColorScheme,
  subscribeHostColorScheme,
} from "@/lib/host-color-scheme";
import {
  clampSchemeSwitchPos,
  defaultSchemeSwitchPos,
  readStoredSchemeSwitchPos,
  writeStoredSchemeSwitchPos,
  type SchemeSwitchPos,
} from "@/lib/scheme-switch-pos";
import type { ColorScheme } from "@/lib/theme";

const DRAG_THRESHOLD = 4;

function getSchemeSnapshot(): ColorScheme {
  return readActiveHostColorScheme();
}

function getServerSchemeSnapshot(): ColorScheme {
  return "light";
}

function LightIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="2" />
      <path
        d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function DarkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M21 14.5A8.5 8.5 0 0 1 9.5 3 7 7 0 1 0 21 14.5z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** BOS Light / Dark control. Compact icon chip by default; labels can stay visible in settings. */
export function HostColorSchemeToggle({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const scheme = useSyncExternalStore(subscribeHostColorScheme, getSchemeSnapshot, getServerSchemeSnapshot);

  return (
    <div
      className={`jbt-scheme-toggle${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}`}
      role="radiogroup"
      aria-label="Color theme"
    >
      {(["light", "dark"] as const).map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={scheme === value}
          aria-label={value === "light" ? "Light" : "Dark"}
          className={scheme === value ? "is-active" : undefined}
          onClick={() => setHostColorScheme(value)}
        >
          {value === "light" ? <LightIcon /> : <DarkIcon />}
          <span className="jbt-scheme-label">{value === "light" ? "Light" : "Dark"}</span>
        </button>
      ))}
    </div>
  );
}

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

function bottomInset(): number {
  const nav = document.querySelector(".bottom-nav");
  if (!nav) return 12;
  const rect = nav.getBoundingClientRect();
  return Math.max(12, Math.round(window.innerHeight - rect.top + 10));
}

/** Always-available floating switch so any screen can change Light/Dark. */
export function HostColorSchemeSwitch() {
  const rootRef = useRef<HTMLDivElement>(null);
  const posRef = useRef<SchemeSwitchPos | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [pos, setPos] = useState<SchemeSwitchPos | null>(null);
  const [dragging, setDragging] = useState(false);

  const applyPos = useCallback((next: SchemeSwitchPos) => {
    posRef.current = next;
    setPos(next);
  }, []);

  const place = useCallback((next?: SchemeSwitchPos | null) => {
    const el = rootRef.current;
    if (!el) return;
    const size = { width: el.offsetWidth || 72, height: el.offsetHeight || 36 };
    const view = viewportSize();
    const stored = next === undefined ? posRef.current ?? readStoredSchemeSwitchPos() : next;
    const resolved = stored
      ? clampSchemeSwitchPos(stored.x, stored.y, size, view)
      : defaultSchemeSwitchPos(size, view, bottomInset());
    applyPos(resolved);
  }, [applyPos]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    place();
    const onResize = () => place();
    window.addEventListener("resize", onResize);
    const ro = typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(() => place()) : null;
    if (el) ro?.observe(el);
    return () => {
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
  }, [place]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      const el = rootRef.current;
      if (!d || !el) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_THRESHOLD) return;
      d.moved = true;
      setDragging(true);
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      applyPos(clampSchemeSwitchPos(d.left + (e.clientX - d.x), d.top + (e.clientY - d.y), size, viewportSize()));
    };
    const onUp = () => {
      const d = drag.current;
      const el = rootRef.current;
      drag.current = null;
      setDragging(false);
      if (!d?.moved || !el) return;
      suppressClick.current = true;
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      const next = clampSchemeSwitchPos(el.getBoundingClientRect().left, el.getBoundingClientRect().top, size, viewportSize());
      applyPos(next);
      writeStoredSchemeSwitchPos(next);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [applyPos]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    drag.current = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, moved: false };
  };

  return (
    <div
      ref={rootRef}
      className={`jbt-scheme-switch no-print${dragging ? " is-dragging" : ""}`}
      style={pos ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto" } : undefined}
      onPointerDown={onPointerDown}
      onClickCapture={(e) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <HostColorSchemeToggle compact />
    </div>
  );
}
