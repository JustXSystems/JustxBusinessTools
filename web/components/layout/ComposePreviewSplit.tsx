"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  COMPOSE_PREVIEW_DEFAULT_PCT,
  COMPOSE_PREVIEW_MAX_PCT,
  COMPOSE_PREVIEW_MIN_PCT,
  clampComposePct,
  composePreviewAvailHeight,
  readStoredComposePct,
  readStoredMinimized,
  readStoredMobileTab,
  writeStoredComposePct,
  writeStoredMinimized,
  writeStoredMobileTab,
  type ComposePreviewMinimized,
  type ComposePreviewMobileTab,
} from "@/lib/compose-preview-split";
import "./compose-preview-split.css";

const MOBILE_MQ = "(max-width: 1100px)";
const VIEWPORT_LOCK = "cps-viewport-lock";
let viewportLocks = 0;

function lockViewport() {
  viewportLocks += 1;
  document.documentElement.classList.add(VIEWPORT_LOCK);
  document.body.classList.add(VIEWPORT_LOCK);
}

function unlockViewport() {
  viewportLocks = Math.max(0, viewportLocks - 1);
  if (viewportLocks === 0) {
    document.documentElement.classList.remove(VIEWPORT_LOCK);
    document.body.classList.remove(VIEWPORT_LOCK);
  }
}

function visibleObstacleTops(): number[] {
  const tops: number[] = [];
  const nodes = document.querySelectorAll<HTMLElement>(".powered-by-footer--bar, .bottom-nav, .bos-mnav");
  for (const node of nodes) {
    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const rect = node.getBoundingClientRect();
    if (rect.height < 8) continue;
    tops.push(rect.top);
  }
  return tops;
}

function MinimizeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export type ComposePreviewSplitProps = {
  storageKey: string;
  compose: ReactNode;
  preview: ReactNode;
  composeLabel?: string;
  previewLabel?: string;
  className?: string;
  composeClassName?: string;
  previewClassName?: string;
  /** Older BOM keys; migrated into `${storageKey}.*` on first read. */
  legacyPctKey?: string;
  legacyMinKey?: string;
  legacyTabKey?: string;
};

