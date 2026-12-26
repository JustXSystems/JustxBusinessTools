import { describe, expect, it } from "vitest";
import { normalizePartyCode, partyCodeOrNull } from "../party-code";

describe("normalizePartyCode", () => {
  it("uppercases and strips punctuation used in free-text names", () => {
    expect(normalizePartyCode(" acme-01 ")).toBe("ACME-01");
    expect(normalizePartyCode("cli.ent!")).toBe("CLIENT");
    expect(normalizePartyCode("a".repeat(40))).toHaveLength(24);
  });

  it("returns null for blank codes", () => {
    expect(partyCodeOrNull("")).toBeNull();
    expect(partyCodeOrNull("  ")).toBeNull();
    expect(partyCodeOrNull("C01")).toBe("C01");
  });
});
