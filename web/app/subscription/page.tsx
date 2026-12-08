"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/components/common/ToastProvider";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { BillingStepper } from "@/components/subscription/BillingStepper";
import { BillingHistoryPanel } from "@/components/subscription/BillingHistoryPanel";
import { OnPremLicensesPanel } from "@/components/subscription/OnPremLicensesPanel";
import { OnPremPricingCards } from "@/components/subscription/OnPremPricingCards";
import { ErpInstallKitCard } from "@/components/subscription/ErpInstallKitCard";
import { DrPlaybookPanel } from "@/components/migration/DrPlaybookPanel";
import { TenantMigrationWizard } from "@/components/migration/TenantMigrationWizard";
import { CategoryTierComparison } from "@/components/subscription/CategoryTierComparison";
import { CatalogPlansPanel } from "@/components/subscription/CatalogPlansPanel";
import { StoreCartDock } from "@/components/subscription/StoreCartDock";
import { annualSavingsFromMonths } from "@/lib/annual-savings";
import { DiscoverTab } from "@/components/market/DiscoverTab";
import { MarketStatusStrip } from "@/components/market/MarketStatusStrip";
import { MyToolsTab } from "@/components/market/MyToolsTab";
import { PacksTab } from "@/components/market/PacksTab";
import { useSubscription } from "@/hooks/useSubscription";
import { cancelProSubscription, fetchCartQuote, licenseFreeTools, startToolTrial, unlockErpOnPrem } from "@/lib/api";
import { canManageBilling } from "@/lib/auth-access";
import { catalogPriceFingerprint } from "@/lib/commerce-revision";
import {
  erpCloudLineLabel,
  erpDeploymentCopy,
  erpSafeCloudCartMode,
  isErpSaasToolId,
  readErpDeploymentMode,
  writeErpDeploymentMode,
  type ErpDeploymentMode,
} from "@/lib/erp-deployment";
import { isPersonalAccount } from "@/lib/personal-account";
import { openProformaQuotePrint } from "@/lib/proforma-quote";
import { SUBSCRIPTION_SYNCED_EVENT } from "@/lib/subscription-cache";
import {
  buildMarketStats,
  groupMyTools,
  MARKET_TABS,
  parseMarketTab,
  type DiscoverFilter,
  type MarketTab,
} from "@/lib/market-helpers";
import {
  describeUserCategory,
  filterStorePacks,
  formatInr,
  resolveClientSkuPrice,
  type CatalogScope,
} from "@/lib/subscription-store-helpers";
import {
  addToToolCart,
  clearActivePack,
  clearToolCart,
  ensureDefaultCartErpModes,
  readActivePack,
  readBillingCycle,
  readCartErpModes,
  readToolCart,
  removeFromToolCart,
  serializeCartErpModes,
  setCartErpMode,
  setPackCart,
  writeBillingCycle,
  writeCartErpModes,
  writeToolCart,
} from "@/lib/tool-cart";
import {
  DEFAULT_COMMERCE_POLICY,
  type BillingCycle,
  type CartQuote,
  type ProductPack,
  type ToolCatalogSku,
  type UserCategory,
} from "@/lib/types/subscription";
import { useBrandCopy } from "@/lib/use-brand-copy";

