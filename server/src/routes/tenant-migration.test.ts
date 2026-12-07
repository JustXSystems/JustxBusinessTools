import express from "express";
import type { Pool } from "mysql2/promise";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../middleware/require-billing.js", () => ({
  requireBilling: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock("../lib/request-context.js", () => ({
  getActiveProfileId: () => 42,
  getActiveOrgId: () => 7,
  getActiveUserId: () => 9,
}));

vi.mock("../lib/platform-admin.js", () => ({
  isPlatformAdmin: () => false,
}));

vi.mock("../lib/audit.js", () => ({
  logAudit: vi.fn(async () => undefined),
}));

vi.mock("../db.js", () => ({ pool: {} }));

import { createTenantMigrationRouter } from "./tenant-migration.js";
import {
  computeBundleChecksum,
  encryptMigrationBundle,
  type TenantMigrationBundle,
} from "../lib/tenant-migration.js";

async function httpJson(
  app: express.Express,
  method: string,
  urlPath: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: { "Content-Type": "application/json", Connection: "close" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("tenant-migration SaaS router (Cloud ↔ On-Prem API)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("preflight returns IMS/BOS/Suite capable payload for active profile", async () => {
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("information_schema.columns")) {
          return [
            [
              { table_name: "ims_items", column_name: "id" },
              { table_name: "ims_items", column_name: "tenant_id" },
            ],
            [],
          ];
        }
        if (sql.includes("COUNT(*)")) return [[{ cnt: 3 }], []];
        if (sql.includes("schema_migrations")) return [[{ id: "001_schema_migrations" }], []];
        return [[], []];
      }),
    } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use("/api/subscription/tenant-migration", createTenantMigrationRouter({ db }));

    const res = await httpJson(app, "GET", "/api/subscription/tenant-migration/preflight?scope=ims");
    expect(res.status).toBe(200);
    expect((res.json.preflight as { tenantId: number }).tenantId).toBe(42);
    expect((res.json.preflight as { totalRows: number }).totalRows).toBe(3);
    expect((res.json.limits as { minPassphrase: number }).minPassphrase).toBe(12);
  });

  it("rejects forceSchema for non-platform admins (corruption/ops gate)", async () => {
    const bundle: TenantMigrationBundle = {
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      sourceTenantId: 1,
      scope: "ims",
      schemaFingerprint: "deadbeef",
      tableCounts: {},
      tables: [],
      sha256: "",
    };
    bundle.sha256 = computeBundleChecksum(bundle);
    const enc = encryptMigrationBundle(bundle, "SuperSecretPassphrase!2026");

    const db = {
      query: vi.fn(async () => [[], []]),
      getConnection: vi.fn(),
    } as unknown as Pool;

    const app = express();
    app.use(express.json({ limit: "5mb" }));
    app.use("/api/subscription/tenant-migration", createTenantMigrationRouter({ db }));

    const res = await httpJson(app, "POST", "/api/subscription/tenant-migration/import", {
      passphrase: "SuperSecretPassphrase!2026",
      archiveBase64: enc.toString("base64"),
      dryRun: true,
      forceSchema: true,
    });
    expect(res.status).toBe(403);
    expect(res.json.code).toBe("FORCE_SCHEMA_FORBIDDEN");
  });
});
