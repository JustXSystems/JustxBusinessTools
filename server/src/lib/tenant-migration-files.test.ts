import { describe, expect, it } from "vitest";
import {
  collectFileKeysFromTables,
  rewriteFileUrlsInTables,
} from "./tenant-migration-files.js";

describe("tenant migration file sidecar helpers (#172)", () => {
  it("collects unique /api/files keys from row strings", () => {
    const keys = collectFileKeysFromTables([
      {
        rows: [
          { logo: "/api/files/14/abc-logo.png", note: "see /api/files/14/abc-logo.png again" },
          { url: "https://example.com/jbt/api/files/logos/x.webp?sig=1" },
        ],
      },
    ]);
    expect(keys.has("14/abc-logo.png")).toBe(true);
    expect(keys.has("logos/x.webp")).toBe(true);
    expect(keys.size).toBe(2);
  });

  it("rewrites URLs using the remap map", () => {
    const tables = [
      {
        rows: [{ logo: "/api/files/14/old.png", other: 1 }],
      },
    ];
    const map = new Map([["/api/files/14/old.png", "/api/files/99/new.png"]]);
    const n = rewriteFileUrlsInTables(tables, map);
    expect(n).toBe(1);
    expect(tables[0]!.rows[0]!.logo).toBe("/api/files/99/new.png");
  });
});
