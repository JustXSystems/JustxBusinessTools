import { pool } from "../db.js";
import { touchOrgBillingEnvelope } from "./payments/org-subscription.js";
import { getOrganizationIdForProfile, syncOrgSubscription } from "./payments/org-subscription.js";
import {
  grantAllPaidSkus,
  grantToolLicenses,
  listActiveLicenses,
  listActiveLicensesForOrg,
  revokeToolLicenses,
  revokeToolLicensesForOrg,
} from "./tool-licenses.js";
import { getToolSku, listToolSkus } from "./tool-skus.js";
import { computeRenewedPeriodEnd } from "./pricing-engine.js";
import { getCommercePolicy } from "./config/commerce-policy.js";
import { notifyLicensesGranted } from "./notification-billing.js";
import {
  listSubscriptionItems,
  syncSubscriptionItemsFromLicenses,
  type SubscriptionItem,
} from "./subscription-items.js";

export type CommerceSource = "upi" | "card" | "admin" | "trial" | "pack" | "webhook" | "heal";
export type ErpDeploymentMode = "saas" | "onprem" | "both";

function daysFromNow(days: number): Date {
  return new Date(Date.now() + Math.max(1, days) * 24 * 60 * 60 * 1000);
}

export function normalizeErpDeploymentMode(raw: unknown): ErpDeploymentMode | null {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "saas" || v === "cloud") return "saas";
  if (v === "onprem" || v === "on-prem" || v === "on_premise") return "onprem";
  if (v === "both" || v === "suite" || v === "hybrid") return "both";
  return null;
}

function erpProductForToolId(toolId: string): "ims" | "bos" | null {
  const id = toolId.toLowerCase();
  if (id === "imsdealer" || id === "ims") return "ims";
  if (id === "bos") return "bos";
  return null;
}

/**
 * Single commercial activation path for one business profile:
 * licenses + billing line items + billing envelope.
 * Used by UPI approval, card checkout, admin grant, packs, and webhooks.
 */