/** Composer + PDF preview: drag the rail to resize, or minimize one pane so the other fills the screen. */
export function ComposePreviewSplit({
  storageKey,
  compose,
  preview,
  composeLabel = "Composer",
  previewLabel = "PDF preview",
  className,
  composeClassName,
  previewClassName,
  legacyPctKey,
  legacyMinKey,
  legacyTabKey,
}: ComposePreviewSplitProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef(false);
  const [composePct, setComposePct] = useState(COMPOSE_PREVIEW_DEFAULT_PCT);
  const [minimized, setMinimized] = useState<ComposePreviewMinimized>(null);
  const [mobileTab, setMobileTab] = useState<ComposePreviewMobileTab>("compose");
  const [dragging, setDragging] = useState(false);
  const [mobile, setMobile] = useState(false);

  useEffect(() => {
    setComposePct(readStoredComposePct(storageKey, legacyPctKey));
    setMinimized(readStoredMinimized(storageKey, legacyMinKey));
    setMobileTab(readStoredMobileTab(storageKey, legacyTabKey));
    const mq = window.matchMedia(MOBILE_MQ);
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [storageKey, legacyPctKey, legacyMinKey, legacyTabKey]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    lockViewport();
    const shell = root.closest<HTMLElement>(".bos-shell");
    const shellPrev = shell
      ? { height: shell.style.height, maxHeight: shell.style.maxHeight }
      : null;
    const fit = () => {
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const obstacleTops = visibleObstacleTops();
      if (shell) {
        const shellHeight = composePreviewAvailHeight({
          rootTop: shell.getBoundingClientRect().top,
          viewportHeight,
          obstacleTops,
        });
        shell.style.height = `${shellHeight}px`;
        shell.style.maxHeight = `${shellHeight}px`;
      }
      const height = composePreviewAvailHeight({
        rootTop: root.getBoundingClientRect().top,
        viewportHeight,
        obstacleTops,
      });
      root.style.setProperty("--cps-avail-h", `${height}px`);
    };
    fit();
    const raf = window.requestAnimationFrame(fit);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    ro?.observe(document.documentElement);
    if (root.parentElement) ro?.observe(root.parentElement);
    if (shell) ro?.observe(shell);
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("scroll", fit);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("scroll", fit);
      if (shell && shellPrev) {
        shell.style.height = shellPrev.height;
        shell.style.maxHeight = shellPrev.maxHeight;
      }
      unlockViewport();
    };
  }, []);

  const persistMin = useCallback(
    (next: ComposePreviewMinimized) => {
      setMinimized(next);
      writeStoredMinimized(storageKey, next);
    },
    [storageKey],
  );

  const persistTab = useCallback(
    (tab: ComposePreviewMobileTab) => {
      setMobileTab(tab);
      writeStoredMobileTab(storageKey, tab);
      persistMin(null);
    },
    [storageKey, persistMin],
  );

  const minimize = (pane: "compose" | "preview") => {
    persistMin(minimized === pane ? null : pane);
  };

  const applyClientX = useCallback((clientX: number) => {
    const root = rootRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    if (rect.width < 80) return;
    setComposePct(clampComposePct(((clientX - rect.left) / rect.width) * 100));
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      applyClientX(e.clientX);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = false;
      setDragging(false);
      document.body.classList.remove("is-cps-resizing");
      setComposePct((pct) => {
        writeStoredComposePct(storageKey, pct);
        return pct;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging, applyClientX, storageKey]);

  const previewPct = 100 - composePct;
  const hideCompose = (mobile && mobileTab !== "compose") || (!mobile && minimized === "compose");
  const hidePreview = (mobile && mobileTab !== "preview") || (!mobile && minimized === "preview");
  const showHandle = !mobile && !minimized;
  const showRestoreCompose = !mobile && minimized === "compose";
  const showRestorePreview = !mobile && minimized === "preview";

  return (
    <div
      ref={rootRef}
      className={`cps-root${className ? ` ${className}` : ""}${dragging ? " is-resizing" : ""}${mobile ? " is-mobile" : ""}${!mobile && minimized === "compose" ? " is-min-compose" : ""}${!mobile && minimized === "preview" ? " is-min-preview" : ""}`}
      data-mobile-tab={mobile ? mobileTab : undefined}
      style={{ ["--cps-compose-pct" as string]: `${composePct}%` }}
    >
      {mobile ? (
        <div className="cps-mobile-tabs no-print" role="tablist" aria-label={`${composeLabel} and ${previewLabel}`}>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "compose"}
            className={`cps-mobile-tab${mobileTab === "compose" ? " is-active" : ""}`}
            onClick={() => persistTab("compose")}
          >
            {composeLabel}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "preview"}
            className={`cps-mobile-tab${mobileTab === "preview" ? " is-active" : ""}`}
            onClick={() => persistTab("preview")}
          >
            {previewLabel}
          </button>
        </div>
      ) : null}

      {showRestoreCompose ? (
        <div className="cps-rail no-print">
          <button type="button" className="cps-restore-btn" onClick={() => persistMin(null)}>
            Show {composeLabel}
          </button>
        </div>
      ) : null}

      <section
        className={`cps-pane cps-compose${composeClassName ? ` ${composeClassName}` : ""}`}
        aria-label={composeLabel}
        hidden={hideCompose}
      >
        {!mobile ? (
          <div className="cps-pane-bar no-print">
            <span className="cps-pane-title">{composeLabel}</span>
            <button
              type="button"
              className="cps-min-btn"
              aria-label={`Minimize ${composeLabel}`}
              title={`Minimize ${composeLabel}`}
              onClick={() => minimize("compose")}
            >
              <MinimizeIcon />
            </button>
          </div>
        ) : null}
        <div className="cps-pane-body">{compose}</div>
      </section>

      {showHandle ? (
        <div
          className={`cps-handle${dragging ? " is-active" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize composer and preview"
          aria-valuemin={COMPOSE_PREVIEW_MIN_PCT}
          aria-valuemax={COMPOSE_PREVIEW_MAX_PCT}
          aria-valuenow={composePct}
          aria-valuetext={`${composeLabel} ${composePct}%, ${previewLabel} ${previewPct}%`}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            dragRef.current = true;
            setDragging(true);
            document.body.classList.add("is-cps-resizing");
            applyClientX(e.clientX);
          }}
          onDoubleClick={(e) => {
            e.preventDefault();
            setComposePct(COMPOSE_PREVIEW_DEFAULT_PCT);
            writeStoredComposePct(storageKey, COMPOSE_PREVIEW_DEFAULT_PCT);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setComposePct((pct) => {
                const next = clampComposePct(pct + (e.key === "ArrowLeft" ? -2 : 2));
                writeStoredComposePct(storageKey, next);
                return next;
              });
            } else if (e.key === "Home" || e.key === "Enter") {
              e.preventDefault();
              setComposePct(COMPOSE_PREVIEW_DEFAULT_PCT);
              writeStoredComposePct(storageKey, COMPOSE_PREVIEW_DEFAULT_PCT);
            }
          }}
        >
          <span className="cps-grip" aria-hidden="true" />
          <span className="cps-ratio" aria-hidden="true">
            {composePct}
            <span className="cps-ratio-sep">/</span>
            {previewPct}
          </span>
        </div>
      ) : null}

      <section
        className={`cps-pane cps-preview${previewClassName ? ` ${previewClassName}` : ""}`}
        aria-label={previewLabel}
        hidden={hidePreview}
      >
        {!mobile ? (
          <div className="cps-pane-bar no-print">
            <span className="cps-pane-title">{previewLabel}</span>
            <button
              type="button"
              className="cps-min-btn"
              aria-label={`Minimize ${previewLabel}`}
              title={`Minimize ${previewLabel}`}
              onClick={() => minimize("preview")}
            >
              <MinimizeIcon />
            </button>
          </div>
        ) : null}
        <div className="cps-pane-body">{preview}</div>
      </section>

      {showRestorePreview ? (
        <div className="cps-rail no-print">
          <button type="button" className="cps-restore-btn" onClick={() => persistMin(null)}>
            Show {previewLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
