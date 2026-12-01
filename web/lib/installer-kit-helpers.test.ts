import { describe, expect, it } from "vitest";
import {
  INSTALLER_KIT_API,
  detectClientPlatform,
  formatProductLabel,
  formatStageLabel,
  getPlatformDownloadUrl,
  getPlatformOneLiner,
  isActiveInstallSession,
  type GeneratedKitPayload,
  type InstallerSession,
} from "./installer-kit-helpers";

describe("installer-kit-helpers (Issue #82)", () => {
  it("keeps installer-kit API paths without a doubled /api prefix", () => {
    expect(INSTALLER_KIT_API.eligibility).toBe("/subscription/installer-kit/eligibility");
    expect(INSTALLER_KIT_API.generate).toBe("/subscription/installer-kit/generate");
    expect(INSTALLER_KIT_API.sessions).toBe("/subscription/installer-kit/sessions");
    expect(INSTALLER_KIT_API.eligibility.startsWith("/api/")).toBe(false);
  });

  it("detects client OS accurately across Windows, macOS, and Linux user-agents", () => {
    expect(detectClientPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(detectClientPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macos");
    expect(detectClientPlatform("Mozilla/5.0 (X11; Ubuntu; Linux x86_64)")).toBe("linux");
  });

  it("formats product & stage labels cleanly", () => {
    expect(formatProductLabel("suite")).toBe("IMS + BOS Suite");
    expect(formatProductLabel("ims")).toBe("IMS Dealer ERP");
    expect(formatProductLabel("bos")).toBe("BOS Enterprise");
    expect(formatStageLabel("manifest_verified")).toBe("Ed25519 Manifest Verified");
    expect(formatStageLabel("completed")).toBe("ERP Installed & Running");
    expect(formatStageLabel(null)).toBe("Waiting for Launcher");
  });

  it("selects matching platform download URLs and one-liner commands", () => {
    const downloads: GeneratedKitPayload["downloads"] = {
      windowsZip: "https://jbt.test/win.zip",
      linuxZip: "https://jbt.test/lin.zip",
      macosZip: "https://jbt.test/mac.zip",
      windowsCmd: "irm https://jbt.test/ps1 | iex",
      linuxCmd: "curl -fsSL https://jbt.test/sh | bash",
      macosCmd: "curl -fsSL https://jbt.test/sh | bash",
    };
    expect(getPlatformDownloadUrl(downloads, "windows")).toBe("https://jbt.test/win.zip");
    expect(getPlatformDownloadUrl(downloads, "linux")).toBe("https://jbt.test/lin.zip");
    expect(getPlatformDownloadUrl(downloads, "macos")).toBe("https://jbt.test/mac.zip");
    expect(getPlatformOneLiner(downloads, "windows")).toContain("irm");
    expect(getPlatformOneLiner(downloads, "linux")).toContain("curl");
  });

  it("identifies active vs finished install sessions for live polling", () => {
    const base = {
      id: 1,
      tokenPrefix: "jbt_inst_1234",
      organizationId: 5,
      organizationName: "Acme",
      businessProfileId: 10,
      businessName: "Acme",
      product: "suite",
      licenseId: 1,
      currentStage: "bringup",
      progressPct: 80,
      targetOs: "linux",
      targetArch: "x64",
      targetHostname: "srv-1",
      installedUrl: null,
      lastError: null,
      expiresAt: new Date().toISOString(),
      consumedAt: null,
      completedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } satisfies Omit<InstallerSession, "status">;

    expect(isActiveInstallSession({ ...base, status: "installing" })).toBe(true);
    expect(isActiveInstallSession({ ...base, status: "completed" })).toBe(false);
    expect(isActiveInstallSession({ ...base, status: "failed" })).toBe(false);
  });
});
