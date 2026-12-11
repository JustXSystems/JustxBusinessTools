import { describe, expect, it } from "vitest";
import { OWNER_TEAM_APPROVALS_HREF, pendingMemberNotifyTarget } from "./team-approval-notify.js";

describe("pendingMemberNotifyTarget", () => {
  it("routes Staff/Viewer pending invites to Owner Team approvals", () => {
    for (const role of ["staff", "viewer", "Staff"]) {
      expect(pendingMemberNotifyTarget(role)).toEqual({
        href: OWNER_TEAM_APPROVALS_HREF,
        targetRoles: ["owner", "admin"],
        targetUserId: null,
        actorRole: "admin",
      });
    }
  });

  it("keeps Org Admin pending invites platform-only", () => {
    expect(pendingMemberNotifyTarget("admin")).toEqual({
      href: "/admin/team?filter=pending",
      targetRoles: [],
      targetUserId: null,
      actorRole: null,
    });
  });
});
