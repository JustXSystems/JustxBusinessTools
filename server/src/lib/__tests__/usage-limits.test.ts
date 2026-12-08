import { describe, expect, it } from "vitest";
import {
  buildUsagePayload,
  clampNearLimitThresholdPct,
  isNearRecordLimit,
  LimitReachedError,
} from "../usage-limits.js";

describe("buildUsagePayload", () => {
  it("marks near limit by commerce threshold pct (default 80), not legacy limit-4", () => {
    // 22/28 ≈ 79% — below default 80
    expect(buildUsagePayload("payment", 22, 28).nearLimit).toBe(false);
    // 23/28 ≈ 82% — at/above default 80
    const usage = buildUsagePayload("payment", 23, 28);
    expect(usage.nearLimit).toBe(true);
    expect(usage.atLimit).toBe(false);
  });

  it("honors an explicit nearLimitThresholdPct", () => {
    expect(buildUsagePayload("vendors", 24, 28, 90).nearLimit).toBe(false); // 86%
    expect(buildUsagePayload("vendors", 24, 28, 75).nearLimit).toBe(true);
  });

  it("marks at limit at 28", () => {
    const usage = buildUsagePayload("invoice", 28, 28);
    expect(usage.atLimit).toBe(true);
    expect(usage.nearLimit).toBe(true);
  });

  it("never limits Pro (null limit)", () => {
    const usage = buildUsagePayload("invoice", 100, null);
    expect(usage.limit).toBeNull();
    expect(usage.atLimit).toBe(false);
    expect(usage.nearLimit).toBe(false);
  });
});

describe("isNearRecordLimit / clampNearLimitThresholdPct", () => {
  it("clamps threshold into 1..99", () => {
    expect(clampNearLimitThresholdPct(0)).toBe(1);
    expect(clampNearLimitThresholdPct(150)).toBe(99);
    expect(clampNearLimitThresholdPct(undefined)).toBe(80);
  });

  it("matches usage-summary utilization semantics", () => {
    expect(isNearRecordLimit(22, 28, 75)).toBe(true);
    expect(isNearRecordLimit(22, 28, 80)).toBe(false);
    expect(isNearRecordLimit(28, 28, 80)).toBe(true);
  });
});

describe("LimitReachedError", () => {
  it("carries limit and code", () => {
    const err = new LimitReachedError(28);
    expect(err.code).toBe("FREE_LIMIT_REACHED");
    expect(err.limit).toBe(28);
  });
});
