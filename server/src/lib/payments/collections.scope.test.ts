import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const getActiveProfileId = vi.fn(() => 7);
const isPlatformAdmin = vi.fn(() => true);

vi.mock("../../db.js", () => ({
  pool: { query: (...args: unknown[]) => query(...args) },
}));

vi.mock("../request-context.js", () => ({
  getActiveProfileId: () => getActiveProfileId(),
}));

vi.mock("../platform-admin.js", () => ({
  isPlatformAdmin: () => isPlatformAdmin(),
}));

describe("getCollectionsSummary scope", () => {
  beforeEach(() => {
    query.mockReset();
    getActiveProfileId.mockReturnValue(7);
    isPlatformAdmin.mockReturnValue(true);
  });

  it("aggregates across all profiles for platform admin (no session profile filter)", async () => {
    query
      .mockResolvedValueOnce([[]]) // paymenttracker
      .mockResolvedValueOnce([[{ invoiced: 0 }]]) // invoices
      .mockResolvedValueOnce([[]]); // amc
    const { getCollectionsSummary } = await import("./collections.js");
    await getCollectionsSummary();
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("tool_id = 'paymenttracker' AND 1=1"),
      expect.objectContaining({ profileId: 7 }),
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("tool_id = 'invoice' AND 1=1"),
      expect.any(Object),
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("tool_id = 'amc' AND 1=1"),
      expect.any(Object),
    );
  });

  it("keeps profile filter for non-platform callers", async () => {
    isPlatformAdmin.mockReturnValue(false);
    query
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{ invoiced: 0 }]])
      .mockResolvedValueOnce([[]]);
    const { getCollectionsSummary } = await import("./collections.js");
    await getCollectionsSummary();
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("business_profile_id = :profileId"),
      expect.objectContaining({ profileId: 7 }),
    );
  });
});
