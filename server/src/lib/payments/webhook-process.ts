import { pool } from "../../db.js";
import { getPaymentProvider } from "./index.js";
import {
  ensurePaymentTxnIdempotency,
  hasProcessedPaymentEvent,
  recordSaasTransaction,
} from "./saas.js";
import { getOrganizationIdForProfile } from "./org-subscription.js";
import { activatePaidSubscription, cancelSubscription } from "../subscription.js";
import {
  activateToolCommerceForProfile,
  normalizeErpDeploymentMode,
} from "../commerce.js";
import { completeCheckoutIntent, getCheckoutIntent } from "../subscription-items.js";
import { periodEndForCycle } from "../pricing-engine.js";
import {
  notifyPaymentOutcome,
  notifySubscriptionActivated,
  notifySubscriptionCancelled,
} from "../notification-billing.js";

const PRO_PRICE_INR = Number(process.env.SUBSCRIPTION_PRO_PRICE_INR ?? 499);

export type ProcessedWebhook = {
  received: boolean;
  type?: string;
  profileId?: number;
  provider: string;
  duplicate?: boolean;
};

export async function logGatewayWebhookEvent(input: {
  provider: string;
  eventType: string;
  message: string;
  payload: unknown;
  organizationId?: number | null;
}): Promise<number | null> {
  try {
    const [gwRows] = await pool.query(
      `SELECT id FROM payment_gateways
       WHERE LOWER(provider) = LOWER(:provider)
         AND (:orgId IS NULL OR organization_id = :orgId)
       ORDER BY enabled DESC, id ASC
       LIMIT 1`,
      { provider: input.provider, orgId: input.organizationId ?? null },
    );
    const gw = Array.isArray(gwRows) ? (gwRows[0] as { id: number } | undefined) : undefined;
    if (!gw) return null;
    const [result] = await pool.query(
      `INSERT INTO gateway_events (gateway_id, event_type, message, payload)
       VALUES (:id, :type, :message, :payload)`,
      {
        id: Number(gw.id),
        type: input.eventType,
        message: input.message.slice(0, 250),
        payload: JSON.stringify(input.payload ?? {}),
      },
    );
    return Number((result as { insertId: number }).insertId);
  } catch {
    return null;
  }
}

