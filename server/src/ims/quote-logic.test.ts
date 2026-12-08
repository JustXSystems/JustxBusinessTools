import { describe, expect, it } from "vitest";
import {
  milestoneBySeq,
  normalizeBillingMilestones,
  remainingProgressCap,
  scaleQtysByProgressPct,
} from "./quote-logic.js";

describe("billing milestones", () => {
  it("normalizes pct milestones and rejects over 100%", () => {
    expect(
      normalizeBillingMilestones([
        { label: "Advance", pct: 30 },
        { label: "Delivery", pct: 40 },
        { label: "Retention", pct: 30 },
      ]),
    ).toEqual([
      { seq: 1, label: "Advance", pct: 30, amount: null },
      { seq: 2, label: "Delivery", pct: 40, amount: null },
      { seq: 3, label: "Retention", pct: 30, amount: null },
    ]);
    expect(() => normalizeBillingMilestones([{ pct: 60 }, { pct: 50 }])).toThrow(/100%/);
  });

  it("accepts amount-only milestones", () => {
    expect(normalizeBillingMilestones([{ label: "Mob", amount: 50000 }])).toEqual([
      { seq: 1, label: "Mob", pct: null, amount: 50000 },
    ]);
  });

  it("computes remaining progress cap", () => {
    const ms = normalizeBillingMilestones([{ pct: 40 }, { pct: 60 }]);
    expect(remainingProgressCap(0, ms)).toBe(100);
    expect(remainingProgressCap(40, ms)).toBe(60);
    expect(remainingProgressCap(100, ms)).toBe(0);
  });

  it("scales qtys by progress pct", () => {
    expect(scaleQtysByProgressPct([{ qty: 10 }, { qty: 4 }], 25)).toEqual([{ qty: 2.5 }, { qty: 1 }]);
    expect(scaleQtysByProgressPct([{ qty: 10 }], 0)).toEqual([]);
  });

  it("finds milestone by seq", () => {
    const ms = normalizeBillingMilestones([{ label: "A", pct: 50 }, { label: "B", pct: 50 }]);
    expect(milestoneBySeq(ms, 2)?.label).toBe("B");
    expect(milestoneBySeq(ms, 9)).toBeNull();
  });
});
