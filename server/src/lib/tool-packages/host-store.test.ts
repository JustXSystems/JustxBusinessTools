import { describe, expect, it } from "vitest";
import {
  buildHostPackageLibrary,
  resolveRunnableToolIds,
  type HostPackageRow,
} from "./host-store.js";

describe("resolveRunnableToolIds", () => {
  it("runs entitled tools with no store row (backward compatible)", () => {
    expect(resolveRunnableToolIds(["invoice", "gstcalc"], [])).toEqual(["invoice", "gstcalc"]);
  });

  it("excludes disabled and uninstalled packages", () => {
    const store: HostPackageRow[] = [
      { toolId: "invoice", version: "1.0.0", state: "disabled", updatedAt: null },
      { toolId: "gstcalc", version: "1.0.0", state: "uninstalled", updatedAt: null },
      { toolId: "quotationv1", version: "1.0.0", state: "installed", updatedAt: null },
    ];
    expect(resolveRunnableToolIds(["invoice", "gstcalc", "quotationv1", "erp-crm"], store)).toEqual([
      "quotationv1",
      "erp-crm",
    ]);
  });
});

describe("buildHostPackageLibrary", () => {
  it("marks entitled+installed as runnable and others not", () => {
    const lib = buildHostPackageLibrary({
      licensedToolIds: ["invoice", "imsdealer"],
      hostPackages: [
        { toolId: "invoice", version: "1.0.0", state: "installed", updatedAt: null },
        { toolId: "imsdealer", version: "1.0.0", state: "disabled", updatedAt: null },
      ],
    });
    const invoice = lib.find((x) => x.toolId === "invoice");
    const ims = lib.find((x) => x.toolId === "imsdealer");
    const gst = lib.find((x) => x.toolId === "gstcalc");
    expect(invoice).toMatchObject({
      entitled: true,
      state: "installed",
      libraryState: "installed",
      runnable: true,
    });
    expect(ims).toMatchObject({
      entitled: true,
      state: "disabled",
      libraryState: "disabled",
      runnable: false,
    });
    expect(gst).toMatchObject({
      entitled: false,
      state: "available",
      libraryState: "available",
      runnable: false,
    });
  });
});
