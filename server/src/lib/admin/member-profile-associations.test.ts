import { describe, expect, it } from "vitest";
import { buildMemberProfileAssociations } from "./member-profile-associations.js";

const profiles = [
  {
    id: 101,
    businessName: "Acme HQ",
    isDefault: true,
    organizationId: 12,
    organizationName: "Acme",
  },
  {
    id: 102,
    businessName: "Acme Branch",
    isDefault: false,
    organizationId: 12,
    organizationName: "Acme",
  },
];

describe("buildMemberProfileAssociations", () => {
  it("marks every profile granted for owner/admin by role", () => {
    const rows = buildMemberProfileAssociations(profiles, [], "owner");
    expect(rows.every((r) => r.granted && !r.explicitGrant)).toBe(true);
  });

  it("includes all profiles when staff has no explicit grants (default onboarding)", () => {
    const rows = buildMemberProfileAssociations(profiles, [], "staff");
    expect(rows.map((r) => r.granted)).toEqual([true, true]);
    expect(rows.every((r) => !r.explicitGrant)).toBe(true);
  });

  it("limits staff to explicit grants when any exist", () => {
    const rows = buildMemberProfileAssociations(profiles, [102], "staff");
    expect(rows.find((r) => r.id === 101)).toMatchObject({ granted: false, explicitGrant: false });
    expect(rows.find((r) => r.id === 102)).toMatchObject({ granted: true, explicitGrant: true });
  });
});
