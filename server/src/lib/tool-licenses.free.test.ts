import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ToolSku } from "./tool-skus.js";

const queries: Array<{ sql: string; params?: Record<string, unknown> }> = [];

const sku = (toolId: string, priceInr: number, includedFree = false, available = true) =>
  ({
    toolId,
    name: toolId,
    category: "Test",
    priceInr,
    annualPriceInr: null,
    billingInterval: "month",
    includedFree,
    available,
    trialDays: 0,
    accessPolicy: "soft_cap",
    featured: false,
  }) as unknown as ToolSku;

const SKUS = [
  sku("invoice", 199),
  sku("gstcalc", 0, true),
  sku("qrscanner", 0, true),
  sku("zeropriced", 0),
  sku("hiddenfree", 0, true, false),
];

let grantFreeToolLicenses: typeof import("./tool-licenses.js").grantFreeToolLicenses;
let catalogPayload: typeof import("./tool-licenses.js").catalogPayload;
let isFreeSku: typeof import("./tool-licenses.js").isFreeSku;

beforeAll(async () => {
  vi.doMock("../db.js", () => ({
    pool: {
      query: async (sql: string, params?: Record<string, unknown>) => {
        queries.push({ sql, params });
        return [[], []];
      },
    },
  }));
  vi.doMock("./tool-skus.js", async (orig) => ({
    ...(await orig<typeof import("./tool-skus.js")>()),
    ensureToolSkuSchema: async () => undefined,
    listToolSkus: async () => SKUS,
  }));
  ({ grantFreeToolLicenses, catalogPayload, isFreeSku } = await import("./tool-licenses.js"));
});

const licenseInserts = () =>
  queries.filter((q) => /INSERT INTO profile_tool_licenses/.test(q.sql) && q.params?.toolId != null);

describe("free tool licences", () => {
  it("treats includedFree only as free (zero price alone is not enough)", () => {
    expect(isFreeSku(SKUS[0])).toBe(false);
    expect(isFreeSku(SKUS[1])).toBe(true);
    expect(isFreeSku(SKUS[3])).toBe(false); // zeropriced, includedFree=false
  });

  it("grants an open-ended active licence for free tools only", async () => {
    queries.length = 0;
    const granted = await grantFreeToolLicenses(7, ["gstcalc", "invoice", "mystery", "hiddenfree", "qrscanner", "gstcalc"]);
    // Cart-hidden free tools are still grantable; Placement Live is enforced at the route layer.
    expect(granted).toEqual(["gstcalc", "hiddenfree", "qrscanner"]);
    const inserts = licenseInserts();
    expect(inserts.map((q) => q.params)).toEqual([
      { profileId: 7, toolId: "gstcalc" },
      { profileId: 7, toolId: "hiddenfree" },
      { profileId: 7, toolId: "qrscanner" },
    ]);
    // No payment trail: no claim id, no period end.
    expect(inserts[0].sql).toMatch(/'active', NULL, NULL/);
  });

  it("flags in the catalog which tools the profile actually holds a licence for", () => {
    const rows = catalogPayload(SKUS, new Set(["invoice", "gstcalc"]));
    const by = Object.fromEntries(rows.map((r) => [r.toolId, r]));
    // Free tools read as licensed either way, but only the one that took its free licence is "held".
    expect(by.gstcalc).toMatchObject({ licensed: true, licenseHeld: true });
    expect(by.qrscanner).toMatchObject({ licensed: true, licenseHeld: false });
    expect(by.invoice).toMatchObject({ licensed: true, licenseHeld: true });
    // Cart visibility no longer drops SKUs from catalogPayload — Placement Live filters the market.
    expect(by.hiddenfree).toMatchObject({ licensed: true, licenseHeld: false, includedFree: true });
  });
});
