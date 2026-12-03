import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ToolSku } from "./tool-skus.js";

const queries: Array<{ sql: string; params?: Record<string, unknown> }> = [];
let markerAffected = 1;

const sku = (toolId: string, priceInr: number, includedFree = false) =>
  ({ toolId, name: toolId, category: "Test", priceInr, includedFree, available: true }) as unknown as ToolSku;

let revokeToolLicenses: typeof import("./tool-licenses.js").revokeToolLicenses;
let ensureLicenseSchema: typeof import("./tool-licenses.js").ensureLicenseSchema;

beforeAll(async () => {
  vi.doMock("../db.js", () => ({
    pool: {
      query: async (sql: string, params?: Record<string, unknown>) => {
        queries.push({ sql, params });
        if (/INSERT IGNORE INTO schema_migrations/.test(sql)) {
          const first = params?.id === "app_org_tool_licenses_to_profiles_v2";
          return [{ affectedRows: first ? markerAffected : 0 }, []];
        }
        return [[], []];
      },
    },
  }));
  vi.doMock("./tool-skus.js", async (orig) => ({
    ...(await orig<typeof import("./tool-skus.js")>()),
    ensureToolSkuSchema: async () => undefined,
    listToolSkus: async () => [sku("invoice", 199), sku("gstcalc", 0, true)],
  }));
  ({ revokeToolLicenses, ensureLicenseSchema } = await import("./tool-licenses.js"));
});

describe("licence cancellation", () => {
  it("copies legacy org licences insert-only, so a cancelled licence is never revived", async () => {
    await ensureLicenseSchema();
    const copy = queries.find((q) => /FROM org_tool_licenses/.test(q.sql));
    expect(copy).toBeTruthy();
    expect(copy!.sql).toMatch(/INSERT IGNORE INTO profile_tool_licenses/);
    expect(copy!.sql).not.toMatch(/ON DUPLICATE KEY UPDATE/i);
  });

  it("cancel-all leaves free licences alone", async () => {
    queries.length = 0;
    await revokeToolLicenses(7);
    const upd = queries.find((q) => /UPDATE profile_tool_licenses SET status = 'cancelled'/.test(q.sql));
    expect(upd?.sql).toMatch(/tool_id NOT IN \(:free\)/);
    expect(upd?.params?.free).toEqual(["gstcalc"]);
  });

  it("cancelling one tool only touches that tool", async () => {
    queries.length = 0;
    await revokeToolLicenses(7, ["invoice"]);
    const upd = queries.find((q) => /UPDATE profile_tool_licenses SET status = 'cancelled'/.test(q.sql));
    expect(upd?.params).toEqual({ profileId: 7, toolId: "invoice" });
  });
});
