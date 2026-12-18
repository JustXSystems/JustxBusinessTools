import { Router } from "express";
import { BRAND_DEFAULTS } from "@jbt/shared";
import { pool } from "../db.js";
import { getConfiguredProviderName, getPaymentProvider } from "../lib/payments/index.js";
import { getActiveOrgId, getActiveProfileId, getActiveUserId } from "../lib/request-context.js";
import { requireBilling } from "../middleware/require-billing.js";
import { computeErpEditions, erpProductOfTool, type ErpEditions } from "../lib/erp-editions.js";
import { ensureAutoOnPremLicenseForPurchase } from "../lib/onprem-installer.js";
import { listOnPremLicenses } from "../lib/onprem-licenses.js";
import { listActiveOnPremToolIds } from "../lib/onprem-tool-licenses.js";
import { recordSaasTransaction } from "../lib/payments/saas.js";
import { cancelSubscription, getSubscription } from "../lib/subscription.js";
import { listCatalogPlans, publicPlanPayload } from "../lib/subscription-plans.js";
import { buildUpiIntent, getUpiPayee, publicPayee } from "../lib/upi/config.js";
import { createClaim, getLatestClaimForOrg, publicPendingClaimPayload } from "../lib/upi/claims.js";
import { parseToolIds, quoteToolCart, listToolSkus } from "../lib/tool-skus.js";
import {
  catalogPayload,
  grantFreeToolLicenses,
  isFreeSku,
  licensedToolIdSet,
  listActiveLicenses,
  listProfileEntitlements,
  paidNonExpiringToolIdSet,
  trialConsumedToolIdSet,
} from "../lib/tool-licenses.js";
import {
  activateToolCommerce,
  deactivateToolCommerce,
  normalizeErpDeploymentMode,
} from "../lib/commerce.js";
import {
  alignOrgItemPricesWithSkus,
  createCheckoutIntent,
  listSubscriptionItems,
} from "../lib/subscription-items.js";
import {
  listAvailableProductBundles,
  publicBundlePayload,
  quoteBundleCart,
  type BundleCartQuote,
} from "../lib/product-bundles.js";
import {
  ensureOrgToolCatalog,
  filterMarketCatalogByPlacementLive,
  listOrgCatalog,
  liveOrgCatalogToolIds,
} from "../lib/home-tools.js";
import { type CartQuote } from "../lib/tool-skus.js";
import {
  normalizeBillingCycle,
  periodEndForCycle,
  recommendPackForSelection,
  resolveUserCategory,
  type BillingCycle,
} from "../lib/pricing-engine.js";
import { isValidGstin, normalizeGstin } from "../lib/gstin.js";
import { getToolPersonalUsageMap } from "../lib/config/tool-personal-usage.js";
import {
  buildWorkspaceUsageTelemetry,
  fetchProfileRecordCounts,
} from "../lib/usage-summary.js";
import {
  countOrgPromoRedemptions,
  evaluatePromoCode,
  getPromoCode,
  listEligiblePublicPromos,
  normalizePromoCode,
  recordPromoRedemption,
} from "../lib/promo-codes.js";
import {
  applyCategoryDiscountInr,
  applyCommerceGst,
  enforcePromoPolicyGuardrails,
  getCommercePolicy,
  pricingOptsFromPolicy,
} from "../lib/config/commerce-policy.js";
import {
  applyOnPremListPricesToLines,
  getOnPremPricing,
  onPremSelfServeBlockReasonForModes,
  parseErpModesByTool,
  publicOnPremPricing,
  serializeErpModesByTool,
  type ErpMode,
} from "../lib/config/onprem-pricing.js";
import {
  notifyCheckoutStarted,
  notifyPaymentOutcome,
  notifySubscriptionActivated,
  notifySubscriptionCancelled,
} from "../lib/notification-billing.js";

const router = Router();

/** IMS / BOS Cloud-SaaS vs On-Premise holdings for the active org. Never fails the page: falls back to SaaS-only. */
async function loadErpEditions(
  orgId: number | null,
  licenses: ReadonlyArray<{ toolId: string; periodEnd?: string | Date | null }>,
): Promise<ErpEditions[]> {
  let onprem: Awaited<ReturnType<typeof listOnPremLicenses>> = [];
  if (orgId) {
    try {
      onprem = await listOnPremLicenses({ organizationId: orgId });
    } catch (err) {
      console.warn("[subscription] on-prem licences unavailable:", err);
    }
  }
  return computeErpEditions(licenses, onprem);
}

function isBundleQuote(quote: CartQuote | BundleCartQuote): quote is BundleCartQuote {
  return "bundleId" in quote && typeof quote.bundleId === "string" && quote.bundleId.length > 0;
}

async function listEnabledGateways(orgId: number) {
  try {
    const [rows] = await pool.query(
      `SELECT id, provider, display_name, mode FROM payment_gateways
       WHERE organization_id = :orgId AND enabled = 1 ORDER BY id`,
      { orgId },
    );
    return (Array.isArray(rows) ? rows : []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: Number(r.id),
        provider: String(r.provider),
        displayName: String(r.display_name),
        mode: String(r.mode),
        methods:
          String(r.provider).toLowerCase() === "stripe"
            ? ["debit", "credit"]
            : ["upi", "debit", "credit"],
      };
    });
  } catch (err) {
    console.warn("[subscription] listEnabledGateways:", err);
    return [];
  }
}

async function fetchProfileCategoryMeta(profileId: number, orgId: number) {
  try {
    const [profileQuery, countQuery, commercePolicy] = await Promise.all([
      pool.query(`SELECT gstin, business_name FROM business_profiles WHERE id = :id LIMIT 1`, {
        id: profileId,
      }),
      pool.query(`SELECT COUNT(*) AS cnt FROM business_profiles WHERE organization_id = :orgId`, {
        orgId,
      }),
      getCommercePolicy(),
    ]);
    const profileRows = profileQuery[0];
    const countRows = countQuery[0];
    const pRow = Array.isArray(profileRows)
      ? (profileRows[0] as { gstin?: string | null; business_name?: string | null } | undefined)
      : undefined;
    const cRow = Array.isArray(countRows)
      ? (countRows[0] as { cnt?: number } | undefined)
      : undefined;
    const rawGstin = normalizeGstin(pRow?.gstin);
    const hasGstin = isValidGstin(rawGstin);
    const branchCount = Math.max(1, Number(cRow?.cnt ?? 1) || 1);
    return {
      gstin: hasGstin ? rawGstin : null,
      hasGstin,
      branchCount,
      businessName: pRow?.business_name ? String(pRow.business_name) : null,
      userCategory: resolveUserCategory({
        gstin: rawGstin,
        branchCount,
        enterpriseMinBranches: commercePolicy.enterpriseMinBranches,
      }),
    };
  } catch {
    return {
      gstin: null,
      hasGstin: false,
      branchCount: 1,
      businessName: null,
      userCategory: "business" as const,
    };
  }
}

