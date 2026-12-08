import { describe, expect, it } from "vitest";
import { runSeatUsageAnomalyScan } from "./seat-usage-anomaly.js";

describe("seat usage anomaly", () => {
  it("exports a runnable scanner", () => {
    expect(typeof runSeatUsageAnomalyScan).toBe("function");
  });
});
