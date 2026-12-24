"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { parseToolTab } from "@/lib/host-command-palette";

/**
 * Keeps an in-tool segmented route in sync with `?tab=` so ⌘K (and deep links)
 * can jump to Compose / Saved / Alerts / etc.
 *
 * Local tab changes must win until the URL catches up. Syncing whenever `route`
 * changes used to snap Saved → Open back to `?tab=list` before `router.replace`
 * removed the query, so saved quotations appeared not to open.
 */
export function useToolTabSync<T extends string>(
  toolId: string,
  defaultTab: T,
): [T, (tab: T) => void] {
  const router = useRouter();
  const pathname = usePathname() || `/tools/${toolId}`;
  const searchParams = useSearchParams();
  const urlTab = ((parseToolTab(toolId, searchParams.get("tab")) as T | null) ?? defaultTab) as T;
  const [route, setRouteState] = useState<T>(urlTab);

  useEffect(() => {
    setRouteState(urlTab);
  }, [urlTab]);

  const setRoute = useCallback(
    (tab: T) => {
      setRouteState(tab);
      const params = new URLSearchParams(searchParams.toString());
      if (tab === defaultTab) params.delete("tab");
      else params.set("tab", tab);
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [defaultTab, pathname, router, searchParams],
  );

  return [route, setRoute];
}
