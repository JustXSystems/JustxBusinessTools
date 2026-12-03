import http from "node:http";
import express from "express";
import type { Pool } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildZipBuffer, crc32, parseZipEntries } from "./zip-builder.js";
import { buildSlimInstallerKitZip } from "./installer-launchers.js";
import { generateInstallerKitToken } from "./onprem-installer.js";
import { createPublicInstallerRouter } from "../routes/public-installer.js";

function createPackagerDb() {
  const tokens: Array<Record<string, unknown>> = [];
  const lics: Array<Record<string, unknown>> = [];
  let nextTok = 1;
  let nextLic = 10;

  const db = {
    query: async (sql: string, params?: Record<string, unknown>) => {
      const s = sql.replace(/\s+/g, " ").trim().toLowerCase();
      if (s.startsWith("create table")) return [[], []];
      if (s.includes("from business_profiles")) {
        return [[{ id: 10, organization_id: 5, business_name: "Nova Motors", organization_name: "Nova Group" }], []];
      }
      if (s.includes("from profile_tool_licenses")) {
        return [[{ tool_id: "imsdealer", current_period_end: new Date(Date.now() + 90 * 86_400_000).toISOString() }], []];
      }
      if (s.startsWith("insert into onprem_licenses ")) {
        const id = nextLic++;
        lics.push({
          id,
          organization_id: 5,
          business_profile_id: 10,
          license_key_prefix: "JBT-IMS",
          product: params?.product ?? "ims",
          status: "active",
          valid_until: params?.validUntil,
          max_users: 25,
          max_branches: 5,
          grace_hours: 24,
          lease_ttl_hours: 4,
          created_at: new Date(),
          updated_at: new Date(),
        });
        return [{ insertId: id }, []];
      }
      if (s.includes("from onprem_licenses") && s.includes("where l.id =")) {
        const found = lics.find((l) => l.id === params?.id);
        return [found ? [{ ...found, organization_name: "Nova Group", business_name: "Nova Motors" }] : [], []];
      }
      if (s.startsWith("insert into onprem_installer_tokens")) {
        const id = nextTok++;
        tokens.push({
          id,
          token_prefix: params?.prefix,
          token_hash: params?.hash,
          product: params?.product,
          status: "issued",
          expires_at: params?.expiresAt,
        });
        return [{ insertId: id }, []];
      }
      if (s.includes("from onprem_installer_tokens") && s.includes("token_hash =")) {
        const row = tokens.find((t) => t.token_hash === params?.hash);
        return row
          ? [[{ ...row, organization_name: "Nova Group", business_name: "Nova Motors" }], []]
          : [[], []];
      }
      return [[], []];
    },
  } as unknown as Pool;

  return { db, tokens };
}

