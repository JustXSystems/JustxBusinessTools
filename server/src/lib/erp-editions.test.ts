import { describe, expect, it } from "vitest";
import { computeErpEditions, erpProductOfTool } from "./erp-editions.js";

const by = (rows: ReturnType<typeof computeErpEditions>, p: "ims" | "bos") => rows.find((r) => r.product === p)!;

describe("ERP editions (IMS / BOS)", () => {
  it("maps tool ids to products", () => {
    expect(erpProductOfTool("imsdealer")).toBe("ims");
    expect(erpProductOfTool("bos")).toBe("bos");
    expect(erpProductOfTool("invoice")).toBeNull();
  });

  it("neither edition held", () => {
    const r = computeErpEditions([], []);
    expect(by(r, "ims").saas.held).toBe(false);
    expect(by(r, "ims").onprem.held).toBe(false);
  });

  it("Cloud SaaS only", () => {
    const r = computeErpEditions([{ toolId: "imsdealer", periodEnd: "2027-01-01T00:00:00Z" }], []);
    expect(by(r, "ims").saas).toEqual({ held: true, until: "2027-01-01T00:00:00.000Z" });
    expect(by(r, "ims").onprem.held).toBe(false);
    expect(by(r, "bos").saas.held).toBe(false);
  });

  it("On-Premise only (no cloud licence row)", () => {
    const r = computeErpEditions([], [{ product: "bos", effectiveStatus: "active", validUntil: "2027-02-01T00:00:00Z" }]);
    expect(by(r, "bos").saas.held).toBe(false);
    expect(by(r, "bos").onprem).toEqual({ held: true, until: "2027-02-01T00:00:00.000Z" });
    expect(by(r, "ims").onprem.held).toBe(false);
  });

  it("a suite licence covers both products, and both editions can be held at once", () => {
    const r = computeErpEditions(
      [{ toolId: "bos", periodEnd: null }],
      [{ product: "suite", effectiveStatus: "active", validUntil: "2027-03-01T00:00:00Z" }],
    );
    expect(by(r, "ims").onprem.held).toBe(true);
    expect(by(r, "bos").onprem.held).toBe(true);
    expect(by(r, "bos").saas.held).toBe(true);
    expect(by(r, "ims").saas.held).toBe(false);
  });

  it("suspended, expired or revoked on-prem licences are not held", () => {
    const r = computeErpEditions(
      [],
      ["suspended", "expired", "revoked"].map((s) => ({ product: "ims", effectiveStatus: s, validUntil: "2030-01-01" })),
    );
    expect(by(r, "ims").onprem.held).toBe(false);
  });
});
