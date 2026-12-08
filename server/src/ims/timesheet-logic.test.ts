import { describe, expect, it } from "vitest";
import { assertSameCustomer, timeEntriesToInvoiceLines, timeEntryLineName } from "./timesheet-logic.js";

describe("timesheet invoice lines", () => {
  it("names lines from project / task / user", () => {
    expect(
      timeEntryLineName({
        id: "1",
        entryDate: "2026-12-01",
        projectName: "ERP rollout",
        taskName: "Discovery",
        description: null,
        hours: 2,
        rate: 1500,
        gstRate: 18,
        userName: "Asha",
      }),
    ).toBe("ERP rollout · Discovery (Asha)");
  });

  it("maps hours to qty and folds date into the name", () => {
    const lines = timeEntriesToInvoiceLines([
      {
        id: "1",
        entryDate: "2026-12-01",
        projectName: "ERP rollout",
        taskName: null,
        description: "Workshop",
        hours: 3.5,
        rate: 2000,
        gstRate: 18,
        userName: null,
      },
    ]);
    expect(lines).toEqual([
      {
        name: "ERP rollout — Workshop · Logged 2026-12-01",
        qty: 3.5,
        rate: 2000,
        gstRate: 18,
        discountPct: 0,
        unit: "Hrs",
      },
    ]);
  });

  it("requires a single customer", () => {
    expect(() =>
      assertSameCustomer([
        { customerId: "a", customerName: "Acme" },
        { customerId: "b", customerName: "Beta" },
      ]),
    ).toThrow(/single customer/i);
    expect(assertSameCustomer([{ customerId: null, customerName: "Acme" }, { customerId: null, customerName: "Acme" }])).toEqual({
      customerId: null,
      customerName: "Acme",
    });
  });
});