describe("Cross-Platform Slim Auto-Start Launchers & Zero-Dep ZIP Packager (Issue #81)", () => {
  it("computes standard IEEE CRC-32 and roundtrips ZIP files with Unix executable bits", () => {
    expect(crc32(Buffer.from("123456789", "utf8"))).toBe(0xcbf43926);

    const zip = buildZipBuffer([
      { name: "run.sh", content: "#!/usr/bin/env bash\necho hello\n".repeat(20), mode: 0o755 },
      { name: "readme.txt", content: "Hello Justxsystems", mode: 0o644 },
    ]);
    const entries = parseZipEntries(zip);
    expect(entries).toHaveLength(2);
    expect(entries[0].name).toBe("run.sh");
    expect(entries[0].mode).toBe(0o755);
    expect(entries[0].crcValid).toBe(true);
    expect(entries[0].content.toString("utf8")).toContain("echo hello");
    expect(entries[1].name).toBe("readme.txt");
    expect(entries[1].mode).toBe(0o644);
    expect(entries[1].crcValid).toBe(true);
  });

  it("packages ultra-slim (<15KB) personalized kits for Windows, Linux, and macOS", () => {
    const params = {
      jbtUrl: "https://jbt.justxsystems.com",
      token: "jbt_inst_abcdef0123456789abcdef0123456789abcdef0123456789",
      product: "suite",
      organizationName: "Nova Group",
    };

    const win = buildSlimInstallerKitZip("windows", params);
    expect(win.fileName).toBe("Justxsystems-ERP-SUITE-windows-Setup.zip");
    expect(win.buffer.length).toBeLessThan(15_000);
    const winEntries = parseZipEntries(win.buffer);
    expect(winEntries.map((e) => e.name)).toEqual([
      "Install-Justxsystems-ERP.cmd",
      "bootstrap.ps1",
      "Uninstall-Justxsystems-ERP.cmd",
      "uninstall.ps1",
      "install-token.json",
      "START-HERE.txt",
    ]);
    expect(winEntries.every((e) => e.crcValid)).toBe(true);
    const ps1 = winEntries.find((e) => e.name === "bootstrap.ps1")!.content.toString("utf8");
    expect(ps1).toContain(params.token);
    expect(ps1).toContain("X-Justx-SHA256");
    expect(ps1).toContain("--auto-start");

    const linux = buildSlimInstallerKitZip("linux", params);
    expect(linux.buffer.length).toBeLessThan(15_000);
    const linuxEntries = parseZipEntries(linux.buffer);
    const sh = linuxEntries.find((e) => e.name === "justxsystems-erp-setup.sh")!;
    expect(sh.mode).toBe(0o755);
    expect(sh.crcValid).toBe(true);
    const shText = sh.content.toString("utf8");
    expect(shText).toContain("--headless");
    expect(shText).not.toContain("\r"); // Pure LF so Linux/macOS bash never hits $'\r'
    expect(shText).toContain("tail -n 1");
    expect(shText).toContain("shasum -a 256");

    const mac = buildSlimInstallerKitZip("macos", params);
    expect(mac.buffer.length).toBeLessThan(15_000);
    const macEntries = parseZipEntries(mac.buffer);
    const cmd = macEntries.find((e) => e.name === "Justxsystems-ERP-Setup.command")!;
    expect(cmd.mode).toBe(0o755);
    expect(cmd.crcValid).toBe(true);
    expect(cmd.content.toString("utf8")).not.toContain("\r");
    expect(cmd.content.toString("utf8")).toContain("arm64|aarch64");
  });

  describe("HTTP download & 1-line bootstrap endpoints", () => {
    const { db, tokens } = createPackagerDb();
    let server: http.Server;
    let baseUrl = "";

    beforeAll(async () => {
      const app = express();
      app.use("/api/installer/v1", createPublicInstallerRouter({ db, encryptionKey: "packager-secret-32-chars-minimum" }));
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server.once("listening", r));
      baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    });

    afterAll(async () => {
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    });

    it("serves personalized ZIP downloads and 1-line bootstrap.ps1 / bootstrap.sh scripts", async () => {
      const issued = await generateInstallerKitToken({
        organizationId: 5,
        businessProfileId: 10,
        product: "ims",
        db,
        encryptionKey: "packager-secret-32-chars-minimum",
      });

      const zipRes = await fetch(
        `${baseUrl}/api/installer/v1/download?platform=windows&token=${encodeURIComponent(issued.token)}`,
        { headers: { Connection: "close" } },
      );
      expect(zipRes.status).toBe(200);
      expect(zipRes.headers.get("content-type")).toBe("application/zip");
      expect(zipRes.headers.get("content-disposition")).toContain("Justxsystems-ERP-IMS-windows-Setup.zip");
      const zipBuf = Buffer.from(await zipRes.arrayBuffer());
      const entries = parseZipEntries(zipBuf);
      expect(entries.some((e) => e.name === "Install-Justxsystems-ERP.cmd")).toBe(true);

      const psRes = await fetch(
        `${baseUrl}/api/installer/v1/bootstrap.ps1?token=${encodeURIComponent(issued.token)}`,
        { headers: { Connection: "close" } },
      );
      expect(psRes.status).toBe(200);
      expect(await psRes.text()).toContain(issued.token);

      const shRes = await fetch(
        `${baseUrl}/api/installer/v1/bootstrap.sh?token=${encodeURIComponent(issued.token)}`,
        { headers: { Connection: "close" } },
      );
      expect(shRes.status).toBe(200);
      expect(await shRes.text()).toContain(issued.token);

      // Expired token rejected with 410
      tokens[0].expires_at = new Date(Date.now() - 10_000);
      const expRes = await fetch(
        `${baseUrl}/api/installer/v1/download?platform=linux&token=${encodeURIComponent(issued.token)}`,
        { headers: { Connection: "close" } },
      );
      expect(expRes.status).toBe(410);
    });
  });
});
