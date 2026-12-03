"use client";

import { usePageLayoutSettings } from "@/components/config/ConfigProvider";
import { usePageWidth } from "@/hooks/usePageWidth";

/** Applies the Business Profile's page-width setting to every page. Renders nothing. */
export function PageWidthApplier() {
  usePageWidth(usePageLayoutSettings().widthPct);
  return null;
}
