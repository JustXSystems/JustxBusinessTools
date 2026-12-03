import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ToolSku } from "./tool-skus.js";

let entitledToolIdSet: typeof import("./tool-licenses.js").entitledToolIdSet;

beforeAll(async () => {
  vi.doMock("../db.js", () => ({ pool: { query: async () => [[], []] } }));
  ({ entitledToolIdSet } = await import("./tool-licenses.js"));
});

const sku = (toolId: string, priceInr: number, includedFree = false) => ({ toolId, priceInr, includedFree }) as ToolSku;
const SKUS = [sku("bos", 999), sku("imsdealer", 499), sku("quotationv1", 0), sku("sitesurveyv1", 299, true)];

describe("entitledToolIdSet", () => {
  it("entitles a paid tool only when the profile holds a licence for it", () => {
    expect([...entitledToolIdSet(SKUS, new Set(), ["bos", "imsdealer"])]).toEqual([]);
    expect([...entitledToolIdSet(SKUS, new Set(["bos"]), ["bos", "imsdealer"])]).toEqual(["bos"]);
  });

  it("treats free and included-with-plan tools as entitled without a licence row", () => {
    expect([...entitledToolIdSet(SKUS, new Set(), ["quotationv1", "sitesurveyv1", "bos"])].sort()).toEqual(["quotationv1", "sitesurveyv1"]);
  });

  it("never entitles a tool the catalog doesn't know unless it is licensed", () => {
    expect([...entitledToolIdSet(SKUS, new Set(), ["mystery"])]).toEqual([]);
    expect([...entitledToolIdSet(SKUS, new Set(["mystery"]), ["mystery"])]).toEqual(["mystery"]);
  });

  it("covers licensed and free tools when no candidate list is given", () => {
    expect([...entitledToolIdSet(SKUS, new Set(["bos"]))].sort()).toEqual(["bos", "quotationv1", "sitesurveyv1"]);
  });
});