type QuoteWithSuite = (CartQuote | BundleCartQuote) & {
  suiteApplied?: boolean;
  suiteSavingsInr?: number;
};

async function quoteForProfile(
  profileId: number,
  toolIds: string[],
  bundleId?: string,
  billingCycle: BillingCycle = "month",
  orgId?: number,
  erpDeploymentMode?: ReturnType<typeof normalizeErpDeploymentMode>,
  modesByToolId?: Record<string, ErpMode>,
): Promise<QuoteWithSuite> {
  const commercePolicy = await getCommercePolicy();
  const policyOpts = pricingOptsFromPolicy(commercePolicy);
  const blocked = await paidNonExpiringToolIdSet(profileId, orgId, {
    renewalWindowDays: commercePolicy.earlyRenewalWindowDays,
  });
  // Already-licensed SKUs may still be quoted when the cart asks for another plane (erpModes).
  const allowPlaneAdd = new Set<string>();
  for (const id of toolIds) {
    const per = modesByToolId?.[id];
    const m = per ?? erpDeploymentMode ?? null;
    if (m === "onprem" || m === "saas" || m === "both") allowPlaneAdd.add(id);
  }
  const quote: QuoteWithSuite = bundleId
    ? await quoteBundleCart(bundleId, blocked, billingCycle, policyOpts)
    : await quoteToolCart(toolIds, blocked, billingCycle, policyOpts, allowPlaneAdd);
  const mode = erpDeploymentMode ?? null;
  const hasPerTool = Boolean(modesByToolId && Object.keys(modesByToolId).length > 0);
  if ((!mode || mode === "saas") && !hasPerTool) {
    return { ...quote, suiteApplied: false, suiteSavingsInr: 0 };
  }
  const pricing = await getOnPremPricing();
  const adjusted = applyOnPremListPricesToLines(quote.lines, {
    mode,
    modesByToolId,
    cycle: quote.billingCycle,
    pricing,
  });
  if (!adjusted.applied) {
    return { ...quote, suiteApplied: false, suiteSavingsInr: 0 };
  }
  return {
    ...quote,
    lines: adjusted.lines,
    totalInr: adjusted.totalInr,
    annualSavingsInr: adjusted.annualSavingsInr,
    suiteApplied: adjusted.suiteApplied,
    suiteSavingsInr: adjusted.suiteSavingsInr,
  };
}

