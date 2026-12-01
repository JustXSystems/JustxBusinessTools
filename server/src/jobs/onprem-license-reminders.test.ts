import express from "express";
import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import { createOnPremSelfServiceRouter } from "../routes/onprem-self-service.js";
import { determineReminderMilestone, runOnPremLicenseExpiryReminders } from "./onprem-license-reminders.js";

describe("On-Premise Expiry Reminder Scheduler & Customer Self-Service API (#75)", () => {
  it("maps days remaining cleanly to 30 / 14 / 7 / 1 / 0-day reminder milestones", () => {
    expect(determineReminderMilestone(45)).toBeNull();
    expect(determineReminderMilestone(31)).toBeNull();
    expect(determineReminderMilestone(30)).toBe(30);
    expect(determineReminderMilestone(15)).toBe(30);
    expect(determineReminderMilestone(14)).toBe(14);
    expect(determineReminderMilestone(8)).toBe(14);
    expect(determineReminderMilestone(7)).toBe(7);
    expect(determineReminderMilestone(2)).toBe(7);
    expect(determineReminderMilestone(1)).toBe(1);
    expect(determineReminderMilestone(0)).toBe(0);
    expect(determineReminderMilestone(-3)).toBe(0);
  });

  it("emits expiry reminders once per milestone and deduplicates subsequent runs", async () => {
    const nowMs = Date.UTC(2026, 11, 1, 12, 0, 0);
    const in6Days = new Date(nowMs + 6 * 86_400_000).toISOString();
    const sentAudits: Array<{ licenseId: number; reasonCode: string }> = [];

    const db = {
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.includes("FROM onprem_licenses l")) {
          return [
            [
              {
                id: 501,
                organization_id: 12,
                business_profile_id: 22,
                product: "suite",
                label: "Factory HQ",
                license_key_prefix: "JBT-SUITE-ABCD",
                valid_until: in6Days,
                business_name: "Acme Factory",
                organization_name: "Acme Corp",
              },
            ],
            [],
          ];
        }
        if (sql.includes("FROM onprem_license_audit") && sql.includes("expiry_reminder")) {
          const hit = sentAudits.find(
            (a) => a.licenseId === Number(params?.licenseId) && a.reasonCode === String(params?.reasonCode),
          );
          return [hit ? [{ id: 1 }] : [], []];
        }
        if (sql.includes("INSERT INTO onprem_license_audit")) {
          sentAudits.push({
            licenseId: Number(params?.licenseId),
            reasonCode: String(params?.reasonCode),
          });
          return [{ insertId: sentAudits.length }, []];
        }
        return [[], []];
      }),
    } as unknown as Pool;

    const notify = vi.fn(async () => undefined);

    const first = await runOnPremLicenseExpiryReminders({ db, now: () => nowMs, notify: notify as never });
    expect(first).toEqual({ scanned: 1, sent: 1, skipped: 0 });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(sentAudits).toEqual([{ licenseId: 501, reasonCode: "REMIND_7D" }]);

    // Second run at same milestone is deduplicated
    const second = await runOnPremLicenseExpiryReminders({ db, now: () => nowMs, notify: notify as never });
    expect(second).toEqual({ scanned: 1, sent: 0, skipped: 1 });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("enforces org scoping and accepts self-service upgrade/renewal requests", async () => {
    const audits: Array<Record<string, unknown>> = [];
    const licenses = [
      {
        id: 10,
        organization_id: 5,
        organization_name: "Alpha Corp",
        business_profile_id: 50,
        business_name: "Alpha HQ",
        gstin: null,
        product: "ims",
        label: "Primary",
        license_key_prefix: "JBT-IMS-1111",
        status: "active",
        valid_from: new Date().toISOString(),
        valid_until: new Date(Date.now() + 20 * 86_400_000).toISOString(),
        max_users: 15,
        max_branches: 1,
        grace_hours: 24,
        lease_ttl_hours: 4,
      },
      {
        id: 11,
        organization_id: 99,
        organization_name: "Other Corp",
        business_profile_id: 99,
        business_name: "Other HQ",
        gstin: null,
        product: "bos",
        label: "Other",
        license_key_prefix: "JBT-BOS-2222",
        status: "active",
        valid_from: new Date().toISOString(),
        valid_until: new Date(Date.now() + 20 * 86_400_000).toISOString(),
        max_users: 10,
        max_branches: 1,
        grace_hours: 24,
        lease_ttl_hours: 4,
      },
    ];
    const db = {
      query: vi.fn(async (sql: string, params?: Record<string, unknown>) => {
        if (sql.includes("FROM onprem_licenses l") && sql.includes("WHERE l.id = :id")) {
          const hit = licenses.find((l) => l.id === Number(params?.id));
          return [hit ? [hit] : [], []];
        }
        if (sql.includes("FROM onprem_licenses l")) {
          return [licenses.filter((l) => l.organization_id === Number(params?.organizationId)), []];
        }
        if (sql.includes("INSERT INTO onprem_license_audit")) {
          audits.push(params ?? {});
          return [{ insertId: audits.length }, []];
        }
        return [[], []];
      }),
    } as unknown as Pool;

    const notify = vi.fn();
    const app = express();
    app.use(express.json());
    app.use(
      "/api/subscription/onprem-licenses",
      createOnPremSelfServiceRouter({
        db,
        getContext: () => ({ orgId: 5, userId: 42, role: "owner" }),
        notify: notify as never,
      }),
    );
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    try {
      const listRes = await fetch(`${base}/api/subscription/onprem-licenses`, { headers: { Connection: "close" } });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { licenses: Array<{ id: number }> };
      expect(listJson.licenses.map((l) => l.id)).toEqual([10]);

      // Cross-org access denied (404)
      const crossRes = await fetch(`${base}/api/subscription/onprem-licenses/11/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({ requestType: "renewal" }),
      });
      expect(crossRes.status).toBe(404);

      // Own-org Suite upgrade request succeeds + logs audit + notifies
      const upRes = await fetch(`${base}/api/subscription/onprem-licenses/10/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify({
          requestType: "upgrade",
          desiredProduct: "suite",
          desiredMaxUsers: 50,
          desiredMaxBranches: 3,
          note: "Adding BOS HR & Accounting",
        }),
      });
      expect(upRes.status).toBe(201);
      expect(audits.length).toBe(1);
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
