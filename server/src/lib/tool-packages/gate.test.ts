import { describe, expect, it } from "vitest";
import { anyToolRunnable, evaluateToolRunGate } from "./gate.js";
import type { HostPackageRow } from "./host-store.js";

const installed: HostPackageRow = {
  toolId: "quotationv1",
  version: "1.0.0",
  state: "installed",
  updatedAt: null,
};

describe("evaluateToolRunGate", () => {
  it("allows entitled + installed (or missing row)", () => {
    expect(
      evaluateToolRunGate({
        toolId: "quotationv1",
        entitledToolIds: ["quotationv1"],
        hostPackages: [installed],
        toolName: "Quotation",
      }),
    ).toEqual({ ok: true });

    expect(
      evaluateToolRunGate({
        toolId: "quotationv1",
        entitledToolIds: ["quotationv1"],
        hostPackages: [],
      }),
    ).toEqual({ ok: true });
  });

  it("denies when not entitled", () => {
    const r = evaluateToolRunGate({
      toolId: "quotationv1",
      entitledToolIds: ["imsdealer"],
      hostPackages: [installed],
      toolName: "Quotation",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("TOOL_NOT_LICENSED");
      expect(r.status).toBe(403);
      expect(r.error).toMatch(/not licensed/i);
    }
  });

  it("denies disabled and uninstalled packages while keeping licence semantics separate", () => {
    const disabled = evaluateToolRunGate({
      toolId: "quotationv1",
      entitledToolIds: ["quotationv1"],
      hostPackages: [{ ...installed, state: "disabled" }],
      toolName: "Quotation",
    });
    expect(disabled.ok).toBe(false);
    if (!disabled.ok) expect(disabled.code).toBe("TOOL_PACKAGE_DISABLED");

    const uninstalled = evaluateToolRunGate({
      toolId: "quotationv1",
      entitledToolIds: ["quotationv1"],
      hostPackages: [{ ...installed, state: "uninstalled" }],
      toolName: "Quotation",
    });
    expect(uninstalled.ok).toBe(false);
    if (!uninstalled.ok) expect(uninstalled.code).toBe("TOOL_PACKAGE_UNINSTALLED");
  });
});

describe("anyToolRunnable", () => {
  it("is true when at least one candidate is runnable", () => {
    expect(
      anyToolRunnable({
        toolIds: ["imsdealer", "erp-crm"],
        entitledToolIds: ["imsdealer", "erp-crm"],
        hostPackages: [
          { toolId: "imsdealer", version: "1.0.0", state: "disabled", updatedAt: null },
          { toolId: "erp-crm", version: "1.0.0", state: "installed", updatedAt: null },
        ],
      }),
    ).toBe(true);

    expect(
      anyToolRunnable({
        toolIds: ["imsdealer"],
        entitledToolIds: ["imsdealer"],
        hostPackages: [{ toolId: "imsdealer", version: "1.0.0", state: "uninstalled", updatedAt: null }],
      }),
    ).toBe(false);
  });
});
