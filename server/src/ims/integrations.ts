import type { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { loadReturnNotes } from "./books.js";
import { draftInvoiceNo, insertImsInvoice, upsertParty } from "./connect.js";
import { actorName, actorOf, isoDate, parse, qint, qstr, recordEvent, requireAnyPerm, requirePerm, type ImsDeps } from "./context.js";
import { exec, isoOf, json, money, one, rows, tsOf, tx, type Queryable } from "./db.js";
import { ImsError, badRequest, conflict, notFound, type ImsActor } from "./host.js";
import { nextDocNo } from "./stock.js";
import {
  TALLY_LEDGERS,
  addDaysISO,
  canonicalContentHash,
  computeTotals,
  dueDateFor,
  imsLinesFromCanonical,
  intraStateFor,
  isISODate,
  isIntraState,
  isTallyHost,
  isTallySyncDue,
  matchCanonicalLineItems,
  parseTallyCompanies,
  parseTallyLedgersXml,
  parseTallyResponse,
  parseTallySalesCsv,
  parseTallySalesXml,
  parseTallyStockItemsXml,
  periodRange,
  planTallyImport,
  posExclusiveRate,
  round2,
  round3,
  tallyCashVoucherXml,
  tallyEnvelope,
  tallyExportMastersEnvelope,
  tallyExportVouchersEnvelope,
  tallyLedgerXml,
  tallyPingEnvelope,
  tallyStockGroupXml,
  tallyStockItemXml,
  tallyUnitXml,
  tallyVoucherXml,
  todayISO,
  type CanonicalGstInvoice,
  type CanonicalImportRow,
  type CanonicalTallyParty,
  type CanonicalTallyStockItem,
  type ImsLineInput,
  type TallyCashVoucher,
  type TallyImportResult,
  type TallyVoucher,
  docSeriesCode,
} from "./logic.js";
import { isGstin, pingGsp, validateGspConfig, type GspConfig as GspRuntimeConfig } from "./einvoice/gsp.js";
import { getSettings, type ImsSettings } from "./settings.js";
import { postMovement } from "./stock.js";

export type IntegrationProvider = "tally" | "pos" | "gsp";
type SyncStatus = "success" | "failed" | "partial";

const TALLY_FREQUENCIES = ["realtime", "15m", "hourly", "daily", "manual"] as const;
const POS_PROVIDERS = ["Vyapar", "Zoho Invoice", "Petpooja", "Marg ERP", "Gofrugal", "Custom API"] as const;
const POS_PAY_MODES = ["cash", "upi", "card", "bank", "cheque", "credit"] as const;

const TallyConfig = z.object({
  host: z.string().trim().min(1, "Enter the Tally host").max(253).refine(isTallyHost, "Use a hostname or IP address only (no http:// or path)"),
  port: z.coerce.number().int().min(1).max(65535),
  company: z.string().trim().min(1, "Enter the Tally company name").max(200),
  product: z.enum(["prime", "erp9"]).default("prime"),
  syncMode: z.enum(["export", "two_way", "import"]).default("export"),
});

const TallySync = z.object({
  ledgers: z.boolean().default(true),
  stockItems: z.boolean().default(true),
  salesVouchers: z.boolean().default(true),
  purchaseVouchers: z.boolean().default(true),
  receipts: z.boolean().default(false),
  notes: z.boolean().default(false),
  frequency: z.enum(TALLY_FREQUENCIES).default("manual"),
});
type TallySyncT = z.infer<typeof TallySync>;

const PosConfig = z.object({
  provider: z.string().trim().min(1).max(40),
  storeId: z.string().trim().max(80).nullable().optional(),
  /** Write-only. Omit or send blank to keep the stored key. */
  apiKey: z.string().trim().max(200).nullable().optional(),
  syncFrequency: z.enum(["realtime", "15m", "hourly", "daily"]).default("realtime"),
  ratesIncludeTax: z.boolean().default(true),
  customerName: z.string().trim().max(120).default("Walk-in customer"),
});
type PosConfigT = Omit<z.infer<typeof PosConfig>, "apiKey"> & { apiKey?: string | null };

const blankToNull = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

const GspConfigInput = z.object({
  mode: z.enum(["sandbox", "live"]).default("sandbox"),
  baseUrl: z
    .string()
    .max(300)
    .nullable()
    .optional()
    .transform(blankToNull)
    .refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "Use a full URL starting with https://"),
  /** Write-only. Omit or send blank to keep the stored key. */
  apiKey: z.string().max(400).nullable().optional().transform(blankToNull),
  gstin: z
    .string()
    .max(15)
    .nullable()
    .optional()
    .transform((v) => blankToNull(v)?.toUpperCase() ?? null)
    .refine((v) => !v || isGstin(v), "Enter a valid 15-character GSTIN"),
  autoPushOnIssue: z.boolean().default(false),
});

type IntegrationRow = { provider: IntegrationProvider; enabled: number; config: unknown; sync: unknown; last_sync_at: string | null; last_status: string | null; updated_at: string | null };

async function loadIntegration(db: Queryable, tenantId: number, provider: IntegrationProvider): Promise<IntegrationRow | null> {
  return one<IntegrationRow>(db, `SELECT provider, enabled, config, sync, last_sync_at, last_status, updated_at FROM ims_integrations WHERE tenant_id = :tenantId AND provider = :provider`, {
    tenantId,
    provider,
  });
}

const DEFAULT_TALLY_SYNC: TallySyncT = TallySync.parse({});

function tallyView(row: IntegrationRow | null) {
  const cfg = TallyConfig.partial().safeParse(json<Record<string, unknown>>(row?.config, {}));
  const sync = TallySync.safeParse(json<Record<string, unknown>>(row?.sync, {}));
  const syncData = sync.success ? sync.data : DEFAULT_TALLY_SYNC;
  const config = cfg.success && cfg.data.host && cfg.data.company ? { host: cfg.data.host, port: cfg.data.port ?? 9000, company: cfg.data.company, product: cfg.data.product ?? "prime", syncMode: cfg.data.syncMode ?? "export" } : null;
  const lastSyncAt = tsOf(row?.last_sync_at);
  const lastStatus = row?.last_status ?? null;
  const due = isTallySyncDue(syncData.frequency, lastSyncAt, Date.now(), lastStatus);
  return {
    enabled: Boolean(row?.enabled) && config !== null,
    config,
    sync: syncData,
    lastSyncAt,
    lastStatus,
    syncDue: due.due,
    syncDueMessage: due.message,
  };
}

function posConfigOf(row: IntegrationRow | null): PosConfigT | null {
  const raw = json<Record<string, unknown>>(row?.config, {});
  const parsed = PosConfig.safeParse(raw);
  return parsed.success ? { ...parsed.data, apiKey: typeof raw.apiKey === "string" ? raw.apiKey : null } : null;
}

/** Never returns the stored API key — only whether one is set and its last four characters. */
function posView(row: IntegrationRow | null) {
  const cfg = posConfigOf(row);
  return {
    enabled: Boolean(row?.enabled) && cfg !== null,
    config: cfg
      ? {
          provider: cfg.provider,
          storeId: cfg.storeId ?? null,
          syncFrequency: cfg.syncFrequency,
          ratesIncludeTax: cfg.ratesIncludeTax,
          customerName: cfg.customerName,
          hasApiKey: Boolean(cfg.apiKey),
          apiKeyHint: cfg.apiKey ? `•••• ${cfg.apiKey.slice(-4)}` : null,
        }
      : null,
    lastSyncAt: tsOf(row?.last_sync_at),
    lastStatus: row?.last_status ?? null,
  };
}

function gspConfigOf(row: IntegrationRow | null): GspRuntimeConfig | null {
  const raw = json<Record<string, unknown>>(row?.config, {});
  const parsed = GspConfigInput.safeParse(raw);
  return parsed.success ? { ...parsed.data, apiKey: typeof raw.apiKey === "string" && raw.apiKey ? raw.apiKey : null } : null;
}

/** Never returns the stored API key — only whether one is set and its last four characters. */
function gspView(row: IntegrationRow | null) {
  const cfg = gspConfigOf(row);
  return {
    enabled: Boolean(row?.enabled) && cfg !== null,
    config: cfg
      ? {
          mode: cfg.mode,
          baseUrl: cfg.baseUrl ?? null,
          gstin: cfg.gstin ?? null,
          autoPushOnIssue: Boolean(cfg.autoPushOnIssue),
          hasApiKey: Boolean(cfg.apiKey),
          apiKeyHint: cfg.apiKey ? `•••• ${cfg.apiKey.slice(-4)}` : null,
        }
      : null,
    lastSyncAt: tsOf(row?.last_sync_at),
    lastStatus: row?.last_status ?? null,
  };
}

/** GSP settings for e-Invoice pushes (includes the API key — server-side use only). */
export async function loadGsp(db: Queryable, tenantId: number): Promise<{ enabled: boolean; config: GspRuntimeConfig | null }> {
  const row = await loadIntegration(db, tenantId, "gsp");
  const config = gspConfigOf(row);
  return { enabled: Boolean(row?.enabled) && config !== null, config };
}

export const noteGspOutcome = (db: Queryable, tenantId: number, status: SyncStatus) => touchIntegration(db, tenantId, "gsp", status).catch(() => undefined);

async function saveIntegration(db: Queryable, actor: ImsActor, provider: IntegrationProvider, patch: { enabled?: boolean; config?: unknown; sync?: unknown }): Promise<void> {
  await exec(
    db,
    `INSERT INTO ims_integrations (tenant_id, provider, enabled, config, sync, updated_by)
     VALUES (:tenantId, :provider, :enabled, :config, :sync, :userId)
     ON DUPLICATE KEY UPDATE
       enabled = COALESCE(:enabledSet, enabled),
       config = COALESCE(:configSet, config),
       sync = COALESCE(:syncSet, sync),
       updated_by = :userId`,
    {
      tenantId: actor.tenantId,
      provider,
      enabled: patch.enabled ? 1 : 0,
      config: patch.config === undefined ? null : JSON.stringify(patch.config),
      sync: patch.sync === undefined ? null : JSON.stringify(patch.sync),
      enabledSet: patch.enabled === undefined ? null : patch.enabled ? 1 : 0,
      configSet: patch.config === undefined ? null : JSON.stringify(patch.config),
      syncSet: patch.sync === undefined ? null : JSON.stringify(patch.sync),
      userId: actor.userId,
    },
  );
}

/** Record sync outcome. Only a full success advances `last_sync_at` (so failed runs stay "due"). */
async function touchIntegration(db: Queryable, tenantId: number, provider: IntegrationProvider, status: SyncStatus): Promise<void> {
  if (status === "success") {
    await exec(
      db,
      `INSERT INTO ims_integrations (tenant_id, provider, enabled, last_sync_at, last_status) VALUES (:tenantId, :provider, 0, CURRENT_TIMESTAMP, :status)
       ON DUPLICATE KEY UPDATE last_sync_at = CURRENT_TIMESTAMP, last_status = :status`,
      { tenantId, provider, status },
    );
    return;
  }
  await exec(
    db,
    `INSERT INTO ims_integrations (tenant_id, provider, enabled, last_status) VALUES (:tenantId, :provider, 0, :status)
     ON DUPLICATE KEY UPDATE last_status = :status`,
    { tenantId, provider, status },
  );
}

export async function logSync(
  db: Queryable,
  actor: ImsActor,
  entry: { provider: IntegrationProvider; direction: "export" | "import"; entity: string; status: SyncStatus; records: number; message?: string | null },
): Promise<void> {
  try {
    await exec(
      db,
      `INSERT INTO ims_sync_log (tenant_id, provider, direction, entity, status, records, message, actor_name)
       VALUES (:tenantId, :provider, :direction, :entity, :status, :records, :message, :actorName)`,
      {
        tenantId: actor.tenantId,
        provider: entry.provider,
        direction: entry.direction,
        entity: entry.entity.slice(0, 24),
        status: entry.status,
        records: Math.max(0, Math.round(entry.records)),
        message: entry.message ? entry.message.slice(0, 500) : null,
        actorName: actorName(actor),
      },
    );
  } catch (err) {
    console.warn("[ims] sync log failed", err instanceof Error ? err.message : err);
  }
}

