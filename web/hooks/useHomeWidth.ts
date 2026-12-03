"use client";

import { useEffect } from "react";
import { HOME_WIDTH_CSS_VAR, normalizeHomeWidthPct } from "@/lib/home-layout";

/**
 * Hands the Home page the unused side margin. Publishes the Business Profile's width setting on <html> while Home is
 * mounted (the `.page-shell` that wraps it is an ancestor, so a CSS variable on the page itself would not reach it)
 * and removes it again on leave, so other pages keep their own widths. 0 = standard, nothing is set.
 */
export function useHomeWidth(widthPct: number | null | undefined): void {
  const pct = normalizeHomeWidthPct(widthPct);
  useEffect(() => {
    const root = document.documentElement;
    if (pct <= 0) return;
    root.style.setProperty(HOME_WIDTH_CSS_VAR, String(pct));
    root.setAttribute("data-home-width", "custom");
    return () => {
      root.style.removeProperty(HOME_WIDTH_CSS_VAR);
      root.removeAttribute("data-home-width");
    };
  }, [pct]);
}
