import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { createImsRouter } from "./index.js";
import { normalizeImsWhatsAppPhone, type ImsActor, type ImsHost } from "./host.js";
import type { ImsDb } from "./db.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FORBIDDEN_JBT_IMPORTS = [
  "../db.js",
  "../lib/platform-admin.js",
  "../lib/request-context.js",
  "../lib/feature-switches.js",
  "../lib/email-outbox.js",
  "../lib/whatsapp-cloud.js",
  "../lib/notification-billing.js",
  "../lib/audit.js",
  "../lib/storage.js",
  "../lib/admin/approvals.js",
  "../lib/quotation-followup-reminders.js",
  "../lib/document-accent.js",
  "../lib/document-footer.js",
  "../lib/profile-send-settings.js",
];

function listRuntimeTsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts"))
    .map((entry) => path.join(dir, entry.name));
}

async function httpJson(app: express.Express, method: string, urlPath: string, body?: unknown) {
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: { "Content-Type": "application/json", Connection: "close" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, json };
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeMockDb(): ImsDb {
  const settingsRow = {
    tenant_id: 1,
    business_name: "Customer ERP Pvt Ltd",
    business_type: "general",
    gstin: "29ABCDE1234F1Z5",
    state: "Karnataka",
    state_code: "29",
    address: "Bengaluru",
    phone: "9876543210",
    email: "erp@customer.local",
    fiscal_year_start: 4,
    invoice_prefix: "INV",
    po_prefix: "PO",
    so_prefix: "SO",
    quote_prefix: "QTN",
    bom_prefix: "BOM",
    dc_prefix: "DC",
    receipt_prefix: "RCP",
    payment_prefix: "PAY",
    bill_prefix: "BILL",
    return_prefix: "RET",
    enquiry_prefix: "ENQ",
    payrun_prefix: "PRN",
    default_gst_rate: 18,
    payment_terms_days: 30,
    base_currency: "INR",
    role_permissions_json: null,
  };
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("FROM ims_members")) return [[], []];
    if (sql.includes("FROM ims_settings")) return [[settingsRow], []];
    return [[], []];
  });
  return {
    query,
    getConnection: vi.fn(async () => ({
      query,
      beginTransaction: vi.fn(async () => undefined),
      commit: vi.fn(async () => undefined),
      rollback: vi.fn(async () => undefined),
      release: vi.fn(),
    })),
  } as unknown as ImsDb;
}

function makeMockHost(overrides: Partial<ImsHost> = {}): ImsHost {
  const actor: ImsActor = {
    tenantId: 1,
    userId: 10,
    role: "owner",
    name: "On-Prem Admin",
    email: "admin@customer.local",
  };
  return {
    id: "mock-onprem",
    appHref: "/ims",
    actor: async () => actor,
    requireWrite: (_req, _res, next) => next(),
    audit: async () => undefined,
    notify: () => undefined,
    brand: async () => ({
      name: "Customer ERP Pvt Ltd",
      gstin: "29ABCDE1234F1Z5",
      state: "Karnataka",
      stateCode: "29",
      address: "Bengaluru",
      email: "erp@customer.local",
      phone: "9876543210",
      logoUrl: null,
      accent: "#2563eb",
    }),
    users: async () => [{ userId: 10, name: "On-Prem Admin", email: "admin@customer.local", role: "owner" }],
    ...overrides,
  };
}

describe("IMS & BOS host adapter boundaries", () => {
  it("IMS core modules never import JBT SaaS internals directly", () => {
    const violations: string[] = [];
    for (const file of listRuntimeTsFiles(here)) {
      const content = readFileSync(file, "utf8");
      for (const bad of FORBIDDEN_JBT_IMPORTS) {
        if (content.includes(`"${bad}"`) || content.includes(`'${bad}'`)) {
          violations.push(`${path.basename(file)} imports ${bad}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("BOS core modules never import JBT SaaS internals directly", () => {
    const bosDir = path.resolve(here, "../bos");
    const violations: string[] = [];
    for (const file of listRuntimeTsFiles(bosDir)) {
      const content = readFileSync(file, "utf8");
      for (const bad of FORBIDDEN_JBT_IMPORTS) {
        if (content.includes(`"${bad}"`) || content.includes(`'${bad}'`)) {
          violations.push(`${path.basename(file)} imports ${bad}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("normalizes Indian & international WhatsApp numbers identically", () => {
    expect(normalizeImsWhatsAppPhone("9876543210")).toBe("919876543210");
    expect(normalizeImsWhatsAppPhone("09876543210")).toBe("919876543210");
    expect(normalizeImsWhatsAppPhone("+91 98765-43210")).toBe("919876543210");
    expect(normalizeImsWhatsAppPhone("+1 (415) 555-2671")).toBe("14155552671");
  });

  it("enforces host.enabledModules ceiling without touching business_profiles", async () => {
    const app = express();
    app.use(express.json());
    app.use(
      "/api/ims",
      createImsRouter({
        db: makeMockDb(),
        host: makeMockHost({
          enabledModules: async () => ["dashboard", "settings", "items"],
        }),
      }),
    );

    const blocked = await httpJson(app, "GET", "/api/ims/bom/docs");
    expect(blocked.status).toBe(403);
    expect((blocked.json as { code?: string }).code).toBe("IMS_MODULE_DISABLED");
  });

  it("delegates clear-operational permission and email/whatsapp status to host", async () => {
    const app = express();
    app.use(express.json());
    app.use(
      "/api/ims",
      createImsRouter({
        db: makeMockDb(),
        host: makeMockHost({
          canClearOperationalData: () => false,
          emailStatus: async () => ({ webhookConfigured: true }),
          whatsappStatus: async () => ({ cloudConfigured: true, webhookConfigured: false, canAutoAttach: true }),
        }),
      }),
    );

    const clearRes = await httpJson(app, "POST", "/api/ims/settings/clear-operational", { confirmName: "Customer ERP Pvt Ltd" });
    expect(clearRes.status).toBe(403);

    const emailRes = await httpJson(app, "GET", "/api/ims/quotations/send/email/status");
    expect(emailRes.status).toBe(200);
    expect(emailRes.json).toEqual({ webhookConfigured: true });

    const waRes = await httpJson(app, "GET", "/api/ims/quotations/send/whatsapp/status");
    expect(waRes.status).toBe(200);
    expect(waRes.json).toEqual({ cloudConfigured: true, webhookConfigured: false, canAutoAttach: true });
  });
});
