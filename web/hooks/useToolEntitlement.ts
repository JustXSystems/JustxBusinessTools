"use client";

import { useCallback } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useSubscription } from "@/hooks/useSubscription";
import { isToolEntitled } from "@/lib/dynamic-tools";

/** `(toolId) => boolean` — whether the active business profile holds a licence (paid, trial or free) for that tool. */
export function useToolEntitlement(): (toolId: string) => boolean {
  const { subscription } = useSubscription();
  const { user } = useAuth();
  const platformAdmin = Boolean(user?.isPlatformAdmin);
  return useCallback(
    (toolId: string) => isToolEntitled(toolId, subscription, { platformAdmin }),
    [subscription, platformAdmin],
  );
}
