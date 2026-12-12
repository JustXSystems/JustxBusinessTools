import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearPendingSetup,
  isTransientLicenseFailure,
  loadPendingSetup,
  pendingSetupPath,
  savePendingSetup,
} from "./license-self-heal.js";

const dir = path.join(os.tmpdir(), `justx-heal-${process.pid}`);

describe("license self-heal helpers", () => {
  afterEach(async () => {
    await clearPendingSetup();
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    delete process.env.ONPREM_UPLOAD_DIR;
  });

  it("treats unreachable, bad responses, and abort messages as transient", () => {
    expect(isTransientLicenseFailure("LICENSE_SERVER_UNREACHABLE")).toBe(true);
    expect(isTransientLicenseFailure("LICENSE_SERVER_BAD_RESPONSE")).toBe(true);
    expect(isTransientLicenseFailure(null, "This operation was aborted")).toBe(true);
    expect(isTransientLicenseFailure("LICENSE_ALREADY_BOUND", "bound elsewhere")).toBe(false);
    expect(isTransientLicenseFailure("LICENSE_REVOKED")).toBe(false);
  });

  it("stores pending setup encrypted and clears it after recovery", async () => {
    process.env.ONPREM_UPLOAD_DIR = dir;
    await savePendingSetup({ adminEmail: "admin@erp.local", licenseKey: "JBT-SECRET" }, "heal-test-key");
    const raw = await fs.readFile(pendingSetupPath(), "utf8");
    expect(raw).not.toContain("JBT-SECRET");
    expect(await loadPendingSetup("heal-test-key")).toMatchObject({ licenseKey: "JBT-SECRET" });
    await clearPendingSetup();
    expect(await loadPendingSetup("heal-test-key")).toBeNull();
  });
});