type SyncLogRow = { id: number; provider: string; direction: string; entity: string; status: string; records: number; message: string | null; actor_name: string | null; created_at: string };

export async function syncLog(db: Queryable, tenantId: number, provider: string | null, limit: number) {
  const list = await rows<SyncLogRow>(
    db,
    `SELECT id, provider, direction, entity, status, records, message, actor_name, created_at FROM ims_sync_log
     WHERE tenant_id = :tenantId ${provider ? "AND provider = :provider" : ""} ORDER BY id DESC LIMIT :limit`,
    { tenantId, provider, limit },
  );
  return list.map((r) => ({ id: Number(r.id), provider: r.provider, direction: r.direction, entity: r.entity, status: r.status, records: Number(r.records), message: r.message, actorName: r.actor_name, createdAt: tsOf(r.created_at) }));
}

/* ---------- Tally XML builders (data → logic.ts XML) ---------- */

async function buildMasters(db: Queryable, tenantId: number, settings: ImsSettings, include: { ledgers: boolean; stockItems: boolean }): Promise<{ messages: string[]; counts: Record<string, number> }> {
  const messages: string[] = [];
  const counts = { ledgers: 0, units: 0, groups: 0, stockItems: 0 };
  if (include.ledgers) {
    const fixed = [
      { name: TALLY_LEDGERS.sales, parent: "Sales Accounts" },
      { name: TALLY_LEDGERS.purchase, parent: "Purchase Accounts" },
      { name: TALLY_LEDGERS.outputCgst, parent: "Duties & Taxes", taxType: "CGST" as const },
      { name: TALLY_LEDGERS.outputSgst, parent: "Duties & Taxes", taxType: "SGST" as const },
      { name: TALLY_LEDGERS.outputIgst, parent: "Duties & Taxes", taxType: "IGST" as const },
      { name: TALLY_LEDGERS.inputCgst, parent: "Duties & Taxes", taxType: "CGST" as const },
      { name: TALLY_LEDGERS.inputSgst, parent: "Duties & Taxes", taxType: "SGST" as const },
      { name: TALLY_LEDGERS.inputIgst, parent: "Duties & Taxes", taxType: "IGST" as const },
      { name: TALLY_LEDGERS.roundOff, parent: "Indirect Expenses" },
      { name: TALLY_LEDGERS.bank, parent: "Bank Accounts" },
    ];
    for (const l of fixed) messages.push(tallyLedgerXml(l));
    const parties = await rows<{ name: string; kind: string; gstin: string | null; state: string | null; address: string | null; city: string | null; mobile: string | null; email: string | null; opening_balance: string }>(
      db,
      `SELECT name, kind, gstin, state, address, city, mobile, email, opening_balance FROM ims_parties WHERE tenant_id = :tenantId AND active = 1 ORDER BY name LIMIT 20000`,
      { tenantId },
    );
    const seen = new Set<string>(fixed.map((f) => f.name.toLowerCase()));
    for (const p of parties) {
      const key = p.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      messages.push(
        tallyLedgerXml({
          name: p.name.trim(),
          parent: p.kind === "supplier" ? TALLY_LEDGERS.creditors : TALLY_LEDGERS.debtors,
          gstin: p.gstin,
          state: p.state,
          address: [p.address, p.city].filter(Boolean).join(", ") || null,
          mobile: p.mobile,
          email: p.email,
          openingBalance: money(p.opening_balance),
        }),
      );
    }
    // Walk-in and one-off names on documents still need a ledger for their vouchers to import.
    const loose = await rows<{ name: string; side: string }>(
      db,
      `SELECT DISTINCT customer_name AS name, 'customer' AS side FROM ims_invoices WHERE tenant_id = :tenantId AND status = 'issued' AND customer_id IS NULL
       UNION SELECT DISTINCT supplier_name AS name, 'supplier' AS side FROM ims_bills WHERE tenant_id = :tenantId AND status <> 'cancelled' AND supplier_id IS NULL
       LIMIT 5000`,
      { tenantId },
    );
    for (const l of loose) {
      const key = l.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      messages.push(tallyLedgerXml({ name: l.name.trim(), parent: l.side === "supplier" ? TALLY_LEDGERS.creditors : TALLY_LEDGERS.debtors }));
    }
    counts.ledgers = seen.size;
  }
  if (include.stockItems) {
    const items = await rows<{ name: string; sku: string | null; unit: string; hsn: string | null; gst_rate: string; category: string | null }>(
      db,
      `SELECT name, sku, unit, hsn, gst_rate, category FROM ims_items WHERE tenant_id = :tenantId AND active = 1 ORDER BY name LIMIT 20000`,
      { tenantId },
    );
    const units = [...new Set(items.map((i) => i.unit || "pcs"))];
    const groups = [...new Set(items.map((i) => i.category?.trim()).filter((c): c is string => Boolean(c)))];
    for (const u of units) messages.push(tallyUnitXml(u));
    for (const g of groups) messages.push(tallyStockGroupXml(g));
    for (const i of items) messages.push(tallyStockItemXml({ name: i.name, sku: i.sku, unit: i.unit || "pcs", hsn: i.hsn, gstRate: money(i.gst_rate) || settings.defaultGstRate, category: i.category }));
    counts.units = units.length;
    counts.groups = groups.length;
    counts.stockItems = items.length;
  }
  return { messages, counts };
}

type VoucherSource = { from: string; to: string; since?: string | null; invoiceId?: string | null };

async function buildSalesVouchers(db: Queryable, tenantId: number, range: VoucherSource): Promise<TallyVoucher[]> {
  const list = await rows<{
    id: string;
    invoice_no: string;
    invoice_date: string;
    customer_name: string;
    customer_gstin: string | null;
    place_of_supply: string | null;
    intra_state: number;
    lines: unknown;
    cgst: string;
    sgst: string;
    igst: string;
    round_off: string;
    notes: string | null;
    source_tool: string | null;
    source_ref: string | null;
  }>(
    db,
    `SELECT id, invoice_no, invoice_date, customer_name, customer_gstin, place_of_supply, intra_state, \`lines\`, cgst, sgst, igst, round_off, notes, source_tool, source_ref
     FROM ims_invoices
     WHERE tenant_id = :tenantId AND status = 'issued'
       ${range.invoiceId ? "AND id = :invoiceId" : "AND invoice_date BETWEEN :from AND :to"}
       ${range.since ? "AND updated_at >= :since" : ""}
       AND (source_tool IS NULL OR source_tool <> 'tally')
     ORDER BY invoice_date, invoice_no LIMIT 5000`,
    { tenantId, from: range.from, to: range.to, since: range.since ?? null, invoiceId: range.invoiceId ?? null },
  );
  const names = await itemNames(db, tenantId);
  return list.map((inv) => voucherFrom("Sales", inv.invoice_no, isoOf(inv.invoice_date), inv.customer_name, inv.customer_gstin, inv.place_of_supply, Boolean(inv.intra_state), inv.lines, names, {
    cgst: money(inv.cgst),
    sgst: money(inv.sgst),
    igst: money(inv.igst),
    roundOff: money(inv.round_off),
    reference: inv.source_tool === "pos" ? inv.source_ref : null,
    narration: inv.notes,
  }));
}

async function itemNames(db: Queryable, tenantId: number): Promise<Map<string, { name: string; unit: string }>> {
  const list = await rows<{ id: string; name: string; unit: string }>(db, `SELECT id, name, unit FROM ims_items WHERE tenant_id = :tenantId LIMIT 20000`, { tenantId });
  return new Map(list.map((i) => [i.id, { name: i.name, unit: i.unit }]));
}

/** Lines are re-derived with computeTotals so the voucher always balances against the stored tax heads. */
function voucherFrom(
  kind: TallyVoucher["kind"],
  number: string,
  date: string,
  party: string,
  gstin: string | null,
  placeOfSupply: string | null,
  intraState: boolean,
  rawLines: unknown,
  names: Map<string, { name: string; unit: string }>,
  extra: { cgst: number; sgst: number; igst: number; roundOff: number; reference?: string | null; narration?: string | null; taxable?: number },
): TallyVoucher {
  const lines = json<ImsLineInput[]>(rawLines, []).filter((l) => l && typeof l === "object");
  const totals = computeTotals(lines, intraState);
  const vLines = totals.lines.map((l) => {
    const item = l.itemId ? names.get(l.itemId) : undefined;
    return { name: item?.name ?? l.name, unit: item?.unit ?? l.unit ?? "pcs", qty: l.qty, amount: l.taxable, stock: Boolean(item), hsn: l.hsn ?? null, gstRate: l.gstRate };
  });
  const taxable = lines.length ? totals.taxable : round2(extra.taxable ?? 0);
  const total = round2(taxable + extra.cgst + extra.sgst + extra.igst + extra.roundOff);
  return { kind, number, date, partyName: party, partyGstin: gstin, placeOfSupply, reference: extra.reference ?? null, narration: extra.narration ?? null, lines: vLines, taxable, cgst: extra.cgst, sgst: extra.sgst, igst: extra.igst, roundOff: extra.roundOff, total };
}

async function buildPurchaseVouchers(db: Queryable, tenantId: number, settings: ImsSettings, range: VoucherSource): Promise<TallyVoucher[]> {
  const list = await rows<{
    bill_no: string;
    supplier_bill_no: string | null;
    bill_date: string;
    supplier_name: string;
    gstin: string | null;
    state: string | null;
    lines: unknown;
    subtotal: string;
    tax_total: string;
    grand_total: string;
    notes: string | null;
  }>(
    db,
    `SELECT b.bill_no, b.supplier_bill_no, b.bill_date, b.supplier_name, p.gstin, p.state, b.lines, b.subtotal, b.tax_total, b.grand_total, b.notes
     FROM ims_bills b LEFT JOIN ims_parties p ON p.tenant_id = b.tenant_id AND p.id = b.supplier_id
     WHERE b.tenant_id = :tenantId AND b.status <> 'cancelled' AND b.bill_date BETWEEN :from AND :to ${range.since ? "AND b.updated_at >= :since" : ""}
       AND NOT EXISTS (
         SELECT 1 FROM ims_links l
         WHERE l.tenant_id = b.tenant_id AND l.source_tool = 'tally' AND l.target_type = 'bill' AND l.target_id = b.id
       )
       AND (b.notes IS NULL OR b.notes NOT LIKE '%Imported from Tally%')
     ORDER BY b.bill_date, b.bill_no LIMIT 5000`,
    { tenantId, from: range.from, to: range.to, since: range.since ?? null },
  );
  const names = await itemNames(db, tenantId);
  return list.map((b) => {
    const intra = isIntraState(settings.state, b.state);
    const lines = json<ImsLineInput[]>(b.lines, []);
    const tax = lines.length ? computeTotals(lines, intra).taxTotal : money(b.tax_total);
    const cgst = intra ? round2(tax / 2) : 0;
    const sgst = intra ? round2(tax - cgst) : 0;
    const igst = intra ? 0 : round2(tax);
    const taxable = lines.length ? computeTotals(lines, intra).taxable : money(b.subtotal);
    const roundOff = round2(money(b.grand_total) - taxable - tax);
    return voucherFrom("Purchase", b.supplier_bill_no || b.bill_no, isoOf(b.bill_date), b.supplier_name, b.gstin, b.state, intra, b.lines, names, {
      cgst,
      sgst,
      igst,
      roundOff: Math.abs(roundOff) < 1 ? roundOff : 0,
      reference: b.bill_no,
      narration: b.notes,
      taxable: money(b.subtotal),
    });
  });
}

