import { describe, expect, it } from "vitest";
import {
  buildDocumentFlow,
  classifyExpectedClose,
  computeNextBestAction,
  crmNoticePath,
  documentFlowCoverage,
  matchAutomationConditions,
  nextOppStageAfterBom,
  normalizeAccountTier,
  normalizeDecisionRole,
  normalizeLifecycle,
  normalizeOppStage,
  normalizePhone,
  parseAutomationActions,
  pickRoundRobinOwner,
  stageAfterLinkQuotation,
  suggestLifecycleFromAr,
  validateOppStageTransition,
  HIGH_VALUE_WON_CONTACT_INR,
  buildOwnerDigestSummary,
  decisionRoleNudgeForWon,
  nextOppStageAfterQuoteApproved,
  requireBuyingCommitteeForWon,
  requirePrimaryContactForWon,
  scoreAccountDuplicatePair,
  shouldPushOwnerDigest,
  validateAccountMerge,
  waKindFromDeskBucket,
  waMeUrl,
  waReminderText,
  weightedPipelineValue,
  type OpportunityStage,
} from "./crm-logic.js";

describe("crm-logic — normalize", () => {
  it("normalizes phones to digits with length guards", () => {
    expect(normalizePhone("+91 98765-43210")).toBe("919876543210");
    expect(normalizePhone("9876543210")).toBe("9876543210");
    expect(normalizePhone("12")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("0000-0000-0000-9999")).toBe("000000009999"); // last 12 digits
  });

  it("normalizes stages, tiers, lifecycle, decision roles with safe defaults", () => {
    expect(normalizeOppStage("negotiate")).toBe("negotiate");
    expect(normalizeOppStage("Nope")).toBe("qualify");
    expect(normalizeAccountTier("a")).toBe("A");
    expect(normalizeAccountTier("Z")).toBe("B");
    expect(normalizeLifecycle("at_risk")).toBe("at_risk");
    expect(normalizeLifecycle("x")).toBe("prospect");
    expect(normalizeDecisionRole("champion")).toBe("champion");
    expect(normalizeDecisionRole("ceo")).toBe("user");
  });
});

describe("crm-logic — opportunity stages", () => {
  it("requires lost reason to close opportunity", () => {
    expect(validateOppStageTransition("lost", { lostReason: "" }).ok).toBe(false);
    expect(validateOppStageTransition("lost", { lostReason: "Budget" }).ok).toBe(true);
    expect(validateOppStageTransition("won", {}).ok).toBe(true);
    expect(validateOppStageTransition("negotiate", {}).ok).toBe(true);
  });

  it("weights pipeline by probability", () => {
    expect(weightedPipelineValue(100_000, "propose")).toBe(40_000);
    expect(weightedPipelineValue(100_000, "won")).toBe(100_000);
    expect(weightedPipelineValue(100_000, "lost")).toBe(0);
    expect(weightedPipelineValue(100_000, "qualify", 50)).toBe(50_000);
  });

  it("advances early opportunity stages after Quote→BOM", () => {
    expect(nextOppStageAfterBom("qualify")).toBe("propose");
    expect(nextOppStageAfterBom("propose")).toBe("negotiate");
    expect(nextOppStageAfterBom("negotiate")).toBeNull();
    expect(nextOppStageAfterBom("verbal_commit")).toBeNull();
    expect(nextOppStageAfterBom("won")).toBeNull();
    expect(nextOppStageAfterBom("lost")).toBeNull();
  });

  it("advances qualify→propose when linking a quotation", () => {
    expect(stageAfterLinkQuotation("qualify")).toBe("propose");
    expect(stageAfterLinkQuotation("propose")).toBe("propose");
    expect(stageAfterLinkQuotation("negotiate")).toBe("negotiate");
    expect(stageAfterLinkQuotation("won")).toBe("won");
  });
});

