import { describe, expect, it } from "vitest";
import {
  buildDocumentFlow,
  matchAutomationConditions,
  normalizePhone,
  parseAutomationActions,
  validateOppStageTransition,
  weightedPipelineValue,
} from "./crm-logic.js";

describe("crm-logic", () => {
  it("normalizes phones to digits", () => {
    expect(normalizePhone("+91 98765-43210")).toBe("919876543210");
    expect(normalizePhone("12")).toBeNull();
  });

  it("requires lost reason to close opportunity", () => {
    expect(validateOppStageTransition("lost", { lostReason: "" }).ok).toBe(false);
    expect(validateOppStageTransition("lost", { lostReason: "Budget" }).ok).toBe(true);
    expect(validateOppStageTransition("won", {}).ok).toBe(true);
  });

  it("weights pipeline by probability", () => {
    expect(weightedPipelineValue(100_000, "propose")).toBe(40_000);
    expect(weightedPipelineValue(100_000, "won")).toBe(100_000);
  });

  it("builds ERP document flow with linked nodes", () => {
    const flow = buildDocumentFlow({
      enquiryId: "e1",
      enquiryNo: "ENQ/1",
      quotationId: "q1",
      quotationNo: "QT/1",
      opportunityId: "o1",
      opportunityNo: "OPP/1",
      paymentDone: false,
    });
    expect(flow.find((n) => n.key === "enquiry")?.status).toBe("done");
    expect(flow.find((n) => n.key === "quotation")?.caption).toBe("QT/1");
    expect(flow.find((n) => n.key === "invoice")?.status).toBe("empty");
    expect(flow.find((n) => n.key === "payment")?.status).toBe("empty");
  });

  it("matches automation conditions", () => {
    expect(matchAutomationConditions({ stage: "hot" }, { stage: "hot" })).toBe(true);
    expect(matchAutomationConditions({ stage: ["hot", "warm"] }, { stage: "warm" })).toBe(true);
    expect(matchAutomationConditions({ stage: "hot" }, { stage: "cold" })).toBe(false);
    expect(matchAutomationConditions(null, {})).toBe(true);
  });

  it("parses automation actions", () => {
    const actions = parseAutomationActions([
      { kind: "notify_inapp", title: "Hi" },
      { kind: "unknown" },
      { kind: "create_service_ticket" },
    ]);
    expect(actions.map((a) => a.kind)).toEqual(["notify_inapp", "create_service_ticket"]);
  });
});