/** Returns settled as a credit note: customer → Credit Note, supplier → Debit Note, GST backed out at each item's rate. */
async function buildNoteVouchers(db: Queryable, tenantId: number, settings: ImsSettings, range: VoucherSource): Promise<TallyVoucher[]> {
  const notes = await loadReturnNotes(db, tenantId, settings, range);
  return notes.map((n) => ({
    kind: n.kind,
    number: n.no,
    date: n.date,
    partyName: n.party,
    partyGstin: n.partyGstin,
    placeOfSupply: n.partyState,
    reference: n.against,
    narration: n.narration,
    lines: n.lines.map((l) => ({ name: l.name, unit: l.unit, qty: l.qty, amount: l.amount, stock: l.stock })),
    taxable: n.taxable,
    cgst: n.cgst,
    sgst: n.sgst,
    igst: n.igst,
    roundOff: 0,
    total: n.total,
  }));
}

/** Money in becomes a Receipt, money out a Payment; cash goes to Tally's Cash ledger, everything else to the bank ledger. */
async function buildCashVouchers(db: Queryable, tenantId: number, range: VoucherSource): Promise<TallyCashVoucher[]> {
  const list = await rows<{
    id: string;
    direction: string;
    party_name: string;
    doc_no: string | null;
    amount: string;
    method: string;
    reference: string | null;
    paid_on: string;
    notes: string | null;
  }>(
    db,
    `SELECT id, direction, party_name, doc_no, amount, method, reference, paid_on, notes
     FROM ims_payments WHERE tenant_id = :tenantId AND paid_on BETWEEN :from AND :to ${range.since ? "AND created_at >= :since" : ""}
     ORDER BY paid_on, created_at LIMIT 5000`,
    { tenantId, from: range.from, to: range.to, since: range.since ?? null },
  );
  return list
    .filter((p) => money(p.amount) > 0)
    .map<TallyCashVoucher>((p) => {
      const receipt = p.direction === "in";
      const narration = [p.doc_no ? `${receipt ? "Received against" : "Paid against"} ${p.doc_no}` : "On account", p.method ? `via ${p.method}` : "", p.notes ?? ""].filter(Boolean).join(" · ");
      return {
        kind: receipt ? "Receipt" : "Payment",
        number: `${receipt ? "R" : "P"}-${p.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`,
        date: isoOf(p.paid_on),
        partyName: p.party_name,
        amount: money(p.amount),
        method: p.method,
        reference: p.reference,
        narration,
      };
    });
}

/* ---------- Talking to Tally ---------- */

const hostForUrl = (host: string) => (host.includes(":") && !host.startsWith("[") ? `[${host}]` : host);

function networkReason(err: unknown, cfg: { host: string; port: number }, timeoutMs: number): string {
  const e = err as { name?: string; code?: string; cause?: { code?: string; message?: string } };
  const code = e.cause?.code ?? e.code;
  if (e.name === "TimeoutError" || e.name === "AbortError") return `No answer from ${cfg.host}:${cfg.port} within ${Math.round(timeoutMs / 1000)} s`;
  if (code === "ECONNREFUSED") return `Connection refused at ${cfg.host}:${cfg.port} — is Tally open with the XML / ODBC server enabled on that port?`;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return `Host "${cfg.host}" could not be found`;
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return `${cfg.host} isn't reachable from the IMS server`;
  if (code === "ECONNRESET") return "Tally closed the connection";
  return e.cause?.message ?? (err instanceof Error ? err.message : "Network error");
}

async function postToTally(cfg: { host: string; port: number }, body: string, timeoutMs: number): Promise<{ ok: true; status: number; text: string; ms: number } | { ok: false; reason: string; ms: number }> {
  const started = Date.now();
  try {
    const res = await fetch(`http://${hostForUrl(cfg.host)}:${cfg.port}`, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });
    const text = (await res.text()).slice(0, 200_000);
    const ms = Date.now() - started;
    if (res.status >= 400) return { ok: false, reason: `Tally HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ""}`, ms };
    if (text && !/<RESPONSE\b|<CREATED\b|<ERRORS\b|<LINEERROR\b|<ENVELOPE\b|<TALLYMESSAGE\b|TALLY/i.test(text)) {
      return { ok: false, reason: `${cfg.host}:${cfg.port} answered but the body doesn't look like Tally XML`, ms };
    }
    return { ok: true, status: res.status, text, ms };
  } catch (err) {
    return { ok: false, reason: networkReason(err, cfg, timeoutMs), ms: Date.now() - started };
  }
}

function summarizeImport(r: TallyImportResult): { status: SyncStatus; message: string } {
  const bad = r.errors + r.exceptions;
  const parts = [`${r.created} created`, `${r.altered} altered`];
  if (r.ignored) parts.push(`${r.ignored} ignored`);
  if (bad) parts.push(`${bad} rejected`);
  const msg = `${parts.join(", ")}${r.lineErrors.length ? ` — ${r.lineErrors.slice(0, 2).join("; ")}` : ""}`;
  return { status: bad ? (r.created + r.altered ? "partial" : "failed") : "success", message: msg };
}

/* ---------- Tally → IMS import ---------- */

const TallyImportPreviewInput = z
  .object({
    xml: z.string().max(8_000_000).optional(),
    csv: z.string().max(4_000_000).optional(),
  })
  .refine((v) => Boolean(v.xml?.trim() || v.csv?.trim()), { message: "Paste Tally Sales XML or a CSV sales register" });

const TallyImportCommitInput = TallyImportPreviewInput.extend({
  /** When set, only these `invoiceNo|date` keys are created. */
  keys: z.array(z.string().trim().min(1).max(80)).max(2000).optional(),
  asDraft: z.boolean().optional().default(false),
});

function parseTallyImportPayload(body: { xml?: string; csv?: string }): CanonicalGstInvoice[] {
  return body.xml?.trim() ? parseTallySalesXml(body.xml) : body.csv?.trim() ? parseTallySalesCsv(body.csv) : [];
}

/** Stable UI/select key — kind-prefixed so Sales / Purchase / CN / DN never collide on the same number. */
export function importRowKey(inv: CanonicalGstInvoice): string {
  const prefix = inv.kind === "Purchase" ? "PU:" : inv.kind === "Credit Note" ? "CN:" : inv.kind === "Debit Note" ? "DN:" : "";
  return `${prefix}${inv.invoiceNo}|${inv.invoiceDate}`;
}

function mapImportRow(r: CanonicalImportRow) {
  return {
    key: importRowKey(r.invoice),
    kind: r.invoice.kind,
    action: r.action,
    invoiceNo: r.invoice.invoiceNo,
    invoiceDate: r.invoice.invoiceDate,
    customerName: r.invoice.customerName,
    customerGstin: r.invoice.customerGstin,
    taxable: r.invoice.taxable,
    tax: round2(r.invoice.cgst + r.invoice.sgst + r.invoice.igst),
    grandTotal: r.invoice.grandTotal,
    lineCount: r.invoice.lines.length,
    existingId: r.existingId,
    existingNo: r.existingNo,
    existingTotal: r.existingTotal,
    note: r.note,
  };
}

async function loadTallyImportExisting(db: Queryable, tenantId: number, invoices: ReadonlyArray<CanonicalGstInvoice>) {
  if (!invoices.length) return [];
  const refs = [
    ...new Set(
      invoices
        .flatMap((i) => [i.externalKey, i.invoiceNo])
        .map((v) => String(v ?? "").trim().slice(0, 64))
        .filter(Boolean),
    ),
  ];
  const nos = [...new Set(invoices.map((i) => i.invoiceNo.trim()).filter(Boolean))];
  const list = await rows<{
    id: string;
    invoice_no: string;
    invoice_date: string;
    source_tool: string | null;
    source_ref: string | null;
    grand_total: string;
    taxable?: string;
    subtotal: string;
    discount_total: string;
    cgst: string;
    sgst: string;
    igst: string;
    round_off: string;
    lines: unknown;
  }>(
    db,
    `SELECT id, invoice_no, invoice_date, source_tool, source_ref, grand_total, subtotal, discount_total, cgst, sgst, igst, round_off, \`lines\`
     FROM ims_invoices
     WHERE tenant_id = :tenantId AND status <> 'cancelled'
       AND (
         (source_tool = 'tally' AND source_ref IN (:refs))
         OR invoice_no IN (:nos)
       )
     LIMIT 5000`,
    { tenantId, refs: refs.length ? refs : [""], nos: nos.length ? nos : [""] },
  );
  return list.map((r) => {
    const lines = json<ImsLineInput[]>(r.lines, []);
    const taxable = round2(money(r.subtotal) - money(r.discount_total));
    const canon = {
      invoiceNo: r.invoice_no,
      invoiceDate: isoOf(r.invoice_date),
      taxable,
      cgst: money(r.cgst),
      sgst: money(r.sgst),
      igst: money(r.igst),
      roundOff: money(r.round_off),
      grandTotal: money(r.grand_total),
      lines: lines.map((l) => ({
        name: l.name,
        hsn: l.hsn ?? null,
        unit: l.unit ?? null,
        qty: l.qty,
        rate: l.rate,
        discountPct: l.discountPct ?? 0,
        gstRate: l.gstRate,
        taxable: round2((l.qty || 0) * (l.rate || 0) * (1 - (l.discountPct ?? 0) / 100)),
        stock: Boolean(l.itemId),
      })),
    };
    return {
      id: r.id,
      invoiceNo: r.invoice_no,
      sourceTool: r.source_tool,
      sourceRef: r.source_ref,
      grandTotal: money(r.grand_total),
      taxable,
      cgst: money(r.cgst),
      sgst: money(r.sgst),
      igst: money(r.igst),
      contentHash: canonicalContentHash(canon),
    };
  });
}