router.get("/", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  try {
    const profileId = getActiveProfileId();
    const orgId = getActiveOrgId();
    // Keep active MRR lines on current SKU list prices (trials stay 0).
    try {
      await alignOrgItemPricesWithSkus(orgId);
    } catch (err) {
      console.warn("[subscription] alignOrgItemPricesWithSkus:", err);
    }

    const settled = await Promise.allSettled([
      getSubscription(profileId),
      listCatalogPlans(),
      getUpiPayee(),
      getLatestClaimForOrg(orgId),
      listEnabledGateways(orgId),
      listToolSkus(),
      listActiveLicenses(profileId),
      listSubscriptionItems(orgId),
      listAvailableProductBundles(),
      trialConsumedToolIdSet(profileId),
      listProfileEntitlements(profileId),
      fetchProfileRecordCounts(profileId),
      fetchProfileCategoryMeta(profileId, orgId),
    ]);

    const logRejected = (label: string, idx: number) => {
      const r = settled[idx];
      if (r.status === "rejected") console.error(`[subscription] ${label}:`, r.reason);
    };
    logRejected("getSubscription", 0);
    logRejected("listCatalogPlans", 1);
    logRejected("getUpiPayee", 2);
    logRejected("getLatestClaimForOrg", 3);
    logRejected("listEnabledGateways", 4);
    logRejected("listToolSkus", 5);
    logRejected("listActiveLicenses", 6);
    logRejected("listSubscriptionItems", 7);
    logRejected("listAvailableProductBundles", 8);
    logRejected("trialConsumedToolIdSet", 9);
    logRejected("listProfileEntitlements", 10);
    logRejected("fetchProfileRecordCounts", 11);
    logRejected("fetchProfileCategoryMeta", 12);

    const subscription =
      settled[0].status === "fulfilled"
        ? settled[0].value
        : {
            businessProfileId: profileId,
            planId: "free",
            planName: "Freemium",
            status: "active" as const,
            currentPeriodStart: null,
            currentPeriodEnd: null,
            paymentProvider: null,
            externalSubscriptionId: null,
            externalCustomerId: null,
            recordLimit: 28,
            accessMode: "limited" as const,
            isUnlimited: false,
            isPro: false,
          };
    if (settled[0].status === "rejected") {
      res.status(500).json({
        error:
          settled[0].reason instanceof Error
            ? settled[0].reason.message
            : "Could not load subscription",
      });
      return;
    }

    const plans = settled[1].status === "fulfilled" ? settled[1].value : [];
    const payee =
      settled[2].status === "fulfilled"
        ? settled[2].value
        : { enabled: false, vpa: "", payeeName: BRAND_DEFAULTS.legalName, merchantCode: "" };
    const claim = settled[3].status === "fulfilled" ? settled[3].value : null;
    const gateways = settled[4].status === "fulfilled" ? settled[4].value : [];
    let skus = settled[5].status === "fulfilled" ? settled[5].value : [];
    const licenses = settled[6].status === "fulfilled" ? settled[6].value : [];
    const items = settled[7].status === "fulfilled" ? settled[7].value : [];
    const packs = settled[8].status === "fulfilled" ? settled[8].value : [];
    const trialConsumed =
      settled[9].status === "fulfilled" ? settled[9].value : new Set<string>();
    const entitlements = settled[10].status === "fulfilled" ? settled[10].value : [];
    const recordCounts = settled[11].status === "fulfilled" ? settled[11].value : {};
    const profileMeta =
      settled[12].status === "fulfilled"
        ? settled[12].value
        : {
            gstin: null,
            hasGstin: false,
            branchCount: 1,
            businessName: null,
            userCategory: "business" as const,
          };

    if (settled[5].status === "rejected") {
      res.status(500).json({
        error:
          settled[5].reason instanceof Error
            ? settled[5].reason.message
            : "Could not load tool catalog",
      });
      return;
    }

    let personalUsageMap: Record<string, boolean> = {};
    try {
      personalUsageMap = await getToolPersonalUsageMap(skus.map((s) => s.toolId));
    } catch {
      /* fallback empty */
    }
    const [commercePolicy, onpremPricingRaw] = await Promise.all([getCommercePolicy(), getOnPremPricing()]);
    const onpremPricing = publicOnPremPricing(onpremPricingRaw);

    const usageTelemetry = buildWorkspaceUsageTelemetry({
      skus,
      licenses,
      entitlements,
      billingItems: items,
      recordCounts,
      freemiumRecordLimit: subscription.recordLimit ?? 28,
      nearLimitThresholdPct: commercePolicy.nearLimitThresholdPct,
      earlyRenewalWindowDays: commercePolicy.earlyRenewalWindowDays,
    });

    const licensed = new Set(licenses.map((l) => l.toolId));
    const saasUntilByTool: Record<string, string | null> = {};
    for (const l of licenses) {
      saasUntilByTool[l.toolId] = l.periodEnd
        ? new Date(l.periodEnd).toISOString()
        : null;
    }
    const erpEditions = await loadErpEditions(orgId, licenses);
    let onPremToolIds: string[] = [];
    if (orgId) {
      try {
        onPremToolIds = await listActiveOnPremToolIds(pool, orgId);
      } catch {
        /* optional */
      }
    }
    // Tool Market shows every Admin → Tools → Visible on home → Live tool (Hidden is final).
    // Seed missing Placement rows first — Admin UI treated missing as Live, but market requires available=1.
    let orgCat: Awaited<ReturnType<typeof listOrgCatalog>> = [];
    try {
      await ensureOrgToolCatalog(orgId);
      orgCat = await listOrgCatalog(orgId);
    } catch {
      /* catalog table optional */
    }
    const livePlacementIds = liveOrgCatalogToolIds(orgCat);
    // Ensure every Live tool has a commercial SKU so it can appear and be licensed/bought.
    const skuIds = new Set(skus.map((s) => s.toolId));
    const missingLive = [...livePlacementIds].filter((id) => !skuIds.has(id));
    if (missingLive.length > 0) {
      try {
        const { upsertToolSku } = await import("../lib/tool-skus.js");
        for (const toolId of missingLive) {
          const row = orgCat.find((t) => t.id === toolId);
          await upsertToolSku(toolId, {
            name: toolId,
            category: row?.groupName ?? "General",
            available: true,
            priceInr: 0,
            includedFree: false,
          });
        }
        skus = await listToolSkus();
      } catch {
        /* commercial catalog optional */
      }
    }
    const pendingClaim =
      claim && (claim.status === "pending" || claim.status === "rejected")
        ? publicPendingClaimPayload(claim)
        : null;

    const fullCatalog = catalogPayload(skus, licensed, trialConsumed, {
      personalUsageMap,
      usageByTool: usageTelemetry.byTool,
      erpEditions,
      onPremToolIds,
      saasUntilByTool,
      pricingPolicy: pricingOptsFromPolicy(commercePolicy),
    });
    const marketCatalog = filterMarketCatalogByPlacementLive(fullCatalog, orgCat);

    res.json({
      ...subscription,
      provider: "upi",
      userCategory: profileMeta.userCategory,
      hasGstin: profileMeta.hasGstin,
      gstin: profileMeta.gstin,
      branchCount: profileMeta.branchCount,
      plans: plans.filter((p) => p.available).map(publicPlanPayload),
      catalog: marketCatalog,
      erpEditions,
      packs: packs
        .map((p) =>
          publicBundlePayload(p, {
            skus,
            personalUsageMap,
            policy: pricingOptsFromPolicy(commercePolicy),
          }),
        )
        .filter((p) => p.toolIds.every((id) => livePlacementIds.has(id))),
      licenses,
      licensedToolIds: [...licensed],
      billingItems: items,
      mrrInr: items.reduce((sum, i) => sum + i.unitPriceInr * (i.quantity || 1), 0),
      usageSummary: usageTelemetry.summary,
      usageByTool: usageTelemetry.byTool,
      upi: {
        ...publicPayee(payee),
        amountInr: 0,
        intent: null,
      },
      pendingClaim,
      latestClaim: claim ? publicPendingClaimPayload(claim) : null,
      gateways,
      commercePolicy,
      onpremPricing,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[subscription] GET / failed:", err);
    res.status(500).json({
      error: err instanceof Error ? err.message : "Could not load subscription",
    });
  }
});

router.get("/history", async (_req, res) => {
  try {
    const orgId = getActiveOrgId();
    const profileId = getActiveProfileId();
    const [profileMeta, skus] = await Promise.all([
      fetchProfileCategoryMeta(profileId, orgId),
      listToolSkus(),
    ]);
    const nameById = new Map(skus.map((s) => [s.toolId, s.name]));

    const entries: Array<{
      id: string;
      kind: "upi_claim" | "gateway_txn";
      reference: string;
      status: string;
      amountInr: number;
      billingCycle: BillingCycle;
      provider: string;
      toolIds: string[];
      toolNames: string[];
      payerName: string | null;
      payerEmail: string | null;
      occurredAt: string;
      reviewNote: string | null;
    }> = [];

    const seenUtrs = new Set<string>();
    try {
      const [claimRows] = await pool.query(
        `SELECT id, utr, status, amount_inr, billing_cycle, tool_ids, payer_name, payer_email,
                review_note, created_at
         FROM upi_payment_claims
         WHERE organization_id = :orgId
         ORDER BY created_at DESC LIMIT 50`,
        { orgId },
      );
      for (const row of Array.isArray(claimRows) ? claimRows : []) {
        const r = row as Record<string, unknown>;
        const toolIds = parseToolIds(r.tool_ids);
        const ref = String(r.utr ?? "");
        if (ref) seenUtrs.add(ref.toUpperCase());
        entries.push({
          id: `upi:${r.id}`,
          kind: "upi_claim",
          reference: ref,
          status: String(r.status ?? "pending"),
          amountInr: Number(r.amount_inr ?? 0),
          billingCycle: normalizeBillingCycle(r.billing_cycle),
          provider: "upi",
          toolIds,
          toolNames: toolIds.map((id) => nameById.get(id) ?? id),
          payerName: r.payer_name ? String(r.payer_name) : null,
          payerEmail: r.payer_email ? String(r.payer_email) : null,
          occurredAt: String(r.created_at ?? ""),
          reviewNote: r.review_note ? String(r.review_note) : null,
        });
      }
    } catch {
      /* table may not exist yet */
    }

    try {
      const { ensurePaymentTxnIdempotency } = await import("../lib/payments/saas.js");
      await ensurePaymentTxnIdempotency();
      const [txnRows] = await pool.query(
        `SELECT id, provider, external_id, type, status, amount_inr, occurred_at, billing_cycle
         FROM payment_transactions
         WHERE organization_id = :orgId AND type = 'subscription_charge'
         ORDER BY occurred_at DESC LIMIT 50`,
        { orgId },
      );
      for (const row of Array.isArray(txnRows) ? txnRows : []) {
        const r = row as Record<string, unknown>;
        const ref = String(r.external_id ?? `TXN-${r.id}`);
        if (String(r.provider) === "upi" && seenUtrs.has(ref.toUpperCase())) continue;
        entries.push({
          id: `txn:${r.id}`,
          kind: "gateway_txn",
          reference: ref,
          status: String(r.status ?? "success"),
          amountInr: Number(r.amount_inr ?? 0),
          billingCycle: normalizeBillingCycle(r.billing_cycle),
          provider: String(r.provider ?? "card"),
          toolIds: [],
          toolNames: [],
          payerName: null,
          payerEmail: null,
          occurredAt: String(r.occurred_at ?? ""),
          reviewNote: null,
        });
      }
    } catch {
      /* table may not exist yet */
    }

    entries.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
    res.json({
      entries: entries.slice(0, 50),
      account: {
        businessName: profileMeta.businessName,
        gstin: profileMeta.gstin,
        hasGstin: profileMeta.hasGstin,
        userCategory: profileMeta.userCategory,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Could not load billing history" });
  }
});

router.get("/quote", async (req, res) => {
  try {
    const profileId = getActiveProfileId();
    const orgId = getActiveOrgId();
    const commercePolicy = await getCommercePolicy();
    const bundleId = String(req.query.bundleId ?? req.query.pack ?? "").trim();
    const requestedCycle = normalizeBillingCycle(req.query.cycle ?? req.query.billingCycle);
    const billingCycle = commercePolicy.annualEnabled ? requestedCycle : "month";
    const promoCodeRaw = normalizePromoCode(req.query.promo ?? req.query.promoCode);
    const toolIds = parseToolIds(req.query.tools ?? req.query.toolIds);
    const erpDeploymentMode = normalizeErpDeploymentMode(req.query.erpMode ?? req.query.erpDeploymentMode);
    const modesByToolId = parseErpModesByTool(req.query.erpModes ?? req.query.erpModesByTool);
    const quote = await quoteForProfile(
      profileId,
      toolIds,
      bundleId || undefined,
      billingCycle,
      orgId,
      erpDeploymentMode,
      modesByToolId,
    );
    const [payee, skus, packs, blockedPaid, profileMeta] = await Promise.all([
      getUpiPayee(),
      listToolSkus(),
      listAvailableProductBundles(),
      paidNonExpiringToolIdSet(profileId, orgId, {
        renewalWindowDays: commercePolicy.earlyRenewalWindowDays,
      }),
      fetchProfileCategoryMeta(profileId, orgId),
    ]);
    let personalUsageMap: Record<string, boolean> = {};
    try {
      personalUsageMap = await getToolPersonalUsageMap(skus.map((s) => s.toolId));
    } catch {
      /* fallback */
    }
    const recommendedPack =
      commercePolicy.autoSavePackNudgeEnabled && !bundleId && toolIds.length > 0
        ? recommendPackForSelection({
            selectedToolIds: toolIds,
            licensedToolIds: blockedPaid,
            skus,
            packs,
            cycle: billingCycle,
            userCategory: profileMeta.userCategory,
            personalUsageMap,
          })
        : null;

    const catDisc = applyCategoryDiscountInr(
      quote.totalInr,
      profileMeta.userCategory,
      commercePolicy,
    );
    const subtotalInr = catDisc.finalInr;
    let finalTotalInr = subtotalInr;
    let promo: {
      code: string;
      description: string | null;
      discountInr: number;
      label: string;
    } | null = null;
    let promoError: string | null = null;

    if (promoCodeRaw) {
      if (!commercePolicy.promosEnabled) {
        promoError = "Promo codes are currently disabled";
      } else {
        const [promoRow, orgRedemptionsCount] = await Promise.all([
          getPromoCode(promoCodeRaw),
          countOrgPromoRedemptions(promoCodeRaw, orgId),
        ]);
        const evalRes = evaluatePromoCode(promoRow, {
          subtotalInr,
          userCategory: profileMeta.userCategory,
          billingCycle,
          orgRedemptionsCount,
        });
        if (evalRes.ok) {
          const guard = enforcePromoPolicyGuardrails({
            policy: commercePolicy,
            isPack: Boolean(bundleId),
            billingCycle,
            subtotalInr,
            baseListPriceInr: isBundleQuote(quote) ? quote.listPriceInr : quote.totalInr,
            rawDiscountInr: evalRes.discountInr,
          });
          if (!guard.allowed) {
            promoError = guard.error;
          } else {
            finalTotalInr = Math.max(0, subtotalInr - guard.discountInr);
            promo = {
              code: evalRes.code,
              description: evalRes.description,
              discountInr: guard.discountInr,
              label: guard.capped ? `${evalRes.label} (capped)` : evalRes.label,
            };
          }
        } else {
          promoError = evalRes.error;
        }
      }
    }

    const gst = applyCommerceGst({
      netInr: finalTotalInr,
      policy: commercePolicy,
      hasGstin: profileMeta.hasGstin,
    });
    finalTotalInr = gst.payableInr;

    const availablePromos =
      commercePolicy.promosEnabled &&
      commercePolicy.showFeaturedPromoChips &&
      commercePolicy.maxFeaturedPromoChips > 0 &&
      (!bundleId || commercePolicy.allowPromoOnPacks) &&
      (billingCycle !== "year" || commercePolicy.allowPromoOnAnnual)
        ? (
            await listEligiblePublicPromos({
              orgId,
              subtotalInr,
              userCategory: profileMeta.userCategory,
              billingCycle,
            })
          ).slice(0, commercePolicy.maxFeaturedPromoChips)
        : [];

    const cycleSuffix = billingCycle === "year" ? " (1Y)" : "";
    const label = isBundleQuote(quote)
      ? `${BRAND_DEFAULTS.appName} ${quote.packName}${cycleSuffix}`.slice(0, 50)
      : `${BRAND_DEFAULTS.appName} ${quote.lines.length} tool${quote.lines.length === 1 ? "" : "s"}${cycleSuffix}`.slice(0, 50);
    const onpremPricingForGate = await getOnPremPricing();
    const onpremQuoteRequired = onPremSelfServeBlockReasonForModes(
      quote.lines.map((l) => l.toolId),
      {
        mode: erpDeploymentMode,
        modesByToolId,
        cycle: billingCycle,
        pricing: onpremPricingForGate,
      },
    );
    res.json({
      ...quote,
      subtotalInr,
      preTaxInr: gst.preTaxInr,
      gstInr: gst.gstInr,
      gstPricingMode: gst.gstPricingMode,
      totalInr: finalTotalInr,
      categoryDiscountInr: catDisc.discountInr,
      categoryDiscountPct: catDisc.discountPct,
      promo,
      promoError,
      availablePromos,
      recommendedPack,
      suiteApplied: Boolean(quote.suiteApplied),
      suiteSavingsInr: Math.max(0, Number(quote.suiteSavingsInr ?? 0)),
      onpremQuoteRequired: onpremQuoteRequired ?? null,
      upi: onpremQuoteRequired
        ? null
        : {
            ...publicPayee(payee),
            amountInr: finalTotalInr,
            intent: payee.enabled && payee.vpa ? buildUpiIntent(payee, finalTotalInr, label) : null,
          },
    });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: err instanceof Error ? err.message : "Could not quote cart" });
  }
});

router.post("/upi-claims", requireBilling, async (req, res) => {
  try {
    const profileId = getActiveProfileId();
    const orgId = getActiveOrgId();
    const commercePolicy = await getCommercePolicy();
    const bundleId = String(req.body?.bundleId ?? req.body?.packId ?? "").trim();
    const requestedCycle = normalizeBillingCycle(req.body?.billingCycle ?? req.body?.cycle);
    const billingCycle = commercePolicy.annualEnabled ? requestedCycle : "month";
    const promoCodeRaw = normalizePromoCode(req.body?.promoCode ?? req.body?.promo);
    const toolIds = parseToolIds(req.body?.toolIds ?? req.body?.tools);
    const erpDeploymentMode = normalizeErpDeploymentMode(req.body?.erpDeploymentMode);
    const modesByToolId = parseErpModesByTool(req.body?.erpModes ?? req.body?.erpModesByTool);
    const [quote, profileMeta, onpremPricing] = await Promise.all([
      quoteForProfile(
        profileId,
        toolIds,
        bundleId || undefined,
        billingCycle,
        orgId,
        erpDeploymentMode,
        modesByToolId,
      ),
      fetchProfileCategoryMeta(profileId, orgId),
      getOnPremPricing(),
    ]);
    const onpremBlock = onPremSelfServeBlockReasonForModes(quote.lines.map((l) => l.toolId), {
      mode: erpDeploymentMode,
      modesByToolId,
      cycle: billingCycle,
      pricing: onpremPricing,
    });
    if (onpremBlock) {
      res.status(400).json({ error: onpremBlock });
      return;
    }
    const catDisc = applyCategoryDiscountInr(
      quote.totalInr,
      profileMeta.userCategory,
      commercePolicy,
    );
    let finalTotalInr = catDisc.finalInr;
    let appliedPromoNote =
      catDisc.discountInr > 0
        ? `[${profileMeta.userCategory} -${catDisc.discountPct}%: -₹${catDisc.discountInr}]`
        : "";
    let appliedPromoDiscount = 0;
    if (promoCodeRaw) {
      if (!commercePolicy.promosEnabled) {
        res.status(400).json({ error: "Promo codes are currently disabled" });
        return;
      }
      const [promoRow, orgRedemptionsCount] = await Promise.all([
        getPromoCode(promoCodeRaw),
        countOrgPromoRedemptions(promoCodeRaw, orgId),
      ]);
      const evalRes = evaluatePromoCode(promoRow, {
        subtotalInr: catDisc.finalInr,
        userCategory: profileMeta.userCategory,
        billingCycle,
        orgRedemptionsCount,
      });
      if (!evalRes.ok) {
        res.status(400).json({ error: evalRes.error });
        return;
      }
      const guard = enforcePromoPolicyGuardrails({
        policy: commercePolicy,
        isPack: Boolean(bundleId),
        billingCycle,
        subtotalInr: catDisc.finalInr,
        baseListPriceInr: isBundleQuote(quote) ? quote.listPriceInr : quote.totalInr,
        rawDiscountInr: evalRes.discountInr,
      });
      if (!guard.allowed) {
        res.status(400).json({ error: guard.error });
        return;
      }
      finalTotalInr = Math.max(0, catDisc.finalInr - guard.discountInr);
      appliedPromoDiscount = guard.discountInr;
      appliedPromoNote = [appliedPromoNote, `[Promo ${evalRes.code}: -₹${guard.discountInr}]`]
        .filter(Boolean)
        .join(" ");
    }
    const gst = applyCommerceGst({
      netInr: finalTotalInr,
      policy: commercePolicy,
      hasGstin: profileMeta.hasGstin,
    });
    finalTotalInr = gst.payableInr;
    const payerEmail = String(req.body?.payerEmail ?? "").trim();
    const payerName = String(req.body?.payerName ?? "").trim();
    const utr = String(req.body?.utr ?? "").trim();
    if (!payerEmail || !payerName || !utr) {
      res.status(400).json({ error: "Name, email, and UPI/UTR reference are required" });
      return;
    }
    const [orgRows] = await pool.query(`SELECT name FROM organizations WHERE id = :id`, {
      id: orgId,
    });
    const orgName = Array.isArray(orgRows)
      ? String((orgRows[0] as { name?: string } | undefined)?.name ?? "")
      : "";
    const rawNotes = req.body?.notes ? String(req.body.notes).trim() : "";
    const erpModeNote = erpDeploymentMode ? `[erpMode:${erpDeploymentMode}]` : "";
    const erpModesSerialized = serializeErpModesByTool(modesByToolId);
    const erpModesNote = erpModesSerialized ? `[erpModes:${erpModesSerialized}]` : "";
    const suiteNote = quote.suiteApplied ? "[suiteApplied:1]" : "";
    const combinedNotes =
      [appliedPromoNote, erpModeNote, erpModesNote, suiteNote, rawNotes].filter(Boolean).join(" ") ||
      null;
    const claim = await createClaim({
      orgId,
      userId: getActiveUserId(),
      profileId,
      planId: bundleId ? `pack:${bundleId}` : "cart",
      toolIds: quote.lines.map((l) => l.toolId),
      billingCycle,
      amountInr: finalTotalInr,
      payerName,
      payerEmail,
      payerPhone: req.body?.payerPhone ?? null,
      payerUpi: req.body?.payerUpi ?? null,
      utr,
      paidAt: req.body?.paidAt ?? null,
      notes: combinedNotes,
      orgName,
    });
    // Promo redemption is recorded only when the claim is approved (see reviewClaim).
    res.status(201).json({
      claim,
      message: `Submitted. ${BRAND_DEFAULTS.appName} will verify this UPI payment and notify you.`,
    });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: err instanceof Error ? err.message : "Could not submit claim" });
  }
});

