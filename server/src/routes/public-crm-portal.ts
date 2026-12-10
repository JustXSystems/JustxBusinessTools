/**
 * Customer CRM portal lite — magic-link status for quotes / open tickets / AMC.
 * Mounted at /api/public/crm-portal. Never exposes internal staff notes or phones.
 */
import { createHash } from "node:crypto";
import { Router } from "express";
import { pool } from "../db.js";
import { money, one, rows } from "../ims/db.js";
import { todayISO } from "../ims/logic.js";
import { contractRenewalBucket } from "../ims/crm-intelligence.js";

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function createPublicCrmPortalRouter(): Router {
  const router = Router();

  router.get("/:token", async (req, res) => {
    const token = String(req.params.token ?? "").trim();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (token.length < 16 || token.length > 128) {
      res.status(404).json({ error: "This link is not valid" });
      return;
    }
    const row = await one<{
      id: string;
      tenant_id: number;
      party_id: string;
      purpose: string;
      expires_at: string | Date | null;
      revoked: number;
    }>(
      pool,
      `SELECT id, tenant_id, party_id, purpose, expires_at, revoked
       FROM ims_crm_portal_tokens WHERE token_hash = :hash LIMIT 1`,
      { hash: hashToken(token) },
    ).catch(() => null);
    if (!row || Number(row.revoked) === 1) {
      res.status(404).json({ error: "This link is no longer active" });
      return;
    }
    if (row.expires_at) {
      const exp = new Date(row.expires_at).getTime();
      if (Number.isFinite(exp) && exp < Date.now()) {
        res.status(404).json({ error: "This link has expired" });
        return;
      }
    }

    const tenantId = Number(row.tenant_id);
    const partyId = String(row.party_id);
    const today = todayISO();

    const party = await one<{ name: string }>(
      pool,
      `SELECT name FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
      { tenantId, id: partyId },
    ).catch(() => null);
    const seller = await one<{ business_name: string | null; phone: string | null }>(
      pool,
      `SELECT business_name, phone FROM ims_settings WHERE tenant_id = :tenantId LIMIT 1`,
      { tenantId },
    ).catch(() => null);

    const quotes = await rows<{ quote_no: string; status: string; grand_total: number; quote_date: string | null }>(
      pool,
      `SELECT quote_no, status, grand_total, quote_date FROM ims_quotations
       WHERE tenant_id = :tenantId AND party_id = :partyId
       ORDER BY updated_at DESC LIMIT 8`,
      { tenantId, partyId },
    ).catch(() => []);

    const tickets = await rows<{ ticket_no: string; subject: string; status: string; sla_due_at: string | Date | null }>(
      pool,
      `SELECT ticket_no, subject, status, sla_due_at FROM ims_tickets
       WHERE tenant_id = :tenantId AND party_id = :partyId AND ticket_kind = 'customer'
       ORDER BY updated_at DESC LIMIT 8`,
      { tenantId, partyId },
    ).catch(() => []);

    const contracts = await rows<{ title: string; kind: string; ends_on: string | null; status: string }>(
      pool,
      `SELECT title, kind, ends_on, status FROM ims_crm_contracts
       WHERE tenant_id = :tenantId AND party_id = :partyId AND status = 'active'
       ORDER BY ends_on ASC LIMIT 8`,
      { tenantId, partyId },
    ).catch(() => []);

    const portal = {
      asOf: today,
      purpose: String(row.purpose ?? "status"),
      customerName: party?.name ?? "Customer",
      sellerName: seller?.business_name?.trim() || "Your supplier",
      sellerPhone: seller?.phone ?? null,
      quotations: quotes.map((q) => ({
        quoteNo: q.quote_no,
        status: q.status,
        amount: money(q.grand_total),
        quoteDate: q.quote_date ? String(q.quote_date).slice(0, 10) : null,
      })),
      serviceTickets: tickets.map((t) => ({
        ticketNo: t.ticket_no,
        subject: t.subject,
        status: t.status,
        slaDueAt: t.sla_due_at ? String(t.sla_due_at) : null,
      })),
      contracts: contracts.map((c) => ({
        title: c.title,
        kind: c.kind,
        endsOn: c.ends_on ? String(c.ends_on).slice(0, 10) : null,
        status: c.status,
        renewal: contractRenewalBucket(c.ends_on, today),
      })),
    };

    const accept = String(req.headers.accept ?? "");
    const wantsHtml = accept.includes("text/html") || String(req.query.format ?? "") === "html";
    if (wantsHtml) {
      res.type("html").send(renderPortalHtml(portal));
      return;
    }
    res.json({ portal });
  });

  return router;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function renderPortalHtml(p: {
  asOf: string;
  customerName: string;
  sellerName: string;
  sellerPhone: string | null;
  quotations: Array<{ quoteNo: string; status: string; amount: number; quoteDate: string | null }>;
  serviceTickets: Array<{ ticketNo: string; subject: string; status: string }>;
  contracts: Array<{ title: string; kind: string; endsOn: string | null; renewal: string }>;
}): string {
  const quoteRows = p.quotations.length
    ? p.quotations
        .map(
          (q) =>
            `<tr><td>${esc(q.quoteNo)}</td><td>${esc(q.status)}</td><td>${esc(q.quoteDate ?? "—")}</td><td>${esc(inr(q.amount))}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="4">No quotations yet</td></tr>`;
  const ticketRows = p.serviceTickets.length
    ? p.serviceTickets
        .map((t) => `<tr><td>${esc(t.ticketNo)}</td><td>${esc(t.subject)}</td><td>${esc(t.status)}</td></tr>`)
        .join("")
    : `<tr><td colspan="3">No open service tickets</td></tr>`;
  const contractRows = p.contracts.length
    ? p.contracts
        .map(
          (c) =>
            `<tr><td>${esc(c.title)}</td><td>${esc(c.kind)}</td><td>${esc(c.endsOn ?? "—")}</td><td>${esc(c.renewal)}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="4">No active contracts</td></tr>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>${esc(p.sellerName)} · status for ${esc(p.customerName)}</title>
  <style>
    :root { color-scheme: light; --ink:#0f172a; --muted:#64748b; --line:#e2e8f0; --bg:#f8fafc; --card:#fff; --accent:#0f766e; }
    * { box-sizing: border-box; }
    body { margin:0; font:15px/1.5 system-ui,Segoe UI,sans-serif; color:var(--ink); background:linear-gradient(180deg,#ecfeff,var(--bg) 40%); }
    main { max-width:720px; margin:0 auto; padding:28px 18px 48px; }
    header { margin-bottom:22px; }
    .eyebrow { color:var(--accent); font-size:12px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; }
    h1 { font-size:1.55rem; margin:6px 0 4px; }
    .muted { color:var(--muted); }
    section { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px 18px; margin:14px 0; }
    h2 { font-size:1rem; margin:0 0 10px; }
    table { width:100%; border-collapse:collapse; font-size:13.5px; }
    th,td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--line); vertical-align:top; }
    th { color:var(--muted); font-weight:600; font-size:12px; }
    footer { margin-top:18px; font-size:12.5px; color:var(--muted); }
  </style>
</head>
<body>
  <main>
    <header>
      <div class="eyebrow">Customer status</div>
      <h1>${esc(p.customerName)}</h1>
      <div class="muted">From ${esc(p.sellerName)}${p.sellerPhone ? ` · ${esc(p.sellerPhone)}` : ""} · as of ${esc(p.asOf)}</div>
    </header>
    <section>
      <h2>Quotations</h2>
      <table><thead><tr><th>Quote</th><th>Status</th><th>Date</th><th>Amount</th></tr></thead><tbody>${quoteRows}</tbody></table>
    </section>
    <section>
      <h2>Service</h2>
      <table><thead><tr><th>Ticket</th><th>Subject</th><th>Status</th></tr></thead><tbody>${ticketRows}</tbody></table>
    </section>
    <section>
      <h2>Contracts / AMC</h2>
      <table><thead><tr><th>Title</th><th>Kind</th><th>Ends</th><th>Renewal</th></tr></thead><tbody>${contractRows}</tbody></table>
    </section>
    <footer>This secure link is view-only. Contact ${esc(p.sellerName)} for changes.</footer>
  </main>
</body>
</html>`;
}

export default createPublicCrmPortalRouter();