async function commitTallyInvoices(
  deps: ImsDeps,
  actor: ImsActor,
  settings: ImsSettings,
  invoices: CanonicalGstInvoice[],
  opts: { keys?: string[]; asDraft?: boolean } = {},
): Promise<{ created: Array<{ id: string; invoiceNo: string; status: string }>; planned: CanonicalImportRow[] }> {
  const salesOnly = invoices.filter((i) => i.kind === "Sales");
  const existing = await loadTallyImportExisting(deps.db, actor.tenantId, salesOnly);
  const planned = planTallyImport(salesOnly, existing);
  const keyFilter = opts.keys;
  const selected = new Set((keyFilter ?? []).map((k) => k.trim()).filter(Boolean));
  // undefined keys = sync-now (all creates); [] = masters-only file import (no vouchers); else selected keys only.
  const toCreate = planned.filter((r) => r.action === "create" && (keyFilter === undefined || selected.has(importRowKey(r.invoice))));
  const created: Array<{ id: string; invoiceNo: string; status: string }> = [];
  if (!toCreate.length) return { created, planned };

  const catalog = await rows<{ id: string; name: string; hsn: string | null; sku: string | null }>(
    deps.db,
    `SELECT id, name, hsn, sku FROM ims_items WHERE tenant_id = :tenantId AND active = 1 LIMIT 20000`,
    { tenantId: actor.tenantId },
  );

  await tx(deps.db, async (conn) => {
    for (const row of toCreate) {
      const inv = row.invoice;
      const party = await upsertParty(conn, actor, {
        kind: "customer",
        name: inv.customerName,
        gstin: inv.customerGstin,
        address: inv.customerAddress,
        state: inv.placeOfSupply,
      });
      const placeOfSupply = inv.placeOfSupply || settings.state || null;
      const intra = inv.igst > 0 ? false : intraStateFor(settings, placeOfSupply);
      const itemIds = matchCanonicalLineItems(inv, catalog);
      const lineInputs = imsLinesFromCanonical(inv, itemIds);
      const totals = computeTotals(lineInputs, intra, false);
      if (Math.abs(totals.taxable - inv.taxable) <= 1 && Math.abs(totals.grandTotal - inv.grandTotal) > 1) {
        const tax = round2(inv.cgst + inv.sgst + inv.igst);
        totals.cgst = inv.cgst;
        totals.sgst = inv.sgst;
        totals.igst = inv.igst;
        totals.taxTotal = tax;
        totals.roundOff = inv.roundOff;
        totals.grandTotal = inv.grandTotal;
      }
      const id = randomUUID();
      const asDraft = Boolean(opts.asDraft);
      const invoiceNo = asDraft ? draftInvoiceNo(id) : inv.invoiceNo;
      const notes = [inv.notes, asDraft ? `Tally invoice ${inv.invoiceNo}` : null].filter(Boolean).join(" · ") || null;
      const dueDate = dueDateFor(inv.invoiceDate, null, settings.paymentTermsDays);
      try {
        await insertImsInvoice(conn, actor, {
          id,
          status: asDraft ? "draft" : "issued",
          invoiceNo,
          customerId: party.id,
          customerName: party.name,
          customerGstin: inv.customerGstin,
          customerAddress: inv.customerAddress,
          customerMobile: null,
          placeOfSupply,
          intraState: intra,
          invoiceDate: inv.invoiceDate,
          dueDate,
          totals,
          amountPaid: 0,
          payMode: null,
          stockPosted: false,
          sourceTool: "tally",
          // Always the Tally voucher number — drafts keep this on Issue (GUIDs go in ims_links only).
          sourceRef: inv.invoiceNo.slice(0, 64),
          notes,
          terms: settings.terms ?? null,
        });
      } catch (err) {
        if ((err as { code?: string }).code === "ER_DUP_ENTRY") throw conflict(`Invoice number ${invoiceNo} already exists in IMS`);
        throw err;
      }
      if (!asDraft) {
        await exec(conn, `UPDATE ims_invoices SET issued_at = CURRENT_TIMESTAMP WHERE tenant_id = :tenantId AND id = :id`, { tenantId: actor.tenantId, id });
      }
      try {
        await exec(
          conn,
          `INSERT INTO ims_links (tenant_id, source_tool, source_ref, target_type, target_id)
           VALUES (:tenantId, 'tally', :ref, 'invoice', :id)
           ON DUPLICATE KEY UPDATE target_id = VALUES(target_id)`,
          { tenantId: actor.tenantId, ref: (inv.externalKey || inv.invoiceNo).slice(0, 64), id },
        );
      } catch {
        /* links table optional mid-migration */
      }
      created.push({ id, invoiceNo, status: asDraft ? "draft" : "issued" });
    }
  });
  return { created, planned };
}

/** Purchase vouchers → approved supplier bills (no stock movement). */
async function commitTallyPurchases(
  deps: ImsDeps,
  actor: ImsActor,
  settings: ImsSettings,
  purchases: CanonicalGstInvoice[],
  opts: { keys?: string[] } = {},
): Promise<{ created: Array<{ id: string; billNo: string; supplierBillNo: string }>; planned: CanonicalImportRow[] }> {
  const list = purchases.filter((p) => p.kind === "Purchase");
  const nos = list.map((p) => p.invoiceNo.trim()).filter(Boolean);
  const existingRows = nos.length
    ? await rows<{ id: string; bill_no: string; supplier_bill_no: string | null; grand_total: string }>(
        deps.db,
        `SELECT id, bill_no, supplier_bill_no, grand_total FROM ims_bills
         WHERE tenant_id = :tenantId AND status <> 'cancelled'
           AND (supplier_bill_no IN (:nos) OR bill_no IN (:nos))
         LIMIT 5000`,
        { tenantId: actor.tenantId, nos },
      )
    : [];
  const existing = existingRows.map((r) => ({
    id: r.id,
    invoiceNo: (r.supplier_bill_no || r.bill_no).trim(),
    sourceTool: "tally" as string | null,
    sourceRef: (r.supplier_bill_no || r.bill_no).trim(),
    grandTotal: money(r.grand_total),
  }));
  const planned = planTallyImport(list, existing);
  const keyFilter = opts.keys;
  const selected = new Set((keyFilter ?? []).map((k) => k.trim()).filter(Boolean));
  const toCreate = planned.filter((r) => r.action === "create" && (keyFilter === undefined || selected.has(importRowKey(r.invoice))));
  const created: Array<{ id: string; billNo: string; supplierBillNo: string }> = [];
  if (!toCreate.length) return { created, planned };

  const catalog = await rows<{ id: string; name: string; hsn: string | null; sku: string | null }>(
    deps.db,
    `SELECT id, name, hsn, sku FROM ims_items WHERE tenant_id = :tenantId AND active = 1 LIMIT 20000`,
    { tenantId: actor.tenantId },
  );

  await tx(deps.db, async (conn) => {
    for (const row of toCreate) {
      const inv = row.invoice;
      const party = await upsertParty(conn, actor, {
        kind: "supplier",
        name: inv.customerName,
        gstin: inv.customerGstin,
        address: inv.customerAddress,
        state: inv.placeOfSupply,
      });
      const itemIds = matchCanonicalLineItems(inv, catalog);
      const lineInputs = imsLinesFromCanonical(inv, itemIds);
      const intra = inv.igst > 0 ? false : intraStateFor(settings, inv.placeOfSupply || settings.state);
      const totals = computeTotals(lineInputs, intra, false);
      const tax = round2(inv.cgst + inv.sgst + inv.igst);
      if (Math.abs(totals.taxable - inv.taxable) <= 1) {
        totals.cgst = inv.cgst;
        totals.sgst = inv.sgst;
        totals.igst = inv.igst;
        totals.taxTotal = tax;
        totals.roundOff = inv.roundOff;
        totals.grandTotal = inv.grandTotal;
      }
      const id = randomUUID();
      const supplierBillNo = inv.invoiceNo.slice(0, 64);
      const billNo = await nextDocNo(conn, actor.tenantId, "bill", settings.billPrefix, inv.invoiceDate, docSeriesCode(settings));
      const dueDate = dueDateFor(inv.invoiceDate, null, settings.paymentTermsDays);
      const notesText = [inv.notes, inv.reference ? `Ref ${inv.reference}` : null, "Imported from Tally purchase"].filter(Boolean).join(" · ");
      try {
        await exec(
          conn,
          `INSERT INTO ims_bills (id, tenant_id, bill_no, supplier_bill_no, status, supplier_id, supplier_name, bill_date, due_date, \`lines\`, subtotal, tax_total, grand_total,
             notes, decided_by, decided_by_name, decided_at, created_by, created_by_name)
           VALUES (:id, :tenantId, :billNo, :supplierBillNo, 'approved', :supplierId, :supplierName, :billDate, :dueDate, :lines, :subtotal, :taxTotal, :grandTotal,
             :notes, :userId, :userName, CURRENT_TIMESTAMP, :userId, :userName)`,
          {
            id,
            tenantId: actor.tenantId,
            billNo,
            supplierBillNo,
            supplierId: party.id,
            supplierName: party.name,
            billDate: inv.invoiceDate,
            dueDate,
            lines: JSON.stringify(totals.lines),
            subtotal: totals.taxable,
            taxTotal: totals.taxTotal,
            grandTotal: inv.grandTotal > 0 ? inv.grandTotal : totals.grandTotal,
            notes: notesText.slice(0, 2000),
            userId: actor.userId,
            userName: actorName(actor),
          },
        );
      } catch (err) {
        if ((err as { code?: string }).code === "ER_DUP_ENTRY") throw conflict(`Bill ${supplierBillNo} already exists in IMS`);
        throw err;
      }
      try {
        await exec(
          conn,
          `INSERT INTO ims_links (tenant_id, source_tool, source_ref, target_type, target_id)
           VALUES (:tenantId, 'tally', :ref, 'bill', :id)
           ON DUPLICATE KEY UPDATE target_id = VALUES(target_id)`,
          { tenantId: actor.tenantId, ref: (inv.externalKey || inv.invoiceNo).slice(0, 64), id },
        );
      } catch {
        /* optional */
      }
      created.push({ id, billNo, supplierBillNo });
    }
  });
  return { created, planned };
}

/** Credit / debit notes → completed returns (credit_note refund), no stock movement. */
async function commitTallyNotes(
  deps: ImsDeps,
  actor: ImsActor,
  notes: CanonicalGstInvoice[],
  kind: "Credit Note" | "Debit Note",
  opts: { keys?: string[] } = {},
): Promise<{ created: Array<{ id: string; returnNo: string }>; planned: CanonicalImportRow[] }> {
  const list = notes.filter((n) => n.kind === kind);
  const returnKind = kind === "Credit Note" ? "customer" : "supplier";
  const partyKind = kind === "Credit Note" ? "customer" : "supplier";
  const label = kind === "Credit Note" ? "credit note" : "debit note";
  const nos = list.map((n) => n.invoiceNo.trim()).filter(Boolean);
  const existingRows = nos.length
    ? await rows<{ id: string; return_no: string; total: string }>(
        deps.db,
        `SELECT id, return_no, total FROM ims_returns WHERE tenant_id = :tenantId AND status <> 'cancelled' AND return_no IN (:nos) LIMIT 5000`,
        { tenantId: actor.tenantId, nos },
      )
    : [];
  const existing = existingRows.map((r) => ({
    id: r.id,
    invoiceNo: r.return_no,
    sourceTool: "tally" as string | null,
    sourceRef: r.return_no,
    grandTotal: money(r.total),
  }));
  const planned = planTallyImport(list, existing);
  const keyFilter = opts.keys;
  const selected = new Set((keyFilter ?? []).map((k) => k.trim()).filter(Boolean));
  const toCreate = planned.filter((r) => r.action === "create" && (keyFilter === undefined || selected.has(importRowKey(r.invoice))));
  const created: Array<{ id: string; returnNo: string }> = [];
  if (!toCreate.length) return { created, planned };

  const catalog = await rows<{ id: string; name: string; hsn: string | null; sku: string | null }>(
    deps.db,
    `SELECT id, name, hsn, sku FROM ims_items WHERE tenant_id = :tenantId AND active = 1 LIMIT 20000`,
    { tenantId: actor.tenantId },
  );

  await tx(deps.db, async (conn) => {
    for (const row of toCreate) {
      const cn = row.invoice;
      const party = await upsertParty(conn, actor, {
        kind: partyKind,
        name: cn.customerName,
        gstin: cn.customerGstin,
        address: cn.customerAddress,
        state: cn.placeOfSupply,
      });
      const itemIds = matchCanonicalLineItems(cn, catalog);
      const lines = cn.lines.map((l, i) => ({
        itemId: itemIds[i],
        name: l.name.slice(0, 200),
        unit: l.unit,
        qty: round3(l.qty > 0 ? l.qty : 1),
        rate: round2(l.rate),
        amount: round2(l.taxable),
      }));
      const id = randomUUID();
      const returnNo = cn.invoiceNo.slice(0, 48);
      const notesText = [cn.notes, cn.reference ? `Against ${cn.reference}` : null, `Imported from Tally ${label}`].filter(Boolean).join(" · ");
      try {
        await exec(
          conn,
          `INSERT INTO ims_returns (id, tenant_id, return_no, kind, status, party_id, party_name, ref_doc_id, ref_doc_no, return_date, \`lines\`, total, reason, disposition, refund_status, refund_amount, notes, created_by, created_by_name)
           VALUES (:id, :tenantId, :returnNo, :returnKind, 'completed', :partyId, :partyName, NULL, :refDocNo, :date, :lines, :total, :reason, 'restock', 'credit_note', :refundAmount, :notes, :userId, :userName)`,
          {
            id,
            tenantId: actor.tenantId,
            returnNo,
            returnKind,
            partyId: party.id,
            partyName: party.name,
            refDocNo: cn.reference?.slice(0, 64) ?? null,
            date: cn.invoiceDate,
            lines: JSON.stringify(lines),
            total: cn.grandTotal,
            reason: `Tally ${label}`,
            refundAmount: cn.grandTotal,
            notes: notesText.slice(0, 2000),
            userId: actor.userId,
            userName: actorName(actor),
          },
        );
      } catch (err) {
        if ((err as { code?: string }).code === "ER_DUP_ENTRY") throw conflict(`Return number ${returnNo} already exists in IMS`);
        throw err;
      }
      try {
        await exec(
          conn,
          `INSERT INTO ims_links (tenant_id, source_tool, source_ref, target_type, target_id)
           VALUES (:tenantId, 'tally', :ref, 'return', :id)
           ON DUPLICATE KEY UPDATE target_id = VALUES(target_id)`,
          { tenantId: actor.tenantId, ref: (cn.externalKey || cn.invoiceNo).slice(0, 64), id },
        );
      } catch {
        /* optional */
      }
      created.push({ id, returnNo });
    }
  });
  return { created, planned };
}

