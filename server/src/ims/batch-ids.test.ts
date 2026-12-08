import { describe, expect, it } from "vitest";
import { capBatchIds } from "./batch-ids.js";

describe("capBatchIds", () => {
  it("dedupes and respects printPackMax", () => {
    expect(capBatchIds(["a", "b", "a", "c"], 2)).toEqual(["a", "b"]);
  });

  it("clamps max to 1–200", () => {
    expect(capBatchIds(["x"], 0)).toHaveLength(1);
    expect(capBatchIds(Array.from({ length: 250 }, (_, i) => String(i)), 999)).toHaveLength(200);
  });
});
