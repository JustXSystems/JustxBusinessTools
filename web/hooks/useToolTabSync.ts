"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { parseToolTab } from "@/lib/host-command-palette";

/**
 * Keeps an in-tool segmented route in sync with `?tab=` so ⌘K (and deep links)
 * can jump to Compose / Saved / Alerts / etc.
 */
export function useToolTabSync<T extends string>(
  toolId: string,
  defaultTab: T,
): [T, (tab: T) => void] {
  const router = useRouter();
  const pathname = usePathname() || `/tools/${toolId}`;
  const searchParams = useSearchParams();
  const urlTab = parseToolTab(toolId, searchParams.get("tab")) as T | null;
  const [route, setRouteState] = useState<T>(() => urlTab ?? defaultTab);

  useEffect(() => {
    if (urlTab && urlTab !== route) setRouteState(urlTab);
  }, [urlTab, route]);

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