describe("crm-logic — document flow (ERP chain)", () => {
  it("builds empty strip with stable order", () => {
    const flow = buildDocumentFlow({});
    expect(flow.map((n) => n.key)).toEqual([
      "enquiry",
      "site_visit",
      "quotation",
      "opportunity",
      "bom",
      "bom_dc",
      "sales_order",
      "delivery",
      "invoice",
      "payment",
    ]);
    expect(documentFlowCoverage(flow).lit).toBe(0);
  });

  it("lights order path Quote → SO → Delivery → Invoice → Payment", () => {
    const flow = buildDocumentFlow({
      enquiryId: "e1",
      enquiryNo: "ENQ/1",
      quotationId: "q1",
      quotationNo: "QT/1",
      opportunityId: "o1",
      opportunityNo: "OPP/1",
      salesOrderId: "s1",
      salesOrderNo: "SO/1",
      deliveryId: "d1",
      deliveryNo: "SODC/1",
      invoiceId: "i1",
      invoiceNo: "INV/1",
      paymentDone: true,
    });
    const cov = documentFlowCoverage(flow);
    expect(cov.keysLit).toEqual([
      "enquiry",
      "quotation",
      "opportunity",
      "sales_order",
      "delivery",
      "invoice",
      "payment",
    ]);
    expect(flow.find((n) => n.key === "bom")?.status).toBe("empty");
    expect(flow.find((n) => n.key === "payment")?.status).toBe("done");
    expect(flow.find((n) => n.key === "delivery")?.module).toBe("salesOrders");
  });

  it("lights stock path Quote → BOM → BOM DC → Invoice with payment active", () => {
    const flow = buildDocumentFlow({
      enquiryId: "e1",
      enquiryNo: "ENQ/1",
      hasSiteVisit: true,
      quotationId: "q1",
      quotationNo: "QT/1",
      opportunityId: "o1",
      opportunityNo: "OPP/1",
      bomId: "b1",
      bomNo: "BOM/1",
      bomDcId: "dc1",
      bomDcNo: "DC/1",
      invoiceId: "i1",
      invoiceNo: "INV/1",
      paymentDone: false,
    });
    expect(flow.find((n) => n.key === "site_visit")?.status).toBe("done");
    expect(flow.find((n) => n.key === "bom")?.status).toBe("done");
    expect(flow.find((n) => n.key === "bom_dc")?.module).toBe("bomDc");
    expect(flow.find((n) => n.key === "sales_order")?.status).toBe("empty");
    expect(flow.find((n) => n.key === "payment")?.status).toBe("active");
    const keys = flow.map((n) => n.key);
    expect(keys.indexOf("bom")).toBeLessThan(keys.indexOf("sales_order"));
    expect(keys.indexOf("bom_dc")).toBeLessThan(keys.indexOf("invoice"));
  });

  it("keeps both paths visible when mixed links exist", () => {
    const flow = buildDocumentFlow({
      quotationId: "q1",
      quotationNo: "QT/1",
      bomId: "b1",
      bomNo: "BOM/1",
      salesOrderId: "s1",
      salesOrderNo: "SO/1",
      invoiceId: "i1",
      invoiceNo: "INV/1",
    });
    expect(flow.find((n) => n.key === "bom")?.status).toBe("done");
    expect(flow.find((n) => n.key === "sales_order")?.status).toBe("done");
    expect(flow.find((n) => n.key === "payment")?.status).toBe("active"); // invoice lit → payment active
    expect(documentFlowCoverage(flow).keysLit).toEqual([
      "quotation",
      "bom",
      "sales_order",
      "invoice",
      "payment",
    ]);
  });
});

describe("crm-logic — automation", () => {
  it("matches automation conditions including arrays and null=any", () => {
    expect(matchAutomationConditions({ stage: "hot" }, { stage: "hot" })).toBe(true);
    expect(matchAutomationConditions({ stage: ["hot", "warm"] }, { stage: "warm" })).toBe(true);
    expect(matchAutomationConditions({ stage: "hot" }, { stage: "cold" })).toBe(false);
    expect(matchAutomationConditions(null, {})).toBe(true);
    expect(matchAutomationConditions({ stage: null }, { stage: "x" })).toBe(true);
    expect(matchAutomationConditions({ a: "1", b: "2" }, { a: "1", b: "9" })).toBe(false);
  });

  it("parses automation actions and drops unknown kinds", () => {
    const actions = parseAutomationActions([
      { kind: "notify_inapp", title: "Hi" },
      { kind: "unknown" },
      { kind: "create_service_ticket" },
      { kind: "assign_owner", ownerUserId: 3 },
      { kind: "set_stage", stage: "propose" },
      { kind: "create_field_task" },
      null,
      "nope",
    ]);
    expect(actions.map((a) => a.kind)).toEqual([
      "notify_inapp",
      "create_service_ticket",
      "assign_owner",
      "set_stage",
      "create_field_task",
    ]);
    expect(parseAutomationActions(null)).toEqual([]);
    expect(parseAutomationActions({})).toEqual([]);
  });

  it("picks round-robin owners stably", () => {
    const pool = [
      { userId: 1, name: "A" },
      { userId: 2, name: "B" },
      { userId: 3, name: "C" },
    ];
    expect(pickRoundRobinOwner([], "x")).toBeNull();
    const a = pickRoundRobinOwner(pool, "seed-1");
    const b = pickRoundRobinOwner(pool, "seed-1");
    expect(a).toEqual(b);
    expect(pickRoundRobinOwner(pool, 0)?.userId).toBe(1);
    expect(pickRoundRobinOwner(pool, 1)?.userId).toBe(2);
    expect(pickRoundRobinOwner(pool, 2)?.userId).toBe(3);
    expect(pickRoundRobinOwner(pool, 3)?.userId).toBe(1);
  });
});

