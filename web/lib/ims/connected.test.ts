import { describe, expect, it } from "vitest";
import { hasConnectedTools } from "./connected";

const tool = { id: "x", label: "X", icon: "x", href: "/x", description: "d", kind: "documents" as const };

describe("hasConnectedTools", () => {
  it("is false when no other tool is licensed (the server lists none)", () => {
    expect(hasConnectedTools({ sources: [], catalogs: [] })).toBe(false);
  });

  it("is true when a document source or a catalog is licensed", () => {
    expect(hasConnectedTools({ sources: [tool], catalogs: [] })).toBe(true);
    expect(hasConnectedTools({ sources: [], catalogs: [{ ...tool, kind: "catalog" as const }] })).toBe(true);
  });
});
