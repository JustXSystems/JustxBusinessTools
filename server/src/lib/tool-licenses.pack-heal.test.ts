import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ToolSku } from "./tool-skus.js";

const queries: Array<{ sql: string; params?: Record<string, unknown> }> = [];

const sku = (toolId: string, priceInr: number) =>
  ({ toolId, name: toolId, category: "Test", priceInr, includedFree: false, available: true }) as unknown as ToolSku;

let ensureAllPaidLicenses: typeof import("./tool-licenses.js").ensureAllPaidLicenses;

beforeAll(async () => {
  vi.doMock("../db.js", () => ({
    pool: {
      query: async (sql: string, params?: Record<string, unknown>) => {
        queries.push({ sql, params });
        if (/FROM business_profiles WHERE organization_id/.test(sql)) return [[{ id: 5 }], []];
        // The owner already cancelled `invoice` on profile 5 (a row exists, status 'cancelled').
        if (/SELECT tool_id FROM profile_tool_licenses WHERE business_profile_id/.test(sql)) {
          return [[{ tool_id: "invoice" }], []];
        }
        return [[], []];
      },
    },
  }));
  vi.doMock("./tool-skus.js", async (orig) => ({
    ...(await orig<typeof import("./tool-skus.js")>()),
    ensureToolSkuSchema: async () => undefined,
    listToolSkus: async () => [sku("invoice", 199), sku("stock", 99)],
  }));
  ({ ensureAllPaidLicenses } = await import("./tool-licenses.js"));
});

describe("All Tools Pack heal (runs on every subscription read)", () => {
  it("only adds never-granted licences and never revives a cancelled one", async () => {
    const granted = await ensureAllPaidLicenses(1, new Date("2027-01-01"));
    expect(granted).toEqual(["stock"]);

    const inserts = queries.filter((q) => /INTO profile_tool_licenses/.test(q.sql) && q.params?.toolId);
    expect(inserts.map((q) => q.params?.toolId)).toEqual(["stock"]);
    for (const q of inserts) {
      expect(q.sql).toMatch(/INSERT IGNORE/);
      expect(q.sql).not.toMatch(/ON DUPLICATE KEY UPDATE/i);
    }
  });
});
