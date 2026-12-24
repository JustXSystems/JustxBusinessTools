import { describe, expect, it } from "vitest";
import { OWNER_TEAM_APPROVALS_HREF, parseProfileTab } from "./profile-tabs";

describe("parseProfileTab", () => {
  it("accepts known tabs case-insensitively", () => {
    expect(parseProfileTab("team")).toBe("team");
    expect(parseProfileTab("Team")).toBe("team");
    expect(parseProfileTab(" company ")).toBe("company");
  });

  it("maps the old Company docs tab onto Company", () => {
    expect(parseProfileTab("legal")).toBe("company");
    expect(parseProfileTab("docs")).toBe("company");
    expect(parseProfileTab("company-docs")).toBe("company");
  });

  it("rejects unknown or empty values", () => {
    expect(parseProfileTab(null)).toBeNull();
    expect(parseProfileTab("")).toBeNull();
    expect(parseProfileTab("approvals")).toBeNull();
  });
});

describe("OWNER_TEAM_APPROVALS_HREF", () => {
  it("deep-links Owners to the Team tab", () => {
    expect(OWNER_TEAM_APPROVALS_HREF).toBe("/profile?tab=team");
  });
});
