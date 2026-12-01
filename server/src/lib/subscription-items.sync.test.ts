import { describe, expect, it, vi } from "vitest";

describe("syncSubscriptionItemsFromLicenses activation scoping (Issue #88)", () => {
  it("only applies trial source/price to activatedToolIds, preserving other paid lines", async () => {
    const queries: Array<{ sql: string; params?: Record<string, unknown> }> = [];
    const seats = [
      {
        tool_id: "invoice",
        current_period_end: new Date(Date.now() + 30 * 86_400_000),
      },
      {
        tool_id: "amc",
        current_period_end: new Date(Date.now() + 14 * 86_400_000),
      },
    ];

    vi.resetModules();
    vi.doMock("../db.js", () => ({
      pool: {
        query: async (sql: string, params?: Record<string, unknown>) => {
          queries.push({ sql, params });
          const s = sql.replace(/\s+/g, " ").toLowerCase();
          if (s.includes("create table") || s.includes("alter table")) return [[], []];
          if (s.includes("from profile_tool_licenses") || s.includes("from org_tool_licenses")) {
            return [seats, []];
          }
          if (s.includes("from tool_skus")) {
            return [
              [
                { tool_id: "invoice", name: "Invoice", category: "Sales", price_inr: 199, included_free: 0, available: 1 },
                { tool_id: "amc", name: "AMC", category: "Ops", price_inr: 99, included_free: 0, available: 1 },
              ],
              [],
            ];
          }
          if (s.startsWith("update org_subscription_items set status")) return [{ affectedRows: 2 }, []];
          if (s.startsWith("insert into org_subscription_items")) return [{ insertId: 1 }, []];
          if (s.includes("from org_subscription_items")) return [[], []];
          return [[], []];
        },
      },
    }));

    // listActiveLicensesForOrg / listToolSkus are imported from other modules — mock those too
    vi.doMock("./tool-licenses.js", () => ({
      listActiveLicensesForOrg: async () => [
        { toolId: "invoice", periodEnd: seats[0].current_period_end.toISOString() },
        { toolId: "amc", periodEnd: seats[1].current_period_end.toISOString() },
      ],
    }));
    vi.doMock("./tool-skus.js", () => ({
      listToolSkus: async () => [
        { toolId: "invoice", name: "Invoice", category: "Sales", priceInr: 199, includedFree: false },
        { toolId: "amc", name: "AMC", category: "Ops", priceInr: 99, includedFree: false },
      ],
    }));

    const { syncSubscriptionItemsFromLicenses } = await import("./subscription-items.js");
    await syncSubscriptionItemsFromLicenses(9, {
      source: "trial",
      activatedToolIds: ["amc"],
    });

    const inserts = queries.filter((q) => q.sql.replace(/\s+/g, " ").toLowerCase().startsWith("insert into org_subscription_items"));
    expect(inserts.length).toBe(2);

    const amc = inserts.find((q) => q.params?.toolId === "amc");
    const invoice = inserts.find((q) => q.params?.toolId === "invoice");
    expect(amc?.params?.source).toBe("trial");
    expect(amc?.params?.price).toBe(0);
    expect(amc?.params?.applyMeta).toBe(1);
    expect(invoice?.params?.source).toBeNull();
    expect(invoice?.params?.price).toBe(199);
    expect(invoice?.params?.applyMeta).toBe(0);
  });
});
