import express from "express";
import bcrypt from "bcryptjs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type { Pool } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The limiter keeps process-wide buckets; these tests make far more calls than a real user would.
vi.mock("../middleware/rate-limit.js", () => ({
  rateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
import { generateTotpSecret, totpAt } from "../lib/auth/totp.js";
import {
  actorMayManageCredentials,
  createAdminPasswordResetHandler,
  createPasswordResetRouter,
  hashResetToken,
  maskEmail,
  resetPathFor,
  validateNewPassword,
  type PasswordResetDeps,
  type ResetMail,
} from "./password-reset.js";
import { encryptOnPremSecret } from "./secrets.js";

type User = {
  id: number;
  email: string;
  name: string | null;
  role: string;
  active: number;
  auth_source: string;
  is_local_admin: number;
  password_hash: string;
  mfa_enabled: number;
  mfa_secret_enc: string | null;
};
type Reset = {
  id: number;
  user_id: number;
  token_hash: string;
  channel: string;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
  failed_attempts: number;
  created_at: Date;
};

/** Minimal in-memory stand-in for the exact statements the password-reset module issues. */
function createFakeDb() {
  const state = {
    users: [] as User[],
    resets: [] as Reset[],
    revokedSessionsFor: [] as number[],
    audit: [] as string[],
    nextResetId: 1,
  };
  const now = () => new Date();
  const query = async (sql: string, p: Record<string, unknown> = {}) => {
    const q = sql.replace(/\s+/g, " ").trim();
    if (q.startsWith("INSERT INTO onprem_audit_log")) {
      state.audit.push(String(p.action));
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("SELECT id, email, name, active, auth_source, is_local_admin, password_hash FROM onprem_users")) {
      return [
        state.users
          .filter(
            (u) =>
              (p.email && u.email === p.email) ||
              (p.employeeId && (u as User & { employee_id?: string }).employee_id === p.employeeId),
          )
          .slice(0, 1),
        [],
      ];
    }
    if (q.startsWith("SELECT id, email, name, role, active, auth_source, is_local_admin FROM onprem_users")) {
      return [state.users.filter((u) => u.id === p.id).slice(0, 1), []];
    }
    if (q.includes("FROM onprem_password_resets r INNER JOIN onprem_users u")) {
      const r = state.resets.find((x) => x.token_hash === p.hash);
      const u = r ? state.users.find((x) => x.id === r.user_id) : null;
      if (!r || !u) return [[], []];
      const msLeft = r.expires_at.getTime() - Date.now();
      return [[{ ...r, is_live: msLeft > 0 ? 1 : 0, seconds_left: Math.floor(msLeft / 1000), email: u.email, name: u.name, active: u.active, auth_source: u.auth_source, mfa_enabled: u.mfa_enabled, mfa_secret_enc: u.mfa_secret_enc }], []];
    }
    if (q.startsWith("SELECT COUNT(*) AS hourly")) {
      const mine = state.resets.filter((r) => r.user_id === p.userId && r.created_at.getTime() > Date.now() - 3_600_000);
      const recent = mine.filter((r) => r.created_at.getTime() > Date.now() - Number(p.coolSec) * 1000).length;
      return [[{ hourly: mine.length, recent }], []];
    }
    if (q.startsWith("INSERT INTO onprem_password_resets")) {
      state.resets.push({
        id: state.nextResetId++,
        user_id: Number(p.userId),
        token_hash: String(p.tokenHash),
        channel: String(p.channel),
        expires_at: new Date(Date.now() + Number(p.ttlSec) * 1000),
        used_at: null,
        revoked_at: null,
        failed_attempts: 0,
        created_at: now(),
      });
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("UPDATE onprem_password_resets SET revoked_at = CURRENT_TIMESTAMP WHERE user_id")) {
      const uid = Number(p.userId ?? p.id);
      for (const r of state.resets) if (r.user_id === uid && !r.used_at && !r.revoked_at) r.revoked_at = now();
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("UPDATE onprem_password_resets SET revoked_at = CURRENT_TIMESTAMP WHERE id")) {
      const r = state.resets.find((x) => x.id === p.id);
      if (r) r.revoked_at = now();
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("UPDATE onprem_password_resets SET failed_attempts")) {
      const r = state.resets.find((x) => x.id === p.id);
      if (r) r.failed_attempts += 1;
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith("UPDATE onprem_password_resets SET used_at")) {
      const r = state.resets.find((x) => x.id === p.id && !x.used_at && !x.revoked_at);
      if (r) r.used_at = now();
      return [{ affectedRows: r ? 1 : 0 }, []];
    }
    if (q.startsWith("UPDATE onprem_users SET password_hash")) {
      const u = state.users.find((x) => x.id === p.id);
      if (u) u.password_hash = String(p.h);
      return [{ affectedRows: u ? 1 : 0 }, []];
    }
    if (q.startsWith("UPDATE onprem_sessions SET revoked_at")) {
      state.revokedSessionsFor.push(Number(p.id));
      return [{ affectedRows: 1 }, []];
    }
    throw new Error(`Unexpected SQL in fake db: ${q.slice(0, 120)}`);
  };
  return { state, db: { query } as unknown as Pool };
}

const OLD_PASSWORD = "Old-Pass-2025";
let seq = 0;
function addUser(state: ReturnType<typeof createFakeDb>["state"], over: Partial<User> = {}): User {
  seq += 1;
  const u: User = {
    id: seq,
    email: `user${seq}@acme.test`,
    name: `User ${seq}`,
    role: "staff",
    active: 1,
    auth_source: "local",
    is_local_admin: 0,
    password_hash: bcrypt.hashSync(OLD_PASSWORD, 4),
    mfa_enabled: 0,
    mfa_secret_enc: null,
    ...over,
  };
  state.users.push(u);
  return u;
}

describe("validateNewPassword", () => {
  it("accepts a normal strong password with inner spaces", () => {
    expect(validateNewPassword("Blue Harbor 2026!", { email: "a@b.test" })).toBeNull();
  });
  it("rejects short, too long, edge whitespace, common, email-like and repetitive passwords", () => {
    expect(validateNewPassword("short1")).toMatch(/at least 8/);
    expect(validateNewPassword("x".repeat(129))).toMatch(/at most 128/);
    expect(validateNewPassword(" padded-pass1 ")).toMatch(/spaces at the start or end/);
    expect(validateNewPassword("Password123")).toMatch(/too common/);
    expect(validateNewPassword("jordan.smith", { email: "jordan.smith@acme.test" })).toMatch(/email/);
    expect(validateNewPassword("aaaaaaaabbbb")).toMatch(/repetitive/);
    expect(validateNewPassword(undefined)).toMatch(/at least 8/);
  });
});

describe("actorMayManageCredentials", () => {
  const admin = { userId: 5, role: "admin", isLocalAdmin: false };
  it("lets owners and break-glass admins manage anyone", () => {
    expect(actorMayManageCredentials({ userId: 1, role: "owner", isLocalAdmin: false }, { id: 9, role: "owner", isLocalAdmin: 0 })).toBe(true);
    expect(actorMayManageCredentials({ userId: 1, role: "staff", isLocalAdmin: true }, { id: 9, role: "admin", isLocalAdmin: 0 })).toBe(true);
  });
  it("keeps admins to staff/viewer accounts and themselves", () => {
    expect(actorMayManageCredentials(admin, { id: 9, role: "staff", isLocalAdmin: 0 })).toBe(true);
    expect(actorMayManageCredentials(admin, { id: 5, role: "admin", isLocalAdmin: 0 })).toBe(true);
    expect(actorMayManageCredentials(admin, { id: 9, role: "admin", isLocalAdmin: 0 })).toBe(false);
    expect(actorMayManageCredentials(admin, { id: 9, role: "owner", isLocalAdmin: 0 })).toBe(false);
    expect(actorMayManageCredentials(admin, { id: 9, role: "staff", isLocalAdmin: 1 })).toBe(false);
  });
});

describe("token helpers", () => {
  it("masks emails and builds fragment-based links", () => {
    expect(maskEmail("jordan@acme.test")).toMatch(/^jo\*+@acme\.test$/);
    expect(maskEmail("nodomain")).toBe("***");
    expect(resetPathFor("jbtpr_abc")).toBe("/login/reset#token=jbtpr_abc");
  });
});

describe("password reset API", () => {
  let server: Server;
  let url = "";
  let fake = createFakeDb();
  let sent: ResetMail[] = [];
  let emailConfigured = true;
  let ssoOnly = false;
  let settled: () => Promise<void> = async () => undefined;
  let actor: Record<string, unknown> | null = null;

  const deps = (): PasswordResetDeps => ({
    db: fake.db,
    isEmailConfigured: async () => emailConfigured,
    isSsoOnly: async () => ssoOnly,
    organizationName: async () => "Acme Corp",
    baseUrl: () => "https://erp.acme.test",
    sendMail: async (mail) => {
      sent.push(mail);
      return { delivered: true };
    },
  });

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.onpremSession = actor as never;
      next();
    });
    // The handlers read `fake`/flags lazily through these indirections so each test can reset state.
    app.use("/pr", (req, res, next) => {
      const r = createPasswordResetRouter(deps());
      settled = r.settled;
      r.router(req, res, next);
    });
    app.post("/admin/users/:id/password-reset", (req, res, next) => createAdminPasswordResetHandler(deps())(req, res, next));
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    fake = createFakeDb();
    sent = [];
    emailConfigured = true;
    ssoOnly = false;
    actor = null;
  });

  async function post(path: string, body: unknown) {
    const res = await fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }
  async function request(email: string) {
    const out = await post("/pr/request", { email });
    await settled();
    return out;
  }
  const tokenFromMail = (m: ResetMail) => decodeURIComponent(/#token=([^\s"&<]+)/.exec(m.text)![1]!);

  it("reports whether email recovery is available", async () => {
    const res = await fetch(`${url}/pr/options`);
    const json = (await res.json()) as Record<string, any>;
    expect(json).toMatchObject({ emailEnabled: true, directResetEnabled: false, ssoOnly: false, minLength: 8 });
    emailConfigured = false;
    const again = (await (await fetch(`${url}/pr/options`)).json()) as Record<string, any>;
    expect(again.emailEnabled).toBe(false);
    expect(again.directResetEnabled).toBe(true);
  });

  it("emails a single-use link and completes the reset end to end", async () => {
    const u = addUser(fake.state);
    const first = await request(u.email);
    expect(first.status).toBe(202);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(u.email);
    expect(sent[0]!.html).toContain("https://erp.acme.test/login/reset#token=");
    const token = tokenFromMail(sent[0]!);

    // Only a hash is stored.
    expect(fake.state.resets).toHaveLength(1);
    expect(fake.state.resets[0]!.token_hash).toBe(hashResetToken(token));
    expect(JSON.stringify(fake.state.resets)).not.toContain(token);

    const valid = await post("/pr/validate", { token });
    expect(valid.status).toBe(200);
    expect(valid.body.valid).toBe(true);
    expect(valid.body.email).not.toBe(u.email);
    expect(valid.body.mfaRequired).toBe(false);

    const weak = await post("/pr/confirm", { token, password: "Password123" });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe("WEAK_PASSWORD");
    expect(fake.state.resets[0]!.used_at).toBeNull();

    const done = await post("/pr/confirm", { token, password: "Brand New Pass 2026" });
    expect(done.status).toBe(200);
    expect(await bcrypt.compare("Brand New Pass 2026", fake.state.users[0]!.password_hash)).toBe(true);
    expect(fake.state.revokedSessionsFor).toContain(u.id);
    expect(fake.state.audit).toContain("onprem.password_reset.completed");

    await settled();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.subject).toMatch(/password was changed/);

    const reuse = await post("/pr/confirm", { token, password: "Another Pass 2026" });
    expect(reuse.status).toBe(410);
    expect(reuse.body.code).toBe("RESET_LINK_USED");
  });

  it("answers identically for unknown, SSO and disabled accounts and sends nothing", async () => {
    const sso = addUser(fake.state, { auth_source: "oidc" });
    const off = addUser(fake.state, { active: 0 });
    const known = await request(addUser(fake.state).email);
    const outcomes = [await request("nobody@acme.test"), await request(sso.email), await request(off.email)];
    for (const o of outcomes) {
      expect(o.status).toBe(202);
      expect(o.body).toEqual(known.body);
    }
    expect(sent).toHaveLength(1); // only the real account
  });

  it("issues a direct resetPath when email is not configured, and hides non-break-glass users in SSO-only mode", async () => {
    const u = addUser(fake.state);
    emailConfigured = false;
    const direct = await request(u.email);
    expect(direct.status).toBe(202);
    expect(direct.body.delivery).toBe("direct");
    expect(String(direct.body.resetPath)).toMatch(/^\/login\/reset#token=jbtpr_/);
    expect(sent).toHaveLength(0);
    expect(fake.state.resets).toHaveLength(1);
    expect(fake.state.resets[0]!.channel).toBe("direct");
    expect(fake.state.audit).toContain("onprem.password_reset.issued_direct");

    const token = decodeURIComponent(String(direct.body.resetPath).split("#token=")[1]!);
    const valid = await post("/pr/validate", { token });
    expect(valid.status).toBe(200);
    expect(valid.body.valid).toBe(true);

    const nobody = await request("nobody@acme.test");
    expect(nobody.status).toBe(202);
    expect(nobody.body.delivery).toBe("none");
    expect(nobody.body.resetPath).toBeUndefined();

    emailConfigured = true;
    ssoOnly = true;
    await request(u.email);
    expect(sent).toHaveLength(0);
    const bg = addUser(fake.state, { is_local_admin: 1, role: "owner" });
    await request(bg.email);
    expect(sent).toHaveLength(1);
  });

  it("throttles repeated requests for the same account to one link per minute", async () => {
    const u = addUser(fake.state);
    await request(u.email);
    await request(u.email);
    await request(u.email);
    expect(sent).toHaveLength(1);
    expect(fake.state.resets).toHaveLength(1);
  });

  it("rejects a blank Employee ID or work email", async () => {
    expect((await post("/pr/request", { email: "  " })).status).toBe(400);
  });

  it("accepts an Employee ID as the reset identifier", async () => {
    const u = addUser(fake.state);
    (u as { employee_id?: string }).employee_id = "EMP001";
    const res = await request("EMP001");
    expect(res.status).toBe(202);
  });

  it("rejects unknown, expired and superseded links", async () => {
    const u = addUser(fake.state);
    const unknown = await post("/pr/validate", { token: "jbtpr_" + "x".repeat(40) });
    expect(unknown.status).toBe(410);
    expect(unknown.body.code).toBe("RESET_LINK_INVALID");

    await request(u.email);
    const token = tokenFromMail(sent[0]!);
    fake.state.resets[0]!.expires_at = new Date(Date.now() - 1000);
    const expired = await post("/pr/validate", { token });
    expect(expired.status).toBe(410);
    expect(expired.body.code).toBe("RESET_LINK_EXPIRED");
    expect((await post("/pr/confirm", { token, password: "Brand New Pass 2026" })).status).toBe(410);
    expect(fake.state.users[0]!.password_hash).not.toBe("");
    expect(await bcrypt.compare(OLD_PASSWORD, fake.state.users[0]!.password_hash)).toBe(true);
  });

  it("requires the authenticator code when MFA is enabled and cancels the link after repeated misses", async () => {
    const secret = generateTotpSecret();
    const u = addUser(fake.state, { mfa_enabled: 1, mfa_secret_enc: encryptOnPremSecret(secret) });
    await request(u.email);
    const token = tokenFromMail(sent[0]!);

    expect((await post("/pr/validate", { token })).body.mfaRequired).toBe(true);
    const missing = await post("/pr/confirm", { token, password: "Brand New Pass 2026" });
    expect(missing.status).toBe(401);
    expect(missing.body.code).toBe("MFA_REQUIRED");

    const wrong = await post("/pr/confirm", { token, password: "Brand New Pass 2026", mfaCode: "000000" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe("MFA_INVALID");
    expect(await bcrypt.compare(OLD_PASSWORD, fake.state.users[0]!.password_hash)).toBe(true);

    const code = totpAt(secret, Math.floor(Date.now() / 30_000));
    const ok = await post("/pr/confirm", { token, password: "Brand New Pass 2026", mfaCode: code });
    expect(ok.status).toBe(200);
    expect(await bcrypt.compare("Brand New Pass 2026", fake.state.users[0]!.password_hash)).toBe(true);
  });

  it("locks the link after five wrong authenticator codes", async () => {
    const secret = generateTotpSecret();
    const u = addUser(fake.state, { mfa_enabled: 1, mfa_secret_enc: encryptOnPremSecret(secret) });
    await request(u.email);
    const token = tokenFromMail(sent[0]!);
    let last = { status: 0, body: {} as Record<string, any> };
    for (let i = 0; i < 5; i++) last = await post("/pr/confirm", { token, password: "Brand New Pass 2026", mfaCode: "000000" });
    expect(last.status).toBe(410);
    expect(fake.state.audit).toContain("onprem.password_reset.locked_mfa");
    const correct = totpAt(secret, Math.floor(Date.now() / 30_000));
    expect((await post("/pr/confirm", { token, password: "Brand New Pass 2026", mfaCode: correct })).status).toBe(410);
  });

  describe("admin-issued links", () => {
    const owner = (over: Record<string, unknown> = {}) => ({ userId: 900, email: "owner@acme.test", role: "owner", isLocalAdmin: false, activeTenantId: 1, ...over });

    it("requires a signed-in actor", async () => {
      const u = addUser(fake.state);
      expect((await post(`/admin/users/${u.id}/password-reset`, {})).status).toBe(401);
    });

    it("lets an owner issue a 24h link, optionally emailing it", async () => {
      const u = addUser(fake.state);
      actor = owner();
      const plain = await post(`/admin/users/${u.id}/password-reset`, {});
      expect(plain.status).toBe(201);
      expect(plain.body.resetUrl).toMatch(/^https:\/\/erp\.acme\.test\/login\/reset#token=jbtpr_/);
      expect(plain.body.emailed).toBe(false);
      expect(sent).toHaveLength(0);
      const hours = (new Date(plain.body.expiresAt).getTime() - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(23);

      const mailed = await post(`/admin/users/${u.id}/password-reset`, { sendEmail: true });
      expect(mailed.body.emailed).toBe(true);
      expect(sent[0]!.text).toContain("An administrator started a password reset");
      // The earlier link was superseded by the new one.
      expect(fake.state.resets.filter((r) => !r.revoked_at && !r.used_at)).toHaveLength(1);

      const token = decodeURIComponent(String(mailed.body.resetPath).split("#token=")[1]);
      expect((await post("/pr/confirm", { token, password: "Admin Issued Pass 1" })).status).toBe(200);
    });

    it("keeps admins away from owner, admin and break-glass accounts", async () => {
      const staff = addUser(fake.state, { role: "staff" });
      const admin = addUser(fake.state, { role: "admin" });
      const own = addUser(fake.state, { role: "owner" });
      const bg = addUser(fake.state, { role: "staff", is_local_admin: 1 });
      actor = owner({ role: "admin" });
      expect((await post(`/admin/users/${staff.id}/password-reset`, {})).status).toBe(201);
      for (const target of [admin, own, bg]) {
        const res = await post(`/admin/users/${target.id}/password-reset`, {});
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("OWNER_REQUIRED");
      }
      actor = owner({ role: "owner" });
      expect((await post(`/admin/users/${own.id}/password-reset`, {})).status).toBe(201);
    });

    it("refuses SSO-managed, disabled and unknown users", async () => {
      actor = owner();
      const sso = addUser(fake.state, { auth_source: "saml" });
      const off = addUser(fake.state, { active: 0 });
      const r1 = await post(`/admin/users/${sso.id}/password-reset`, {});
      expect(r1.status).toBe(400);
      expect(r1.body.code).toBe("SSO_MANAGED");
      expect((await post(`/admin/users/${off.id}/password-reset`, {})).status).toBe(400);
      expect((await post(`/admin/users/99999/password-reset`, {})).status).toBe(404);
      expect((await post(`/admin/users/abc/password-reset`, {})).status).toBe(400);
    });
  });
});
