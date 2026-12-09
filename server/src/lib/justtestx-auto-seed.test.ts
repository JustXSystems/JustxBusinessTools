import { afterEach, describe, expect, it } from "vitest";
import { shouldAutoSeedJustTestXIms } from "./justtestx-auto-seed.js";

const KEYS = ["JUSTTESTX_AUTO_SEED", "JUSTTESTX_CONFIRM", "NODE_ENV"] as const;
const snapshot: Record<string, string | undefined> = {};

describe("shouldAutoSeedJustTestXIms", () => {
  afterEach(() => {
    for (const k of KEYS) {
      if (snapshot[k] === undefined) delete process.env[k];
      else process.env[k] = snapshot[k]!;
    }
  });

  function saveEnv() {
    for (const k of KEYS) snapshot[k] = process.env[k];
  }

  it("defaults on in non-production", () => {
    saveEnv();
    process.env.NODE_ENV = "development";
    delete process.env.JUSTTESTX_AUTO_SEED;
    expect(shouldAutoSeedJustTestXIms()).toBe(true);
  });

  it("defaults off in production", () => {
    saveEnv();
    process.env.NODE_ENV = "production";
    delete process.env.JUSTTESTX_AUTO_SEED;
    delete process.env.JUSTTESTX_CONFIRM;
    expect(shouldAutoSeedJustTestXIms()).toBe(false);
  });

  it("honors JUSTTESTX_AUTO_SEED=0", () => {
    saveEnv();
    process.env.NODE_ENV = "development";
    process.env.JUSTTESTX_AUTO_SEED = "0";
    expect(shouldAutoSeedJustTestXIms()).toBe(false);
  });

  it("requires CONFIRM when forced on in production", () => {
    saveEnv();
    process.env.NODE_ENV = "production";
    process.env.JUSTTESTX_AUTO_SEED = "YES";
    delete process.env.JUSTTESTX_CONFIRM;
    expect(shouldAutoSeedJustTestXIms()).toBe(false);
    process.env.JUSTTESTX_CONFIRM = "YES";
    expect(shouldAutoSeedJustTestXIms()).toBe(true);
  });
});