const commitTallyCreditNotes = (deps: ImsDeps, actor: ImsActor, notes: CanonicalGstInvoice[], opts: { keys?: string[] } = {}) =>
  commitTallyNotes(deps, actor, notes, "Credit Note", opts);

const commitTallyDebitNotes = (deps: ImsDeps, actor: ImsActor, notes: CanonicalGstInvoice[], opts: { keys?: string[] } = {}) =>
  commitTallyNotes(deps, actor, notes, "Debit Note", opts);

async function commitTallyParties(
  deps: ImsDeps,
  actor: ImsActor,
  parties: CanonicalTallyParty[],
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  await tx(deps.db, async (conn) => {
    for (const p of parties) {
      const out = await upsertParty(conn, actor, {
        kind: p.kind,
        name: p.name,
        gstin: p.gstin,
        address: p.address,
        state: p.state,
        mobile: p.mobile,
        email: p.email,
      });
      if (out.created) created += 1;
      else updated += 1;
    }
  });
  return { created, updated };
}

async function commitTallyStockItems(
  deps: ImsDeps,
  actor: ImsActor,
  items: CanonicalTallyStockItem[],
  settings: ImsSettings,
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  await tx(deps.db, async (conn) => {
    for (const item of items) {
      const name = item.name.trim().slice(0, 200) || "Item";
      const sku = item.sku?.trim().slice(0, 64) || null;
      const match =
        (sku
          ? await one<{ id: string; hsn: string | null; unit: string; gst_rate: string }>(
              conn,
              `SELECT id, hsn, unit, gst_rate FROM ims_items WHERE tenant_id = :tenantId AND sku = :sku LIMIT 1`,
              { tenantId: actor.tenantId, sku },
            )
          : null) ??
        (await one<{ id: string; hsn: string | null; unit: string; gst_rate: string }>(
          conn,
          `SELECT id, hsn, unit, gst_rate FROM ims_items WHERE tenant_id = :tenantId AND LOWER(name) = LOWER(:name) ORDER BY active DESC LIMIT 1`,
          { tenantId: actor.tenantId, name },
        ));
      const gstRate = item.gstRate > 0 ? Math.min(100, item.gstRate) : settings.defaultGstRate;
      const unit = (item.unit || "pcs").slice(0, 20);
      const hsn = item.hsn?.slice(0, 20) || null;
      if (match) {
        await exec(
          conn,
          `UPDATE ims_items SET
             hsn = COALESCE(NULLIF(hsn, ''), :hsn),
             sku = COALESCE(NULLIF(sku, ''), :sku),
             unit = IF(unit IS NULL OR unit = '' OR unit = 'pcs', :unit, unit),
             gst_rate = IF(gst_rate = 0 AND :gstRate > 0, :gstRate, gst_rate),
             category = COALESCE(NULLIF(category, ''), :category)
           WHERE tenant_id = :tenantId AND id = :id`,
          {
            tenantId: actor.tenantId,
            id: match.id,
            hsn,
            sku,
            unit,
            gstRate,
            category: item.category,
          },
        );
        updated += 1;
      } else {
        const id = randomUUID();
        await exec(
          conn,
          `INSERT INTO ims_items (id, tenant_id, name, sku, unit, hsn, gst_rate, category, selling_price, notes, created_by)
           VALUES (:id, :tenantId, :name, :sku, :unit, :hsn, :gstRate, :category, 0, :notes, :userId)`,
          {
            id,
            tenantId: actor.tenantId,
            name,
            sku,
            unit,
            hsn,
            gstRate,
            category: item.category,
            notes: "Imported from Tally stock item",
            userId: actor.userId,
          },
        );
        created += 1;
      }
    }
  });
  return { created, updated };
}

type TallySyncStep = { entity: string; status: SyncStatus; records: number; message: string };
type TallySyncNowResult = { status: SyncStatus; steps: TallySyncStep[]; tally: ReturnType<typeof tallyView> };

/** Run one Tally sync for a tenant (used by Sync now + background scheduler). */
export async function runTallySyncNow(deps: ImsDeps, actor: ImsActor, opts: { ip?: string } = {}): Promise<TallySyncNowResult> {
  const view = tallyView(await loadIntegration(deps.db, actor.tenantId, "tally"));
  if (!view.enabled || !view.config) throw badRequest("Connect Tally first (host, port and company)");
  const cfg = view.config;
  const mode = cfg.syncMode;
  const doExport = mode === "export" || mode === "two_way";
  const doImport = mode === "import" || mode === "two_way";
  const settings = await getSettings(deps, actor.tenantId);
  const today = todayISO();
  const fy = periodRange("fytd", today, settings.fiscalYearStart);
  const since = view.lastSyncAt && view.lastStatus === "success" ? view.lastSyncAt : null;
  const steps: TallySyncStep[] = [];
  const push = async (entity: string, report: "All Masters" | "Vouchers", messages: string[], records: number) => {
    if (!messages.length) {
      steps.push({ entity, status: "success", records: 0, message: "Nothing new to send" });
      return true;
    }
    const r = await postToTally(cfg, tallyEnvelope(cfg.company, report, messages), 30_000);
    if (!r.ok) {
      steps.push({ entity, status: "failed", records: 0, message: r.reason });
      await logSync(deps.db, actor, { provider: "tally", direction: "export", entity, status: "failed", records: 0, message: r.reason });
      return false;
    }
    const sum = summarizeImport(parseTallyResponse(r.text));
    steps.push({ entity, status: sum.status, records, message: sum.message });
    await logSync(deps.db, actor, { provider: "tally", direction: "export", entity, status: sum.status, records, message: sum.message });
    return true;
  };
  let reachable = true;
  if (doExport) {
    if (view.sync.ledgers || view.sync.stockItems) {
      const m = await buildMasters(deps.db, actor.tenantId, settings, { ledgers: view.sync.ledgers, stockItems: view.sync.stockItems });
      reachable = await push("masters", "All Masters", m.messages, m.counts.ledgers + m.counts.stockItems);
    }
    if (reachable && view.sync.salesVouchers) {
      const v = await buildSalesVouchers(deps.db, actor.tenantId, { ...fy, since });
      reachable = await push("sales", "Vouchers", v.map(tallyVoucherXml), v.length);
    }
    if (reachable && view.sync.purchaseVouchers) {
      const v = await buildPurchaseVouchers(deps.db, actor.tenantId, settings, { ...fy, since });
      reachable = await push("purchases", "Vouchers", v.map(tallyVoucherXml), v.length);
    }
    if (reachable && view.sync.notes) {
      const v = await buildNoteVouchers(deps.db, actor.tenantId, settings, { ...fy, since });
      reachable = await push("notes", "Vouchers", v.map(tallyVoucherXml), v.length);
    }
    if (reachable && view.sync.receipts) {
      const v = await buildCashVouchers(deps.db, actor.tenantId, { ...fy, since });
      await push("receipts", "Vouchers", v.map(tallyCashVoucherXml), v.length);
    }
  }
  if (doImport && (view.sync.ledgers || view.sync.stockItems)) {
    const pullM = await postToTally(cfg, tallyExportMastersEnvelope(cfg.company), 60_000);
    if (!pullM.ok) {
      steps.push({ entity: "pull-masters", status: "failed", records: 0, message: pullM.reason });
      await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "masters", status: "failed", records: 0, message: pullM.reason });
    } else {
      const parties = view.sync.ledgers ? parseTallyLedgersXml(pullM.text) : [];
      const stockItems = view.sync.stockItems ? parseTallyStockItemsXml(pullM.text) : [];
      if (!parties.length && !stockItems.length) {
        const hasLedger = /<LEDGER\b/i.test(pullM.text);
        const hasStock = /<STOCKITEM\b/i.test(pullM.text);
        const message =
          hasLedger || hasStock
            ? "No matching party ledgers / stock items in export"
            : "Tally answered but returned no masters XML — use file import";
        steps.push({ entity: "pull-masters", status: "success", records: 0, message });
        await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "masters", status: "success", records: 0, message });
      } else {
        try {
          const partyOut = parties.length ? await commitTallyParties(deps, actor, parties) : { created: 0, updated: 0 };
          const itemOut = stockItems.length ? await commitTallyStockItems(deps, actor, stockItems, settings) : { created: 0, updated: 0 };
          const records = partyOut.created + partyOut.updated + itemOut.created + itemOut.updated;
          const message = [
            parties.length ? `Parties: ${partyOut.created} new, ${partyOut.updated} updated` : null,
            stockItems.length ? `Items: ${itemOut.created} new, ${itemOut.updated} updated` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          steps.push({ entity: "pull-masters", status: "success", records, message });
          await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "masters", status: "success", records, message });
        } catch (err) {
          const message = err instanceof ImsError ? err.message : err instanceof Error ? err.message : "Masters import failed";
          steps.push({ entity: "pull-masters", status: "failed", records: 0, message });
          await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "masters", status: "failed", records: 0, message });
        }
      }
    }
  }
  if (doImport && (view.sync.salesVouchers || view.sync.purchaseVouchers || view.sync.notes)) {
    const pull = await postToTally(cfg, tallyExportVouchersEnvelope(cfg.company, fy.from, fy.to), 60_000);
    if (!pull.ok) {
      steps.push({ entity: "pull-vouchers", status: "failed", records: 0, message: pull.reason });
      await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "vouchers", status: "failed", records: 0, message: pull.reason });
    } else {
      const parsed = parseTallySalesXml(pull.text);
      const sales = view.sync.salesVouchers ? parsed.filter((i) => i.kind === "Sales") : [];
      const purchases = view.sync.purchaseVouchers ? parsed.filter((i) => i.kind === "Purchase") : [];
      const notes = view.sync.notes ? parsed.filter((i) => i.kind === "Credit Note" || i.kind === "Debit Note") : [];
      if (!sales.length && !purchases.length && !notes.length) {
        steps.push({
          entity: "pull-vouchers",
          status: "success",
          records: 0,
          message: /<VOUCHER\b/i.test(pull.text)
            ? "No new Sales / Purchase / Credit / Debit Note vouchers in range"
            : "Tally answered but returned no voucher XML — use file import if Export Data is restricted",
        });
        await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "vouchers", status: "success", records: 0, message: steps[steps.length - 1].message });
      } else {
        try {
          const invOut = sales.length ? await commitTallyInvoices(deps, actor, settings, sales) : { created: [], planned: [] as CanonicalImportRow[] };
          const billOut = purchases.length ? await commitTallyPurchases(deps, actor, settings, purchases) : { created: [], planned: [] as CanonicalImportRow[] };
          const cnOut = notes.some((n) => n.kind === "Credit Note") ? await commitTallyCreditNotes(deps, actor, notes) : { created: [], planned: [] as CanonicalImportRow[] };
          const dnOut = notes.some((n) => n.kind === "Debit Note") ? await commitTallyDebitNotes(deps, actor, notes) : { created: [], planned: [] as CanonicalImportRow[] };
          const planned = [...invOut.planned, ...billOut.planned, ...cnOut.planned, ...dnOut.planned];
          const conflicts = planned.filter((r) => r.action === "conflict").length;
          const skipped = planned.filter((r) => r.action === "skip_matched").length;
          const n = invOut.created.length + billOut.created.length + cnOut.created.length + dnOut.created.length;
          const status: SyncStatus = conflicts ? "partial" : "success";
          const message = `Pulled ${sales.length + purchases.length + notes.length}: ${invOut.created.length} sales, ${billOut.created.length} purchases, ${cnOut.created.length} credit notes, ${dnOut.created.length} debit notes, ${skipped} matched, ${conflicts} conflict${conflicts === 1 ? "" : "s"}`;
          steps.push({ entity: "pull-vouchers", status, records: n, message });
          await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "vouchers", status, records: n, message });
        } catch (err) {
          const message = err instanceof ImsError ? err.message : err instanceof Error ? err.message : "Import failed";
          steps.push({ entity: "pull-vouchers", status: "failed", records: 0, message });
          await logSync(deps.db, actor, { provider: "tally", direction: "import", entity: "vouchers", status: "failed", records: 0, message });
        }
      }
    }
  }
  if (!doExport && !doImport) {
    steps.push({ entity: "sync", status: "failed", records: 0, message: "Pick a sync direction (IMS → Tally, Tally → IMS, or two-way)" });
  }
  const overall: SyncStatus = !steps.length ? "success" : steps.every((s) => s.status === "success") ? "success" : steps.some((s) => s.status !== "failed") ? "partial" : "failed";
  await touchIntegration(deps.db, actor.tenantId, "tally", overall);
  await recordEvent(deps, actor, {
    type: "integration.tally.sync",
    entityType: "integration",
    entityId: "tally",
    summary: `Tally sync ${overall}: ${steps.map((s) => `${s.entity} ${s.records}`).join(", ") || "nothing to sync"}`,
    payload: { steps, mode },
    ip: opts.ip,
  });
  return { status: overall, steps, tally: tallyView(await loadIntegration(deps.db, actor.tenantId, "tally")) };
}

