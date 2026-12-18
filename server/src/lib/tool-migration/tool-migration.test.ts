import { describe, expect, it } from "vitest";
import {
  computeToolPackChecksum,
  decryptToolPack,
  encryptToolPack,
  finalizeToolPack,
  listToolMigrationAdapters,
  requireToolMigrationAdapter,
  validateToolPack,
} from "./index.js";

describe("tool-migration pack codec", () => {
  it("registers quotationv1", () => {
    expect(listToolMigrationAdapters().some((a) => a.toolId === "quotationv1")).toBe(true);
    expect(requireToolMigrationAdapter("quotationv1").toolName).toBe("Quotation");
  });

  it("rejects unknown tools", () => {
    expect(() => requireToolMigrationAdapter("nope")).toThrow(/not support/i);
  });

  it("round-trips encrypt/decrypt with checksum", () => {
    const pack = finalizeToolPack({
      formatVersion: 3,
      toolId: "quotationv1",
      exportedAt: "2026-01-01T00:00:00.000Z",
      sourceOrgId: 1,
      sourceProfileId: 2,
      schemaFingerprint: "abc",
      sliceCounts: { documents: 1 },
      slices: [
        {
          name: "documents",
          rows: [{ id: "q1", doc_no: "QT-1", status: "draft", data: { hello: true } }],
        },
        { name: "config", rows: [{ baseKey: "quotation_v1_company", value: { quotePrefix: "QT" } }] },
        { name: "parties", rows: [] },
        { name: "party_origins", rows: [] },
      ],
    });
    expect(pack.sha256).toBe(computeToolPackChecksum(pack));
    expect(validateToolPack(pack).toolId).toBe("quotationv1");

    const enc = encryptToolPack(pack, "passphrase-ok!");
    expect(enc.toString("utf8", 0, 12)).toContain("JBT-TMIG");
    const back = decryptToolPack(enc, "passphrase-ok!");
    expect(back.slices.find((s) => s.name === "documents")?.rows).toHaveLength(1);
    expect(back.sha256).toBe(pack.sha256);
  });

  it("fails decrypt with wrong passphrase", () => {
    const pack = finalizeToolPack({
      formatVersion: 3,
      toolId: "quotationv1",
      exportedAt: "2026-01-01T00:00:00.000Z",
      sourceOrgId: 1,
      sourceProfileId: 2,
      schemaFingerprint: "abc",
      sliceCounts: {},
      slices: [{ name: "documents", rows: [] }],
    });
    const enc = encryptToolPack(pack, "passphrase-ok!");
    expect(() => decryptToolPack(enc, "wrong-passphrase!!")).toThrow(/passphrase|decrypt/i);
  });
});
