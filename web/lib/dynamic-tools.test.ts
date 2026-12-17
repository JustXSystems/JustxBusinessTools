import { describe, expect, it } from "vitest";
import { getToolDefinition, toolsByCategory } from "@/config/tools.config";
import {
  catalogAlwaysOnHomeToolIds,
  catalogEnabledOptInTools,
  filterHomeToolsByCatalog,
  filterHomeToolsByLicense,
  filterHomeToolsByPersonalAccount,
  filterHomeToolsBySelection,
  isHomeToolAllowed,
  isPersonalUsageTool,
  isToolEntitled,
  licensedOptInTools,
  mergedHomeTools,
  resolveToolDefinition,
  resolveToolName,
} from "@/lib/dynamic-tools";

function homeIds(catalog: Array<{ id: string; available: boolean }>, selection: string[] | null): string[] {
  const merged = filterHomeToolsByCatalog(mergedHomeTools([]), catalog);
  return [...filterHomeToolsBySelection(merged, selection), ...catalogEnabledOptInTools(catalog)].map((t) => t.id);
}

describe.each(["bosdesign", "bos", "imsdealer"])("opt-in tool %s", (id) => {
  it("resolves as a subscription-exempt utility route", () => {
    const def = resolveToolDefinition(id, []);
    expect(def?.type).toBe("utility");
    expect(def?.subscriptionExempt).toBe(true);
    expect(def?.route).toBe(`/tools/${id}`);
  });

  it("never enters the home list, picker or default selections on its own", () => {
    expect(mergedHomeTools([]).some((t) => t.id === id)).toBe(false);
    expect(toolsByCategory().flatMap((g) => g.tools).some((t) => t.id === id)).toBe(false);
  });

  it("stays hidden with no catalog, a missing row, or an unavailable row", () => {
    expect(homeIds([], null)).not.toContain(id);
    expect(homeIds([{ id: "invoice", available: true }], null)).not.toContain(id);
    expect(homeIds([{ id, available: false }], null)).not.toContain(id);
  });

  it("appears once an admin enables it, regardless of saved home selections", () => {
    const catalog = [{ id, available: true }];
    expect(homeIds(catalog, null).filter((x) => x === id)).toHaveLength(1);
    expect(homeIds(catalog, ["invoice"])).toEqual(["invoice", id]);
  });
});

describe("opt-in tools", () => {
  it("leave existing tools untouched", () => {
    expect(getToolDefinition("qrgenerator")?.showOnHome).toBe(true);
    expect(homeIds([], null)).toContain("qrgenerator");
    expect(getToolDefinition("gmap2mappls")?.showOnHome).toBe(true);
    expect(getToolDefinition("gmap2mappls")?.subscriptionExempt).toBe(false);
    expect(homeIds([], null)).toContain("gmap2mappls");
  });
});

describe("isHomeToolAllowed / Launchpad My Tools", () => {
  it("treats null selection as legacy show-all", () => {
    expect(isHomeToolAllowed("gstcalc", null)).toBe(true);
    expect(isHomeToolAllowed("imsdealer", undefined)).toBe(true);
  });

  it("honors the profile allowlist", () => {
    expect(isHomeToolAllowed("gstcalc", ["gstcalc", "invoice"])).toBe(true);
    expect(isHomeToolAllowed("qrgenerator", ["gstcalc", "invoice"])).toBe(false);
    expect(isHomeToolAllowed("gstcalc", [])).toBe(false);
  });

  it("lets Live opt-in tools bypass the allowlist", () => {
    const alwaysOn = catalogAlwaysOnHomeToolIds([
      { id: "imsdealer", available: true },
      { id: "bos", available: false },
      { id: "invoice", available: true },
    ]);
    expect(alwaysOn.has("imsdealer")).toBe(true);
    expect(alwaysOn.has("bos")).toBe(false);
    expect(alwaysOn.has("invoice")).toBe(false);
    expect(isHomeToolAllowed("imsdealer", ["gstcalc"], alwaysOn)).toBe(true);
    expect(isHomeToolAllowed("bos", ["gstcalc"], alwaysOn)).toBe(false);
    expect(isHomeToolAllowed("gstcalc", ["gstcalc"], alwaysOn)).toBe(true);
  });
});