export default function SubscriptionPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { config } = usePlatformConfig();
  const { appName, legalName } = useBrandCopy();
  const groupProducts = config?.toolGrouping?.enabled !== false;
  const { subscription, loading, error, refresh } = useSubscription();
  const { showToast } = useToast();
  const billingAllowed = canManageBilling(user);

  const [cart, setCart] = useState<string[]>([]);
  const [activePack, setActivePack] = useState<string | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("month");
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelingToolId, setCancelingToolId] = useState<string | null>(null);
  const [trialBusy, setTrialBusy] = useState<string | null>(null);
  const [freeBusy, setFreeBusy] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState<string | null>(null);
  const [erpMode, setErpMode] = useState<ErpDeploymentMode>("saas");
  const [cartErpModesKey, setCartErpModesKey] = useState("");
  const [appliedPromo, setAppliedPromo] = useState("");
  const deepLinkPackRef = useRef<string | null>(null);

  const [tab, setTab] = useState<MarketTab>("discover");
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<DiscoverFilter>("all");
  const [category, setCategory] = useState<string | null>(null);
  const [scope, setScope] = useState<CatalogScope>("personal");

  useEffect(() => {
    setErpMode(readErpDeploymentMode());
  }, []);

  const catalog = subscription?.catalog ?? [];
  const packs = subscription?.packs ?? [];
  const pending = subscription?.pendingClaim;
  const usageSummary = subscription?.usageSummary;
  const policy = subscription?.commercePolicy ?? DEFAULT_COMMERCE_POLICY;
  const effectiveBillingCycle: BillingCycle = policy.annualEnabled ? billingCycle : "month";

  const userCategory: UserCategory = useMemo(() => {
    if (subscription?.userCategory) return subscription.userCategory;
    if (isPersonalAccount(user, subscription?.gstin)) return "individual";
    return (subscription?.branchCount ?? user?.branches?.length ?? 1) >= policy.enterpriseMinBranches
      ? "enterprise"
      : "business";
  }, [
    subscription?.userCategory,
    subscription?.gstin,
    subscription?.branchCount,
    user,
    policy.enterpriseMinBranches,
  ]);

  const isIndividual = userCategory === "individual";
  const effectiveScope: CatalogScope =
    isIndividual ? (policy.allowPersonalBusinessPreview ? scope : "personal") : "all";
  const categoryMeta = useMemo(
    () =>
      describeUserCategory(
        userCategory,
        subscription?.branchCount ?? user?.branches?.length ?? 1,
        subscription?.commercePolicy?.defaultAnnualMonths ?? policy.defaultAnnualMonths,
      ),
    [
      userCategory,
      subscription?.branchCount,
      user?.branches?.length,
      subscription?.commercePolicy?.defaultAnnualMonths,
      policy.defaultAnnualMonths,
    ],
  );

  const priceFingerprint = useMemo(() => {
    const base = catalogPriceFingerprint(catalog, packs);
    const op = subscription?.onpremPricing;
    if (op == null) return `${base}::op:hidden`;
    return `${base}::op:${op.ims.monthlyInr}:${op.ims.yearlyInr}:${op.bos.monthlyInr}:${op.bos.yearlyInr}:${op.suite.monthlyInr}:${op.suite.yearlyInr}:${op.showOnPublicStore ? 1 : 0}`;
  }, [catalog, packs, subscription?.onpremPricing]);

  // Always pull latest catalog & telemetry when opening the storefront.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const stored = readToolCart();
    setBillingCycle(readBillingCycle());
    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
    const params = new URLSearchParams(window.location.search);
    setTab(parseMarketTab(params.get("tab")));
    const addParam = params.get("add");
    const packParam = params.get("pack")?.trim();
    const cycleParam = params.get("cycle");
    const promoParam =
      params.get("promo")?.trim().toUpperCase() ||
      (() => {
        try {
          return sessionStorage.getItem("jbt_promo_code")?.trim().toUpperCase() || "";
        } catch {
          return "";
        }
      })();
    if (cycleParam === "year" || cycleParam === "month") {
      setBillingCycle(writeBillingCycle(cycleParam));
    }
    if (promoParam) {
      try {
        sessionStorage.setItem("jbt_promo_code", promoParam);
      } catch {
        /* ignore */
      }
      setAppliedPromo(promoParam);
      if (params.get("promo")?.trim()) {
        showToast(`Promo code ${promoParam} ready — it will apply automatically at checkout`);
      }
    }
    try {
      const toastMsg = sessionStorage.getItem("jbt_toast");
      if (toastMsg) {
        sessionStorage.removeItem("jbt_toast");
        showToast(toastMsg);
      }
    } catch {
      /* ignore */
    }
    const erpParam = params.get("erp");
    if (erpParam === "saas" || erpParam === "onprem" || erpParam === "both") {
      // Deep link from the profile tab / My Tools: "Get Cloud SaaS / On-Premise / both".
      setErpMode(writeErpDeploymentMode(erpParam));
    }
    if (packParam) {
      clearActivePack();
      writeToolCart([]);
      deepLinkPackRef.current = packParam;
      setCart([]);
      setActivePack(packParam);
      if (!params.get("tab")) setTab("packs");
      return;
    }
    if (addParam) {
      if (erpParam === "saas" || erpParam === "onprem" || erpParam === "both") {
        setCartErpMode(addParam, erpParam);
      } else if (isErpSaasToolId(addParam)) {
        // Bare ?add=imsdealer without erp= must not inherit a stale global Hybrid mode.
        setCartErpMode(addParam, "saas");
      }
      setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
      setCart(addToToolCart(addParam));
      setActivePack(null);
      return;
    }
    ensureDefaultCartErpModes(stored, "saas");
    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
    setCart(stored);
    setActivePack(readActivePack());
  }, []);

  // Seed billing cycle from commerce policy when URL/session have no explicit preference.
  useEffect(() => {
    if (!subscription?.commercePolicy) return;
    try {
      if (sessionStorage.getItem("jbt.billing-cycle")) return;
      const params = new URLSearchParams(window.location.search);
      const cycleParam = params.get("cycle");
      if (cycleParam === "year" || cycleParam === "month") return;
      const policy = subscription.commercePolicy;
      if (!policy.annualEnabled) {
        setBillingCycle(writeBillingCycle("month"));
        return;
      }
      const seed =
        policy.defaultBillingCycle === "year" || policy.defaultBillingCycle === "month"
          ? policy.defaultBillingCycle
          : policy.defaultCheckoutCycleFromNudge;
      if (seed === "year" || seed === "month") setBillingCycle(writeBillingCycle(seed));
    } catch {
      /* ignore */
    }
  }, [subscription?.commercePolicy]);

  useEffect(() => {
    const onSync = () => {
      setCart(readToolCart());
      setActivePack(readActivePack());
      setBillingCycle(readBillingCycle());
      setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
    };
    const onResolved = () => {
      setCart(readToolCart());
      setActivePack(readActivePack());
      showToast("Payment verified — tool licenses are now active");
      void refresh();
    };
    window.addEventListener("jbt-cart-change", onSync);
    window.addEventListener(SUBSCRIPTION_SYNCED_EVENT, onSync);
    window.addEventListener("jbt:upi-claim-resolved", onResolved);
    return () => {
      window.removeEventListener("jbt-cart-change", onSync);
      window.removeEventListener(SUBSCRIPTION_SYNCED_EVENT, onSync);
      window.removeEventListener("jbt:upi-claim-resolved", onResolved);
    };
  }, [refresh, showToast]);

  const payableIds = useMemo(() => {
    if (catalog.length === 0) return cart;
    const allowed = new Set(
      catalog
        .filter((s) => !s.includedFree && s.priceInr > 0 && (!s.licensed || s.canConvertOrRenew))
        .map((s) => s.toolId),
    );
    return cart.filter((id) => allowed.has(id));
  }, [cart, catalog]);

  useEffect(() => {
    if (catalog.length === 0) return;
    if (payableIds.length !== cart.length) {
      writeToolCart(payableIds);
      setCart(payableIds);
      if (payableIds.length === 0) {
        clearActivePack();
        setActivePack(null);
      }
    }
  }, [catalog.length, payableIds, cart.length]);

  // Keep session pack key in sync when React state is cleared (e.g. empty cart / remove).
  useEffect(() => {
    if (payableIds.length === 0 && !activePack) clearActivePack();
  }, [payableIds.length, activePack]);

  const loadQuote = useCallback(
    async (
      ids: string[],
      packId: string | null,
      cycle: BillingCycle,
      mode: ErpDeploymentMode,
      promo?: string,
    ) => {
      if (ids.length === 0 && !packId) {
        setQuote(null);
        setQuoteError("");
        setQuoting(false);
        return;
      }
      setQuoting(true);
      try {
        // Never let empty per-tool modes inherit a stale global Hybrid for ERP pricing.
        ensureDefaultCartErpModes(ids, "saas");
        const modes = readCartErpModes();
        const modesKey = serializeCartErpModes(modes);
        setCartErpModesKey((prev) => (prev === modesKey ? prev : modesKey));
        const data = await fetchCartQuote(
          ids,
          packId || undefined,
          cycle,
          promo || undefined,
          mode,
          modes,
        );
        setQuote(data);
        setQuoteError("");
      } catch (err) {
        setQuote(null);
        setQuoteError(err instanceof Error ? err.message : "Could not price the cart");
      } finally {
        setQuoting(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadQuote(payableIds, activePack, effectiveBillingCycle, erpMode, appliedPromo);
  }, [
    payableIds,
    activePack,
    effectiveBillingCycle,
    erpMode,
    cartErpModesKey,
    priceFingerprint,
    appliedPromo,
    loadQuote,
  ]);

  // Deep-link ?pack=: fill remaining tools once catalog/packs are ready.
  useEffect(() => {
    const packId = deepLinkPackRef.current;
    if (!packId || catalog.length === 0) return;
    if (packs.length === 0) return;
    const pack = packs.find((p) => p.id === packId);
    deepLinkPackRef.current = null;
    if (!pack) {
      clearActivePack();
      setActivePack(null);
      showToast("That pack is not available");
      return;
    }
    const remaining = pack.toolIds.filter((id) => {
      const sku = catalog.find((s) => s.toolId === id);
      return sku && !sku.includedFree && sku.priceInr > 0 && (!sku.licensed || sku.canConvertOrRenew);
    });
    for (const id of remaining) {
      if (!isErpSaasToolId(id)) continue;
      const sku = catalog.find((s) => s.toolId === id);
      setCartErpMode(id, erpSafeCloudCartMode(sku?.erp, "saas"));
    }
    const next = setPackCart(pack.id, remaining);
    setCart(next);
    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
    setActivePack(pack.id);
  }, [catalog, packs, showToast]);

  // While a UPI claim is pending, prefer the claimed tool set so the cart can't diverge.
  useEffect(() => {
    if (pending?.status !== "pending" || !pending.toolIds?.length) return;
    const claimed = [...new Set(pending.toolIds.map(String))];
    const current = readToolCart();
    const same =
      current.length === claimed.length && claimed.every((id) => current.includes(id));
    if (pending.erpModesByTool && Object.keys(pending.erpModesByTool).length > 0) {
      writeCartErpModes(pending.erpModesByTool);
    } else {
      ensureDefaultCartErpModes(claimed, "saas");
    }
    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
    if (!same) {
      writeToolCart(claimed);
      setCart(claimed);
    }
    if (pending.bundleId) {
      setActivePack(pending.bundleId);
      try {
        sessionStorage.setItem("jbt.active-pack", pending.bundleId);
      } catch {
        /* ignore */
      }
    } else if (!same) {
      setActivePack(null);
      clearActivePack();
    }
  }, [pending?.status, pending?.toolIds, pending?.erpModesByTool, pending?.bundleId]);

  // Backfill SaaS for any ERP cart lines still missing a per-tool mode (stale sessions).
  useEffect(() => {
    if (payableIds.length === 0) return;
    const before = serializeCartErpModes(readCartErpModes());
    ensureDefaultCartErpModes(payableIds, "saas");
    const after = serializeCartErpModes(readCartErpModes());
    if (after !== before) setCartErpModesKey(after);
  }, [payableIds]);

  const visiblePacks = useMemo(
    () => filterStorePacks(packs, { userCategory, scope: effectiveScope }),
    [packs, userCategory, effectiveScope],
  );

  const stats = useMemo(() => buildMarketStats(catalog, usageSummary), [catalog, usageSummary]);
  const myToolGroups = useMemo(() => groupMyTools(catalog), [catalog]);
  const licensedPaidCount = stats.paid;

  function changeTab(next: MarketTab) {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === "discover") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    const onPop = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        setTab(parseMarketTab(params.get("tab")));
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function showAvailable() {
    setFilter("available");
    setCategory(null);
    setSearchQuery("");
    changeTab("discover");
  }

  function handleCycleChange(next: BillingCycle) {
    if (!policy.annualEnabled && next === "year") {
      showToast("Annual billing is currently disabled for this workspace");
      return;
    }
    setBillingCycle(writeBillingCycle(next));
  }

  function cartLockedByPending(): boolean {
    if (pending?.status !== "pending") return false;
    showToast("A payment is under review — cart changes are locked until verification finishes");
    return true;
  }

  function toggle(sku: ToolCatalogSku) {
    if (cartLockedByPending()) return;
    if (!billingAllowed) {
      showToast("Only Owners or Admins can buy or modify subscriptions");
      return;
    }
    if (sku.includedFree || (sku.licensed && !sku.canConvertOrRenew)) return;
    if (isIndividual && sku.personalUsage === false) {
      showToast("Add a Business GSTIN in Profile to subscribe to business-only tools");
      return;
    }
    const next = cart.includes(sku.toolId) ? removeFromToolCart(sku.toolId) : addToToolCart(sku.toolId);
    setCart(next);
    setActivePack(null);
  }

  /** IMS / BOS: remember the chosen deployment (Cloud SaaS / On-Premise / both) and add the product to the cart. */
  function toggleErp(sku: ToolCatalogSku, mode: ErpDeploymentMode) {
    if (cartLockedByPending()) return;
    if (!billingAllowed) {
      showToast("Only Owners or Admins can buy or modify subscriptions");
      return;
    }
    if (sku.includedFree || (sku.licensed && !sku.canConvertOrRenew)) return;
    if (isIndividual && sku.personalUsage === false) {
      showToast("Add a Business GSTIN in Profile to subscribe to business-only tools");
      return;
    }
    const inCart = cart.includes(sku.toolId);
    const currentMode = readCartErpModes()[sku.toolId];
    // Already in cart with a different edition → update mode only (don't remove).
    if (inCart && currentMode && currentMode !== mode) {
      setCartErpMode(sku.toolId, mode);
      setErpMode(writeErpDeploymentMode(mode));
      setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
      setActivePack(null);
      showToast(`${sku.name}: switched to ${erpDeploymentCopy(mode).title}`);
      return;
    }
    // Per-tool mode for quote/checkout; global mode stays the default preference for new adds.
    setCartErpMode(sku.toolId, mode);
    if (!inCart) setErpMode(writeErpDeploymentMode(mode));
    const next = inCart ? removeFromToolCart(sku.toolId) : addToToolCart(sku.toolId);
    setCart(next);
    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
    setActivePack(null);
  }

  /** Idempotent ERP add (My Tools / deep-links) — never removes an existing cart line. */
  function ensureErpInCart(sku: ToolCatalogSku, mode: ErpDeploymentMode) {
    if (cartLockedByPending()) return;
    if (!billingAllowed) {
      showToast("Only Owners or Admins can buy or modify subscriptions");
      return;
    }
    if (sku.includedFree || (sku.licensed && !sku.canConvertOrRenew)) return;
    setCartErpMode(sku.toolId, mode);
    setErpMode(writeErpDeploymentMode(mode));
    if (!cart.includes(sku.toolId)) {
      setCart(addToToolCart(sku.toolId));
      setActivePack(null);
    }
    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
  }

  /** IMS / BOS: the On-Premise edition is included with an active Cloud SaaS licence — unlock it with one click. */
  async function handleUnlockOnPrem(sku: ToolCatalogSku) {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can unlock On-Premise");
      return;
    }
    setUnlockBusy(sku.toolId);
    try {
      await unlockErpOnPrem(sku.toolId);
      showToast(`${sku.name} On-Premise unlocked — open the Install kit to deploy it`);
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not unlock On-Premise");
    } finally {
      setUnlockBusy(null);
    }
  }

  function addPack(pack: ProductPack) {
    if (cartLockedByPending()) return;
    const remaining = pack.toolIds.filter((id) => {
      const sku = catalog.find((s) => s.toolId === id);
      return sku && !sku.includedFree && sku.priceInr > 0 && (!sku.licensed || sku.canConvertOrRenew);
    });
    if (remaining.length === 0) {
      showToast("Every tool in this pack is already licensed");
      return;
    }
    // Pack ERP lines: never re-bill held On-Prem; otherwise prefer saas (or global onprem for first buy).
    for (const id of remaining) {
      if (!isErpSaasToolId(id)) continue;
      const sku = catalog.find((s) => s.toolId === id);
      setCartErpMode(id, erpSafeCloudCartMode(sku?.erp, erpMode === "onprem" ? "onprem" : "saas"));
    }
    const next = setPackCart(pack.id, remaining);
    setCart(next);
    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
    setActivePack(pack.id);
    showToast(`${pack.name} added — pack pricing applied at checkout`);
  }

  function applyRecommendedPack(packId: string) {
    const pack = packs.find((p) => p.id === packId);
    if (pack) addPack(pack);
  }

  async function handleTrial(sku: ToolCatalogSku) {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can start trials");
      return;
    }
    if (!sku.trialEligible) return;
    setTrialBusy(sku.toolId);
    try {
      await startToolTrial(sku.toolId);
      showToast(`${sku.trialDays}-day trial started for ${sku.name}`);
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not start trial");
    } finally {
      setTrialBusy(null);
    }
  }

  async function handleStartAllTrials(skus: ToolCatalogSku[]) {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can start trials");
      return;
    }
    if (skus.length === 0) return;
    setTrialBusy("__all__");
    try {
      const res = await startToolTrial(skus.map((s) => s.toolId));
      showToast(
        `Started free trials for ${res.granted.length} tool${res.granted.length === 1 ? "" : "s"}`,
      );
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not start trials");
    } finally {
      setTrialBusy(null);
    }
  }

  /** Free tools still need a licence on the profile; there is just no payment. */
  async function handleAddFree(toolIds: string[]) {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can add tools to this workspace");
      return;
    }
    if (toolIds.length === 0) return;
    setFreeBusy(toolIds.length === 1 ? toolIds[0] : "__all__");
    try {
      const res = await licenseFreeTools(toolIds);
      showToast(
        res.granted.length === 1
          ? "Free tool added to your workspace"
          : `Added ${res.granted.length} free tools to your workspace`,
      );
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add free tool");
    } finally {
      setFreeBusy(null);
    }
  }

  async function handleRemoveFree(sku: ToolCatalogSku) {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can remove tools");
      return;
    }
    if (!window.confirm(`Remove ${sku.name} from this Business Profile? You can add it again any time.`)) return;
    setFreeBusy(sku.toolId);
    try {
      await cancelProSubscription([sku.toolId]);
      showToast(`${sku.name} removed from this Business Profile`);
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not remove tool");
    } finally {
      setFreeBusy(null);
    }
  }

  async function handleCancelSingleTool(toolId: string, toolName: string) {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can cancel licenses");
      return;
    }
    const seats = subscription?.billingItems?.find((i) => i.toolId === toolId)?.quantity ?? 1;
    const isTrial = catalog.find((s) => s.toolId === toolId)?.usage?.isTrial;
    const ok = window.confirm(
      `${isTrial ? "End the trial of" : "Cancel"} ${toolName} on this Business Profile?\n\n` +
        `Access ends immediately and the tool leaves My Tools and Home.\nYour data is NOT deleted — it is available again if you license the tool later.` +
        (seats > 1 ? `\nOther branches may still keep their seats (${seats} org seats billed).` : ""),
    );
    if (!ok) return;
    setCancelingToolId(toolId);
    try {
      await cancelProSubscription([toolId]);
      showToast(`Cancelled ${toolName} on this Business Profile`);
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not cancel license");
    } finally {
      setCancelingToolId(null);
    }
  }

  async function handleCancelLicenses() {
    if (!billingAllowed) {
      showToast("Only Owners or Admins can cancel licenses");
      return;
    }
    const ok = window.confirm(
      "Cancel all paid licenses on this Business Profile?\n\nFree tools stay. Your data is NOT deleted — it is available again if you license a tool later.\nOther branches may keep their seats until cancelled there.",
    );
    if (!ok) return;
    setBusy(true);
    try {
      await cancelProSubscription();
      clearToolCart();
      setCart([]);
      setActivePack(null);
      showToast("Paid licenses cancelled on this Business Profile");
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not cancel");
    } finally {
      setBusy(false);
    }
  }

  // Prefer server quote totals only — never invent a SaaS-only client sum while ERP/on-prem quoting.
  // While UPI is pending, lock the dock to the submitted claim amount (no live re-quote drift).
  const dueNow =
    pending?.status === "pending"
      ? pending.amountInr
      : quote
        ? quote.totalInr
        : null;
  const totalLabel = quoting
    ? "Pricing…"
    : dueNow != null
      ? formatInr(dueNow)
      : payableIds.length === 0
        ? formatInr(0)
        : "—";

  const cartErpModes = readCartErpModes();
  const cartLines = payableIds
    .map((id) => {
      const sku = catalog.find((s) => s.toolId === id);
      const line = quote?.lines.find((l) => l.toolId === id);
      if (!sku) return null;
      const lineMode = cartErpModes[id] ?? (isErpSaasToolId(id) ? "saas" : null);
      const baseName = line?.name ?? sku.name;
      const displayName =
        isErpSaasToolId(id) && lineMode === "saas"
          ? erpCloudLineLabel(baseName, Boolean(sku.erp?.onprem?.held))
          : baseName;
      if (!line && quoting) {
        return { id, name: displayName, priceLabel: "…" };
      }
      const displayPrice =
        activePack && line
          ? line.priceInr
          : line?.priceInr ?? resolveClientSkuPrice(sku, effectiveBillingCycle).priceInr;
      const priceLabel =
        quote?.onpremQuoteRequired && (displayPrice === 0 || /quote/i.test(line?.name ?? ""))
          ? "Custom quote"
          : line
            ? formatInr(displayPrice)
            : "—";
      return { id, name: displayName, priceLabel };
    })
    .filter(Boolean) as { id: string; name: string; priceLabel: string }[];

  const coverageLabel = quote?.periodEndPreview
    ? `${quote.durationDays ?? (effectiveBillingCycle === "year" ? policy.annualDurationDays : policy.monthlyDurationDays)} days · until ${quote.periodEndPreview.slice(0, 10)}`
    : effectiveBillingCycle === "year"
      ? `${policy.annualDurationDays} days coverage`
      : `${policy.monthlyDurationDays} days coverage`;

  return (
    <div className="billing-page billing-store tm-page">
      <StoreCartDock
        itemCount={payableIds.length}
        totalLabel={totalLabel}
        billingCycle={effectiveBillingCycle}
        onBillingCycleChange={handleCycleChange}
        annualEnabled={policy.annualEnabled}
        annualSaveLabel={annualSavingsFromMonths(policy.defaultAnnualMonths).saveLabel}
        annualFreeMonthsLabel={annualSavingsFromMonths(policy.defaultAnnualMonths).freeMonthsLabel}
        packLabel={activePack && quote?.packName ? quote.packName : null}
        savingsLabel={
          quote?.savingsInr && quote.savingsInr > 0
            ? `Pack savings ${formatInr(quote.savingsInr)}`
            : null
        }
        annualSavingsLabel={
          effectiveBillingCycle === "year" && quote?.annualSavingsInr && quote.annualSavingsInr > 0
            ? `Annual savings ${formatInr(quote.annualSavingsInr)} (${annualSavingsFromMonths(policy.defaultAnnualMonths).freeMonthsLabel})`
            : null
        }
        categoryDiscountLabel={
          quote?.categoryDiscountInr && quote.categoryDiscountInr > 0
            ? `Tier discount (${quote.categoryDiscountPct ?? 0}%): −${formatInr(quote.categoryDiscountInr)}`
            : null
        }
        suiteSavingsLabel={
          quote?.suiteApplied && quote.suiteSavingsInr && quote.suiteSavingsInr > 0
            ? `Suite savings ${formatInr(quote.suiteSavingsInr)}`
            : null
        }
        gstLabel={
          quote?.gstInr && quote.gstInr > 0
            ? `GST @ ${policy.gstRatePct}% (${quote.gstPricingMode === "exclusive" ? "exclusive" : "inclusive"}): ${quote.gstPricingMode === "exclusive" ? "" : "incl. "}${formatInr(quote.gstInr)}`
            : null
        }
        coverageLabel={coverageLabel}
        recommendedPack={
          policy.autoSavePackNudgeEnabled && !activePack && pending?.status !== "pending"
            ? quote?.recommendedPack
            : null
        }
        onApplyRecommendedPack={applyRecommendedPack}
        lines={cartLines}
        quoteError={quoteError}
        quoting={quoting}
        onRetryQuote={() =>
          void loadQuote(payableIds, activePack, effectiveBillingCycle, erpMode, appliedPromo)
        }
        promoCode={
          policy.promosEnabled
            ? quote?.promo?.code || appliedPromo || null
            : null
        }
        onClearPromo={
          policy.promosEnabled
            ? () => {
                setAppliedPromo("");
                try {
                  sessionStorage.removeItem("jbt_promo_code");
                } catch {
                  /* ignore */
                }
              }
            : undefined
        }
        featuredPromos={
          policy.promosEnabled && policy.showFeaturedPromoChips
            ? (quote?.availablePromos ?? [])
                .slice(0, policy.maxFeaturedPromoChips)
                .map((p) => ({ code: p.code, label: p.label }))
            : undefined
        }
        onApplyPromo={
          policy.promosEnabled
            ? (code) => {
                const next = code.trim().toUpperCase();
                setAppliedPromo(next);
                try {
                  sessionStorage.setItem("jbt_promo_code", next);
                } catch {
                  /* ignore */
                }
              }
            : undefined
        }
        canCheckout={Boolean(
          quote &&
            payableIds.length > 0 &&
            !quote.onpremQuoteRequired &&
            pending?.status !== "pending" &&
            !quoting,
        )}
        quoteRequiredMessage={quote?.onpremQuoteRequired ?? null}
        pendingCheckoutMessage={
          pending?.status === "pending"
            ? "Payment under review — open checkout to track verification. Cart edits are locked."
            : null
        }
        onDownloadProforma={
          policy.proformaQuoteEnabled &&
          quote &&
          payableIds.length > 0 &&
          !quote.onpremQuoteRequired &&
          pending?.status !== "pending"
            ? () => {
                const opened = openProformaQuotePrint({
                  sellerAppName: appName,
                  sellerLegalName: legalName,
                  customerName:
                    user?.organizationName || user?.name || user?.email || "Workspace Account",
                  customerGstin: subscription?.gstin ?? null,
                  userCategory,
                  branchCount: subscription?.branchCount ?? user?.branches?.length ?? 1,
                  billingCycle: effectiveBillingCycle,
                  policy,
                  quote,
                });
                if (!opened) showToast("Allow pop-ups to print or save the Proforma Quote PDF");
              }
            : undefined
        }
        onRemove={(id) => {
          if (cartLockedByPending()) return;
          const next = removeFromToolCart(id);
          setCart(next);
          setActivePack(null);
        }}
        onClear={() => {
          if (cartLockedByPending()) return;
          clearToolCart();
          setCart([]);
          setActivePack(null);
        }}
      />

      <header className="tm-header">
        <Link href="/" className="back-btn" aria-label="Back">
          ←
        </Link>
        <div className="tm-header-text">
          <h1>Tool Market</h1>
          <p>
            Browse, try and license tools for your organization. Free tools need no payment. Once licensed, a tool
            joins <strong>My Tools</strong> and can be shown on Home.
          </p>
        </div>
        <div>
          <div className="tm-cycle" role="group" aria-label="Billing frequency">
            <button
              type="button"
              className={effectiveBillingCycle === "month" ? "is-active" : ""}
              onClick={() => handleCycleChange("month")}
            >
              Monthly
            </button>
            <button
              type="button"
              className={effectiveBillingCycle === "year" ? "is-active" : ""}
              disabled={!policy.annualEnabled}
              title={
                policy.annualEnabled
                  ? `Annual billing grants ${policy.annualDurationDays} days and ${annualSavingsFromMonths(policy.defaultAnnualMonths).freeMonthsLabel}`
                  : "Annual billing is disabled"
              }
              onClick={() => handleCycleChange("year")}
            >
              Yearly{" "}
              {policy.annualEnabled ? (
                <em>{annualSavingsFromMonths(policy.defaultAnnualMonths).saveLabel}</em>
              ) : null}
            </button>
          </div>
          {!policy.annualEnabled ? (
            <p className="tm-cycle-hint muted">Monthly billing only for this workspace</p>
          ) : null}
        </div>
      </header>

      {loading && !subscription ? <p className="muted tm-loading">Loading the Tool Market…</p> : null}
      {error ? <div className="error-banner">{error}</div> : null}

      {subscription ? (
        <>
          {pending?.status === "pending" ? (
            <div className="tm-pending" role="status">
              <div>
                <strong>Payment under review</strong>
                <span>
                  UTR {pending.utr} · {formatInr(pending.amountInr)}
                  {pending.billingCycle === "year" ? " yearly" : " monthly"} is with {appName} accounts. Licenses
                  activate automatically after verification.
                </span>
              </div>
              <Link href="/subscription/checkout" className="btn btn-primary btn-sm">
                View checkout
              </Link>
            </div>
          ) : null}

          <MarketStatusStrip
            badge={categoryMeta.badge}
            tone={categoryMeta.tone}
            gstin={subscription.gstin}
            isIndividual={isIndividual}
            stats={stats}
            monthlySpendInr={subscription.mrrInr ?? 0}
            onShowOwned={() => changeTab("mytools")}
            onShowAvailable={showAvailable}
          />

          <nav className="tm-tabs" role="tablist" aria-label="Tool Market sections">
            {MARKET_TABS.map((t) => {
              const count = t.id === "mytools" ? stats.owned : t.id === "packs" ? visiblePacks.length : null;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={tab === t.id ? "is-active" : ""}
                  onClick={() => changeTab(t.id)}
                >
                  <span className="tm-tab-label">
                    {t.label}
                    {count != null && count > 0 ? <em>{count}</em> : null}
                    {t.id === "mytools" && stats.attention > 0 ? <i title="Needs attention" aria-label="Needs attention" /> : null}
                  </span>
                  <span className="tm-tab-hint">{t.hint}</span>
                </button>
              );
            })}
          </nav>

          {payableIds.length > 0 || pending?.status === "pending" ? (
            <BillingStepper
              current={pending?.status === "pending" ? 3 : 1}
              pending={pending?.status === "pending"}
            />
          ) : null}

          <div className="tm-panel" role="tabpanel">
            {tab === "discover" ? (
              <DiscoverTab
                catalog={catalog}
                query={searchQuery}
                onQuery={setSearchQuery}
                filter={filter}
                onFilter={setFilter}
                category={category}
                onCategory={setCategory}
                grouped={groupProducts}
                userCategory={userCategory}
                scope={effectiveScope}
                canPreviewBusiness={policy.allowPersonalBusinessPreview}
                onScope={setScope}
                cart={cart}
                cycle={effectiveBillingCycle}
                billingAllowed={billingAllowed}
                erpMode={erpMode}
                onpremPricing={subscription ? subscription.onpremPricing ?? null : undefined}
                trialBusy={trialBusy}
                freeBusy={freeBusy}
                allowBatchTrials={policy.allowBatchStartAllTrials}
                maxConcurrentTrialsPerOrg={policy.maxConcurrentTrialsPerOrg}
                activeTrialCount={usageSummary?.trialCount ?? 0}
                recommendation={
                  policy.autoSavePackNudgeEnabled &&
                  !activePack &&
                  pending?.status !== "pending" &&
                  quote?.recommendedPack
                    ? quote.recommendedPack
                    : null
                }
                onApplyRecommendation={applyRecommendedPack}
                onAddFree={(ids) => void handleAddFree(ids)}
                onRemoveFree={(sku) => void handleRemoveFree(sku)}
                onTrial={(sku) => void handleTrial(sku)}
                onStartAllTrials={(skus) => void handleStartAllTrials(skus)}
                onToggleCart={toggle}
                onToggleErpCart={toggleErp}
                onUnlockOnPrem={(sku) => void handleUnlockOnPrem(sku)}
                unlockBusy={unlockBusy}
                hybridEnabled={policy.erpHybridPurchaseEnabled}
              />
            ) : null}

            {tab === "packs" ? (
              <PacksTab
                packs={visiblePacks}
                catalog={catalog}
                cycle={effectiveBillingCycle}
                activePack={activePack}
                isIndividual={isIndividual}
                billingAllowed={billingAllowed}
                onAddPack={addPack}
              />
            ) : null}

            {tab === "mytools" ? (
              <MyToolsTab
                groups={myToolGroups}
                billingItems={subscription.billingItems ?? []}
                billingAllowed={billingAllowed}
                busyToolId={cancelingToolId ?? (freeBusy && freeBusy !== "__all__" ? freeBusy : null)}
                canCancelAll={licensedPaidCount > 1}
                cancellingAll={busy}
                onRenew={(sku) => {
                  if (cartLockedByPending()) return;
                  const cycle = policy.defaultCheckoutCycleFromNudge;
                  if (isErpSaasToolId(sku.toolId)) {
                    setCartErpMode(sku.toolId, erpSafeCloudCartMode(sku.erp));
                    setErpMode(writeErpDeploymentMode("saas"));
                    setCartErpModesKey(serializeCartErpModes(readCartErpModes()));
                  }
                  router.push(
                    `/subscription/checkout?tool=${encodeURIComponent(sku.toolId)}&cycle=${cycle}${
                      isErpSaasToolId(sku.toolId) ? "&erp=saas" : ""
                    }`,
                  );
                }}
                onCancel={(sku) => void handleCancelSingleTool(sku.toolId, sku.name)}
                onRemoveFree={(sku) => void handleRemoveFree(sku)}
                onCancelAll={() => void handleCancelLicenses()}
                onBrowse={() => changeTab("discover")}
                unlockBusyId={unlockBusy}
                onUnlockOnPrem={(sku) => void handleUnlockOnPrem(sku)}
                onAddCloud={(sku) => {
                  // On-Premise already held: charge Cloud SaaS seat only; appliance licence stays as-is.
                  ensureErpInCart(sku, "saas");
                  changeTab("discover");
                }}
                onManageOnPrem={() => changeTab("billing")}
              />
            ) : null}

            {tab === "billing" ? (
              <div className="tm-billing">
                <section className="tm-billing-block">
                  <header className="tm-billing-head">
                    <p className="card-label">Payments</p>
                    <h2>Invoices &amp; receipts</h2>
                    <p className="tm-billing-lead">
                      Review charges for this workspace and download a printable receipt after each successful payment.
                    </p>
                  </header>
                  <BillingHistoryPanel refreshKey={subscription.serverTime} policy={policy} />
                </section>

                {catalog.some((s) => isErpSaasToolId(s.toolId)) ? (
                  <section className="tm-billing-block">
                    <header className="tm-billing-head">
                      <p className="card-label">IMS &amp; BOS</p>
                      <h2>Where should new ERP licenses run?</h2>
                      <p className="tm-billing-lead">
                        Choose the default for tools you add next. Items already in your cart keep their own edition
                        until you change them on the card.
                      </p>
                    </header>
                    <div className="tm-deploy">
                      <div className="tm-deploy-copy">
                        <strong>Selected: {erpDeploymentCopy(erpMode).title}</strong>
                        <p>
                          {erpDeploymentCopy(erpMode).blurb}
                          {policy.erpHybridPurchaseEnabled
                            ? " Most teams pick Cloud or On-Premise first; Hybrid is only for special setups."
                            : ""}
                        </p>
                      </div>
                      <div className="tm-cycle" role="group" aria-label="Default IMS and BOS deployment">
                        {(
                          (policy.erpHybridPurchaseEnabled
                            ? ["saas", "onprem", "both"]
                            : ["saas", "onprem"]) as ErpDeploymentMode[]
                        ).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            className={erpMode === mode ? "is-active" : ""}
                            title={
                              mode === "both"
                                ? "Advanced option for a first hybrid purchase (cloud + on-premise together). Do not use this to re-bill an on-premise license you already hold."
                                : erpDeploymentCopy(mode).blurb
                            }
                            onClick={() => {
                              // Seeds the default for new cart adds only — existing lines keep their edition.
                              setErpMode(writeErpDeploymentMode(mode));
                            }}
                          >
                            {erpDeploymentCopy(mode).title}
                            {mode === "both" ? " · advanced" : ""}
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>
                ) : null}

                <section className="tm-billing-block">
                  <header className="tm-billing-head">
                    <p className="card-label">Self-hosted</p>
                    <h2>On-Premise ERP</h2>
                    <p className="tm-billing-lead">
                      Run IMS, BOS, or the Suite on your own server. Use the kit to install, move data safely between
                      Cloud and On-Premise, and manage server licenses here.
                    </p>
                  </header>
                  <OnPremPricingCards
                    pricing={subscription ? subscription.onpremPricing ?? null : undefined}
                    heading="On-Premise price list"
                    subheading="Pick IMS, BOS, or Suite. Optional support and services are listed separately."
                  />
                  <ErpInstallKitCard />
                  {billingAllowed ? (
                    <>
                      <TenantMigrationWizard surface="saas" compact />
                      <DrPlaybookPanel surface="saas" compact />
                    </>
                  ) : null}
                  <OnPremLicensesPanel annualDurationDays={policy.annualDurationDays} />
                </section>

                <section className="tm-billing-block">
                  <CatalogPlansPanel
                    plans={subscription.plans ?? []}
                    currentAccessMode={subscription.accessMode}
                    billingCycle={effectiveBillingCycle}
                    annualMonths={policy.defaultAnnualMonths}
                  />
                </section>

                {policy.showTierComparisonMatrix ? (
                  <section className="tm-billing-block">
                    <CategoryTierComparison
                      currentCategory={userCategory}
                      branchCount={subscription.branchCount ?? user?.branches?.length ?? 1}
                      billingCycle={effectiveBillingCycle}
                      onSelectCycle={handleCycleChange}
                      annualMonths={policy.defaultAnnualMonths}
                      gstRatePct={policy.gstRatePct}
                      gstPricingMode={policy.gstPricingMode}
                      sacCode={policy.sacCode}
                      categoryDiscountPct={policy.categoryDiscountPct}
                      enterpriseMinBranches={policy.enterpriseMinBranches}
                      stackEarlyRenewalDays={policy.stackEarlyRenewalDays}
                      annualEnabled={policy.annualEnabled}
                    />
                  </section>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