/** Background tick: sync every enabled Tally tenant whose frequency says it is due. */
export async function runDueTallySyncs(deps: ImsDeps): Promise<{ scanned: number; ran: number; results: Array<{ tenantId: number; status: SyncStatus | "skipped"; message?: string }> }> {
  const list = await rows<{ tenant_id: number; enabled: number; config: unknown; sync: unknown; last_sync_at: string | null; last_status: string | null; updated_at: string | null }>(
    deps.db,
    `SELECT tenant_id, enabled, config, sync, last_sync_at, last_status, updated_at FROM ims_integrations WHERE provider = 'tally' AND enabled = 1 LIMIT 500`,
  );
  const results: Array<{ tenantId: number; status: SyncStatus | "skipped"; message?: string }> = [];
  let ran = 0;
  for (const row of list) {
    const view = tallyView({
      provider: "tally",
      enabled: row.enabled,
      config: row.config,
      sync: row.sync,
      last_sync_at: row.last_sync_at,
      last_status: row.last_status,
      updated_at: row.updated_at,
    });
    if (!view.enabled || !view.config) {
      results.push({ tenantId: row.tenant_id, status: "skipped", message: "incomplete config" });
      continue;
    }
    if (!view.syncDue) {
      results.push({ tenantId: row.tenant_id, status: "skipped", message: "not due" });
      continue;
    }
    const actor: ImsActor = { tenantId: row.tenant_id, userId: null, role: "owner", name: "Tally scheduler", email: null };
    try {
      const out = await runTallySyncNow(deps, actor);
      ran += 1;
      results.push({ tenantId: row.tenant_id, status: out.status });
    } catch (err) {
      ran += 1;
      const message = err instanceof Error ? err.message : "Sync failed";
      await touchIntegration(deps.db, row.tenant_id, "tally", "failed").catch(() => undefined);
      results.push({ tenantId: row.tenant_id, status: "failed", message });
    }
  }
  return { scanned: list.length, ran, results };
}

/* ---------- POS ingest ---------- */

const PosSaleInput = z.object({
  billNo: z.string().trim().min(1, "Bill number is required").max(40),
  date: isoDate.optional(),
  paymentMode: z.enum(POS_PAY_MODES).default("cash"),
  customerName: z.string().trim().max(200).optional(),
  customerMobile: z.string().trim().max(40).optional(),
  ratesIncludeTax: z.boolean().optional(),
  items: z
    .array(
      z
        .object({
          sku: z.string().trim().max(64).optional(),
          barcode: z.string().trim().max(64).optional(),
          qty: z.coerce.number().positive("Quantity must be more than zero").max(1e6),
          rate: z.coerce.number().min(0).max(1e9).optional(),
        })
        .refine((l) => Boolean(l.sku || l.barcode), "Each line needs a SKU or barcode"),
    )
    .min(1, "Add at least one item")
    .max(200),
});
type PosSaleInputT = z.infer<typeof PosSaleInput>;

type PosLine = { itemId?: string; code?: string; qty: number; rate?: number };

type PosResult = { invoiceId: string; invoiceNo: string; grandTotal: number; lines: number; units: number; paid: boolean };

