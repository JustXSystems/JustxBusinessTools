import { describe, expect, it } from "vitest";
import {
  buildEnquiriesCsv,
  DEFAULT_IMS_ENQUIRY_SETTINGS,
  PIPELINE_STAGES,
  STAGE_META,
  SOURCE_META,
  renderAckPreview,
  waHref,
  type ImsEnquiry,
} from "../enquiries";

function sampleEnquiry(): ImsEnquiry {
  return {
    id: "enq-1",
    enquiryNo: "ENQ/26-27/0042",
    subject: "10kW Rooftop Solar EPC",
    requirements: "Need site survey and turnkey quotation.",
    stage: "new",
    priority: "high",
    temperature: "hot",
    leadScore: 76,
    scoreFactors: [],
    source: "website",
    subSource: "Contact Form",
    campaignName: "Solar Q3",
    utmSource: "google",
    utmMedium: "cpc",
    utmCampaign: "solar_q3",
    parentSystem: "Company Website",
    externalRefId: "WEB-991",
    parentAcknowledged: false,
    ackStatus: "pending",
    ackChannel: null,
    ackAt: null,
    ackBy: "",
    ackNote: "",
    ackSlaDueAt: null,
    partyId: null,
    customer: {
      name: "Aarav Sharma",
      company: "GreenSpark Homes",
      phone: "+91 98765 43210",
      email: "aarav@greenspark.in",
      city: "Bengaluru",
      state: "Karnataka",
      address: "Whitefield",
      gstin: "",
    },
    category: "solar",
    engagement: "epc",
    estimatedValue: 650000,
    expectedCloseDate: "",
    siteVisitRequired: true,
    bant: {
      budgetStatus: "confirmed",
      authority: "decision_maker",
      needClarity: "clear",
      timeline: "this_month",
    },
    analysisNotes: "",
    tags: ["solar", "rooftop"],
    ownerUserId: 1,
    ownerName: "Priya Rao",
    nextFollowUpAt: null,
    nextAction: "",
    lastContactedAt: null,
    activityCount: 1,
    siteVisitCount: 0,
    closedAt: null,
    closedBy: "",
    lostReason: "",
    lostNotes: "",
    primaryQuotationId: null,
    primaryQuoteNo: null,
    createdByName: "System",
    createdAt: "2026-11-30T06:00:00Z",
    updatedAt: "2026-11-30T06:00:00Z",
    sla: {
      ackSlaState: "ok",
      ackMinutesRemaining: 25,
      ackResponseMinutes: null,
      followupOverdue: false,
      followupDueToday: false,
    },
    nextBestAction: {
      title: "Send acknowledgement",
      detail: "Pending acknowledgement",
      cta: "acknowledge",
      ctaLabel: "Acknowledge Now",
      tone: "amber",
    },
  };
}

describe("IMS Enquiries client helpers", () => {
  it("renders acknowledgement preview placeholders cleanly", () => {
    const out = renderAckPreview(
      DEFAULT_IMS_ENQUIRY_SETTINGS.ackEmailSubject,
      sampleEnquiry(),
      "Justxsystems Energy"
    );
    expect(out).toBe("Thank you for your enquiry (ENQ/26-27/0042) — Justxsystems Energy");

    const body = renderAckPreview(
      DEFAULT_IMS_ENQUIRY_SETTINGS.ackWhatsappBody,
      sampleEnquiry(),
      "Justxsystems Energy"
    );
    expect(body).toContain("Aarav Sharma");
    expect(body).toContain("ENQ/26-27/0042");
    expect(body).toContain("Priya Rao");
    expect(body).toContain("Justxsystems Energy");
  });

  it("normalizes Indian 10-digit numbers into WhatsApp deep links", () => {
    expect(waHref("98765 43210", "Hello")).toBe("https://wa.me/919876543210?text=Hello");
    expect(waHref("+91-9876543210", "Hi there")).toBe("https://wa.me/919876543210?text=Hi%20there");
    expect(waHref("09876543210")).toBe("https://wa.me/919876543210");
  });

  it("covers metadata for all pipeline stages and omnichannel sources", () => {
    for (const s of PIPELINE_STAGES) {
      expect(STAGE_META[s].label).toBeTruthy();
      expect(STAGE_META[s].short).toBeTruthy();
    }
    expect(SOURCE_META.website.label).toBe("Company Website");
    expect(SOURCE_META.whatsapp.label).toBe("WhatsApp");
    expect(SOURCE_META.social_media.label).toBe("Social Media");
    expect(SOURCE_META.campaign.label).toBe("Ad Campaign");
  });

  it("exports enquiries to RFC-4180 CSV with proper escaping", () => {
    const enq = sampleEnquiry();
    enq.subject = '10kW "Rooftop", Solar';
    const csv = buildEnquiriesCsv([enq]);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Enquiry No");
    expect(lines[1]).toContain("ENQ/26-27/0042");
    expect(lines[1]).toContain('"10kW ""Rooftop"", Solar"');
    expect(lines[1]).toContain("solar; rooftop");
  });
});