export async function activateToolCommerce(input: {
  profileId: number;
  orgId?: number;
  toolIds: string[];
  source: CommerceSource;
  sourceClaimId?: number | null;
  externalRef?: string | null;
  periodEnd?: Date;
  defaultDays?: number;
  preferTrial?: boolean;
  /** Cloud SaaS only, On-Prem appliance only, or both (IMS/BOS). */
  erpDeploymentMode?: ErpDeploymentMode | null;
  /** Per-tool overrides (wins over erpDeploymentMode when set). */
  erpModesByTool?: Record<string, ErpDeploymentMode | null | undefined> | null;
  /** When true, IMS+BOS On-Prem was priced as Suite — issue a suite license. */
  onPremSuiteApplied?: boolean;
}): Promise<{ granted: string[]; periodEnd: Date; items: SubscriptionItem[]; orgId: number | null }> {
  const orgId = input.orgId ?? (await getOrganizationIdForProfile(input.profileId));
  const mode = input.erpDeploymentMode ?? null;
  const modesByTool = input.erpModesByTool ?? {};
  const modeFor = (toolId: string): ErpDeploymentMode | null => {
    const per = modesByTool[toolId];
    if (per === "saas" || per === "onprem" || per === "both") return per;
    return mode;
  };
  const requested = [...new Set(input.toolIds.map(String).filter(Boolean))];
  // On-Prem-only purchases do not grant cloud workspace seats (ERP suites or leaf tools).
  const unique = requested.filter((id) => modeFor(id) !== "onprem");
  const erpTools = requested.filter((id) => erpProductForToolId(id));
  const leafOnpremTools = requested.filter((id) => !erpProductForToolId(id) && (modeFor(id) === "onprem" || modeFor(id) === "both"));
  const anyPureOnprem =
    erpTools.some((id) => modeFor(id) === "onprem") ||
    requested.some((id) => !erpProductForToolId(id) && modeFor(id) === "onprem");
  if (!orgId || (unique.length === 0 && !anyPureOnprem && leafOnpremTools.length === 0)) {
    return {
      granted: [],
      periodEnd: input.periodEnd ?? daysFromNow(input.defaultDays ?? 30),
      items: orgId ? await listSubscriptionItems(orgId) : [],
      orgId,
    };
  }

  const existing = await listActiveLicenses(input.profileId);
  const existingByTool = new Map(existing.map((l) => [l.toolId, l]));
  const have = new Set(existing.map((l) => l.toolId));
  const defaultDays = input.defaultDays ?? 30;
  const now = new Date();
  const sharedEnd = input.periodEnd ?? daysFromNow(defaultDays);
  const requestedDays = Math.max(
    1,
    Math.round((sharedEnd.getTime() - now.getTime()) / 86_400_000) || defaultDays,
  );

  // Detect active trials so trial->paid conversions start fresh while paid renewals stack remaining days.
  const trialTools = new Set<string>();
  if (input.source !== "trial") {
    try {
      const existingItems = await listSubscriptionItems(orgId);
      for (const item of existingItems) {
        if (item.source === "trial") trialTools.add(item.toolId);
      }
    } catch {
      /* table may still be booting */
    }
  }

  // Prefer trial period end from SKU; keep billing line at ₹0 until paid activation.
  const usePerToolTrial = Boolean(input.preferTrial && !input.periodEnd);
  if (!usePerToolTrial) {
    const needsPerToolStack =
      input.source !== "trial" &&
      unique.some((tid) => {
        const cur = existingByTool.get(tid);
        return Boolean(cur?.periodEnd && !trialTools.has(tid) && new Date(cur.periodEnd) > now);
      });
    if (!needsPerToolStack) {
      await grantToolLicenses(input.profileId, unique, sharedEnd, input.sourceClaimId);
    } else {
      const policy = await getCommercePolicy();
      for (const toolId of unique) {
        const cur = existingByTool.get(toolId);
        const stackedEnd = computeRenewedPeriodEnd({
          existingPeriodEnd: cur?.periodEnd ?? null,
          isTrial: trialTools.has(toolId),
          durationDays: requestedDays,
          stackDays: policy.stackEarlyRenewalDays,
          now,
        });
        await grantToolLicenses(input.profileId, [toolId], stackedEnd, input.sourceClaimId);
      }
    }
  } else {
    let farthest = sharedEnd;
    for (const toolId of unique) {
      let end = sharedEnd;
      if (!have.has(toolId)) {
        const sku = await getToolSku(toolId);
        if (sku && sku.trialDays > 0) end = daysFromNow(sku.trialDays);
      }
      if (end > farthest) farthest = end;
      await pool.query(
        `INSERT INTO profile_tool_licenses
           (business_profile_id, tool_id, status, source_claim_id, current_period_end)
         VALUES (:profileId, :toolId, 'active', :claimId, :periodEnd)
         ON DUPLICATE KEY UPDATE
           status = 'active',
           source_claim_id = COALESCE(:claimId, source_claim_id),
           current_period_end = :periodEnd`,
        {
          profileId: input.profileId,
          toolId,
          claimId: input.sourceClaimId ?? null,
          periodEnd: end,
        },
      );
    }
    notifyLicensesGranted({
      organizationId: orgId,
      toolIds: unique,
      periodEnd: farthest,
      source: input.source,
    });
  }

  const items = await syncSubscriptionItemsFromLicenses(orgId, {
    source: input.source,
    externalRef: input.externalRef ?? null,
    activatedToolIds: unique,
  });

  // Trial path skips grantToolLicenses (and its MRR refresh); keep org_subscriptions.mrr_inr aligned.
  if (usePerToolTrial) {
    const { refreshOrgMrr } = await import("./tool-licenses.js");
    await refreshOrgMrr(orgId);
  }

  // Reactivate complementary auto-issued On-Prem licenses after SaaS ERP seats return.
  if (orgId && unique.some((id) => id === "imsdealer" || id === "ims" || id === "bos")) {
    try {
      const { reactivateAutoIssuedOnPremForSaasTools } = await import("./onprem-licenses.js");
      await reactivateAutoIssuedOnPremForSaasTools(orgId, unique, {
        validUntil: sharedEnd,
        actorUserId: null,
      });
    } catch (e) {
      console.error("[commerce] onprem auto-reactivate", e);
    }
  }

  // Fulfill On-Prem / Both purchase modes for IMS & BOS (per-tool aware).
  const onpremFulfillTools = erpTools.filter((id) => {
    const m = modeFor(id);
    return m === "onprem" || m === "both";
  });
  if (orgId && onpremFulfillTools.length > 0) {
    try {
      const { ensureAutoOnPremLicenseForPurchase } = await import("./onprem-installer.js");
      const products = new Set<"ims" | "bos" | "suite">();
      for (const tid of onpremFulfillTools) {
        const p = erpProductForToolId(tid);
        if (p) products.add(p);
      }
      // Collapse to Suite only when checkout explicitly applied Suite pricing.
      // Do not infer from null (avoids wrong suite license when flag was never set).
      const pureOnpremProducts = [
        ...new Set(
          onpremFulfillTools
            .filter((id) => modeFor(id) === "onprem")
            .map((id) => erpProductForToolId(id))
            .filter((p): p is "ims" | "bos" => Boolean(p)),
        ),
      ];
      const bothPureOnprem =
        pureOnpremProducts.includes("ims") && pureOnpremProducts.includes("bos");
      const collapseToSuite = bothPureOnprem && input.onPremSuiteApplied === true;
      if (collapseToSuite) {
        products.clear();
        products.add("suite");
      }
      for (const product of products) {
        await ensureAutoOnPremLicenseForPurchase({
          organizationId: orgId,
          businessProfileId: input.profileId,
          product,
          validUntil: sharedEnd,
        });
      }
    } catch (e) {
      console.error("[commerce] onprem purchase fulfill", e);
    }
  }

  // Leaf tools (quotationv1, invoice, …): entitle Host packages via onprem_tool_licenses.
  if (orgId && leafOnpremTools.length > 0) {
    try {
      const { upsertOnPremToolLicense } = await import("./onprem-tool-licenses.js");
      for (const toolId of leafOnpremTools) {
        await upsertOnPremToolLicense(pool, {
          organizationId: orgId,
          toolId,
          status: "active",
          periodEnd: sharedEnd,
        });
      }
    } catch (e) {
      console.error("[commerce] onprem tool package fulfill", e);
    }
  }

  const licenses = await listActiveLicenses(input.profileId);
  let farthest = sharedEnd;
  for (const lic of licenses) {
    if (!lic.periodEnd) continue;
    const end = new Date(lic.periodEnd);
    if (end > farthest) farthest = end;
  }

  await touchOrgBillingEnvelope(orgId, {
    provider: input.source,
    externalSubscriptionId: input.externalRef ?? undefined,
    periodEnd: farthest,
  });

  // External JBT product: Meridian SEO SaaS (path app) — auto-mint license key via webhook
  try {
    const { provisionMeridianSaasLicenses } = await import("./meridian-saas-provision.js");
    await provisionMeridianSaasLicenses({
      orgId,
      toolIds: unique,
      externalRef: input.externalRef ?? null,
    });
  } catch (e) {
    console.error("[commerce] meridian saas provision", e);
  }

  return { granted: unique, periodEnd: farthest, items, orgId };
}

