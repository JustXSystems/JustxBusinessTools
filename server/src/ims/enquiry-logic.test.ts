import { describe, expect, it } from "vitest";
import {
  computeLeadScore,
  computeNextBestAction,
  computeSlaState,
  DEFAULT_IMS_ENQUIRY_SETTINGS,
  normalizeEnquirySettings,
  normalizeEnquirySource,
  normalizePhoneDigits,
  pickRoundRobinOwner,
  renderAckTemplate,
  validateStageTransition,
} from "./enquiry-logic.js";

describe("IMS enquiry-logic", () => {
  it("normalizes omnichannel sources from messy webhook labels", () => {
    expect(normalizeEnquirySource("Company Website Form")).toBe("website");
    expect(normalizeEnquirySource("WhatsApp Bot")).toBe("whatsapp");
    expect(normalizeEnquirySource("Instagram Lead Ad")).toBe("social_media");
    expect(normalizeEnquirySource("Google PPC Campaign")).toBe("campaign");
    expect(normalizeEnquirySource("IndiaMART")).toBe("marketplace");
    expect(normalizeEnquirySource("Inbound IVR Call")).toBe("phone");
    expect(normalizeEnquirySource("unknown_xyz")).toBe("other");
  });

  it("normalizes phone numbers to last 10 digits for deduplication", () => {
    expect(normalizePhoneDigits("+91 98765-43210")).toBe("9876543210");
    expect(normalizePhoneDigits("09876543210")).toBe("9876543210");
    expect(normalizePhoneDigits("123")).toBeNull();
  });

  it("computes multi-factor lead score and temperature transparently", () => {
    const hot = computeLeadScore({
      customerPhone: "+91 9876543210",
      customerEmail: "cto@acmesolar.in",
      customerCompany: "Acme Solar Pvt Ltd",
      customerCity: "Bengaluru",
      estimatedValue: 650000,
      priority: "urgent",
      source: "referral",
      ackStatus: "sent",
      stage: "site_visit_done",
      latestVisitFeasibility: "feasible",
      activityCount: 4,
      bant: {
        budgetStatus: "confirmed",
        authority: "decision_maker",
        needClarity: "clear",
        timeline: "immediate",
      },
    });
    expect(hot.score).toBeGreaterThanOrEqual(90);
    expect(hot.temperature).toBe("hot");
    expect(hot.factors.length).toBe(6);

    const cold = computeLeadScore({
      customerPhone: null,
      estimatedValue: 0,
      priority: "low",
      source: "other",
      ackStatus: "pending",
      stage: "new",
    });
    expect(cold.score).toBeLessThan(30);
    expect(cold.temperature).toBe("cold");
  });

  it("computes SLA state for pending, breached, met, and parent-skipped acknowledgements", () => {
    const now = Date.parse("2026-11-30T10:00:00Z");

    const breached = computeSlaState(
      {
        stage: "new",
        ackStatus: "pending",
        createdAt: "2026-11-30T09:00:00Z",
        ackAt: null,
        ackSlaDueAt: "2026-11-30T09:30:00Z",
        nextFollowUpAt: null,
      },
      now,
      "2026-11-30",
    );
    expect(breached.ackSlaState).toBe("breached");
    expect(breached.ackMinutesRemaining).toBe(-30);

    const skipped = computeSlaState(
      {
        stage: "acknowledged",
        ackStatus: "skipped_by_parent",
        createdAt: "2026-11-30T09:00:00Z",
        ackAt: "2026-11-30T09:00:00Z",
        ackSlaDueAt: "2026-11-30T09:30:00Z",
        nextFollowUpAt: "2026-11-29T10:00:00Z",
      },
      now,
      "2026-11-30",
    );
    expect(skipped.ackSlaState).toBe("skipped");
    expect(skipped.followupOverdue).toBe(true);
  });

  it("advises next best action across lifecycle stages", () => {
    const now = Date.parse("2026-11-30T10:00:00Z");
    const slaPending = computeSlaState(
      {
        stage: "new",
        ackStatus: "pending",
        createdAt: "2026-11-30T09:45:00Z",
        ackAt: null,
        ackSlaDueAt: "2026-11-30T10:15:00Z",
        nextFollowUpAt: null,
      },
      now,
      "2026-11-30",
    );
    const a1 = computeNextBestAction({
      stage: "new",
      ackStatus: "pending",
      siteVisitRequired: false,
      hasScheduledVisit: false,
      sla: slaPending,
    });
    expect(a1.cta).toBe("acknowledge");

    const slaMet = computeSlaState(
      {
        stage: "site_visit_done",
        ackStatus: "sent",
        createdAt: "2026-11-29T09:00:00Z",
        ackAt: "2026-11-29T09:10:00Z",
        ackSlaDueAt: "2026-11-29T09:30:00Z",
        nextFollowUpAt: "2026-12-02T10:00:00Z",
      },
      now,
      "2026-11-30",
    );
    const a2 = computeNextBestAction({
      stage: "site_visit_done",
      ackStatus: "sent",
      siteVisitRequired: true,
      hasScheduledVisit: false,
      latestVisitFeasibility: "feasible",
      sla: slaMet,
    });
    expect(a2.cta).toBe("create_quote");
  });

  it("enforces quotation linkage when closing as quoted and lost reason when closing as lost (and honors settings overrides)", () => {
    expect(validateStageTransition("quoted", { hasLinkedQuotation: false }).ok).toBe(false);
    expect(validateStageTransition("quoted", { hasLinkedQuotation: true }).ok).toBe(true);
    expect(validateStageTransition("quoted", { hasLinkedQuotation: false }, { requireQuotationToClose: false, requireLostReason: true }).ok).toBe(true);
    expect(validateStageTransition("lost", { hasLinkedQuotation: false, lostReason: "" }).ok).toBe(false);
    expect(validateStageTransition("lost", { hasLinkedQuotation: false, lostReason: "" }, { requireQuotationToClose: true, requireLostReason: false }).ok).toBe(true);
    expect(validateStageTransition("lost", { hasLinkedQuotation: false, lostReason: "Went with competitor" }).ok).toBe(true);
  });

  it("rotates round-robin owners deterministically and renders ack templates", () => {
    expect(pickRoundRobinOwner([10, 20, 30], null)).toBe(10);
    expect(pickRoundRobinOwner([10, 20, 30], 10)).toBe(20);
    expect(pickRoundRobinOwner([10, 20, 30], 30)).toBe(10);
    expect(pickRoundRobinOwner([], 10)).toBeNull();

    const msg = renderAckTemplate(DEFAULT_IMS_ENQUIRY_SETTINGS.ackWhatsappBody, {
      enquiryNo: "ZIG-ENQ-2026/11-0001",
      customerName: "Ravi",
      businessName: "Zign Solar",
      subject: "10kW Rooftop Solar",
      ownerName: "Asha",
      ownerPhone: "9876543210",
    });
    expect(msg).toContain("ZIG-ENQ-2026/11-0001");
    expect(msg).toContain("Asha (9876543210)");
  });

  it("normalizes all configurable enquiry settings safely and applies custom scoring thresholds", () => {
    const s = normalizeEnquirySettings({
      enquiryPrefix: "enq-9!",
      ackSlaMinutes: 2,
      followupSlaHours: 999,
      autoAckOnManualCreate: true,
      allowPublicWebhook: false,
      roundRobinEnabled: true,
      roundRobinUserIds: [5, 5, -1, 8],
      defaultOwnerUserId: 12,
      defaultSource: "whatsapp",
      defaultPriority: "urgent",
      defaultCategory: "ups",
      defaultEngagement: "amc",
      enabledSources: ["website", "whatsapp", "invalid_src"],
      parentAckedSources: ["website"],
      requireQuotationToClose: false,
      requireLostReason: false,
      autoCloseOnQuotation: false,
      enableSiteVisits: false,
      autoSyncSiteVisitToFieldTrack: false,
      dedupeWindowDays: 45,
      hotScoreThreshold: 80,
      warmScoreThreshold: 50,
      highValueThreshold: 1_000_000,
      midValueThreshold: 300_000,
      customTags: ["VIP", "VIP", "Solar"],
    });
    expect(s.enquiryPrefix).toBe("ENQ9");
    expect(s.ackSlaMinutes).toBe(5);
    expect(s.followupSlaHours).toBe(720);
    expect(s.autoAckOnManualCreate).toBe(true);
    expect(s.allowPublicWebhook).toBe(false);
    expect(s.roundRobinEnabled).toBe(true);
    expect(s.roundRobinUserIds).toEqual([5, 8]);
    expect(s.defaultOwnerUserId).toBe(12);
    expect(s.defaultSource).toBe("whatsapp");
    expect(s.defaultPriority).toBe("urgent");
    expect(s.defaultCategory).toBe("ups");
    expect(s.defaultEngagement).toBe("amc");
    expect(s.enabledSources).toEqual(["website", "whatsapp"]);
    expect(s.parentAckedSources).toEqual(["website"]);
    expect(s.requireQuotationToClose).toBe(false);
    expect(s.enableSiteVisits).toBe(false);
    expect(s.dedupeWindowDays).toBe(45);
    expect(s.hotScoreThreshold).toBe(80);
    expect(s.warmScoreThreshold).toBe(50);
    expect(s.customTags).toEqual(["VIP", "Solar"]);

    const scHighThresholds = computeLeadScore(
      { customerPhone: "9876543210", customerEmail: "a@b.com", estimatedValue: 400_000, priority: "high", source: "website" },
      s,
    );
    expect(scHighThresholds.score).toBe(38);
    expect(scHighThresholds.temperature).toBe("cold"); // below custom warmScoreThreshold (50)

    const scLowThresholds = computeLeadScore(
      { customerPhone: "9876543210", customerEmail: "a@b.com", estimatedValue: 400_000, priority: "high", source: "website" },
      { hotScoreThreshold: 40, warmScoreThreshold: 30, highValueThreshold: 350_000, midValueThreshold: 100_000 },
    );
    expect(scLowThresholds.score).toBe(42);
    expect(scLowThresholds.temperature).toBe("hot"); // meets custom hotScoreThreshold (40)
  });
});