router.post("/checkout", requireBilling, async (req, res) => {
  try {
    const profileId = getActiveProfileId();
    const orgId = getActiveOrgId();
    const existingClaim = await getLatestClaimForOrg(orgId);
    if (existingClaim?.status === "pending") {
      res.status(409).json({
        error: `A payment is already waiting for ${BRAND_DEFAULTS.appName} verification`,
        pendingClaim: publicPendingClaimPayload(existingClaim),
      });
      return;
    }
    const commercePolicy = await getCommercePolicy();
    const bundleId = String(req.body?.bundleId ?? req.body?.packId ?? "").trim();
    const requestedCycle = normalizeBillingCycle(req.body?.billingCycle ?? req.body?.cycle);
    const billingCycle = commercePolicy.annualEnabled ? requestedCycle : "month";
    const promoCodeRaw = normalizePromoCode(req.body?.promoCode ?? req.body?.promo);
    const toolIds = parseToolIds(req.body?.toolIds ?? req.body?.tools);
    const erpDeploymentMode = normalizeErpDeploymentMode(req.body?.erpDeploymentMode);
    const modesByToolId = parseErpModesByTool(req.body?.erpModes ?? req.body?.erpModesByTool);
    let checkoutLiveIds = new Set<string>();
    try {
      checkoutLiveIds = liveOrgCatalogToolIds(await listOrgCatalog(orgId));
    } catch {
      /* catalog optional */
    }
    const hiddenCheckout = toolIds.filter((id) => !checkoutLiveIds.has(id));
    if (hiddenCheckout.length > 0) {
      res.status(400).json({
        error: `Tool(s) are Hidden in Admin → Tools → Visible on home: ${hiddenCheckout.join(", ")}`,
      });
      return;
    }
    const [quote, profileMeta, onpremPricing] = await Promise.all([
      quoteForProfile(
        profileId,
        toolIds,
        bundleId || undefined,
        billingCycle,
        orgId,
        erpDeploymentMode,
        modesByToolId,
      ),
      fetchProfileCategoryMeta(profileId, orgId),
      getOnPremPricing(),
    ]);
    const onpremBlock = onPremSelfServeBlockReasonForModes(quote.lines.map((l) => l.toolId), {
      mode: erpDeploymentMode,
      modesByToolId,
      cycle: billingCycle,
      pricing: onpremPricing,
    });
    if (onpremBlock) {
      res.status(400).json({ error: onpremBlock });
      return;
    }
    const catDisc = applyCategoryDiscountInr(
      quote.totalInr,
      profileMeta.userCategory,
      commercePolicy,
    );
    let finalTotalInr = catDisc.finalInr;
    let appliedPromoDiscount = 0;
    if (promoCodeRaw) {
      if (!commercePolicy.promosEnabled) {
        res.status(400).json({ error: "Promo codes are currently disabled" });
        return;
      }
      const [promoRow, orgRedemptionsCount] = await Promise.all([
        getPromoCode(promoCodeRaw),
        countOrgPromoRedemptions(promoCodeRaw, orgId),
      ]);
      const evalRes = evaluatePromoCode(promoRow, {
        subtotalInr: catDisc.finalInr,
        userCategory: profileMeta.userCategory,
        billingCycle,
        orgRedemptionsCount,
      });
      if (!evalRes.ok) {
        res.status(400).json({ error: evalRes.error });
        return;
      }
      const guard = enforcePromoPolicyGuardrails({
        policy: commercePolicy,
        isPack: Boolean(bundleId),
        billingCycle,
        subtotalInr: catDisc.finalInr,
        baseListPriceInr: isBundleQuote(quote) ? quote.listPriceInr : quote.totalInr,
        rawDiscountInr: evalRes.discountInr,
      });
      if (!guard.allowed) {
        res.status(400).json({ error: guard.error });
        return;
      }
      finalTotalInr = Math.max(0, catDisc.finalInr - guard.discountInr);
      appliedPromoDiscount = guard.discountInr;
    }
    const gst = applyCommerceGst({
      netInr: finalTotalInr,
      policy: commercePolicy,
      hasGstin: profileMeta.hasGstin,
    });
    finalTotalInr = gst.payableInr;
    const gatewayId = Number(req.body?.gatewayId ?? 0);
    let providerName = getConfiguredProviderName();
    if (gatewayId) {
      const [gwRows] = await pool.query(
        `SELECT provider FROM payment_gateways
         WHERE id = :id AND organization_id = :orgId AND enabled = 1 LIMIT 1`,
        { id: gatewayId, orgId },
      );
      const gw = Array.isArray(gwRows) ? (gwRows[0] as { provider?: string } | undefined) : undefined;
      if (!gw?.provider) {
        res.status(400).json({ error: "Selected payment gateway is not available" });
        return;
      }
      providerName = String(gw.provider);
    }
    let provider;
    try {
      provider = getPaymentProvider(providerName);
    } catch {
      provider = getPaymentProvider("mock");
    }
    const planId = bundleId ? `pack:${bundleId}` : "cart";
    const session = await provider.createCheckoutSession({
      profileId,
      planId,
      amountInr: finalTotalInr,
      toolIds: quote.lines.map((l) => l.toolId),
    });
    await createCheckoutIntent({
      orgId,
      profileId,
      sessionId: session.sessionId,
      toolIds: quote.lines.map((l) => l.toolId),
      amountInr: finalTotalInr,
      provider: provider.name,
      billingCycle,
      erpDeploymentMode,
      erpModesByTool: serializeErpModesByTool(modesByToolId) || null,
      onPremSuiteApplied: Boolean(quote.suiteApplied),
      promoCode: promoCodeRaw || null,
      promoDiscountInr: appliedPromoDiscount,
    });

    const autoComplete = process.env.PAYMENT_AUTO_COMPLETE === "true";
    if (autoComplete && provider.name === "mock") {
      const periodEnd = periodEndForCycle(billingCycle, new Date(), pricingOptsFromPolicy(commercePolicy));
      const tools = quote.lines.map((l) => l.toolId);
      if (promoCodeRaw) {
        await recordPromoRedemption({
          code: promoCodeRaw,
          orgId,
          discountInr: appliedPromoDiscount,
          orderTotalInr: finalTotalInr,
          billingCycle,
        });
      }
      if (bundleId === "all_tools") {
        const { activateAllToolsPack } = await import("../lib/commerce.js");
        await activateAllToolsPack({
          orgId,
          source: "pack",
          externalRef: session.sessionId,
          periodEnd,
        });
      } else {
        await activateToolCommerce({
          profileId,
          orgId,
          toolIds: tools,
          source: bundleId ? "pack" : "card",
          externalRef: session.sessionId,
          periodEnd,
          erpDeploymentMode,
          erpModesByTool: modesByToolId,
          onPremSuiteApplied: Boolean(quote.suiteApplied),
        });
      }
      const { completeCheckoutIntent } = await import("../lib/subscription-items.js");
      await completeCheckoutIntent(session.sessionId);
      await recordSaasTransaction(
        orgId,
        "subscription_charge",
        "success",
        finalTotalInr,
        provider.name,
        session.sessionId,
        undefined,
        undefined,
        billingCycle,
      );
      notifyPaymentOutcome({
        organizationId: orgId,
        success: true,
        amountInr: finalTotalInr,
        provider: provider.name,
        reference: session.sessionId,
      });
      notifySubscriptionActivated({
        organizationId: orgId,
        profileId,
        planId,
        planName: isBundleQuote(quote)
          ? quote.packName
          : `${tools.length} tool license(s)`,
        provider: provider.name,
      });
      const subscription = await getSubscription(profileId);
      res.json({
        ...session,
        activated: true,
        subscription,
        quote: { ...quote, totalInr: finalTotalInr },
      });
      return;
    }

    notifyCheckoutStarted({
      organizationId: orgId,
      amountInr: finalTotalInr,
      toolIds: quote.lines.map((l) => l.toolId),
      provider: provider.name,
    });

    res.json({
      ...session,
      activated: false,
      quote,
      message:
        "Complete card payment on the payment gateway. Tools activate after the provider webhook confirms the charge.",
    });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: err instanceof Error ? err.message : "Checkout failed" });
  }
});

