import { describe, expect, it } from "vitest";
import { fitIconForLabel, planeIconForOption } from "@/lib/fit-icon";

describe("fitIconForLabel", () => {
  it("maps buying and deployment labels to distinct glyphs", () => {
    expect(fitIconForLabel("Cloud SaaS")).toBe("cloud");
    expect(fitIconForLabel("On-Premise")).toBe("server");
    expect(fitIconForLabel("Need both?")).toBe("layers");
    expect(fitIconForLabel("Unlock On-Premise (included)")).toBe("lock");
    expect(fitIconForLabel("Try free for 14 days")).toBe("clock");
    expect(fitIconForLabel("Add GSTIN to unlock")).toBe("lock");
    expect(fitIconForLabel("Install kit")).toBe("server");
    expect(fitIconForLabel("Open")).toBe("login");
    expect(fitIconForLabel("Delete")).toBe("x");
    expect(fitIconForLabel("Renew now")).toBe("refresh");
  });
});

describe("planeIconForOption", () => {
  it("uses cloud, server, and layers for the three deployment choices", () => {
    expect(planeIconForOption("buy_saas", "Cloud SaaS")).toBe("cloud");
    expect(planeIconForOption("buy_onprem", "On-Premise")).toBe("server");
    expect(planeIconForOption("buy_both", "Both")).toBe("layers");
    expect(planeIconForOption("buy_both", "Hybrid")).toBe("layers");
  });
});
