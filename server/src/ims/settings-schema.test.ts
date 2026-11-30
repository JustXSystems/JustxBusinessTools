import { describe, expect, it } from "vitest";
import { DEFAULT_IMS_ENQUIRY_SETTINGS, normalizeEnquirySettings } from "./enquiry-logic.js";
import { SettingsInput } from "./settings.js";

describe("SettingsInput schema", () => {
  it("preserves every enquirySettings field without stripping", () => {
    const fullEnquiry = {
      ...DEFAULT_IMS_ENQUIRY_SETTINGS,
      enquiryPrefix: "LEAD",
      ackSlaMinutes: 2880,
      followupSlaHours: 480,
      autoAckOnIngest: false,
      autoAckOnManualCreate: true,
      autoAckChannel: "email" as const,
      allowPublicWebhook: false,
      roundRobinEnabled: true,
      roundRobinUserIds: [11, 22],
      lastAssignedUserId: 11,
      defaultOwnerUserId: 22,
      captureToken: "tok_abc123",
      defaultSource: "whatsapp" as const,
      defaultPriority: "high" as const,
      defaultCategory: "ups" as const,
      defaultEngagement: "amc" as const,
      enabledSources: ["website", "whatsapp", "phone"] as const,
      parentAckedSources: ["website"] as const,
      requireQuotationToClose: false,
      requireLostReason: false,
      autoCloseOnQuotation: false,
      enableSiteVisits: false,
      autoSyncSiteVisitToFieldTrack: false,
      dedupeWindowDays: 45,
      hotScoreThreshold: 75,
      warmScoreThreshold: 45,
      highValueThreshold: 800_000,
      midValueThreshold: 300_000,
      ackEmailSubject: "Custom subject {{enquiryNo}}",
      ackEmailBody: "Custom body {{customerName}}",
      ackWhatsappBody: "Custom WA {{enquiryNo}}",
      lostReasons: ["Budget", "Timeline"],
      customTags: ["VIP", "Urgent"],
    };

    const parsed = SettingsInput.parse({
      payrunPrefix: "PRUN",
      enquirySettings: fullEnquiry,
      quoteSettings: {
        quotePrefix: "QT",
        numberingMode: "ims_fy",
        defaultValidityDays: 30,
      },
      docRequiredFields: {
        salesOrder: ["customerPoRef", "terms"],
        quotation: ["validUntil", "customerPhone"],
      },
    });

    expect(parsed.payrunPrefix).toBe("PRUN");
    expect(parsed.docRequiredFields?.salesOrder).toEqual(["customerPoRef", "terms"]);
    expect(parsed.docRequiredFields?.quotation).toEqual(["validUntil", "customerPhone"]);
    expect(parsed.quoteSettings?.quotePrefix).toBe("QT");
    expect(parsed.quoteSettings?.numberingMode).toBe("ims_fy");

    const normalized = normalizeEnquirySettings(parsed.enquirySettings);
    expect(normalized).toEqual(fullEnquiry);
  });
});