describe("crm-logic — expected close & next-best-action", () => {
  const today = "2026-12-09";

  it("classifies expected close for open stages only", () => {
    expect(classifyExpectedClose(today, "2026-12-01", "verbal_commit")).toBe("overdue");
    expect(classifyExpectedClose(today, "2026-12-09", "negotiate")).toBe("today");
    expect(classifyExpectedClose(today, "2026-12-15", "propose")).toBeNull();
    expect(classifyExpectedClose(today, "2026-12-01", "won")).toBeNull();
    expect(classifyExpectedClose(today, "bad", "qualify")).toBeNull();
    expect(classifyExpectedClose(today, null, "qualify")).toBeNull();
  });

  it("computes explainable next-best-action across the deal lifecycle", () => {
    expect(computeNextBestAction({ stage: "qualify", todayISO: today }).action).toMatch(/Qualify|quotation/i);
    expect(
      computeNextBestAction({ stage: "qualify", todayISO: today, quotationId: null }).action,
    ).toMatch(/quotation/i);
    expect(
      computeNextBestAction({
        stage: "propose",
        todayISO: today,
        quotationId: "q1",
        nextFollowUpAt: "2026-12-01",
      }).action,
    ).toMatch(/follow-up/i);
    expect(
      computeNextBestAction({
        stage: "verbal_commit",
        todayISO: today,
        quotationId: "q1",
        expectedClose: "2026-12-01",
      }).action,
    ).toMatch(/close/i);
    expect(
      computeNextBestAction({ stage: "verbal_commit", todayISO: today, quotationId: "q1" }).action,
    ).toMatch(/Mark won|SO/i);
    expect(computeNextBestAction({ stage: "won", todayISO: today }).action).toMatch(/SO|BOM/i);
    expect(
      computeNextBestAction({ stage: "won", todayISO: today, salesOrderId: "s1" }).action,
    ).toMatch(/delivery|invoice/i);
    expect(computeNextBestAction({ stage: "lost", todayISO: today }).action).toMatch(/Archive/i);
  });

  it("covers every open stage without throwing", () => {
    const stages: OpportunityStage[] = ["qualify", "propose", "negotiate", "verbal_commit", "won", "lost"];
    for (const stage of stages) {
      const nba = computeNextBestAction({ stage, todayISO: today, amount: 50_000 });
      expect(nba.action.length).toBeGreaterThan(2);
      expect(nba.reason.length).toBeGreaterThan(2);
    }
  });
});