export async function activateAllToolsPack(input: {
  orgId: number;
  source: CommerceSource;
  periodEnd?: Date;
  externalRef?: string | null;
  defaultDays?: number;
}): Promise<{ granted: string[]; items: SubscriptionItem[] }> {
  const end = input.periodEnd ?? daysFromNow(input.defaultDays ?? 365);
  const granted = await grantAllPaidSkus(input.orgId, end);
  const items = await syncSubscriptionItemsFromLicenses(input.orgId, {
    source: input.source,
    externalRef: input.externalRef ?? null,
    activatedToolIds: granted,
  });
  await syncOrgSubscription(
    input.orgId,
    "pro",
    "active",
    input.source,
    input.externalRef ?? undefined,
    undefined,
    end,
  );
  return { granted, items };
}

export async function deactivateToolCommerce(input: {
  profileId?: number;
  orgId?: number;
  toolIds?: string[];
}): Promise<SubscriptionItem[]> {
  if (input.profileId != null) {
    await revokeToolLicenses(input.profileId, input.toolIds);
    const orgId = input.orgId ?? (await getOrganizationIdForProfile(input.profileId));
    if (orgId) {
      try {
        const { revokeMeridianSaasLicenses } = await import("./meridian-saas-provision.js");
        await revokeMeridianSaasLicenses({ orgId, toolIds: input.toolIds });
      } catch (e) {
        console.error("[commerce] meridian saas revoke", e);
      }
      try {
        const { suspendAutoIssuedOnPremForSaasTools } = await import("./onprem-licenses.js");
        await suspendAutoIssuedOnPremForSaasTools(orgId, input.toolIds);
      } catch (e) {
        console.error("[commerce] onprem auto-suspend", e);
      }
      return syncSubscriptionItemsFromLicenses(orgId);
    }
    return [];
  }
  if (input.orgId == null) return [];
  await revokeToolLicensesForOrg(input.orgId, input.toolIds);
  try {
    const { revokeMeridianSaasLicenses } = await import("./meridian-saas-provision.js");
    await revokeMeridianSaasLicenses({ orgId: input.orgId, toolIds: input.toolIds });
  } catch (e) {
    console.error("[commerce] meridian saas revoke", e);
  }
  try {
    const { suspendAutoIssuedOnPremForSaasTools } = await import("./onprem-licenses.js");
    await suspendAutoIssuedOnPremForSaasTools(input.orgId, input.toolIds);
  } catch (e) {
    console.error("[commerce] onprem auto-suspend", e);
  }
  return syncSubscriptionItemsFromLicenses(input.orgId);
}

