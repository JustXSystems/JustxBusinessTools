import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const publishNotification = vi.fn();
const getActiveOrgId = vi.fn(() => 99);
const getActiveUserId = vi.fn(() => 7);
const isPlatformAdmin = vi.fn(() => true);

vi.mock("../../db.js", () => ({
  pool: { query: (...args: unknown[]) => query(...args) },
}));

vi.mock("../notification-publish.js", () => ({
  publishNotification: (...args: unknown[]) => publishNotification(...args),
}));

vi.mock("../request-context.js", () => ({
  getActiveOrgId: () => getActiveOrgId(),
  getActiveUserId: () => getActiveUserId(),
}));

vi.mock("../platform-admin.js", () => ({
  isPlatformAdmin: () => isPlatformAdmin(),
}));

describe("admin approvals", () => {
  beforeEach(() => {
    query.mockReset();
    publishNotification.mockReset();
    getActiveOrgId.mockReturnValue(99);
    getActiveUserId.mockReturnValue(7);
    isPlatformAdmin.mockReturnValue(true);
  });

  it("createApproval requires explicit organizationId for platform admin", async () => {
    const { createApproval } = await import("./approvals.js");
    await expect(
      createApproval({ entityType: "business_profile", entityId: "12", action: "create" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(query).not.toHaveBeenCalled();
  });

  it("createApproval uses the passed organizationId, not session org", async () => {
    query.mockResolvedValueOnce([{ insertId: 55 }]);
    publishNotification.mockResolvedValue(undefined);
    const { createApproval } = await import("./approvals.js");
    const id = await createApproval({
      entityType: "payment_op",
      entityId: "3",
      action: "create",
      organizationId: 42,
    });
    expect(id).toBe(55);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO approval_requests"),
      expect.objectContaining({ orgId: 42, entityId: "3" }),
    );
    expect(publishNotification).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 42 }),
    );
  });

  it("reviewApproval uses the row organization, not session org", async () => {
    query
      .mockResolvedValueOnce([
        [
          {
            requested_by: 2,
            organization_id: 42,
            entity_type: "payment_op",
            entity_id: "3",
            action: "create",
          },
        ],
      ])
      .mockResolvedValueOnce([{}]);
    publishNotification.mockResolvedValue(undefined);
    const { reviewApproval } = await import("./approvals.js");
    await reviewApproval(55, "approved");
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("UPDATE approval_requests"),
      expect.objectContaining({ id: 55, orgId: 42 }),
    );
    expect(getActiveOrgId).not.toHaveBeenCalled();
  });
});
