"use client";

import { useCallback } from "react";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { useSubscription } from "@/hooks/useSubscription";
import { isToolEntitled } from "@/lib/dynamic-tools";

/** `(toolId) => boolean` — whether the active business profile is licensed for (or is given free) that tool. */
export function useToolEntitlement(): (toolId: string) => boolean {
  const { subscription } = useSubscription();
  const { config } = usePlatformConfig();
  const configLicensed = config?.licensedToolIds;
  return useCallback(
    (toolId: string) => isToolEntitled(toolId, subscription, configLicensed),
    [subscription, configLicensed],
  );
}
