"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  COMPOSE_PREVIEW_DEFAULT_PCT,
  COMPOSE_PREVIEW_MAX_PCT,
  COMPOSE_PREVIEW_MIN_PCT,
  clampComposePct,
  readStoredComposePct,
  readStoredMinimized,
  writeStoredComposePct,
  writeStoredMinimized,
  type ComposePreviewMinimized,
} from "@/lib/compose-preview-split";
import "./compose-preview-split.css";

const MOBILE_MQ = "(max-width: 1100px)";

function MinimizeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** Composer + PDF preview: drag the rail to resize, or minimize one pane so the other fills the screen. */
export function ComposePreviewSplit({
  storageKey,
  compose,
  preview,
  composeLabel = "Composer",
  previewLabel = "PDF preview",
  className,
}: {
  storageKey: string;
  compose: ReactNode;
  preview: ReactNode;
  composeLabel?: string;
  previewLabel?: string;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef(false);
  const [composePct, setComposePct] = useState(COMPOSE_PREVIEW_DEFAULT_PCT);
  const [minimized, setMinimized] = useState<ComposePreviewMinimized>(null);
  const [dragging, setDragging] = useState(false);
  const [mobile, setMobile] = useState(false);

  useEffect(() => {
    setComposePct(readStoredComposePct(storageKey));
    setMinimized(readStoredMinimized(storageKey));
    const mq = window.matchMedia(MOBILE_MQ);
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [storageKey]);

  const persistMin = useCallback(
    (next: ComposePreviewMinimized) => {
      setMinimized(next);
      writeStoredMinimized(storageKey, next);
    },
    [storageKey],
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
  const showHandle = !mobile && !minimized;

  return (
    <div
      ref={rootRef}
      className={`cps-root${className ? ` ${className}` : ""}${dragging ? " is-resizing" : ""}${minimized === "compose" ? " is-min-compose" : ""}${minimized === "preview" ? " is-min-preview" : ""}`}
      style={{ ["--cps-compose-pct" as string]: `${composePct}%` }}
    >
      {minimized === "compose" ? (
        <div className="cps-rail">
          <button type="button" className="cps-restore-btn" onClick={() => persistMin(null)}>
            Show {composeLabel}
          </button>
        </div>
      ) : null}

      <section className="cps-pane cps-compose" aria-label={composeLabel} hidden={minimized === "compose"}>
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
        {compose}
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
        </div>
      ) : null}

      <section className="cps-pane cps-preview" aria-label={previewLabel} hidden={minimized === "preview"}>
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
        {preview}
      </section>

      {minimized === "preview" ? (
        <div className="cps-rail">
          <button type="button" className="cps-restore-btn" onClick={() => persistMin(null)}>
            Show {previewLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
