import { describe, expect, it } from "vitest";
import {
  aggregateLostReasons,
  approvalGateRequired,
  buildForecastPulse,
  computeDealHealthScore,
  contractRenewalBucket,
  detectAtRiskDeals,
  detectSilentAccounts,
  isWithinQuietHours,
  nextCadenceDueAt,
  normalizeDealHealthWeights,
  parseCadenceSteps,
  planMergeRehome,
  playbookProgress,
  quotaAttainment,
  sourceAttributionRollup,
} from "./crm-intelligence.js";

describe("crm-intelligence", () => {
  it("scores deal health with explainable factors", () => {
    const healthy = computeDealHealthScore({
      stage: "negotiate",
      amount: 250_000,
      probability: 70,
      daysSinceActivity: 1,
      daysInStage: 4,
      hasChampionOrEconomic: true,
      hasPrimaryContact: true,
      overdueArAmount: 0,
      hotDealAmountInr: 100_000,
    });
    expect(healthy.score).toBeGreaterThanOrEqual(80);
    expect(healthy.band).toMatch(/healthy|elite/);
    expect(healthy.factors.length).toBe(5);
    expect(healthy.rationale).toMatch(/100|HEALTHY|ELITE/i);

    const stale = computeDealHealthScore({
      stage: "propose",
      amount: 20_000,
      probability: 20,
      daysSinceActivity: 40,
      daysInStage: 45,
      hasChampionOrEconomic: false,
      hasPrimaryContact: false,
      overdueArAmount: 500_000,
      hotDealAmountInr: 100_000,
    });
    expect(stale.score).toBeLessThan(45);
    expect(stale.band).toBe("critical");
  });

  it("normalizes deal health weights to ~100", () => {
    const w = normalizeDealHealthWeights({ activity: 50, stageAge: 50, committee: 50, arHealth: 50, amountFit: 50 });
    const sum = w.activity + w.stageAge + w.committee + w.arHealth + w.amountFit;
    expect(sum).toBeGreaterThanOrEqual(98);
    expect(sum).toBeLessThanOrEqual(102);
  });

  it("builds forecast pulse buckets", () => {
    const pulse = buildForecastPulse(
      [
        { id: "1", amount: 100_000, probability: 50, expectedClose: "2026-12-15", stage: "negotiate" },
        { id: "2", amount: 200_000, probability: 80, expectedClose: "2027-01-10", stage: "verbal_commit" },
        { id: "3", amount: 50_000, probability: 40, expectedClose: null, stage: "qualify" },
      ],
      { todayISO: "2026-12-10", horizonMonths: 3 },
    );
    expect(pulse.months).toHaveLength(3);
    expect(pulse.months[0]!.ym).toBe("2026-12");
    expect(pulse.months[0]!.weighted).toBe(50_000);
    expect(pulse.months[1]!.weighted).toBe(160_000);
    expect(pulse.undatedWeighted).toBe(20_000);
    expect(pulse.totalWeighted).toBe(210_000);
  });

  it("aggregates lost reasons and merge rehome plan", () => {
    expect(
      aggregateLostReasons([
        { lostReason: "Price", amount: 10 },
        { lostReason: " price ", amount: 5 },
        { lostReason: "", amount: 1 },
      ]),
    ).toEqual([
      { reason: "price", count: 2, amount: 15 },
      { reason: "unspecified", count: 1, amount: 1 },
    ]);
    const plan = planMergeRehome({ ims_enquiries: 2, ims_crm_opportunities: 1, ims_quotations: 0 });
    expect(plan.total).toBe(3);
    expect(plan.steps.map((s) => s.table)).toEqual(["ims_enquiries", "ims_crm_opportunities"]);
  });

  it("handles cadence steps, quiet hours, and due dates", () => {
    const steps = parseCadenceSteps([
      { dayOffset: 3, channel: "whatsapp", template: "Follow up" },
      { dayOffset: 0, channel: "call", template: "Intro call" },
      { dayOffset: 1, channel: "fax", template: "bad" },
    ]);
    expect(steps).toHaveLength(2);
    expect(steps[0]!.dayOffset).toBe(0);
    expect(nextCadenceDueAt("2026-12-10T06:00:00.000Z", steps, 1)?.startsWith("2026-12-13")).toBe(true);
    expect(isWithinQuietHours(22, 21, 8)).toBe(true);
    expect(isWithinQuietHours(10, 21, 8)).toBe(false);
  });

  it("detects at-risk deals and silent accounts", () => {
    const risks = detectAtRiskDeals(
      [
        { id: "a", stage: "propose", daysSinceActivity: 20, daysPastClose: null },
        { id: "b", stage: "negotiate", daysSinceActivity: 1, daysPastClose: 3 },
        { id: "c", stage: "won", daysSinceActivity: 99, daysPastClose: 9 },
      ],
      { staleDealDays: 14 },
    );
    expect(risks.map((r) => r.id).sort()).toEqual(["a", "b"]);
    const silent = detectSilentAccounts(
      [
        { partyId: "p1", daysSinceTouch: 60, openPipeline: 0 },
        { partyId: "p2", daysSinceTouch: 10, openPipeline: 0 },
        { partyId: "p3", daysSinceTouch: 90, openPipeline: 5000 },
      ],
      { silentAccountDays: 45 },
    );
    expect(silent).toEqual([{ partyId: "p1", reason: expect.stringContaining("Silent 60d") }]);
  });

  it("computes quotas, approvals, playbooks, contracts, sources", () => {
    expect(quotaAttainment({ targetAmount: 100, wonAmount: 80, targetDeals: 10, wonDeals: 5 })).toEqual({
      amountPct: 80,
      dealsPct: 50,
      onTrack: true,
    });
    expect(
      approvalGateRequired({
        discountPct: 18,
        discountApprovalPct: 10,
        creditExposureInr: 50_000,
        creditApprovalInr: 100_000,
      }).reasons[0],
    ).toMatch(/Discount/);
    expect(
      playbookProgress(
        [
          { id: "1", label: "Site survey", required: true },
          { id: "2", label: "Send quote" },
        ],
        ["2"],
      ).missingRequired,
    ).toEqual(["Site survey"]);
    expect(contractRenewalBucket("2026-12-01", "2026-12-10")).toBe("expired");
    expect(contractRenewalBucket("2026-12-20", "2026-12-10", 30)).toBe("due_soon");
    const sources = sourceAttributionRollup([
      { source: "WhatsApp", value: 10 },
      { source: "WhatsApp" },
      { source: null, value: 1 },
    ]);
    expect(sources[0]).toEqual({ source: "WhatsApp", count: 2, value: 10 });
    expect(sources[1]!.source).toBe("unknown");
  });
});