describe("crm-logic — lifecycle from AR + WA + notice paths", () => {
  it("suggests at_risk when overdue past threshold and clears when paid", () => {
    expect(
      suggestLifecycleFromAr({ current: "active", overdueAmount: 10_000, maxOverdueDays: 45 }),
    ).toBe("at_risk");
    expect(
      suggestLifecycleFromAr({ current: "at_risk", overdueAmount: 10_000, maxOverdueDays: 45 }),
    ).toBeNull();
    expect(
      suggestLifecycleFromAr({ current: "at_risk", overdueAmount: 0, maxOverdueDays: 0 }),
    ).toBe("active");
    expect(
      suggestLifecycleFromAr({ current: "churned", overdueAmount: 99_000, maxOverdueDays: 90 }),
    ).toBeNull();
    expect(
      suggestLifecycleFromAr({ current: "prospect", overdueAmount: 100, maxOverdueDays: 10, atRiskAfterDays: 30 }),
    ).toBeNull();
    expect(
      suggestLifecycleFromAr({ current: "prospect", overdueAmount: 100, maxOverdueDays: 31, atRiskAfterDays: 30 }),
    ).toBe("at_risk");
  });

  it("builds dealer WA reminder copy for each desk kind", () => {
    expect(waReminderText("collections", { partyName: "Acme", title: "INV/1", meta: "₹5,000" })).toMatch(/payment/i);
    expect(waReminderText("close_due", { partyName: "Acme", title: "OPP/1" })).toMatch(/confirm the order/i);
    expect(waReminderText("followup", { title: "ENQ/1" })).toMatch(/following up/i);
    expect(waReminderText("ack", { partyName: "Ravi", title: "ENQ/9" })).toMatch(/received/i);
    expect(waReminderText("service", { title: "TKT/1", meta: "SLA" })).toMatch(/service ticket/i);
  });

  it("maps CRM entity types to IMS deep-link paths", () => {
    expect(crmNoticePath("opportunity", "abc")).toBe("?m=opportunities&open=abc");
    expect(crmNoticePath("enquiry", "e1")).toBe("?m=enquiries&open=e1");
    expect(crmNoticePath("ticket", "t1")).toContain("crmService");
    expect(crmNoticePath("party", "p1")).toContain("customer360");
    expect(crmNoticePath("invoice", "i1")).toContain("actionDesk");
    expect(crmNoticePath("unknown", "x")).toContain("actionDesk");
  });

  it("gates high-value Mark Won without primary contact", () => {
    expect(requirePrimaryContactForWon({ amount: 50_000, primaryContactId: null }).ok).toBe(true);
    expect(requirePrimaryContactForWon({ amount: HIGH_VALUE_WON_CONTACT_INR - 1 }).ok).toBe(true);
    expect(requirePrimaryContactForWon({ amount: HIGH_VALUE_WON_CONTACT_INR, primaryContactId: null }).ok).toBe(false);
    expect(requirePrimaryContactForWon({ amount: 250_000, primaryContactId: "" }).ok).toBe(false);
    expect(
      requirePrimaryContactForWon({ amount: 250_000, primaryContactId: "c-1" }).ok,
    ).toBe(true);
    expect(
      requirePrimaryContactForWon({ amount: 10_000, primaryContactId: null, thresholdInr: 5_000 }).ok,
    ).toBe(false);
    const blocked = requirePrimaryContactForWon({ amount: 100_000, primaryContactId: null });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toMatch(/primary contact/i);
  });

  it("maps Action Desk buckets to WA kinds and builds wa.me URLs", () => {
    expect(waKindFromDeskBucket("collections")).toBe("collections");
    expect(waKindFromDeskBucket("close_due")).toBe("close_due");
    expect(waKindFromDeskBucket("ack_breached")).toBe("ack");
    expect(waKindFromDeskBucket("needs_ack")).toBe("ack");
    expect(waKindFromDeskBucket("service_sla")).toBe("service");
    expect(waKindFromDeskBucket("followup_overdue")).toBe("followup");
    expect(waMeUrl("9876543210", "Hello")).toBe("https://wa.me/9876543210?text=Hello");
    expect(waMeUrl("+91 98765-43210", "Hi there")).toContain("919876543210");
    expect(waMeUrl("", "x")).toBe("");
    expect(waMeUrl("91 98765 43210", "")).toBe("https://wa.me/919876543210");
  });

  it("keeps round-robin owner pick stable across identical seeds", () => {
    const pool = [
      { userId: 11, name: "Asha" },
      { userId: 22, name: "Bala" },
      { userId: 33, name: "Chetan" },
    ];
    const a = pickRoundRobinOwner(pool, "rule-x:entity-1");
    const b = pickRoundRobinOwner(pool, "rule-x:entity-1");
    expect(a?.userId).toBe(b?.userId);
    expect(pickRoundRobinOwner(pool, "rule-x:entity-2")?.userId).not.toBeUndefined();
    const spread = new Set(
      ["e1", "e2", "e3", "e4", "e5", "e6"].map((id) => pickRoundRobinOwner(pool, `r:${id}`)?.userId),
    );
    expect(spread.size).toBeGreaterThan(1);
  });

  it("advances opportunity stages when quotation is approved", () => {
    expect(nextOppStageAfterQuoteApproved("qualify")).toBe("propose");
    expect(nextOppStageAfterQuoteApproved("propose")).toBe("negotiate");
    expect(nextOppStageAfterQuoteApproved("negotiate")).toBe("verbal_commit");
    expect(nextOppStageAfterQuoteApproved("verbal_commit")).toBeNull();
    expect(nextOppStageAfterQuoteApproved("won")).toBeNull();
  });

  it("nudges high-value deals toward champion/economic buyer roles", () => {
    expect(decisionRoleNudgeForWon({ amount: 50_000, decisionRole: "user" })).toBeNull();
    expect(decisionRoleNudgeForWon({ amount: 200_000, decisionRole: "champion" })).toBeNull();
    expect(decisionRoleNudgeForWon({ amount: 200_000, decisionRole: "economic" })).toBeNull();
    expect(decisionRoleNudgeForWon({ amount: 200_000, decisionRole: null })).toMatch(/champion/i);
    expect(decisionRoleNudgeForWon({ amount: 200_000, decisionRole: "technical" })).toMatch(/prefer champion/i);
  });

  it("scores account duplicate pairs for soft-merge suggestions", () => {
    expect(
      scoreAccountDuplicatePair(
        { name: "Acme Pvt", mobile: "9876543210", gstin: "27AAAAA0000A1Z5" },
        { name: "Other", mobile: "9999999999", gstin: "27AAAAA0000A1Z5" },
      ).score,
    ).toBeGreaterThanOrEqual(100);
    expect(
      scoreAccountDuplicatePair(
        { name: "Acme", mobile: "98765 43210", email: "a@x.com" },
        { name: "Acme", mobile: "9876543210", email: "a@x.com" },
      ).reasons,
    ).toEqual(expect.arrayContaining(["same mobile", "same email", "same name"]));
    expect(scoreAccountDuplicatePair({ name: "A" }, { name: "B" }).score).toBe(0);
  });

  it("builds owner digest summary copy", () => {
    expect(buildOwnerDigestSummary({ followupOverdue: 0, closeDue: 0, collections: 0, hotDeals: 0 })).toMatch(/clear/i);
    expect(
      buildOwnerDigestSummary({ followupOverdue: 2, closeDue: 1, collections: 3, hotDeals: 0 }),
    ).toMatch(/2 overdue follow-ups/);
  });

  it("hard buying-committee gate respects settings flag and roles", () => {
    expect(
      requireBuyingCommitteeForWon({
        amount: 200_000,
        primaryContactId: null,
        decisionRole: null,
        enabled: false,
      }).ok,
    ).toBe(false);
    expect(
      requireBuyingCommitteeForWon({
        amount: 50_000,
        primaryContactId: null,
        decisionRole: null,
        enabled: true,
      }).ok,
    ).toBe(true);
    expect(
      requireBuyingCommitteeForWon({
        amount: 200_000,
        primaryContactId: "c1",
        decisionRole: "technical",
        enabled: true,
      }).ok,
    ).toBe(false);
    expect(
      requireBuyingCommitteeForWon({
        amount: 200_000,
        primaryContactId: "c1",
        decisionRole: "champion",
        enabled: true,
      }).ok,
    ).toBe(true);
    expect(
      requireBuyingCommitteeForWon({
        amount: 200_000,
        primaryContactId: "c1",
        decisionRole: "user",
        enabled: false,
      }).ok,
    ).toBe(true);
  });

  it("validates account merge pairs and digest push worthiness", () => {
    expect(validateAccountMerge({ keepPartyId: "a", mergePartyId: "a" }).ok).toBe(false);
    expect(validateAccountMerge({ keepPartyId: "", mergePartyId: "b" }).ok).toBe(false);
    expect(validateAccountMerge({ keepPartyId: "a", mergePartyId: "b" }).ok).toBe(true);
    expect(shouldPushOwnerDigest({ followupOverdue: 0, closeDue: 0, collections: 0, hotDeals: 0 })).toBe(false);
    expect(shouldPushOwnerDigest({ followupOverdue: 1, closeDue: 0, collections: 0, hotDeals: 0 })).toBe(true);
  });
});
