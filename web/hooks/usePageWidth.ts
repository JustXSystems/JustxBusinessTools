"use client";

import { useEffect } from "react";
import { PAGE_WIDTH_CSS_VAR, normalizePageWidthPct } from "@/lib/page-layout";

/**
 * Lets every page use the unused side margin. Publishes the Business Profile's width setting on <html> so the shared
 * `.page-shell` that wraps all pages can read it, and removes it again on unmount. 0 = standard, nothing is set.
 */
export function usePageWidth(widthPct: number | null | undefined): void {
  const pct = normalizePageWidthPct(widthPct);
  useEffect(() => {
    const root = document.documentElement;
    if (pct <= 0) return;
    root.style.setProperty(PAGE_WIDTH_CSS_VAR, String(pct));
    root.setAttribute("data-page-width", "custom");
    return () => {
      root.style.removeProperty(PAGE_WIDTH_CSS_VAR);
      root.removeAttribute("data-page-width");
    };
  }, [pct]);
}
