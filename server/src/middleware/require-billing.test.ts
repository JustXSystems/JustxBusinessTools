import type { Request, Response, NextFunction } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const roleAllows = vi.fn();
const getActiveRole = vi.fn();

vi.mock("../lib/roles/matrix.js", () => ({
  roleAllows: (...args: unknown[]) => roleAllows(...args),
}));
vi.mock("../lib/request-context.js", () => ({
  getActiveRole: () => getActiveRole(),
}));

describe("requireBilling middleware (Issue #87)", () => {
  beforeEach(() => {
    roleAllows.mockReset();
    getActiveRole.mockReset();
  });

  it("allows owner/admin with billing capability", async () => {
    getActiveRole.mockReturnValue("owner");
    roleAllows.mockResolvedValue(true);
    const { requireBilling } = await import("../middleware/require-billing.js");
    const next = vi.fn();
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await requireBilling({} as Request, res as unknown as Response, next as NextFunction);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("rejects staff/viewer without billing capability", async () => {
    getActiveRole.mockReturnValue("staff");
    roleAllows.mockResolvedValue(false);
    vi.resetModules();
    vi.doMock("../lib/roles/matrix.js", () => ({
      roleAllows: (...args: unknown[]) => roleAllows(...args),
    }));
    vi.doMock("../lib/request-context.js", () => ({
      getActiveRole: () => getActiveRole(),
    }));
    const { requireBilling } = await import("../middleware/require-billing.js");
    const next = vi.fn();
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await requireBilling({} as Request, res as unknown as Response, next as NextFunction);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "BILLING_FORBIDDEN" }),
    );
  });
});
