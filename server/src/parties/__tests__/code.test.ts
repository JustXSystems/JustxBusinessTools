import { describe, expect, it } from "vitest";
import {
  PartyCodeConflictError,
  assertUniquePartyCode,
  checkPartyCodeAvailability,
  findPartyByCode,
} from "../code.js";
import type { PartyDb } from "../db.js";

function fakeDb(rows: Array<{ id: string; name: string; code: string }>): PartyDb {
  return {
    query: async (_sql: string, params: { code?: string; exceptId?: string }) => {
      const hit = rows.find((r) => r.code === params.code && r.id !== (params.exceptId ?? ""));
      return [hit ? [hit] : [], []];
    },
  } as unknown as PartyDb;
}

describe("party code uniqueness", () => {
  const db = fakeDb([
    { id: "p1", name: "Acme", code: "C01" },
    { id: "p2", name: "Beta", code: "B02" },
  ]);

  it("finds the owner of a master code", async () => {
    await expect(findPartyByCode(db, 1, " c01 ")).resolves.toEqual({ id: "p1", name: "Acme", code: "C01" });
  });

  it("allows a party to keep its own code", async () => {
    await expect(assertUniquePartyCode(db, 1, "C01", "p1")).resolves.toBe("C01");
  });

  it("rejects a code already used by another party", async () => {
    await expect(assertUniquePartyCode(db, 1, "C01", "p2")).rejects.toBeInstanceOf(PartyCodeConflictError);
  });

  it("treats a matching customer name as available in the composer check", async () => {
    await expect(checkPartyCodeAvailability(db, 1, "C01", { name: "Acme" })).resolves.toMatchObject({
      available: true,
      owner: { id: "p1" },
    });
    await expect(checkPartyCodeAvailability(db, 1, "C01", { name: "Other Co" })).resolves.toMatchObject({
      available: false,
      owner: { id: "p1", name: "Acme" },
    });
  });
});
