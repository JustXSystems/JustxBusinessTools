"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { BosIcon, SearchInput, cx } from "@/components/bos";
import { revealInline } from "@/components/bos/scroll";

export type SettingsTabOption<V extends string> = {
  value: V;
  label: string;
  group?: string;
};

type EdgeState = { left: boolean; right: boolean };

function measureEdges(el: HTMLElement | null): EdgeState {
  if (!el) return { left: false, right: false };
  const max = el.scrollWidth - el.clientWidth;
  if (max <= 2) return { left: false, right: false };
  return { left: el.scrollLeft > 2, right: el.scrollLeft < max - 2 };
}

/**
 * Overflow-safe settings section navigator: edge fades, chevron scrubbers,
 * and a searchable “Browse all” panel so every tab stays reachable.
 */
export function SettingsTabRail<V extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: V;
  onChange: (value: V) => void;
  options: ReadonlyArray<SettingsTabOption<V>>;
  label: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const [edges, setEdges] = useState<EdgeState>({ left: false, right: false });
  const [browseOpen, setBrowseOpen] = useState(false);
  const [query, setQuery] = useState("");
  const panelId = useId();
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));

  const syncEdges = () => setEdges(measureEdges(trackRef.current));

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    syncEdges();
    const onScroll = () => syncEdges();
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncEdges) : null;
    ro?.observe(el);
    window.addEventListener("resize", syncEdges);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
      window.removeEventListener("resize", syncEdges);
    };
  }, [options.length]);

  useEffect(() => {
    revealInline(trackRef.current, btnRefs.current[activeIndex]);
    syncEdges();
  }, [activeIndex, value]);

  useEffect(() => {
    if (!browseOpen) return;
    const t = window.setTimeout(() => searchRef.current?.focus(), 40);
    const onDoc = (e: MouseEvent) => {
      if (!railRef.current?.contains(e.target as Node)) setBrowseOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setBrowseOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [browseOpen]);

  const scrollByPage = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(160, el.clientWidth * 0.72), behavior: "smooth" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const jump = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : -1;
    if (!delta && jump < 0) return;
    e.preventDefault();
    const next = jump >= 0 ? jump : (activeIndex + delta + options.length) % options.length;
    onChange(options[next]!.value);
    btnRefs.current[next]?.focus();
  };

  const q = query.trim().toLowerCase();
  const filtered = q
    ? options.filter((o) => o.label.toLowerCase().includes(q) || (o.group ?? "").toLowerCase().includes(q))
    : options;

  const groups = (() => {
    const map = new Map<string, SettingsTabOption<V>[]>();
    for (const o of filtered) {
      const g = o.group || "Sections";
      const list = map.get(g) ?? [];
      list.push(o);
      map.set(g, list);
    }
    return [...map.entries()];
  })();

  const overflowing = edges.left || edges.right;

  return (
    <div
      ref={railRef}
      className={cx(
        "ims-set-rail",
        edges.left && "is-can-left",
        edges.right && "is-can-right",
        browseOpen && "is-browse-open",
      )}
    >
      <div className="ims-set-rail-bar">
        <button
          type="button"
          className="ims-set-rail-nav"
          aria-label="Scroll sections left"
          disabled={!edges.left}
          onClick={() => scrollByPage(-1)}
        >
          <BosIcon name="chevronLeft" width={16} height={16} />
        </button>

        <div className="ims-set-rail-viewport">
          <div
            ref={trackRef}
            role="tablist"
            aria-label={label}
            className="ims-set-rail-track"
            onKeyDown={onKeyDown}
          >
            {options.map((opt, i) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  ref={(el) => {
                    btnRefs.current[i] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className={cx("ims-set-rail-tab", active && "is-active")}
                  onClick={() => onChange(opt.value)}
                >
                  <span className="ims-set-rail-tab-label">{opt.label}</span>
                  {active ? <span className="ims-set-rail-tab-glow" aria-hidden /> : null}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          className="ims-set-rail-nav"
          aria-label="Scroll sections right"
          disabled={!edges.right}
          onClick={() => scrollByPage(1)}
        >
          <BosIcon name="chevronRight" width={16} height={16} />
        </button>

        <button
          type="button"
          className={cx("ims-set-rail-more", browseOpen && "is-open")}
          aria-label="Browse all settings sections"
          aria-expanded={browseOpen}
          aria-controls={panelId}
          onClick={() => setBrowseOpen((o) => !o)}
        >
          <BosIcon name="grid" width={15} height={15} />
          <span className="ims-set-rail-more-label">All</span>
          {overflowing ? <span className="ims-set-rail-more-pulse" aria-hidden /> : null}
        </button>
      </div>

      {browseOpen ? (
        <div id={panelId} className="ims-set-rail-panel" role="dialog" aria-label="All settings sections">
          <div className="ims-set-rail-panel-head">
            <div>
              <p className="ims-set-rail-panel-kicker">Control plane</p>
              <strong className="ims-set-rail-panel-title">Jump to section</strong>
            </div>
            <button type="button" className="ims-set-rail-panel-close" aria-label="Close" onClick={() => setBrowseOpen(false)}>
              <BosIcon name="x" width={14} height={14} />
            </button>
          </div>
          <SearchInput
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter sections…"
            aria-label="Filter settings sections"
          />
          <div className="ims-set-rail-panel-body">
            {groups.length === 0 ? (
              <p className="ims-set-rail-empty">No sections match “{query.trim()}”.</p>
            ) : (
              groups.map(([group, items]) => (
                <div key={group} className="ims-set-rail-group">
                  <p className="ims-set-rail-group-label">{group}</p>
                  <div className="ims-set-rail-mosaic">
                    {items.map((opt) => {
                      const active = opt.value === value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          className={cx("ims-set-rail-tile", active && "is-active")}
                          onClick={() => {
                            onChange(opt.value);
                            setBrowseOpen(false);
                            setQuery("");
                          }}
                        >
                          <span className="ims-set-rail-tile-dot" aria-hidden />
                          <span className="ims-set-rail-tile-label">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default SettingsTabRail;
