import { describe, expect, it } from "vitest";
import { shouldApplyRemote } from "./lww.js";

describe("hybrid LWW", () => {
  it("applies newer remote timestamps", () => {
    expect(
      shouldApplyRemote({
        entityType: "party",
        incomingUpdatedAt: "2026-12-07T12:00:00.000Z",
        localUpdatedAt: "2026-12-07T11:00:00.000Z",
        incomingOrigin: "onprem",
      }),
    ).toBe(true);
  });

  it("skips older remote timestamps", () => {
    expect(
      shouldApplyRemote({
        entityType: "item",
        incomingUpdatedAt: "2026-12-07T10:00:00.000Z",
        localUpdatedAt: "2026-12-07T11:00:00.000Z",
        incomingOrigin: "saas",
      }),
    ).toBe(false);
  });

  it("tie-break: SaaS wins parties/quotations; On-Prem wins items/SO/invoices/PO/BOM", () => {
    const ts = "2026-12-07T12:00:00.000Z";
    expect(
      shouldApplyRemote({
        entityType: "party",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "saas",
      }),
    ).toBe(true);
    expect(
      shouldApplyRemote({
        entityType: "party",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "onprem",
      }),
    ).toBe(false);
    expect(
      shouldApplyRemote({
        entityType: "quotation",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "saas",
      }),
    ).toBe(true);
    expect(
      shouldApplyRemote({
        entityType: "item",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "onprem",
      }),
    ).toBe(true);
    expect(
      shouldApplyRemote({
        entityType: "sales_order",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "onprem",
      }),
    ).toBe(true);
    expect(
      shouldApplyRemote({
        entityType: "invoice",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "saas",
      }),
    ).toBe(false);
    expect(
      shouldApplyRemote({
        entityType: "purchase_order",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "onprem",
      }),
    ).toBe(true);
    expect(
      shouldApplyRemote({
        entityType: "purchase_order",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "saas",
      }),
    ).toBe(false);
    expect(
      shouldApplyRemote({
        entityType: "bom",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "onprem",
      }),
    ).toBe(true);
    expect(
      shouldApplyRemote({
        entityType: "bom",
        incomingUpdatedAt: ts,
        localUpdatedAt: ts,
        incomingOrigin: "saas",
      }),
    ).toBe(false);
  });

  it("applies when local row is missing", () => {
    expect(
      shouldApplyRemote({
        entityType: "party",
        incomingUpdatedAt: "2026-12-07T12:00:00.000Z",
        localUpdatedAt: null,
        incomingOrigin: "onprem",
      }),
    ).toBe(true);
  });
});