/** Apply a parsed provider webhook event (activate / cancel / fail). */
export async function applyWebhookEvent(
  providerName: string,
  body: unknown,
  opts?: { skipVerify?: boolean; skipLog?: boolean; headers?: Record<string, unknown> },
): Promise<ProcessedWebhook> {
  await ensurePaymentTxnIdempotency();
  const provider = getPaymentProvider(providerName);

  if (!opts?.skipVerify && provider.verifyWebhook) {
    const headers = (opts?.headers ?? {}) as Record<string, string | string[] | undefined>;
    if (!provider.verifyWebhook(headers, body)) {
      const err = new Error("Invalid webhook signature");
      (err as Error & { status: number }).status = 401;
      throw err;
    }
  }

  const event = provider.parseWebhookEvent(body);
  if (!event) {
    const err = new Error("Unrecognized webhook payload");
    (err as Error & { status: number }).status = 400;
    throw err;
  }

  const intentPreview = event.externalSubscriptionId
    ? await getCheckoutIntent(event.externalSubscriptionId)
    : null;

  // Prefer checkout_intents over provider notes (notes can be forged once signature passes).
  const profileId = intentPreview?.profileId ?? event.profileId;
  if (!profileId) {
    const err = new Error("Webhook missing profileId and no matching checkout intent");
    (err as Error & { status: number }).status = 400;
    throw err;
  }

  const chargeType =
    event.type === "subscription.cancelled" ? "subscription_cancel" : "subscription_charge";

  if (
    (event.type === "subscription.activated" || event.type === "subscription.cancelled") &&
    event.externalSubscriptionId &&
    (await hasProcessedPaymentEvent(provider.name, event.externalSubscriptionId, chargeType))
  ) {
    return {
      received: true,
      type: event.type,
      profileId,
      provider: provider.name,
      duplicate: true,
    };
  }

  const orgId =
    intentPreview?.orgId ?? (await getOrganizationIdForProfile(profileId));

  if (event.type === "subscription.activated") {
    const intent = await completeCheckoutIntent(event.externalSubscriptionId);
    const toolIds =
      (intent?.toolIds && intent.toolIds.length > 0 ? intent.toolIds : null) ??
      (event.toolIds && event.toolIds.length > 0 ? event.toolIds : null);
    const amountInr = intent?.amountInr ?? event.amountInr ?? PRO_PRICE_INR;
    // Cart/checkout activations: prefer intent billingCycle. Provider stubs often hardcode +30d
    // (Razorpay/Stripe/Cashfree), which incorrectly shortens annual IMS/BOS seats.
    const { getCommercePolicy, pricingOptsFromPolicy } = await import("../config/commerce-policy.js");
    const commercePolicy = await getCommercePolicy();
    const durationOpts = pricingOptsFromPolicy(commercePolicy);
    const periodEnd = intent?.billingCycle
      ? periodEndForCycle(intent.billingCycle, new Date(), durationOpts)
      : (event.periodEnd ?? periodEndForCycle("month", new Date(), durationOpts));
    const planId = event.planId ?? (toolIds ? "cart" : "pro");

    // Live providers should activate only against a known pending/completed intent.
    if (
      provider.name !== "mock" &&
      !opts?.skipVerify &&
      !intent &&
      process.env.PAYMENT_REQUIRE_CHECKOUT_INTENT !== "false"
    ) {
      const err = new Error("No matching checkout intent for payment session");
      (err as Error & { status: number }).status = 409;
      throw err;
    }

    if (planId === "pro" || planId === "unlimited" || planId === "pack:all_tools") {
      await activatePaidSubscription(
        profileId,
        provider.name,
        event.externalSubscriptionId,
        event.externalCustomerId,
        periodEnd,
        "pro",
      );
    } else if (toolIds && toolIds.length > 0) {
      const { parseErpModesByTool } = await import("../config/onprem-pricing.js");
      await activateToolCommerceForProfile({
        profileId,
        toolIds,
        source: planId?.startsWith("pack:") ? "pack" : "webhook",
        externalRef: event.externalSubscriptionId,
        periodEnd,
        erpDeploymentMode: normalizeErpDeploymentMode(intent?.erpDeploymentMode),
        erpModesByTool: parseErpModesByTool(intent?.erpModesByTool ?? ""),
        onPremSuiteApplied: Boolean(intent?.onPremSuiteApplied),
      });
    }

    if (orgId) {
      const recorded = await recordSaasTransaction(
        orgId,
        "subscription_charge",
        "success",
        amountInr,
        provider.name,
        event.externalSubscriptionId,
        undefined,
        undefined,
        intent?.billingCycle ?? intentPreview?.billingCycle,
      );
      if (recorded === "duplicate") {
        return {
          received: true,
          type: event.type,
          profileId,
          provider: provider.name,
          duplicate: true,
        };
      }
      if (intentPreview?.promoCode) {
        const { recordPromoRedemption } = await import("../promo-codes.js");
        await recordPromoRedemption({
          code: intentPreview.promoCode,
          orgId,
          discountInr: intentPreview.promoDiscountInr,
          orderTotalInr: amountInr,
          billingCycle: intentPreview.billingCycle,
        });
      }
      notifySubscriptionActivated({
        organizationId: orgId,
        profileId,
        planId: planId ?? (toolIds ? "cart" : "pro"),
        planName: toolIds ? `${toolIds.length} tool license(s)` : undefined,
        provider: provider.name,
      });
      notifyPaymentOutcome({
        organizationId: orgId,
        success: true,
        amountInr,
        provider: provider.name,
        reference: event.externalSubscriptionId,
      });
    }
  } else if (event.type === "subscription.cancelled") {
    // Prefer scoped cancel from the matching checkout intent (avoid wiping all org seats).
    const cancelIntent = await getCheckoutIntent(event.externalSubscriptionId).catch(() => null);
    const cancelToolIds =
      (cancelIntent?.toolIds && cancelIntent.toolIds.length > 0 ? cancelIntent.toolIds : null) ??
      (event.toolIds && event.toolIds.length > 0 ? event.toolIds : null);
    const isAllToolsPack =
      Boolean(event.planId && ["pro", "unlimited", "pack:all_tools"].includes(event.planId)) ||
      cancelToolIds == null;

    if (isAllToolsPack) {
      await cancelSubscription(profileId, provider.name, event.externalSubscriptionId);
    } else {
      const { deactivateToolCommerce } = await import("../commerce.js");
      const { logSubscriptionEvent } = await import("../subscription.js");
      await deactivateToolCommerce({
        profileId,
        orgId: orgId ?? undefined,
        toolIds: cancelToolIds,
      });
      await logSubscriptionEvent(profileId, "subscription.cancelled", provider.name, {
        externalSubscriptionId: event.externalSubscriptionId,
        toolIds: cancelToolIds,
        scoped: true,
      });
    }
    if (orgId) {
      const recorded = await recordSaasTransaction(
        orgId,
        "subscription_cancel",
        "success",
        0,
        provider.name,
        event.externalSubscriptionId,
      );
      if (recorded === "duplicate") {
        return {
          received: true,
          type: event.type,
          profileId,
          provider: provider.name,
          duplicate: true,
        };
      }
      notifySubscriptionCancelled({
        organizationId: orgId,
        profileId,
        provider: provider.name,
      });
    }
  } else if (event.type === "payment.failed" && orgId) {
    await recordSaasTransaction(
      orgId,
      "subscription_charge",
      "failed",
      event.amountInr ?? intentPreview?.amountInr ?? PRO_PRICE_INR,
      provider.name,
      event.externalSubscriptionId,
      event.errorCode,
      event.errorMessage,
    );
    notifyPaymentOutcome({
      organizationId: orgId,
      success: false,
      amountInr: event.amountInr ?? intentPreview?.amountInr ?? PRO_PRICE_INR,
      provider: provider.name,
      reference: event.externalSubscriptionId,
      errorMessage: event.errorMessage ?? event.errorCode ?? null,
    });
  }

  if (!opts?.skipLog) {
    await logGatewayWebhookEvent({
      provider: providerName,
      eventType: `webhook.${event.type}`,
      message: `Processed ${event.type} for profile ${profileId}`,
      payload: body,
      organizationId: orgId,
    });
    if (orgId) {
      const { publishNotificationAsync } = await import("../notification-publish.js");
      publishNotificationAsync({
        eventType: "admin.gateway_event",
        title: `Payment gateway · ${event.type}`,
        body: `${providerName} processed ${event.type} for profile ${profileId}.`,
        organizationId: orgId,
        businessProfileId: profileId,
        href: "/admin/payments",
        entityType: "gateway_event",
        entityId: event.externalSubscriptionId || String(profileId),
        dedupeKey: `gw:${providerName}:${event.type}:${event.externalSubscriptionId || profileId}`,
        expiresInHours: 168,
      });
    }
  }

  return {
    received: true,
    type: event.type,
    profileId,
    provider: provider.name,
  };
}