/**
 * Self-serve trial: one per tool per org after any commercial ledger row
 * (trial or paid). Cancelled licenses with no ledger row do not block.
 * Line items stay at ₹0 MRR until a paid activation updates the ledger.
 */
router.post("/trial", requireBilling, async (req, res) => {
  try {
    const orgId = getActiveOrgId();
    const profileId = getActiveProfileId();
    const toolIds = parseToolIds(req.body?.toolIds ?? req.body?.tools ?? req.body?.toolId);
    if (toolIds.length === 0) {
      res.status(400).json({ error: "Select at least one tool for trial" });
      return;
    }

    const [skus, licensed, trialConsumed, commercePolicy, existingItems] = await Promise.all([
      listToolSkus(),
      licensedToolIdSet(profileId),
      trialConsumedToolIdSet(profileId),
      getCommercePolicy(),
      listSubscriptionItems(orgId).catch(() => []),
    ]);
    const activeTrialCount = existingItems.filter((i) => i.source === "trial").length;
    if (
      commercePolicy.maxConcurrentTrialsPerOrg != null &&
      activeTrialCount + toolIds.length > commercePolicy.maxConcurrentTrialsPerOrg
    ) {
      const remainingSlots = Math.max(
        0,
        commercePolicy.maxConcurrentTrialsPerOrg - activeTrialCount,
      );
      res.status(400).json({
        error:
          remainingSlots === 0
            ? `Your workspace reached the maximum of ${commercePolicy.maxConcurrentTrialsPerOrg} concurrent free trial(s).`
            : `You can start at most ${remainingSlots} more concurrent free trial(s) (limit: ${commercePolicy.maxConcurrentTrialsPerOrg}).`,
      });
      return;
    }
    const byId = new Map(skus.map((s) => [s.toolId, s]));
    const eligible: string[] = [];
    const rejected: Array<{ toolId: string; reason: string }> = [];
    let trialLiveIds = new Set<string>();
    try {
      trialLiveIds = liveOrgCatalogToolIds(await listOrgCatalog(orgId));
    } catch {
      /* catalog optional */
    }

    for (const toolId of toolIds) {
      const sku = byId.get(toolId);
      if (!sku) {
        rejected.push({ toolId, reason: "Tool is not available" });
        continue;
      }
      if (!trialLiveIds.has(toolId)) {
        rejected.push({ toolId, reason: "Tool is not Live in Placement" });
        continue;
      }
      if (sku.includedFree) {
        rejected.push({ toolId, reason: "Included tools do not need a trial" });
        continue;
      }
      if (licensed.has(toolId)) {
        rejected.push({ toolId, reason: "Already licensed" });
        continue;
      }
      if (sku.trialDays <= 0) {
        rejected.push({ toolId, reason: "No trial configured for this tool" });
        continue;
      }
      if (trialConsumed.has(toolId)) {
        rejected.push({ toolId, reason: "Trial already used for this tool" });
        continue;
      }
      eligible.push(toolId);
    }

    if (eligible.length === 0) {
      res.status(400).json({
        error: rejected[0]?.reason ?? "No tools eligible for trial",
        rejected,
      });
      return;
    }

    const result = await activateToolCommerce({
      profileId,
      orgId,
      toolIds: eligible,
      source: "trial",
      preferTrial: true,
      externalRef: `trial:${profileId}:${Date.now()}`,
      erpDeploymentMode: normalizeErpDeploymentMode(req.body?.erpDeploymentMode),
    });

    const subscription = await getSubscription(profileId);
    const [freshSkus, freshLicenses, freshConsumed, packs, items, entitlements, recordCounts, profileMeta] =
      await Promise.all([
        listToolSkus(),
        listActiveLicenses(profileId),
        trialConsumedToolIdSet(profileId),
        listAvailableProductBundles(),
        listSubscriptionItems(orgId),
        listProfileEntitlements(profileId),
        fetchProfileRecordCounts(profileId),
        fetchProfileCategoryMeta(profileId, orgId),
      ]);
    let personalUsageMap: Record<string, boolean> = {};
    try {
      personalUsageMap = await getToolPersonalUsageMap(freshSkus.map((s) => s.toolId));
    } catch {
      /* fallback */
    }
    const usageTelemetry = buildWorkspaceUsageTelemetry({
      skus: freshSkus,
      licenses: freshLicenses,
      entitlements,
      billingItems: items,
      recordCounts,
      freemiumRecordLimit: subscription.recordLimit ?? 28,
      nearLimitThresholdPct: commercePolicy.nearLimitThresholdPct,
      earlyRenewalWindowDays: commercePolicy.earlyRenewalWindowDays,
    });
    const licensedSet = new Set(freshLicenses.map((l) => l.toolId));
    const trialSaasUntil: Record<string, string | null> = {};
    for (const l of freshLicenses) {
      trialSaasUntil[l.toolId] = l.periodEnd ? new Date(l.periodEnd).toISOString() : null;
    }
    const erpEditions = await loadErpEditions(orgId, freshLicenses);
    let trialOnPremToolIds: string[] = [];
    if (orgId) {
      try {
        trialOnPremToolIds = await listActiveOnPremToolIds(pool, orgId);
      } catch {
        /* optional */
      }
    }
    let trialOrgCat: Awaited<ReturnType<typeof listOrgCatalog>> = [];
    try {
      trialOrgCat = await listOrgCatalog(orgId);
    } catch {
      /* catalog optional */
    }
    const trialLivePlacement = liveOrgCatalogToolIds(trialOrgCat);
    const trialFullCatalog = catalogPayload(freshSkus, licensedSet, freshConsumed, {
      personalUsageMap,
      usageByTool: usageTelemetry.byTool,
      erpEditions,
      onPremToolIds: trialOnPremToolIds,
      saasUntilByTool: trialSaasUntil,
      pricingPolicy: pricingOptsFromPolicy(commercePolicy),
    });

    res.json({
      granted: result.granted,
      periodEnd: result.periodEnd.toISOString(),
      rejected,
      subscription: {
        ...subscription,
        userCategory: profileMeta.userCategory,
        hasGstin: profileMeta.hasGstin,
        gstin: profileMeta.gstin,
        branchCount: profileMeta.branchCount,
        catalog: filterMarketCatalogByPlacementLive(trialFullCatalog, trialOrgCat),
        erpEditions,
        packs: packs
          .map((p) =>
            publicBundlePayload(p, {
              skus: freshSkus,
              personalUsageMap,
              policy: pricingOptsFromPolicy(commercePolicy),
            }),
          )
          .filter((p) => p.toolIds.every((id) => trialLivePlacement.has(id))),
        licenses: freshLicenses,
        licensedToolIds: [...licensedSet],
        billingItems: items,
        mrrInr: items.reduce((sum, i) => sum + i.unitPriceInr * (i.quantity || 1), 0),
        usageSummary: usageTelemetry.summary,
        usageByTool: usageTelemetry.byTool,
      },
    });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: err instanceof Error ? err.message : "Could not start trial" });
  }
});

