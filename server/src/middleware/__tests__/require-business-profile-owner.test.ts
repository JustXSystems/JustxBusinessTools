import { describe, expect, it, vi, beforeEach } from "vitest";
import { requireBusinessProfileOwner } from "../require-business-profile-owner.js";
import { runWithContext, type RequestContext } from "../../lib/request-context.js";

function mockRes() {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

async function call(
  ctx: RequestContext | null,
): Promise<{ statusCode: number; body: unknown; next: ReturnType<typeof vi.fn> }> {
  const req = {} as import("express").Request;
  const res = mockRes();
  const next = vi.fn();
  if (ctx) {
    await runWithContext(ctx, async () => {
      await requireBusinessProfileOwner(req, res as never, next);
    });
  } else {
    await requireBusinessProfileOwner(req, res as never, next);
  }
  return { statusCode: res.statusCode, body: res.body, next };
}

const owner: RequestContext = {
  userId: 2,
  organizationId: 1,
  businessProfileId: 1,
  role: "owner",
  sessionId: 2,
  isPlatformAdmin: false,
};

const admin: RequestContext = { ...owner, role: "admin", userId: 3, sessionId: 3 };
const staff: RequestContext = { ...owner, role: "staff", userId: 4, sessionId: 4 };
const viewer: RequestContext = { ...owner, role: "viewer", userId: 5, sessionId: 5 };

const platformBare: RequestContext = {
  userId: 1,
  organizationId: 1,
  businessProfileId: 1,
  role: "owner",
  sessionId: 1,
  isPlatformAdmin: true,
  actAsRole: null,
};

describe("requireBusinessProfileOwner (profile branding PATCH gate)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows Owner and Admin", async () => {
    for (const ctx of [owner, admin]) {
      const r = await call(ctx);
      expect(r.next).toHaveBeenCalled();
      expect(r.statusCode).toBe(200);
    }
  });

  it("returns 403 for Staff and Viewer", async () => {
    for (const ctx of [staff, viewer]) {
      const r = await call(ctx);
      expect(r.next).not.toHaveBeenCalled();
      expect(r.statusCode).toBe(403);
      expect(r.body).toMatchObject({
        error: "Only the Business Owner or Admin can edit Business Profile details",
      });
    }
  });

  it("returns 403 NEED_ACT_AS for platform without act-as", async () => {
    const r = await call(platformBare);
    expect(r.next).not.toHaveBeenCalled();
    expect(r.statusCode).toBe(403);
    expect(r.body).toMatchObject({ code: "NEED_ACT_AS" });
  });
});