async function ingestPosSale(
  deps: ImsDeps,
  actor: ImsActor,
  settings: ImsSettings,
  input: { billNo: string; date: string; paymentMode: (typeof POS_PAY_MODES)[number]; customerName: string; customerMobile: string | null; ratesIncludeTax: boolean; lines: PosLine[] },
): Promise<PosResult> {
  return tx(deps.db, async (conn) => {
    const dup = await one<{ id: string; invoice_no: string }>(conn, `SELECT id, invoice_no FROM ims_invoices WHERE tenant_id = :tenantId AND source_tool = 'pos' AND source_ref = :ref LIMIT 1 FOR UPDATE`, {
      tenantId: actor.tenantId,
      ref: input.billNo,
    });
    if (dup) throw conflict(`POS bill ${input.billNo} was already synced as ${dup.invoice_no}`);
    const closed = await one<{ status: string }>(conn, `SELECT status FROM ims_daily_closings WHERE tenant_id = :tenantId AND closing_date = :date LIMIT 1`, { tenantId: actor.tenantId, date: input.date }).catch(() => null);
    if (closed?.status === "closed") throw conflict(`${input.date} is already closed in Daily Closing — reopen the day to sync this bill`);

    type ItemRow = { id: string; name: string; sku: string | null; barcode: string | null; hsn: string | null; unit: string; gst_rate: string; selling_price: string; mrp: string | null };
    const resolved: Array<{ item: ItemRow; qty: number; rate: number }> = [];
    const unknown: string[] = [];
    for (const l of input.lines) {
      const item = l.itemId
        ? await one<ItemRow>(conn, `SELECT id, name, sku, barcode, hsn, unit, gst_rate, selling_price, mrp FROM ims_items WHERE tenant_id = :tenantId AND id = :id AND active = 1`, { tenantId: actor.tenantId, id: l.itemId })
        : await one<ItemRow>(conn, `SELECT id, name, sku, barcode, hsn, unit, gst_rate, selling_price, mrp FROM ims_items WHERE tenant_id = :tenantId AND active = 1 AND (sku = :code OR barcode = :code) LIMIT 1`, {
            tenantId: actor.tenantId,
            code: l.code,
          });
      if (!item) {
        unknown.push(l.code ?? l.itemId ?? "?");
        continue;
      }
      const priced = l.rate ?? (money(item.mrp) || money(item.selling_price));
      resolved.push({ item, qty: l.qty, rate: posExclusiveRate(priced, money(item.gst_rate), input.ratesIncludeTax) });
    }
    if (unknown.length) throw badRequest(`Unknown SKU / barcode: ${unknown.slice(0, 10).join(", ")}`, unknown.map((c) => `No active IMS item has SKU or barcode "${c}"`));

    const lines: ImsLineInput[] = resolved.map((r) => ({ itemId: r.item.id, name: r.item.name, sku: r.item.sku, hsn: r.item.hsn, unit: r.item.unit, qty: r.qty, rate: r.rate, discountPct: 0, gstRate: money(r.item.gst_rate) }));
    const totals = computeTotals(lines, true, true);
    const invoiceId = randomUUID();
    const invoiceNo = `POS-${input.billNo}`.slice(0, 48);
    const clash = await one<{ id: string }>(conn, `SELECT id FROM ims_invoices WHERE tenant_id = :tenantId AND invoice_no = :no LIMIT 1`, { tenantId: actor.tenantId, no: invoiceNo });
    if (clash) throw conflict(`Invoice number ${invoiceNo} is already used`);

    for (const l of totals.lines) {
      await postMovement(
        conn,
        actor,
        {
          itemId: l.itemId!,
          type: "OUT",
          qty: l.qty,
          unitPrice: l.qty ? round2(l.taxable / l.qty) : l.rate,
          refType: "pos",
          refId: invoiceId,
          refNo: invoiceNo,
          partyName: input.customerName,
          notes: `POS bill ${input.billNo}`,
          date: input.date,
        },
        { allowNegative: settings.allowNegativeStock },
      );
    }
    const paid = input.paymentMode !== "credit";
    await insertImsInvoice(conn, actor, {
      id: invoiceId,
      status: "issued",
      invoiceNo,
      customerId: null,
      customerName: input.customerName,
      customerGstin: null,
      customerAddress: null,
      customerMobile: input.customerMobile,
      placeOfSupply: settings.state,
      intraState: true,
      invoiceDate: input.date,
      dueDate: paid ? input.date : addDaysISO(input.date, settings.paymentTermsDays),
      totals,
      amountPaid: paid ? totals.grandTotal : 0,
      payMode: paid ? input.paymentMode : null,
      stockPosted: true,
      sourceTool: "pos",
      sourceRef: input.billNo,
      notes: `Synced from POS bill ${input.billNo}`,
      terms: null,
    });
    if (paid && totals.grandTotal > 0) {
      await exec(
        conn,
        `INSERT INTO ims_payments (id, tenant_id, direction, party_id, party_name, doc_type, doc_id, doc_no, amount, method, reference, paid_on, notes, created_by, created_by_name)
         VALUES (:id, :tenantId, 'in', NULL, :partyName, 'invoice', :docId, :docNo, :amount, :method, :reference, :paidOn, :notes, :userId, :userName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          partyName: input.customerName,
          docId: invoiceId,
          docNo: invoiceNo,
          amount: totals.grandTotal,
          method: input.paymentMode,
          reference: input.billNo,
          paidOn: input.date,
          notes: "POS sale",
          userId: actor.userId,
          userName: actorName(actor),
        },
      );
    }
    return { invoiceId, invoiceNo, grandTotal: totals.grandTotal, lines: totals.lines.length, units: round3(totals.lines.reduce((s, l) => s + l.qty, 0)), paid };
  });
}

async function runPosSale(deps: ImsDeps, actor: ImsActor, input: Parameters<typeof ingestPosSale>[3], ip?: string): Promise<PosResult> {
  const settings = await getSettings(deps, actor.tenantId);
  try {
    const out = await ingestPosSale(deps, actor, settings, input);
    await logSync(deps.db, actor, { provider: "pos", direction: "import", entity: "sale", status: "success", records: out.lines, message: `Bill ${input.billNo} → ${out.invoiceNo} · ₹${out.grandTotal.toLocaleString("en-IN")} · ${out.units} units` });
    await touchIntegration(deps.db, actor.tenantId, "pos", "success");
    await recordEvent(deps, actor, {
      type: "pos.sale",
      entityType: "invoice",
      entityId: out.invoiceId,
      summary: `POS sale ${input.billNo} synced as ${out.invoiceNo} (₹${out.grandTotal.toLocaleString("en-IN")})`,
      payload: { billNo: input.billNo, lines: out.lines },
      ip,
    });
    return out;
  } catch (err) {
    await logSync(deps.db, actor, { provider: "pos", direction: "import", entity: "sale", status: "failed", records: 0, message: `Bill ${input.billNo}: ${err instanceof Error ? err.message : "failed"}` });
    await touchIntegration(deps.db, actor.tenantId, "pos", "failed").catch(() => undefined);
    throw err;
  }
}

/* ---------- Routes ---------- */

const TestInput = TallyConfig.pick({ host: true, port: true, company: true }).partial();
const ExportType = z.enum(["masters", "sales", "purchases", "notes", "receipts", "all"]);

export function registerIntegrations(router: Router, deps: ImsDeps): void {
  router.get("/integrations", async (_req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["integrations", "audit"]);
    const [tally, pos, gsp, log, counts] = await Promise.all([
      loadIntegration(deps.db, actor.tenantId, "tally"),
      loadIntegration(deps.db, actor.tenantId, "pos"),
      loadIntegration(deps.db, actor.tenantId, "gsp"),
      syncLog(deps.db, actor.tenantId, null, 60),
      one<{ parties: number; items: number; invoices: number; bills: number; pos_today: number }>(
        deps.db,
        `SELECT
           (SELECT COUNT(*) FROM ims_parties WHERE tenant_id = :tenantId AND active = 1) AS parties,
           (SELECT COUNT(*) FROM ims_items WHERE tenant_id = :tenantId AND active = 1) AS items,
           (SELECT COUNT(*) FROM ims_invoices WHERE tenant_id = :tenantId AND status = 'issued') AS invoices,
           (SELECT COUNT(*) FROM ims_bills WHERE tenant_id = :tenantId AND status <> 'cancelled') AS bills,
           (SELECT COUNT(*) FROM ims_invoices WHERE tenant_id = :tenantId AND source_tool = 'pos' AND invoice_date = :today) AS pos_today`,
        { tenantId: actor.tenantId, today: todayISO() },
      ),
    ]);
    res.json({
      tally: tallyView(tally),
      pos: posView(pos),
      gsp: gspView(gsp),
      log,
      counts: { parties: Number(counts?.parties ?? 0), items: Number(counts?.items ?? 0), invoices: Number(counts?.invoices ?? 0), bills: Number(counts?.bills ?? 0), posToday: Number(counts?.pos_today ?? 0) },
      posProviders: POS_PROVIDERS,
    });
  });

  router.get("/integrations/log", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["integrations", "audit"]);
    const provider = qstr(req.query.provider, 16);
    res.json({ log: await syncLog(deps.db, actor.tenantId, provider === "tally" || provider === "pos" || provider === "gsp" ? provider : null, qint(req.query.limit, 100, 1, 500)) });
  });

  router.put("/integrations/tally", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const config = parse(TallyConfig, body);
    const existing = await loadIntegration(deps.db, actor.tenantId, "tally");
    await saveIntegration(deps.db, actor, "tally", { config, enabled: body.enabled === false ? false : true, sync: existing?.sync ? undefined : DEFAULT_TALLY_SYNC });
    await recordEvent(deps, actor, { type: "integration.tally.saved", entityType: "integration", entityId: "tally", summary: `Connected Tally company “${config.company}” at ${config.host}:${config.port}`, ip: req.ip });
    res.json({ tally: tallyView(await loadIntegration(deps.db, actor.tenantId, "tally")) });
  });

  router.put("/integrations/tally/sync", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const sync = parse(TallySync, req.body);
    await saveIntegration(deps.db, actor, "tally", { sync });
    await recordEvent(deps, actor, { type: "integration.tally.sync", entityType: "integration", entityId: "tally", summary: `Updated Tally sync setup (${sync.frequency})`, payload: sync, ip: req.ip });
    res.json({ tally: tallyView(await loadIntegration(deps.db, actor.tenantId, "tally")) });
  });

  router.post("/integrations/tally/disconnect", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    await saveIntegration(deps.db, actor, "tally", { enabled: false });
    await recordEvent(deps, actor, { type: "integration.tally.disconnected", entityType: "integration", entityId: "tally", summary: "Disconnected Tally", ip: req.ip });
    res.json({ tally: tallyView(await loadIntegration(deps.db, actor.tenantId, "tally")) });
  });

  /** Real reachability check: POSTs a tiny "list of companies" request to Tally's XML server with a 4 s timeout. */
  router.post("/integrations/tally/test", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const override = parse(TestInput, req.body);
    const saved = tallyView(await loadIntegration(deps.db, actor.tenantId, "tally")).config;
    const host = override.host ?? saved?.host;
    const port = override.port ?? saved?.port ?? 9000;
    const company = override.company ?? saved?.company ?? "";
    if (!host) throw badRequest("Enter the Tally host first");
    const timeout = 4000;
    const r = await postToTally({ host, port }, tallyPingEnvelope(), timeout);
    if (!r.ok) {
      await logSync(deps.db, actor, { provider: "tally", direction: "export", entity: "connection", status: "failed", records: 0, message: r.reason });
      if (saved) await touchIntegration(deps.db, actor.tenantId, "tally", "failed");
      res.json({ reachable: false, latencyMs: r.ms, message: r.reason, companies: [], companyFound: null });
      return;
    }
    const companies = parseTallyCompanies(r.text);
    const looksLikeTally = /<ENVELOPE|<RESPONSE|TALLY/i.test(r.text);
    const companyFound = companies.length && company ? companies.some((c) => c.toLowerCase() === company.toLowerCase()) : null;
    const message = !looksLikeTally
      ? `${host}:${port} answered (HTTP ${r.status}) but it doesn't look like Tally's XML server`
      : companyFound === false
        ? `Tally is reachable, but “${company}” isn't open. Open companies: ${companies.slice(0, 5).join(", ")}`
        : `Tally answered in ${r.ms} ms${companies.length ? ` · ${companies.length} compan${companies.length === 1 ? "y" : "ies"} open` : ""}`;
    const status: SyncStatus = looksLikeTally && companyFound !== false ? "success" : "partial";
    await logSync(deps.db, actor, { provider: "tally", direction: "export", entity: "connection", status, records: 0, message });
    if (saved) await touchIntegration(deps.db, actor.tenantId, "tally", status);
    res.json({ reachable: true, latencyMs: r.ms, message, companies, companyFound, httpStatus: r.status });
  });

  /** Push and/or pull over Tally's XML server, depending on syncMode (export / import / two_way). */
  router.post("/integrations/tally/sync-now", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const out = await runTallySyncNow(deps, actor, { ip: req.ip });
    res.json(out);
  });

  /** Always-works fallback: a Tally import file the user loads via Gateway of Tally → Import Data. */
  router.get("/integrations/tally/export", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["integrations", "audit"]);
    const typeParsed = ExportType.safeParse(qstr(req.query.type, 16) || "sales");
    if (!typeParsed.success) throw badRequest("type must be masters, sales, purchases, notes, receipts or all");
    const type = typeParsed.data;
    const settings = await getSettings(deps, actor.tenantId);
    const today = todayISO();
    const fromQ = qstr(req.query.from, 10);
    const toQ = qstr(req.query.to, 10);
    const range = isISODate(fromQ) && isISODate(toQ) && fromQ <= toQ ? { from: fromQ, to: toQ } : periodRange(qstr(req.query.period) || "fytd", today, settings.fiscalYearStart);
    const company = tallyView(await loadIntegration(deps.db, actor.tenantId, "tally")).config?.company ?? settings.businessName ?? "";
    const masterParts: string[] = [];
    const voucherParts: string[] = [];
    let records = 0;
    if (type === "masters" || type === "all") {
      const m = await buildMasters(deps.db, actor.tenantId, settings, { ledgers: true, stockItems: true });
      masterParts.push(...m.messages);
      records += m.counts.ledgers + m.counts.stockItems;
    }
    if (type === "sales" || type === "all") {
      const v = await buildSalesVouchers(deps.db, actor.tenantId, range);
      voucherParts.push(...v.map(tallyVoucherXml));
      records += v.length;
    }
    if (type === "purchases" || type === "all") {
      const v = await buildPurchaseVouchers(deps.db, actor.tenantId, settings, range);
      voucherParts.push(...v.map(tallyVoucherXml));
      records += v.length;
    }
    if (type === "notes" || type === "all") {
      const v = await buildNoteVouchers(deps.db, actor.tenantId, settings, range);
      voucherParts.push(...v.map(tallyVoucherXml));
      records += v.length;
    }
    if (type === "receipts" || type === "all") {
      const v = await buildCashVouchers(deps.db, actor.tenantId, range);
      voucherParts.push(...v.map(tallyCashVoucherXml));
      records += v.length;
    }
    // Tally Gateway needs the correct REPORTNAME — never mix masters into a Vouchers envelope.
    const xml =
      type === "all"
        ? [masterParts.length ? tallyEnvelope(company, "All Masters", masterParts) : "", voucherParts.length ? tallyEnvelope(company, "Vouchers", voucherParts) : ""]
            .filter(Boolean)
            .join("\n")
        : type === "masters"
          ? tallyEnvelope(company, "All Masters", masterParts)
          : tallyEnvelope(company, "Vouchers", voucherParts);
    await logSync(deps.db, actor, {
      provider: "tally",
      direction: "export",
      entity: `xml-${type}`,
      status: "success",
      records,
      message: type === "masters" ? "Masters XML downloaded" : `XML downloaded for ${range.from} to ${range.to}`,
    });
    const name = `Tally_${type === "all" ? "Masters_and_Vouchers" : type[0].toUpperCase() + type.slice(1)}_${type === "masters" ? today : `${range.from}_to_${range.to}`}.xml`;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("X-Record-Count", String(records));
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, X-Record-Count");
    res.send(xml);
  });

  /** Parse Tally voucher / masters XML (or CSV) into a preview (no writes). */
  router.post("/integrations/tally/import/preview", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["integrations", "sales"]);
    const body = parse(TallyImportPreviewInput, req.body);
    const vouchers = parseTallyImportPayload(body);
    const parties = body.xml?.trim() ? parseTallyLedgersXml(body.xml) : [];
    const stockItems = body.xml?.trim() ? parseTallyStockItemsXml(body.xml) : [];
    if (!vouchers.length && !parties.length && !stockItems.length) {
      throw badRequest("No Sales / Purchase / Credit / Debit Note vouchers, party ledgers, or stock items found. Export vouchers or masters from Tally as XML.");
    }
    if (vouchers.length > 2000) throw badRequest("Cap is 2,000 vouchers per import — split the file and try again");
    const sales = vouchers.filter((v) => v.kind === "Sales");
    const purchases = vouchers.filter((v) => v.kind === "Purchase");
    const notes = vouchers.filter((v) => v.kind === "Credit Note" || v.kind === "Debit Note");
    const salesExisting = await loadTallyImportExisting(deps.db, actor.tenantId, sales);
    const salesPlan = planTallyImport(sales, salesExisting);
    const purchaseNos = purchases.map((p) => p.invoiceNo.trim()).filter(Boolean);
    const purchaseExistingRows = purchaseNos.length
      ? await rows<{ id: string; bill_no: string; supplier_bill_no: string | null; grand_total: string }>(
          deps.db,
          `SELECT id, bill_no, supplier_bill_no, grand_total FROM ims_bills
           WHERE tenant_id = :tenantId AND status <> 'cancelled' AND (supplier_bill_no IN (:nos) OR bill_no IN (:nos)) LIMIT 5000`,
          { tenantId: actor.tenantId, nos: purchaseNos },
        )
      : [];
    const purchasePlan = planTallyImport(
      purchases,
      purchaseExistingRows.map((r) => ({
        id: r.id,
        invoiceNo: (r.supplier_bill_no || r.bill_no).trim(),
        sourceTool: "tally",
        sourceRef: (r.supplier_bill_no || r.bill_no).trim(),
        grandTotal: money(r.grand_total),
      })),
    );
    const noteNos = notes.map((n) => n.invoiceNo.trim()).filter(Boolean);
    const noteExistingRows = noteNos.length
      ? await rows<{ id: string; return_no: string; total: string }>(
          deps.db,
          `SELECT id, return_no, total FROM ims_returns WHERE tenant_id = :tenantId AND status <> 'cancelled' AND return_no IN (:nos) LIMIT 5000`,
          { tenantId: actor.tenantId, nos: noteNos },
        )
      : [];
    const notesPlan = planTallyImport(
      notes,
      noteExistingRows.map((r) => ({ id: r.id, invoiceNo: r.return_no, sourceTool: "tally", sourceRef: r.return_no, grandTotal: money(r.total) })),
    );
    const planned = [...salesPlan, ...purchasePlan, ...notesPlan];
    const counts = { create: 0, skip_matched: 0, conflict: 0 };
    for (const r of planned) counts[r.action] += 1;
    res.json({
      counts,
      parties: parties.length,
      stockItems: stockItems.length,
      rows: planned.map(mapImportRow),
    });
  });

  /**
   * Commit selected Tally vouchers into IMS.
   * Sales → invoices; Purchase → bills; Credit notes → customer returns; Debit notes → supplier returns (no stock).
   * Masters XML also upserts parties and stock items.
   */
  router.post("/integrations/tally/import/commit", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["integrations", "sales"]);
    const body = parse(TallyImportCommitInput, req.body);
    const vouchers = parseTallyImportPayload(body);
    const parties = body.xml?.trim() ? parseTallyLedgersXml(body.xml) : [];
    const stockItems = body.xml?.trim() ? parseTallyStockItemsXml(body.xml) : [];
    if (!vouchers.length && !parties.length && !stockItems.length) throw badRequest("No vouchers, party ledgers, or stock items found in that file");
    if (vouchers.length > 2000) throw badRequest("Cap is 2,000 vouchers per import — split the file and try again");
    const settings = await getSettings(deps, actor.tenantId);
    // Masters first so voucher lines can match newly imported catalog items / parties.
    const partyOut = parties.length ? await commitTallyParties(deps, actor, parties) : { created: 0, updated: 0 };
    const itemOut = stockItems.length ? await commitTallyStockItems(deps, actor, stockItems, settings) : { created: 0, updated: 0 };
    const sales = vouchers.filter((v) => v.kind === "Sales");
    const purchases = vouchers.filter((v) => v.kind === "Purchase");
    const creditNotes = vouchers.filter((v) => v.kind === "Credit Note");
    const debitNotes = vouchers.filter((v) => v.kind === "Debit Note");
    const invOut = await commitTallyInvoices(deps, actor, settings, sales, { keys: body.keys, asDraft: body.asDraft });
    const billOut = await commitTallyPurchases(deps, actor, settings, purchases, { keys: body.keys });
    const cnOut = await commitTallyCreditNotes(deps, actor, creditNotes, { keys: body.keys });
    const dnOut = await commitTallyDebitNotes(deps, actor, debitNotes, { keys: body.keys });
    const createdN = invOut.created.length + billOut.created.length + cnOut.created.length + dnOut.created.length + partyOut.created + itemOut.created;
    if (!createdN && !partyOut.updated && !itemOut.updated) {
      throw badRequest(body.keys?.length ? "None of the selected rows are new — nothing to import" : "Nothing new to import (all matched or conflicted)");
    }

    const planned = [...invOut.planned, ...billOut.planned, ...cnOut.planned, ...dnOut.planned];
    const voucherRecords = invOut.created.length + billOut.created.length + cnOut.created.length + dnOut.created.length;
    await logSync(deps.db, actor, {
      provider: "tally",
      direction: "import",
      entity: "vouchers",
      status: "success",
      records: voucherRecords,
      message: `Imported ${invOut.created.length} sales, ${billOut.created.length} purchases, ${cnOut.created.length} credit notes, ${dnOut.created.length} debit notes, ${partyOut.created + partyOut.updated} parties, ${itemOut.created + itemOut.updated} items`,
    });
    await touchIntegration(deps.db, actor.tenantId, "tally", "success");
    await recordEvent(deps, actor, {
      type: "integration.tally.import",
      entityType: "integration",
      entityId: "tally",
      summary: `Imported from Tally: ${invOut.created.length} invoices, ${billOut.created.length} bills, ${cnOut.created.length} credit notes, ${dnOut.created.length} debit notes, ${partyOut.created} parties, ${itemOut.created} items`,
      payload: { invoices: invOut.created.length, bills: billOut.created.length, creditNotes: cnOut.created.length, debitNotes: dnOut.created.length, parties: partyOut, items: itemOut },
      ip: req.ip,
    });
    res.json({
      created: invOut.created,
      bills: billOut.created,
      creditNotes: cnOut.created,
      debitNotes: dnOut.created,
      parties: partyOut,
      items: itemOut,
      skipped: planned.filter((r) => r.action === "skip_matched").length,
      conflicts: planned.filter((r) => r.action === "conflict").length,
      rows: planned.map(mapImportRow),
    });
  });

  /** One issued invoice as a Tally import file (Gateway of Tally → Import → Transactions). */
  router.get("/integrations/tally/invoice/:id.xml", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["integrations", "sales", "audit"]);
    const id = String(req.params.id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw badRequest("Invalid invoice id");
    const settings = await getSettings(deps, actor.tenantId);
    const company = tallyView(await loadIntegration(deps.db, actor.tenantId, "tally")).config?.company ?? settings.businessName ?? "";
    const vouchers = await buildSalesVouchers(deps.db, actor.tenantId, { from: "1900-01-01", to: "2999-12-31", invoiceId: id });
    if (!vouchers.length) {
      const row = await one<{ id: string; status: string; source_tool: string | null }>(
        deps.db,
        `SELECT id, status, source_tool FROM ims_invoices WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id },
      );
      if (!row) throw notFound("Invoice");
      if (row.status !== "issued") throw badRequest("Only issued invoices can be exported to Tally");
      throw badRequest("This invoice came from Tally — export is for IMS-origin invoices only");
    }
    const xml = tallyEnvelope(company, "Vouchers", vouchers.map(tallyVoucherXml));
    const safeNo = vouchers[0].number.replace(/[^\w.-]+/g, "_").slice(0, 40);
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="Tally_Invoice_${safeNo}.xml"`);
    res.setHeader("X-Record-Count", "1");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, X-Record-Count");
    res.send(xml);
  });

  /* POS */

  router.put("/integrations/pos", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = parse(PosConfig, body);
    const existing = posConfigOf(await loadIntegration(deps.db, actor.tenantId, "pos"));
    const apiKey = input.apiKey ? input.apiKey : (existing?.apiKey ?? null);
    await saveIntegration(deps.db, actor, "pos", { config: { ...input, apiKey }, enabled: body.enabled === false ? false : true });
    await recordEvent(deps, actor, { type: "integration.pos.saved", entityType: "integration", entityId: "pos", summary: `Connected POS (${input.provider}${input.storeId ? ` · store ${input.storeId}` : ""})`, ip: req.ip });
    res.json({ pos: posView(await loadIntegration(deps.db, actor.tenantId, "pos")) });
  });

  router.post("/integrations/pos/disconnect", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    await saveIntegration(deps.db, actor, "pos", { enabled: false });
    await recordEvent(deps, actor, { type: "integration.pos.disconnected", entityType: "integration", entityId: "pos", summary: "Disconnected POS", ip: req.ip });
    res.json({ pos: posView(await loadIntegration(deps.db, actor.tenantId, "pos")) });
  });

  /* GSP / IRP e-Invoice */

  router.put("/integrations/gsp", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = parse(GspConfigInput, body);
    const existing = gspConfigOf(await loadIntegration(deps.db, actor.tenantId, "gsp"));
    const config = { ...input, apiKey: input.apiKey ?? existing?.apiKey ?? null };
    const problems = validateGspConfig(config);
    if (problems.length) throw badRequest(problems[0], problems);
    await saveIntegration(deps.db, actor, "gsp", { config, enabled: body.enabled === false ? false : true });
    await recordEvent(deps, actor, {
      type: "integration.gsp.saved",
      entityType: "integration",
      entityId: "gsp",
      summary: `${body.enabled === false ? "Saved (disabled)" : "Enabled"} GSP e-Invoice in ${config.mode} mode${config.autoPushOnIssue ? " with auto-push on issue" : ""}`,
      ip: req.ip,
    });
    res.json({ gsp: gspView(await loadIntegration(deps.db, actor.tenantId, "gsp")) });
  });

  /** Sandbox is always fine; live validates the config and checks the GSP host answers. Unsaved form values override the saved ones. */
  router.post("/integrations/gsp/test", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const override = parse(GspConfigInput.partial(), req.body ?? {});
    const row = await loadIntegration(deps.db, actor.tenantId, "gsp");
    const saved = gspConfigOf(row);
    const config: GspRuntimeConfig = {
      mode: override.mode ?? saved?.mode ?? "sandbox",
      baseUrl: override.baseUrl !== undefined ? override.baseUrl : (saved?.baseUrl ?? null),
      apiKey: override.apiKey ?? saved?.apiKey ?? null,
      gstin: override.gstin !== undefined ? override.gstin : (saved?.gstin ?? null),
    };
    const out = await pingGsp(config);
    const status: SyncStatus = out.ok ? "success" : "failed";
    await logSync(deps.db, actor, { provider: "gsp", direction: "export", entity: "connection", status, records: 0, message: `${config.mode}: ${out.message}` });
    if (row) await touchIntegration(deps.db, actor.tenantId, "gsp", status);
    res.json({ ok: out.ok, mode: config.mode, latencyMs: out.latencyMs, message: out.message });
  });

  /** POS → IMS: one bill becomes OUT movements plus a paid (or credit) invoice. Idempotent per bill number. */
  router.post("/integrations/pos/sale", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["integrations", "sales"]);
    const input: PosSaleInputT = parse(PosSaleInput, req.body);
    const cfg = posConfigOf(await loadIntegration(deps.db, actor.tenantId, "pos"));
    const out = await runPosSale(
      deps,
      actor,
      {
        billNo: input.billNo,
        date: input.date ?? todayISO(),
        paymentMode: input.paymentMode,
        customerName: input.customerName || cfg?.customerName || "Walk-in customer",
        customerMobile: input.customerMobile || null,
        ratesIncludeTax: input.ratesIncludeTax ?? cfg?.ratesIncludeTax ?? true,
        lines: input.items.map((l) => ({ code: (l.sku || l.barcode)!, qty: l.qty, rate: l.rate })),
      },
      req.ip,
    );
    res.status(201).json({ sale: out });
  });

  /** Demo / smoke test: a random 1–3 item bill from in-stock items, through the same ingest path. */
  router.post("/integrations/pos/simulate", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "integrations");
    const row = await loadIntegration(deps.db, actor.tenantId, "pos");
    const view = posView(row);
    if (!view.enabled) throw badRequest("Connect a POS first, then simulate a sale");
    const cfg = posConfigOf(row);
    const candidates = await rows<{ id: string; current_stock: string }>(
      deps.db,
      `SELECT id, current_stock FROM ims_items WHERE tenant_id = :tenantId AND active = 1 AND current_stock >= 1 AND (selling_price > 0 OR mrp > 0) ORDER BY RAND() LIMIT 3`,
      { tenantId: actor.tenantId },
    );
    if (!candidates.length) throw new ImsError(409, "No items with stock and a selling price to sell — receive some stock first");
    const n = 1 + Math.floor(Math.random() * candidates.length);
    const billNo = `SIM-${Date.now().toString(36).toUpperCase()}`;
    const out = await runPosSale(
      deps,
      actor,
      {
        billNo,
        date: todayISO(),
        paymentMode: (["cash", "upi", "card"] as const)[Math.floor(Math.random() * 3)],
        customerName: cfg?.customerName || "Walk-in customer",
        customerMobile: null,
        ratesIncludeTax: cfg?.ratesIncludeTax ?? true,
        lines: candidates.slice(0, n).map((c) => ({ itemId: c.id, qty: Math.max(1, Math.min(3, Math.floor(money(c.current_stock) / 2) || 1)) })),
      },
      req.ip,
    );
    res.status(201).json({ sale: out, billNo });
  });
}
