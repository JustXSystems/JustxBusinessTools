import { describe, expect, it } from "vitest";
import { SEAT_ANOMALY_OWNER_HREF, runSeatUsageAnomalyScan } from "./seat-usage-anomaly.js";

describe("seat usage anomaly", () => {
  it("exports a runnable scanner", () => {
    expect(typeof runSeatUsageAnomalyScan).toBe("function");
  });

  it("deep-links Org Owners to Subscription On-Prem seats, not Admin Console", () => {
    expect(SEAT_ANOMALY_OWNER_HREF).toBe("/subscription?tab=billing#onprem-licenses");
    expect(SEAT_ANOMALY_OWNER_HREF.startsWith("/admin")).toBe(false);
  });
});