describe("licensedOptInTools / My Tools on Home picker", () => {
  it("returns licensed opt-in candidates (callers still require Placement Live)", () => {
    const entitled = (id: string) => id === "erp-crm" || id === "imsdealer";
    const ids = licensedOptInTools(entitled).map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["erp-crm", "imsdealer"]));
    expect(ids).not.toContain("bos");
    expect(ids).not.toContain("quotationv1");
  });

  it("returns nothing when nothing is licensed", () => {
    expect(licensedOptInTools(() => false)).toEqual([]);
  });

  it("applies product name overrides", () => {
    expect(
      licensedOptInTools((id) => id === "imsdealer", { imsdealer: "Justx Invoice Pro" }).find(
        (t) => t.id === "imsdealer",
      )?.name,
    ).toBe("Justx Invoice Pro");
  });
});

describe("personalUsage tools", () => {
  it("marks calculators and Pinway as personal by default", () => {
    expect(getToolDefinition("gstcalc")?.personalUsage).toBe(true);
    expect(getToolDefinition("gmap2mappls")?.personalUsage).toBe(true);
    expect(getToolDefinition("qrgenerator")?.personalUsage).toBe(true);
    expect(getToolDefinition("invoice")?.personalUsage).toBe(false);
    expect(getToolDefinition("bos")?.personalUsage).toBe(false);
  });

  it("filters home tools for personal accounts", () => {
    const all = mergedHomeTools([]);
    const personal = filterHomeToolsByPersonalAccount(all, true);
    expect(personal.every((t) => t.personalUsage)).toBe(true);
    expect(personal.some((t) => t.id === "gstcalc")).toBe(true);
    expect(personal.some((t) => t.id === "invoice")).toBe(false);
    expect(filterHomeToolsByPersonalAccount(all, false)).toHaveLength(all.length);
  });

  it("honors platform overrides", () => {
    expect(isPersonalUsageTool("invoice", getToolDefinition("invoice"), { invoice: true })).toBe(true);
    expect(isPersonalUsageTool("gstcalc", getToolDefinition("gstcalc"), { gstcalc: false })).toBe(false);
  });
});

describe("toolNames overrides", () => {
  it("applies admin-configured product names across home, opt-in, and direct tool resolution", () => {
    const names = {
      imsdealer: "Justx Invoice Pro",
      invoice: "GST Tax Invoice Studio",
    };
    expect(resolveToolName("imsdealer", names)).toBe("Justx Invoice Pro");
    expect(resolveToolName("gstcalc", names)).toBe("GST Calculator");
    expect(resolveToolDefinition("imsdealer", [], names)?.name).toBe("Justx Invoice Pro");
    expect(mergedHomeTools([], names).find((t) => t.id === "invoice")?.name).toBe("GST Tax Invoice Studio");
    expect(
      catalogEnabledOptInTools([{ id: "imsdealer", available: true }], names).find((t) => t.id === "imsdealer")?.name,
    ).toBe("Justx Invoice Pro");
  });
});

describe("license entitlement", () => {
  // `licenseHeld` = the profile has a licence row; free tools read licensed:true without one.
  const sub = {
    catalog: [
      { toolId: "invoice", licenseHeld: true },
      { toolId: "quotationv1", licenseHeld: false },
      { toolId: "gstcalc", licenseHeld: true },
      { toolId: "qrscanner", licenseHeld: false },
    ],
    licensedToolIds: ["invoice", "gstcalc"],
  };

  it("is true for tools with a licence: paid, trial or the free licence", () => {
    expect(isToolEntitled("invoice", sub)).toBe(true);
    expect(isToolEntitled("gstcalc", sub)).toBe(true);
  });

  it("is false for catalog tools without a licence — free ones too", () => {
    expect(isToolEntitled("quotationv1", sub)).toBe(false);
    expect(isToolEntitled("qrscanner", sub)).toBe(false);
  });

  it("hides tools with no catalog entry (they can't hold a licence), and only shows everything while loading", () => {
    expect(isToolEntitled("somecustomtool", sub)).toBe(false);
    expect(isToolEntitled("quotationv1", null)).toBe(true);
  });

  it("has no platform-admin bypass: the picker shows the organization's own licences", () => {
    expect(isToolEntitled("quotationv1", sub)).toBe(false);
  });

  it("trusts the active-licence id list even if the catalog row is hidden", () => {
    expect(isToolEntitled("hiddensku", { catalog: [], licensedToolIds: ["hiddensku"] })).toBe(true);
  });

  it("filters home tools down to the licensed ones", () => {
    const ids = filterHomeToolsByLicense(mergedHomeTools([]), (id) => isToolEntitled(id, sub)).map((t) => t.id);
    expect(ids).toContain("invoice");
    expect(ids).toContain("gstcalc");
    expect(ids).not.toContain("quotationv1");
    expect(ids).not.toContain("qrscanner");
  });
});