export async function activateToolCommerceForProfile(input: {
  profileId: number;
  toolIds: string[];
  source: CommerceSource;
  externalRef?: string | null;
  periodEnd?: Date;
  defaultDays?: number;
  erpDeploymentMode?: ErpDeploymentMode | null;
  erpModesByTool?: Record<string, ErpDeploymentMode | null | undefined> | null;
  onPremSuiteApplied?: boolean;
}): Promise<{ orgId: number | null; granted: string[]; items: SubscriptionItem[] }> {
  const result = await activateToolCommerce({
    profileId: input.profileId,
    toolIds: input.toolIds,
    source: input.source,
    externalRef: input.externalRef,
    periodEnd: input.periodEnd,
    defaultDays: input.defaultDays,
    erpDeploymentMode: input.erpDeploymentMode,
    erpModesByTool: input.erpModesByTool,
    onPremSuiteApplied: input.onPremSuiteApplied,
  });
  return { orgId: result.orgId, granted: result.granted, items: result.items };
}

export async function quoteMrrPreview(toolIds: string[]): Promise<number> {
  const skus = await listToolSkus();
  const set = new Set(toolIds);
  return skus.reduce((sum, s) => {
    if (!set.has(s.toolId) || s.includedFree) return sum;
    return sum + s.priceInr;
  }, 0);
}

/** Admin helper: seats currently licensed per tool across an org. */
export async function seatCountsForOrg(orgId: number): Promise<Map<string, number>> {
  const licenses = await listActiveLicensesForOrg(orgId);
  const seats = new Map<string, number>();
  for (const lic of licenses) {
    seats.set(lic.toolId, (seats.get(lic.toolId) ?? 0) + 1);
  }
  return seats;
}
