import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { importToolPacksAfterActivate, listToolPackFiles } from "./tool-packs.mjs";

describe("installer tool-packs helper", () => {
  it("lists .jbtmig and .jbttool files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jbt-toolpacks-"));
    fs.mkdirSync(path.join(dir, "tool-packs"));
    fs.writeFileSync(path.join(dir, "tool-packs", "quotationv1.jbtmig"), "x");
    fs.writeFileSync(path.join(dir, "tool-packs", "notes.txt"), "nope");
    const files = listToolPackFiles(dir);
    assert.equal(files.length, 1);
    assert.match(files[0], /quotationv1\.jbtmig$/);
  });

  it("continues when passphrase missing", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jbt-toolpacks-"));
    fs.mkdirSync(path.join(dir, "tool-packs"));
    fs.writeFileSync(path.join(dir, "tool-packs", "quotationv1.jbtmig"), Buffer.from("pack"));
    const result = await importToolPacksAfterActivate({
      installDir: dir,
      apiBaseUrl: "http://127.0.0.1:9",
      cookieHeader: "sid=test",
      fetchImpl: async () => {
        throw new Error("should not fetch without passphrase");
      },
    });
    assert.equal(result.attempted, 1);
    assert.equal(result.skipped, 1);
    assert.equal(result.imported, 0);
  });
});