/**
 * Take the free licence for free tools. Free tools still need a licence on the Business Profile (it records the
 * org's interest and is what lets them appear on Home / the profile Tools tab) — there is just no payment step.
 */
router.post("/free-license", requireBilling, async (req, res) => {
  try {
    const profileId = getActiveProfileId();
    const orgId = getActiveOrgId();
    const toolIds = parseToolIds(req.body?.toolIds ?? req.body?.tools ?? req.body?.toolId);
    if (toolIds.length === 0) {
      res.status(400).json({ error: "Select at least one free tool" });
      return;
    }
    const byId = new Map((await listToolSkus()).map((s) => [s.toolId, s]));
    let freeLiveIds = new Set<string>();
    try {
      freeLiveIds = liveOrgCatalogToolIds(await listOrgCatalog(orgId));
    } catch {
      /* catalog optional */
    }
    const rejected: Array<{ toolId: string; reason: string }> = [];
    const eligibleFree: string[] = [];
    for (const toolId of toolIds) {
      const sku = byId.get(toolId);
      if (!sku) rejected.push({ toolId, reason: "Tool is not available" });
      else if (!freeLiveIds.has(toolId)) rejected.push({ toolId, reason: "Tool is not Live in Placement" });
      else if (!isFreeSku(sku)) rejected.push({ toolId, reason: "Paid tool — subscribe or start a trial instead" });
      else eligibleFree.push(toolId);
    }
    const granted = await grantFreeToolLicenses(profileId, eligibleFree);
    if (granted.length === 0) {
      res.status(400).json({ error: rejected[0]?.reason ?? "No free tools to license", rejected });
      return;
    }
    res.json({ granted, rejected });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: err instanceof Error ? err.message : "Could not license free tools" });
  }
});

