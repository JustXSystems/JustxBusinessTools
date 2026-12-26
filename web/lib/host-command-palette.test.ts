import { describe, expect, it, vi } from "vitest";
import {
  buildHostCommands,
  parseToolTab,
  toolHref,
  toolIdFromHref,
} from "./host-command-palette";
import type { SessionUser } from "@/lib/types/auth";

const owner = {
  id: 1,
  email: "owner@example.com",
  role: "owner",
  name: "Owner",
  organizationId: 1,
  organizationName: "Acme",
  businessProfileId: 1,
  branches: [],
} as SessionUser;

describe("parseToolTab", () => {
  it("accepts canonical quotation tabs and aliases", () => {
    expect(parseToolTab("quotationv1", "list")).toBe("list");
    expect(parseToolTab("quotationv1", "alerts")).toBe("notifications");
    expect(parseToolTab("quotationv1", "activity")).toBe("history");
    expect(parseToolTab("quotationv1", "letterhead")).toBe("company");
    expect(parseToolTab("quotationv1", "nope")).toBeNull();
  });

  it("accepts site survey tabs", () => {
    expect(parseToolTab("sitesurveyv1", "history")).toBe("history");
    expect(parseToolTab("sitesurveyv1", "alerts")).toBeNull();
  });
});

describe("toolHref / toolIdFromHref", () => {
  it("builds embedded tab hrefs", () => {
    expect(toolHref("quotationv1", "list")).toBe("/quotation?tab=list");
  });

  it("resolves tool ids from paths", () => {
    expect(toolIdFromHref("/tools/quotationv1?tab=list")).toBe("quotationv1");
    expect(toolIdFromHref("/bos")).toBe("bos");
    expect(toolIdFromHref("/ims")).toBe("imsdealer");
    expect(toolIdFromHref("/googlemaps2mappls")).toBe("gmap2mappls");
  });
});

describe("buildHostCommands", () => {
  it("includes navigate, tools, and contextual tabs", () => {
    const onNavigate = vi.fn();
    const cmds = buildHostCommands({
      user: owner,
      pathname: "/tools/quotationv1",
      licensedToolIds: ["quotationv1", "sitesurveyv1"],
      isAdmin: true,
      onNavigate,
      onSignOut: () => undefined,
    });

    const ids = cmds.map((c) => c.id);
    expect(ids).toContain("nav-/");
    expect(ids).toContain("tool-quotationv1");
    expect(ids).toContain("tab-quotationv1-list");
    expect(ids).toContain("tab-quotationv1-notifications");
    expect(ids).toContain("home");
    expect(ids).toContain("signout");
    expect(ids).toContain("nav-admin");
    expect(ids).not.toContain("theme");

    cmds.find((c) => c.id === "tab-quotationv1-list")?.onSelect();
    expect(onNavigate).toHaveBeenCalledWith("/quotation?tab=list");
  });

  it("uses admin SKU product names for tools and in-tool tabs", () => {
    const cmds = buildHostCommands({
      user: owner,
      pathname: "/tools/quotationv1",
      licensedToolIds: ["quotationv1"],
      toolNames: { quotationv1: "Quotation Creator" },
      onNavigate: () => undefined,
    });
    expect(cmds.find((c) => c.id === "tool-quotationv1")?.label).toBe("Quotation Creator");
    expect(cmds.find((c) => c.id === "tab-quotationv1-list")?.label).toBe("Quotation Creator · Saved");
  });

  it("omits this-tool tabs off a tool page", () => {
    const cmds = buildHostCommands({
      user: owner,
      pathname: "/profile",
      licensedToolIds: ["quotationv1"],
      onNavigate: () => undefined,
    });
    expect(cmds.some((c) => c.id.startsWith("tab-"))).toBe(false);
  });

  it("offers a Light/Dark switch in Preferences", () => {
    const onToggleColorScheme = vi.fn();
    const cmds = buildHostCommands({
      user: owner,
      pathname: "/",
      onNavigate: () => undefined,
      colorScheme: "light",
      onToggleColorScheme,
    });
    const theme = cmds.find((c) => c.id === "theme");
    expect(theme?.label).toBe("Switch to dark mode");
    theme?.onSelect();
    expect(onToggleColorScheme).toHaveBeenCalled();
  });
});
