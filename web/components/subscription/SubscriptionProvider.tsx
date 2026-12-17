"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { fetchSubscription, startToolTrial } from "@/lib/api";
import {
  erpSafeCloudCartMode,
  isErpSaasToolId,
} from "@/lib/erp-deployment";
import { addToToolCart, setCartErpMode } from "@/lib/tool-cart";
import { trackUpgradeClick } from "@/lib/analytics";
import { COMMERCE_CHANNEL, COMMERCE_REV_KEY } from "@/lib/commerce-revision";
import {
  pendingClaimStale,
  readSubscriptionSnapshot,
  writeSubscriptionSnapshot,
} from "@/lib/subscription-cache";
import type { SubscriptionInfo } from "@/lib/types/subscription";

type SubscriptionContextValue = {
  subscription: SubscriptionInfo | null;
  loading: boolean;
  error: string;
  /** @deprecated Prefer isToolLicensed — pack assignment, not entitlement */
  isUnlimited: boolean;
  /** @deprecated Prefer isToolLicensed */
  isPro: boolean;
  licensedToolIds: string[];
  isToolLicensed: (toolId: string) => boolean;
  /** Paid catalog tools that are still unlicensed */
  unlicensedPaidCount: number;
  refresh: () => Promise<void>;
  /** Add tool to cart and open /subscription (per-tool subscribe flow) */
  openUpgrade: (toolId?: string) => void;
  /** Start self-serve trial when catalog marks the tool trialEligible */
  startTrial: (toolId: string) => Promise<void>;
};

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);

export function useSubscriptionContext(): SubscriptionContextValue {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) {
    throw new Error("useSubscription must be used within SubscriptionProvider");
  }
  return ctx;
}

/** Safe for On-Prem shells that may render outside AppShell (e.g. suite Launchpad at `/`). */
export function useOptionalSubscriptionContext(): SubscriptionContextValue | null {
  return useContext(SubscriptionContext);
}

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const prevRef = useRef<SubscriptionInfo | null>(null);
  const liveConfirmedRef = useRef(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      const data = await fetchSubscription();
      const prev = prevRef.current;
      writeSubscriptionSnapshot(data);
      prevRef.current = data;
      liveConfirmedRef.current = true;
      setSubscription(data);

      if (pendingClaimStale(prev, data)) {
        try {
          window.dispatchEvent(
            new CustomEvent("jbt:upi-claim-resolved", {
              detail: {
                previousUtr: prev?.pendingClaim?.utr,
                licensedToolIds: data.licensedToolIds ?? [],
              },
            }),
          );
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      if (!liveConfirmedRef.current) {
        const contingency = readSubscriptionSnapshot();
        if (contingency) {
          prevRef.current = contingency;
          setSubscription(contingency);
        }
      }
      setError(err instanceof Error ? err.message : "Failed to load subscription");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onAuth = () => void refresh();
    const onOnline = () => void refresh();
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === COMMERCE_REV_KEY) void refresh();
    };
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(COMMERCE_CHANNEL);
      bc.onmessage = () => void refresh();
    } catch {
      bc = null;
    }
    window.addEventListener("focus", refresh);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("jbt:auth-context-changed", onAuth);
    window.addEventListener("jbt:data-invalidate", onAuth);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("jbt:auth-context-changed", onAuth);
      window.removeEventListener("jbt:data-invalidate", onAuth);
      window.removeEventListener("storage", onStorage);
      bc?.close();
    };
  }, [refresh]);

  useEffect(() => {
    const pending = subscription?.pendingClaim?.status === "pending";
    const ms = pending ? 5_000 : 30_000;
    const tick = window.setInterval(() => void refresh(), ms);
    return () => window.clearInterval(tick);
  }, [refresh, subscription?.pendingClaim?.status]);

  const licensedToolIds = subscription?.licensedToolIds ?? [];
  const isUnlimited = subscription?.isUnlimited ?? subscription?.isPro ?? false;

  const isToolLicensed = useCallback(
    (toolId: string) => {
      const sku = subscription?.catalog?.find((s) => s.toolId === toolId);
      if (sku?.licensed || sku?.includedFree) return true;
      return licensedToolIds.includes(toolId);
    },
    [licensedToolIds, subscription?.catalog],
  );

  const unlicensedPaidCount = useMemo(() => {
    const catalog = subscription?.catalog ?? [];
    return catalog.filter((s) => !s.includedFree && s.priceInr > 0 && !s.licensed && !licensedToolIds.includes(s.toolId))
      .length;
  }, [subscription?.catalog, licensedToolIds]);

  const openUpgrade = useCallback(
    (toolId?: string) => {
      trackUpgradeClick();
      // Pending UPI: go straight to checkout status — do not mutate the cart.
      if (subscription?.pendingClaim?.status === "pending") {
        router.push("/subscription/checkout");
        return;
      }
      const policy = subscription?.commercePolicy;
      const nudge =
        policy?.annualEnabled === false
          ? "month"
          : policy?.defaultCheckoutCycleFromNudge === "year"
            ? "year"
            : policy?.defaultBillingCycle === "year"
              ? "year"
              : "month";
      const params = new URLSearchParams();
      if (toolId) {
        addToToolCart(toolId);
        params.set("tool", toolId);
        if (isErpSaasToolId(toolId)) {
          const sku = subscription?.catalog?.find((s) => s.toolId === toolId);
          const mode = erpSafeCloudCartMode(sku?.erp);
          setCartErpMode(toolId, mode);
          params.set("erp", mode);
        }
      }
      if (nudge === "year") params.set("cycle", "year");
      const qs = params.toString();
      // Deep-link checkout (UpgradeModal is unused); Tool Market remains via Monthly / store links.
      router.push(qs ? `/subscription/checkout?${qs}` : "/subscription/checkout");
    },
    [router, subscription?.commercePolicy, subscription?.catalog, subscription?.pendingClaim?.status],
  );

  const startTrial = useCallback(
    async (toolId: string) => {
      trackUpgradeClick();
      // Trials are Cloud SaaS only — never honor a stored Hybrid/On-Prem erpMode.
      const result = await startToolTrial(toolId);
      writeSubscriptionSnapshot(result.subscription);
      prevRef.current = result.subscription;
      liveConfirmedRef.current = true;
      setSubscription(result.subscription);
      try {
        window.dispatchEvent(new Event("jbt:data-invalidate"));
      } catch {
        /* ignore */
      }
    },
    [],
  );

  const value = useMemo(
    () => ({
      subscription,
      loading,
      error,
      isUnlimited,
      isPro: isUnlimited,
      licensedToolIds,
      isToolLicensed,
      unlicensedPaidCount,
      refresh,
      openUpgrade,
      startTrial,
    }),
    [
      subscription,
      loading,
      error,
      isUnlimited,
      licensedToolIds,
      isToolLicensed,
      unlicensedPaidCount,
      refresh,
      openUpgrade,
      startTrial,
    ],
  );

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}
