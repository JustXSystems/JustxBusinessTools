import type { Request } from "express";
import { afterEach, describe, expect, it } from "vitest";
import { resolvePublicApiOrigin } from "./public-installer.js";

function fakeReq(host: string, proto = "https"): Request {
  const headers: Record<string, string> = { host, "x-forwarded-proto": proto };
  return { protocol: proto, get: (k: string) => headers[k.toLowerCase()] } as unknown as Request;
}

const KEYS = ["JBT_PUBLIC_ORIGIN", "PUBLIC_URL", "JBT_PUBLIC_BASE_PATH", "WEB_BASE_PATH", "NEXT_PUBLIC_BASE_PATH"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("resolvePublicApiOrigin", () => {
  it("adds /jbt on the production host so /api/installer reaches Express, not the marketing site", () => {
    for (const k of KEYS) delete process.env[k];
    expect(resolvePublicApiOrigin(fakeReq("justxsystems.com"))).toBe("https://justxsystems.com/jbt");
  });

  it("keeps localhost at the root", () => {
    for (const k of KEYS) delete process.env[k];
    expect(resolvePublicApiOrigin(fakeReq("127.0.0.1:4000", "http"))).toBe("http://127.0.0.1:4000");
  });

  it("appends the configured base path to JBT_PUBLIC_ORIGIN without duplicating it", () => {
    for (const k of KEYS) delete process.env[k];
    process.env.NEXT_PUBLIC_BASE_PATH = "/jbt";
    process.env.JBT_PUBLIC_ORIGIN = "https://justxsystems.com";
    expect(resolvePublicApiOrigin(fakeReq("x"))).toBe("https://justxsystems.com/jbt");
    process.env.JBT_PUBLIC_ORIGIN = "https://justxsystems.com/jbt/";
    expect(resolvePublicApiOrigin(fakeReq("x"))).toBe("https://justxsystems.com/jbt");
  });
});
