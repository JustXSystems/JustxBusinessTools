"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import "./paper-fit.css";

/** A4 width at 96 dpi — the width documents are laid out (and exported) at. */
export const A4_WIDTH_PX = 794;

/** Below this column width a scaled page gets too small to read, so it reflows instead (phones). */
export const PAPER_FIT_MIN_WIDTH_PX = 520;

const MAX_SCALE = 2.5;

/** Scale that makes the page fill the column, or null when the column is too narrow to scale into. */
export function paperFitScale(availableWidth: number, paperWidth: number = A4_WIDTH_PX): number | null {
  if (!(paperWidth > 0) || !(availableWidth >= PAPER_FIT_MIN_WIDTH_PX)) return null;
  return Math.min(MAX_SCALE, availableWidth / paperWidth);
}

type Props = {
  children: ReactNode;
  /** Layout width of the page inside (CSS px). */
  paperWidth?: number;
};

/**
 * Shows a document page at its true PDF layout width, scaled to fill every pixel of the preview column, so the
 * on-screen preview wraps exactly like the exported PDF however wide the pane is. Add `is-exporting` to this
 * element to drop the scaling while capturing.
 */
export function PaperFit({ children, paperWidth = A4_WIDTH_PX }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const page = host?.firstElementChild as HTMLElement | null;
    if (!host || !page || typeof ResizeObserver === "undefined") return;
    const apply = () => {
      const scale = paperFitScale(host.clientWidth, paperWidth);
      if (scale === null) {
        host.dataset.fit = "reflow";
        return;
      }
      host.dataset.fit = "scale";
      host.style.setProperty("--paper-scale", String(scale));
      host.style.setProperty("--paper-fit-h", `${Math.ceil(page.offsetHeight * scale)}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(host);
    ro.observe(page);
    return () => ro.disconnect();
  }, [paperWidth]);

  return (
    <div ref={hostRef} className="paper-fit" style={{ "--paper-w": `${paperWidth}px` } as CSSProperties}>
      {children}
    </div>
  );
}
