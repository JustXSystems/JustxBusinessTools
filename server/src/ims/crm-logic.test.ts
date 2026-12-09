import { describe, expect, it } from "vitest";
import {
  buildDocumentFlow,
  matchAutomationConditions,
  nextOppStageAfterBom,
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

  it("builds ERP document flow with linked nodes including BOM path", () => {
    const flow = buildDocumentFlow({
      enquiryId: "e1",
      enquiryNo: "ENQ/1",
      quotationId: "q1",
      quotationNo: "QT/1",
      opportunityId: "o1",
      opportunityNo: "OPP/1",
      bomId: "b1",
      bomNo: "BOM/1",
      bomDcId: "d1",
      bomDcNo: "DC/1",
      paymentDone: false,
    });
    expect(flow.find((n) => n.key === "enquiry")?.status).toBe("done");
    expect(flow.find((n) => n.key === "quotation")?.caption).toBe("QT/1");
    expect(flow.find((n) => n.key === "bom")?.status).toBe("done");
    expect(flow.find((n) => n.key === "bom")?.module).toBe("bom");
    expect(flow.find((n) => n.key === "bom_dc")?.caption).toBe("DC/1");
    expect(flow.find((n) => n.key === "bom_dc")?.module).toBe("bomDc");
    expect(flow.find((n) => n.key === "invoice")?.status).toBe("empty");
    expect(flow.find((n) => n.key === "payment")?.status).toBe("empty");
    const keys = flow.map((n) => n.key);
    expect(keys.indexOf("bom")).toBeLessThan(keys.indexOf("sales_order"));
    expect(keys.indexOf("bom_dc")).toBeLessThan(keys.indexOf("invoice"));
  });

  it("advances early opportunity stages after Quote→BOM", () => {
    expect(nextOppStageAfterBom("qualify")).toBe("propose");
    expect(nextOppStageAfterBom("propose")).toBe("negotiate");
    expect(nextOppStageAfterBom("negotiate")).toBeNull();
    expect(nextOppStageAfterBom("won")).toBeNull();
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
