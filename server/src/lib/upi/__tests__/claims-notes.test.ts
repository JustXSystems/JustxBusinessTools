import { describe, expect, it } from "vitest";
import {
  parseUpiClaimCommerceNotes,
  publicPendingClaimPayload,
  type UpiClaim,
} from "../claims.js";

describe("parseUpiClaimCommerceNotes", () => {
  it("extracts erp mode, per-tool modes, suite flag, and promo code from claim notes", () => {
    const notes =
      "Manual UPI [erpMode:both] [erpModes:imsdealer:saas,bos:onprem] [suiteApplied:1] [Promo ANNUAL20: -₹500]";
    expect(parseUpiClaimCommerceNotes(notes)).toEqual({
      erpDeploymentMode: "both",
      erpModesByTool: { imsdealer: "saas", bos: "onprem" },
      suiteApplied: true,
      promoCode: "ANNUAL20",
    });
  });

  it("returns empty commerce metadata for blank notes", () => {
    expect(parseUpiClaimCommerceNotes(null)).toEqual({
      erpDeploymentMode: null,
      erpModesByTool: {},
      suiteApplied: false,
      promoCode: null,
    });
  });
});

describe("publicPendingClaimPayload", () => {
  it("includes bundleId and erpModesByTool for pack claims", () => {
    const claim: UpiClaim = {
      id: 42,
      organizationId: 1,
      userId: 2,
      profileId: 3,
      planId: "pack:finance_suite",
      toolIds: ["invoice", "quotation"],
      billingCycle: "year",
      amountInr: 799,
      status: "pending",
      payerName: "Acme",
      payerEmail: "a@acme.in",
      payerPhone: null,
      payerUpi: null,
      utr: "123456789012",
      paidAt: null,
      notes: "[erpModes:invoice:saas] [Promo SAVE10: -₹50]",
      reviewNote: null,
      reviewedAt: null,
      createdAt: "2026-05-01T00:00:00.000Z",
    };
    const payload = publicPendingClaimPayload(claim);

    expect(payload.bundleId).toBe("finance_suite");
    expect(payload.erpModesByTool).toEqual({ invoice: "saas" });
    expect(payload.promoCode).toBe("SAVE10");
  });
});
