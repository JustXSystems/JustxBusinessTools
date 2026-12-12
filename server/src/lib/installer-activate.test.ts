import { describe, expect, it } from "vitest";
// @ts-expect-error ESM zero-dependency installer engine outside server/src
import { activateInstalledErp } from "../../../installer/engine.mjs";

const manifest = {
  activation: { licenseKey: "JBT-IMS-AAAA-BBBB-CCCC-DDDD" },
  organization: { organizationName: "Acme", businessName: "Acme HQ", gstin: null },
};

function fakeFetch(responses: Array<{ status: number; body?: unknown } | Error>) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fn = async (url: string, init?: { body?: string }) => {
    calls.push({ url, body: JSON.parse(init?.body ?? "{}") });
    const next = responses.shift() ?? { status: 500, body: {} };
    if (next instanceof Error) throw next;
    return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.body ?? {} } as Response;
  };
  return { fn: fn as unknown as typeof fetch, calls };
}

const base = { apiBaseUrl: "http://127.0.0.1:4000", manifest, adminEmail: "a@x.test", adminPassword: "Passw0rd!Passw0rd", retryDelayMs: 0 };

describe("activateInstalledErp (zero-touch post-install activation)", () => {
  it("activates with the subscription's license key and forwards installerToken for automatic rebind", async () => {
    const f = fakeFetch([{ status: 201, body: {} }]);
    const r = await activateInstalledErp({ ...base, installerToken: "jbt_inst_abc1234567890000", fetchImpl: f.fn });
    expect(r).toMatchObject({ activated: true, alreadySetUp: false });
    expect(f.calls[0].url).toBe("http://127.0.0.1:4000/api/onprem/setup");
    expect(f.calls[0].body).toMatchObject({
      licenseKey: "JBT-IMS-AAAA-BBBB-CCCC-DDDD",
      installerToken: "jbt_inst_abc1234567890000",
      businessName: "Acme HQ",
      adminEmail: "a@x.test",
    });
  });

  it("retries while the API is still warming up (network error, 503) and then succeeds", async () => {
    const f = fakeFetch([new Error("ECONNREFUSED"), { status: 503, body: {} }, { status: 201 }]);
    const r = await activateInstalledErp({ ...base, fetchImpl: f.fn });
    expect(r.activated).toBe(true);
    expect(f.calls).toHaveLength(3);
  });

  it("treats an already-completed setup as success", async () => {
    const f = fakeFetch([{ status: 409, body: { code: "SETUP_ALREADY_COMPLETED" } }]);
    expect(await activateInstalledErp({ ...base, fetchImpl: f.fn })).toMatchObject({ activated: true, alreadySetUp: true });
  });

  it("does not retry definitive rejections and reports the reason", async () => {
    const f = fakeFetch([{ status: 403, body: { code: "LICENSE_ALREADY_BOUND", error: "bound elsewhere" } }]);
    const r = await activateInstalledErp({ ...base, fetchImpl: f.fn });
    expect(r.activated).toBe(false);
    expect(r.reason).toContain("LICENSE_ALREADY_BOUND");
    expect(f.calls).toHaveLength(1);
  });

  it("self-heals LICENSE_SERVER_UNREACHABLE and other transient license failures", async () => {
    const f = fakeFetch([
      { status: 403, body: { code: "LICENSE_SERVER_UNREACHABLE", error: "Cannot reach Justxsystems License Server to activate: This operation was aborted" } },
      { status: 503, body: { code: "LICENSE_SERVER_BAD_RESPONSE", error: "temporary license response" } },
      { status: 201, body: {} },
    ]);
    const r = await activateInstalledErp({ ...base, fetchImpl: f.fn });
    expect(r).toMatchObject({ activated: true, alreadySetUp: false });
    expect(f.calls).toHaveLength(3);
  });

  it("accepts setup completed later by the ERP self-heal", async () => {
    const f = fakeFetch([
      { status: 503, body: { code: "LICENSE_SERVER_UNREACHABLE", error: "This operation was aborted" } },
      { status: 503, body: { code: "LICENSE_SERVER_UNREACHABLE", error: "This operation was aborted" } },
      { status: 503, body: { code: "LICENSE_SERVER_UNREACHABLE", error: "This operation was aborted" } },
      { status: 503, body: { code: "LICENSE_SERVER_UNREACHABLE", error: "This operation was aborted" } },
      { status: 503, body: { code: "LICENSE_SERVER_UNREACHABLE", error: "This operation was aborted" } },
      { status: 503, body: { code: "LICENSE_SERVER_UNREACHABLE", error: "This operation was aborted" } },
      { status: 200, body: { setupCompleted: true } },
    ]);
    const r = await activateInstalledErp({ ...base, attempts: 6, fetchImpl: f.fn });
    expect(r.activated).toBe(true);
    expect(f.calls.at(-1)?.url).toContain("/api/onprem/status");
  });

  it("explains when the subscription has no license key", async () => {
    const r = await activateInstalledErp({ ...base, manifest: { ...manifest, activation: { licenseKey: null } }, fetchImpl: fakeFetch([]).fn });
    expect(r.activated).toBe(false);
    expect(r.reason).toMatch(/no license key/i);
  });

  it("self-heals a missing manifest license key by activating with the kit token", async () => {
    const f = fakeFetch([{ status: 201, body: {} }]);
    const r = await activateInstalledErp({
      ...base,
      installerToken: "jbt_inst_abc1234567890000",
      manifest: { ...manifest, activation: { licenseKey: null } },
      fetchImpl: f.fn,
    });
    expect(r.activated).toBe(true);
    expect(f.calls[0].body.licenseKey).toBe("jbt_inst_abc1234567890000");
    expect(f.calls[0].body.installerToken).toBe("jbt_inst_abc1234567890000");
  });
});
