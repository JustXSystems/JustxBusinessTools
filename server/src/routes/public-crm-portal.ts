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

    res.json({
      portal: {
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
      },
    });
  });

  return router;
}

export default createPublicCrmPortalRouter();
