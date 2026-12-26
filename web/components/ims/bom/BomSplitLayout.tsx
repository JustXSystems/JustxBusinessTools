"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  COMPOSE_PREVIEW_DEFAULT_PCT,
  COMPOSE_PREVIEW_MAX_PCT,
  COMPOSE_PREVIEW_MIN_PCT,
  clampComposePct,
  type ComposePreviewMinimized,
} from "@/lib/compose-preview-split";

const STORAGE_KEY = "ims.bom.split.composePct";
const MIN_STORAGE_KEY = "ims.bom.split.min";
const MOBILE_TAB_KEY = "ims.bom.split.mobileTab";
const MOBILE_MQ = "(max-width: 1100px)";

function readStoredPct(): number {
  try {
    if (typeof window === "undefined") return COMPOSE_PREVIEW_DEFAULT_PCT;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw == null || raw === "") return COMPOSE_PREVIEW_DEFAULT_PCT;
    return clampComposePct(raw);
  } catch {
    return COMPOSE_PREVIEW_DEFAULT_PCT;
  }
}

function writeStoredPct(pct: number) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clampComposePct(pct)));
  } catch {
    /* ignore quota / private mode */
  }
}

function readStoredMin(): ComposePreviewMinimized {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(MIN_STORAGE_KEY);
    return raw === "compose" || raw === "preview" ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredMin(value: ComposePreviewMinimized) {
  try {
    if (!value) window.localStorage.removeItem(MIN_STORAGE_KEY);
    else window.localStorage.setItem(MIN_STORAGE_KEY, value);
  } catch {
    /* ignore */
  }
}

function readMobileTab(): "compose" | "preview" {
  try {
    if (typeof window === "undefined") return "compose";
    return window.localStorage.getItem(MOBILE_TAB_KEY) === "preview" ? "preview" : "compose";
  } catch {
    return "compose";
  }
}

function MinimizeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** Compose + PDF preview split. Drag the rail to resize; minimize either pane so the other fills the screen. */
export function BomSplitLayout({
  compose,
  preview,
  confirm = false,
}: {
  compose: ReactNode;
  preview: ReactNode;
  confirm?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [composePct, setComposePct] = useState(COMPOSE_PREVIEW_DEFAULT_PCT);
  const [minimized, setMinimized] = useState<ComposePreviewMinimized>(null);
  const [dragging, setDragging] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [mobileTab, setMobileTab] = useState<"compose" | "preview">("compose");
  const dragRef = useRef(false);

  useEffect(() => {
    setComposePct(readStoredPct());
    setMinimized(readStoredMin());
    setMobileTab(readMobileTab());
    const mq = window.matchMedia(MOBILE_MQ);
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const persistMin = useCallback((next: ComposePreviewMinimized) => {
    setMinimized(next);
    writeStoredMin(next);
  }, []);

  const setTab = useCallback((tab: "compose" | "preview") => {
    setMobileTab(tab);
    persistMin(null);
    try {
      window.localStorage.setItem(MOBILE_TAB_KEY, tab);
    } catch {
      /* ignore */
    }
  }, [persistMin]);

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
      document.body.classList.remove("is-bom-resizing");
      setComposePct((pct) => {
        writeStoredPct(pct);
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
  }, [dragging, applyClientX]);

  const previewPct = 100 - composePct;
  const hideCompose = (mobile && mobileTab !== "compose") || minimized === "compose";
  const hidePreview = (mobile && mobileTab !== "preview") || minimized === "preview";
  const showHandle = !mobile && !minimized;

  return (
    <div
      ref={rootRef}
      className={`ims-bom-layout${confirm ? " ims-bom-layout--confirm" : ""}${dragging ? " is-resizing" : ""}${mobile ? " is-mobile" : ""}${minimized === "compose" ? " is-min-compose" : ""}${minimized === "preview" ? " is-min-preview" : ""}`}
      data-mobile-tab={mobile ? mobileTab : undefined}
      style={{ ["--ims-bom-compose-pct" as string]: `${composePct}%` }}
    >
      {mobile ? (
        <div className="ims-bom-mobile-tabs" role="tablist" aria-label="BOM editor panels">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "compose"}
            className={`ims-bom-mobile-tab${mobileTab === "compose" ? " is-active" : ""}`}
            onClick={() => setTab("compose")}
          >
            Compose
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "preview"}
            className={`ims-bom-mobile-tab${mobileTab === "preview" ? " is-active" : ""}`}
            onClick={() => setTab("preview")}
          >
            Preview
          </button>
        </div>
      ) : null}

      {minimized === "compose" && !mobile ? (
        <div className="ims-bom-min-rail">
          <button type="button" className="ims-bom-restore-btn" onClick={() => persistMin(null)}>
            Show Composer
          </button>
        </div>
      ) : null}

      <div className="ims-bom-compose" hidden={hideCompose}>
        {!mobile ? (
          <div className="ims-bom-pane-bar no-print">
            <span>Composer</span>
            <button
              type="button"
              className="ims-bom-min-btn"
              aria-label="Minimize Composer"
              title="Minimize Composer"
              onClick={() => persistMin(minimized === "compose" ? null : "compose")}
            >
              <MinimizeIcon />
            </button>
          </div>
        ) : null}
        {compose}
      </div>
      {showHandle ? (
        <div
          className={`ims-bom-split-handle${dragging ? " is-active" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize compose and preview panels"
          aria-valuemin={COMPOSE_PREVIEW_MIN_PCT}
          aria-valuemax={COMPOSE_PREVIEW_MAX_PCT}
          aria-valuenow={composePct}
          aria-valuetext={`Compose ${composePct}%, preview ${previewPct}%`}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            dragRef.current = true;
            setDragging(true);
            document.body.classList.add("is-bom-resizing");
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            applyClientX(e.clientX);
          }}
          onDoubleClick={(e) => {
            e.preventDefault();
            setComposePct(COMPOSE_PREVIEW_DEFAULT_PCT);
            writeStoredPct(COMPOSE_PREVIEW_DEFAULT_PCT);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setComposePct((p) => {
                const next = clampComposePct(p - 2);
                writeStoredPct(next);
                return next;
              });
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setComposePct((p) => {
                const next = clampComposePct(p + 2);
                writeStoredPct(next);
                return next;
              });
            } else if (e.key === "Home" || e.key === "Enter") {
              e.preventDefault();
              setComposePct(COMPOSE_PREVIEW_DEFAULT_PCT);
              writeStoredPct(COMPOSE_PREVIEW_DEFAULT_PCT);
            }
          }}
        >
          <span className="ims-bom-split-grip" aria-hidden="true" />
        </div>
      ) : null}
      <div className="ims-bom-preview-wrap" hidden={hidePreview}>
        {!mobile ? (
          <div className="ims-bom-pane-bar no-print">
            <span>PDF preview</span>
            <button
              type="button"
              className="ims-bom-min-btn"
              aria-label="Minimize PDF preview"
              title="Minimize PDF preview"
              onClick={() => persistMin(minimized === "preview" ? null : "preview")}
            >
              <MinimizeIcon />
            </button>
          </div>
        ) : null}
        {preview}
      </div>

      {minimized === "preview" && !mobile ? (
        <div className="ims-bom-min-rail">
          <button type="button" className="ims-bom-restore-btn" onClick={() => persistMin(null)}>
            Show PDF preview
          </button>
        </div>
      ) : null}
    </div>
  );
}