/**
 * IMS / BOS: unlock the On-Premise edition for a product whose Cloud SaaS licence is active. It is included with the
 * SaaS licence (no extra payment) and is valid for as long as that licence. The reverse — adding Cloud SaaS to an
 * On-Premise-only org — is a normal purchase through checkout.
 */
router.post("/erp-onprem", requireBilling, async (req, res) => {
  try {
    const profileId = getActiveProfileId();
    const orgId = getActiveOrgId();
    const product = erpProductOfTool(String(req.body?.toolId ?? ""));
    if (!product) {
      res.status(400).json({ error: "On-Premise is available for IMS and BOS only." });
      return;
    }
    const licenses = await listActiveLicenses(profileId);
    const saas = licenses.find((l) => erpProductOfTool(l.toolId) === product);
    if (!saas) {
      res.status(400).json({
        error: `Unlocking On-Premise needs an active paid Cloud SaaS licence for ${product.toUpperCase()}. Add Cloud SaaS from the Tool Market, then use Unlock On-Premise (included — no extra payment). Hybrid is optional and not required.`,
      });
      return;
    }
    // Trial SaaS must convert to paid before Unlock On-Premise (included with paid Cloud only).
    try {
      const [trialRows] = await pool.query(
        `SELECT 1 AS ok FROM org_subscription_items
         WHERE organization_id = :orgId AND tool_id = :toolId AND status = 'active' AND source = 'trial'
         LIMIT 1`,
        { orgId, toolId: saas.toolId },
      );
      if (Array.isArray(trialRows) && trialRows.length > 0) {
        res.status(400).json({
          error: `Unlocking On-Premise needs a paid Cloud SaaS licence for ${product.toUpperCase()} — convert your trial first from the Tool Market.`,
        });
        return;
      }
    } catch {
      /* org_subscription_items may not exist on fresh boot */
    }
    const validUntil = saas.periodEnd ? new Date(saas.periodEnd) : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    const out = await ensureAutoOnPremLicenseForPurchase({
      organizationId: orgId,
      businessProfileId: profileId,
      product,
      validUntil,
      actorUserId: getActiveUserId(),
      ip: req.ip ?? null,
    });
    res.json({ ok: true, created: out.created, licenseKeyPrefix: out.licenseKeyPrefix });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: err instanceof Error ? err.message : "Could not unlock On-Premise" });
  }
});

router.post("/cancel", requireBilling, async (req, res) => {
  const profileId = getActiveProfileId();
  const orgId = getActiveOrgId();
  const toolIds = parseToolIds(req.body?.toolIds);
  const current = await getSubscription(profileId);
  if (toolIds.length > 0) {
    await deactivateToolCommerce({ profileId, orgId, toolIds });
    res.json(await getSubscription(profileId));
    return;
  }
  await deactivateToolCommerce({ profileId, orgId });
  // If they held the All Tools Pack plan, step workspace back to freemium.
  if (current.isUnlimited || current.planId === "pro") {
    const subscription = await cancelSubscription(
      profileId,
      current.paymentProvider ?? getConfiguredProviderName(),
      current.externalSubscriptionId ?? "manual_cancel",
    );
    notifySubscriptionCancelled({
      organizationId: orgId,
      profileId,
      provider: current.paymentProvider,
    });
    res.json(subscription);
    return;
  }
  res.json(await getSubscription(profileId));
});

export default router;
