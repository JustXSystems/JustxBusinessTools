import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { createImsRouter } from "./index.js";
import { normalizeImsWhatsAppPhone, type ImsActor, type ImsHost } from "./host.js";
import type { ImsDb } from "./db.js";
import type { ImsCatalogSource, ImsDocumentSource } from "./sources/types.js";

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

describe("connected tools licensing", () => {
  const source = (id: string): ImsDocumentSource => ({ id, label: `Tool ${id}`, icon: "x", description: "d", href: `/tools/${id}`, list: async () => [], get: async () => null });
  const catalog = (id: string): ImsCatalogSource => ({ id, label: `Tool ${id}`, icon: "x", description: "d", href: `/tools/${id}`, items: async () => [], parties: async () => [] });
  const entitled = (...tools: string[]) => vi.fn(async (_req: unknown, _actor: ImsActor, ids: readonly string[]) => new Set(ids.filter((id) => tools.includes(id))));
  const appFor = (host: ImsHost) => {
    const app = express();
    app.use(express.json());
    app.use("/api/ims", createImsRouter({ db: makeMockDb(), host, sources: [source("quotationv1"), source("sitesurveyv1")], catalogs: [catalog("bos")] }));
    return app;
  };
  const idsOf = (list: unknown) => (list as Array<{ id: string }>).map((x) => x.id);

  it("shows the connect overview only the sources, catalogs and BOS card the business is licensed for", async () => {
    const res = await httpJson(appFor(makeMockHost({ entitledTools: entitled("quotationv1") })), "GET", "/api/ims/connect/overview");
    expect(res.status).toBe(200);
    const body = res.json as { sources: unknown; catalogs: unknown; outbound: unknown };
    expect(idsOf(body.sources)).toEqual(["quotationv1"]);
    expect(idsOf(body.catalogs)).toEqual([]);
    expect(body.outbound).toEqual([]);
  });

  it("shows the BOS catalog and the outbound BOS card once BOS is licensed", async () => {
    const res = await httpJson(appFor(makeMockHost({ entitledTools: entitled("bos") })), "GET", "/api/ims/connect/overview");
    const body = res.json as { sources: unknown; catalogs: unknown; outbound: unknown };
    expect(idsOf(body.sources)).toEqual([]);
    expect(idsOf(body.catalogs)).toEqual(["bos"]);
    expect(idsOf(body.outbound)).toEqual(["bos"]);
  });

  it("lists only licensed connections in the session", async () => {
    const res = await httpJson(appFor(makeMockHost({ entitledTools: entitled("sitesurveyv1", "bos") })), "GET", "/api/ims/session");
    expect(res.status).toBe(200);
    const body = res.json as { sources: unknown; catalogs: unknown };
    expect(idsOf(body.sources)).toEqual(["sitesurveyv1"]);
    expect(idsOf(body.catalogs)).toEqual(["bos"]);
  });

  it("refuses records, items and parties from a tool that isn't licensed", async () => {
    const app = appFor(makeMockHost({ entitledTools: entitled() }));
    for (const url of ["/api/ims/connect/sources/quotationv1/records", "/api/ims/connect/catalogs/bos/items", "/api/ims/connect/catalogs/bos/parties"]) {
      const res = await httpJson(app, "GET", url);
      expect(res.status, url).toBe(403);
      expect((res.json as { code?: string }).code).toBe("TOOL_NOT_LICENSED");
    }
    const imported = await httpJson(app, "POST", "/api/ims/connect/sources/quotationv1/import", { all: true });
    expect(imported.status).toBe(403);
  });

  it("opens a licensed tool's records", async () => {
    const res = await httpJson(appFor(makeMockHost({ entitledTools: entitled("quotationv1") })), "GET", "/api/ims/connect/sources/quotationv1/records");
    expect(res.status).toBe(200);
  });

  it("still answers 404 for a tool IMS has no source for", async () => {
    const res = await httpJson(appFor(makeMockHost({ entitledTools: entitled("quotationv1") })), "GET", "/api/ims/connect/sources/nope/records");
    expect(res.status).toBe(404);
  });

  it("fails closed when the licence lookup throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await httpJson(appFor(makeMockHost({ entitledTools: async () => Promise.reject(new Error("licence db down")) })), "GET", "/api/ims/session");
    warn.mockRestore();
    expect(res.status).toBe(200);
    const body = res.json as { sources: unknown; catalogs: unknown };
    expect(idsOf(body.sources)).toEqual([]);
    expect(idsOf(body.catalogs)).toEqual([]);
  });

  it("offers every connection when the host has no licensing (standalone IMS)", async () => {
    const res = await httpJson(appFor(makeMockHost()), "GET", "/api/ims/connect/overview");
    const body = res.json as { sources: unknown; catalogs: unknown; outbound: unknown };
    expect(idsOf(body.sources)).toEqual(["quotationv1", "sitesurveyv1"]);
    expect(idsOf(body.catalogs)).toEqual(["bos"]);
    expect(idsOf(body.outbound)).toEqual(["bos"]);
  });
});
