/**
 * IMS CRM suite API — Accounts, Contacts, Opportunities, Customer 360,
 * Action Desk, Service tickets, Automation. Dealer-native, ERP-linked.
 */
import { randomUUID } from "node:crypto";
import type { Router } from "express";
import { z } from "zod";
import {
  actorName,
  actorOf,
  isoDate,
  optText,
  parse,
  qint,
  qstr,
  recordEvent,
  requireAnyPerm,
  requirePerm,
  type ImsDeps,
} from "./context.js";
import {
  ACCOUNT_LIFECYCLES,
  ACCOUNT_TIERS,
  AUTOMATION_TRIGGERS,
  CONTACT_DECISION_ROLES,
  OPPORTUNITY_STAGES,
  OPP_STAGE_PROBABILITY,
  OPEN_OPPORTUNITY_STAGES,
  SERVICE_CHANNELS,
  buildDocumentFlow,
  matchAutomationConditions,
  classifyExpectedClose,
  crmNoticePath,
  nextOppStageAfterBom,
  nextOppStageAfterQuoteApproved,
  normalizeAccountTier,
  normalizeDecisionRole,
  normalizeLifecycle,
  normalizeOppStage,
  normalizePhone,
  parseAutomationActions,
  pickRoundRobinOwner,
  buildOwnerDigestSummary,
  requireBuyingCommitteeForWon,
  requirePrimaryContactForWon,
  scoreAccountDuplicatePair,
  shouldPushOwnerDigest,
  stageAfterLinkQuotation,
  suggestLifecycleFromAr,
  validateAccountMerge,
  validateOppStageTransition,
  waKindFromDeskBucket,
  waMeUrl,
  waReminderText,
  type AutomationTrigger,
  type CrmWaReminderKind,
  type DocumentFlowNode,
} from "./crm-logic.js";
import {
  customFieldsFromJson,
  mergeCustomFieldValues,
  normalizeCustomFieldDefs,
  type CustomFieldEntity,
} from "./custom-fields.js";
import { mergeModuleConfigs } from "./module-configs.js";
import { assertPlaybookCompleteForOpp, rehomeDocsOnMerge, writeMergeAudit } from "./crm-competitive.js";
import { getSettings, updateSettings } from "./settings.js";
import { exec, json, likeOf, money, one, rows, tsOf, tx } from "./db.js";
import { ImsError, badRequest, normalizeImsWhatsAppPhone, notFound } from "./host.js";
import {
  normalizeQuoteCategory,
  normalizeQuoteEngagement,
  QUOTE_CATEGORIES,
  QUOTE_ENGAGEMENTS,
} from "./quote-logic.js";
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  computeTotals,
  docSeriesCode,
  gstStateName,
  intraStateFor,
  todayISO,
} from "./logic.js";
import { syncBosPartyProjection } from "../parties/index.js";
import { nextDocNo } from "./stock.js";

type FlowLink = {
  node: DocumentFlowNode["key"];
  id: string | null;
  label: string;
  module?: string;
  open?: string;
  active?: boolean;
};

const toFlowLinks = (nodes: DocumentFlowNode[]): FlowLink[] =>
  nodes.map((n) => ({
    node: n.key,
    id: n.open ?? null,
    label: n.caption || n.label,
    module: n.module,
    open: n.open ? `open:${n.open}` : undefined,
    active: n.status !== "empty",
  }));

const tagsOf = (raw: unknown): string[] => {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {
      return raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
};

async function loadParty(deps: ImsDeps, tenantId: number, partyId: string) {
  const row = await one<{
    id: string;
    kind: string;
    name: string;
    code: string | null;
    contact_person: string | null;
    mobile: string | null;
    email: string | null;
    gstin: string | null;
    city: string | null;
    state: string | null;
    address: string | null;
    account_manager_id: number | null;
    account_manager_name: string | null;
    tags: string | null;
    notes: string | null;
    active: number;
    created_at: string;
    updated_at: string;
  }>(
    deps.db,
    `SELECT id, kind, name, code, contact_person, mobile, email, gstin, city, state, address,
            account_manager_id, account_manager_name, tags, notes, active, created_at, updated_at
     FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`,
    { tenantId, id: partyId },
  );
  if (!row) throw notFound("Account");
  return row;
}

async function mapAccount(deps: ImsDeps, tenantId: number, partyId: string) {
  const p = await loadParty(deps, tenantId, partyId);
  const crm = await one<{
    industry: string | null;
    website: string | null;
    account_tier: string | null;
    parent_party_id: string | null;
    lifecycle_stage: string | null;
    notes: string | null;
  }>(deps.db, `SELECT industry, website, account_tier, parent_party_id, lifecycle_stage, notes FROM ims_crm_accounts WHERE tenant_id = :tenantId AND party_id = :id`, {
    tenantId,
    id: partyId,
  });
  let parentName = "";
  if (crm?.parent_party_id) {
    const parent = await one<{ name: string }>(deps.db, `SELECT name FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId,
      id: crm.parent_party_id,
    });
    parentName = parent?.name ?? "";
  }
  const pipeline = await one<{ value: number; cnt: number }>(
    deps.db,
    `SELECT COALESCE(SUM(amount),0) AS value, COUNT(*) AS cnt
     FROM ims_crm_opportunities
     WHERE tenant_id = :tenantId AND party_id = :id AND stage IN ('qualify','propose','negotiate','verbal_commit')`,
    { tenantId, id: partyId },
  );
  const enq = await one<{ cnt: number }>(
    deps.db,
    `SELECT COUNT(*) AS cnt FROM ims_enquiries
     WHERE tenant_id = :tenantId AND party_id = :id
       AND stage NOT IN ('quoted','won','lost','disqualified')`,
    { tenantId, id: partyId },
  );
  const ar = await one<{ due: number }>(
    deps.db,
    `SELECT COALESCE(SUM(GREATEST(grand_total - amount_paid, 0)), 0) AS due
     FROM ims_invoices
     WHERE tenant_id = :tenantId AND customer_id = :id AND status IN ('issued','partial')`,
    { tenantId, id: partyId },
  ).catch(() => ({ due: 0 }));

  return {
    partyId: p.id,
    name: p.name,
    code: p.code ?? "",
    kind: p.kind === "both" ? "both" : "customer",
    contactPerson: p.contact_person ?? "",
    mobile: p.mobile ?? "",
    email: p.email ?? "",
    gstin: p.gstin ?? "",
    city: p.city ?? "",
    state: p.state ?? "",
    industry: crm?.industry ?? "",
    website: crm?.website ?? "",
    accountTier: normalizeAccountTier(crm?.account_tier ?? "B"),
    parentPartyId: crm?.parent_party_id ?? null,
    parentPartyName: parentName,
    lifecycleStage: normalizeLifecycle(crm?.lifecycle_stage ?? "prospect"),
    accountManagerId: p.account_manager_id == null ? null : Number(p.account_manager_id),
    accountManagerName: p.account_manager_name ?? "",
    tags: tagsOf(p.tags),
    openPipelineValue: money(pipeline?.value),
    receivableDue: money(ar?.due),
    openOpportunityCount: Number(pipeline?.cnt ?? 0),
    openEnquiryCount: Number(enq?.cnt ?? 0),
    active: !!p.active,
    notes: crm?.notes ?? p.notes ?? "",
    updatedAt: tsOf(p.updated_at),
    createdAt: tsOf(p.created_at),
  };
}

function mapContact(r: Record<string, unknown>, partyName = "") {
  const role = normalizeDecisionRole(r.decision_role);
  return {
    id: String(r.id),
    partyId: String(r.party_id),
    partyName,
    name: String(r.full_name ?? ""),
    phone: String(r.phone ?? ""),
    email: String(r.email ?? ""),
    title: String(r.title ?? ""),
    decisionRole: role === "gatekeeper" ? "user" : role,
    isPrimary: !!Number(r.is_primary),
    whatsappOptIn: Number(r.whatsapp_opt_in) !== 0,
    notes: String(r.notes ?? ""),
    customFields: customFieldsFromJson(r.custom_fields_json),
    createdAt: tsOf(r.created_at as string) ?? "",
    updatedAt: tsOf(r.updated_at as string) ?? "",
  };
}

/** Validate/coerce custom-field values against the tenant's defs for `entity`; returns JSON for the column. */
async function customFieldsJsonFor(
  deps: ImsDeps,
  tenantId: number,
  entity: CustomFieldEntity,
  raw: Record<string, string | number | boolean | null>,
): Promise<string> {
  const defRows = await rows<{ field_key: string; label: string; field_type: string; required: number; show_on_doc: number; sort_no: number; active: number }>(
    deps.db,
    `SELECT field_key, label, field_type, required, show_on_doc, sort_no, active
     FROM ims_custom_field_defs WHERE tenant_id = :tenantId AND entity = :entity`,
    { tenantId, entity },
  );
  const defs = normalizeCustomFieldDefs(
    defRows.map((d) => ({
      key: d.field_key,
      label: d.label,
      type: d.field_type,
      required: Boolean(d.required),
      showOnDoc: Boolean(d.show_on_doc),
      sortNo: d.sort_no,
      active: Boolean(d.active),
    })),
  );
  try {
    return JSON.stringify(mergeCustomFieldValues(defs, raw, { enforceRequired: true }));
  } catch (err) {
    throw badRequest(err instanceof Error ? err.message : "Invalid custom fields");
  }
}

function mapOpp(r: Record<string, unknown>, extras?: { partyName?: string; contactName?: string; soNo?: string; invNo?: string; activityCount?: number }) {
  return {
    id: String(r.id),
    oppNo: String(r.opp_no),
    name: String(r.name),
    partyId: String(r.party_id ?? ""),
    partyName: extras?.partyName ?? "",
    primaryContactId: r.primary_contact_id ? String(r.primary_contact_id) : null,
    primaryContactName: extras?.contactName ?? "",
    enquiryId: r.enquiry_id ? String(r.enquiry_id) : null,
    enquiryNo: r.enquiry_no ? String(r.enquiry_no) : null,
    stage: normalizeOppStage(r.stage),
    amount: money(r.amount),
    probability: Number(r.probability ?? 0),
    expectedClose: r.expected_close_date ? String(r.expected_close_date).slice(0, 10) : null,
    ownerUserId: r.owner_user_id == null ? null : Number(r.owner_user_id),
    ownerName: String(r.owner_name ?? ""),
    lostReason: String(r.lost_reason ?? ""),
    wonAt: tsOf(r.won_at as string | null),
    quotationId: r.primary_quotation_id ? String(r.primary_quotation_id) : null,
    quoteNo: r.primary_quote_no ? String(r.primary_quote_no) : null,
    salesOrderId: r.sales_order_id ? String(r.sales_order_id) : null,
    salesOrderNo: extras?.soNo ?? "",
    invoiceId: r.invoice_id ? String(r.invoice_id) : null,
    invoiceNo: extras?.invNo ?? "",
    nextAction: String(r.next_action ?? ""),
    nextFollowUpAt: tsOf(r.next_follow_up_at as string | null),
    activityCount: extras?.activityCount ?? 0,
    customFields: customFieldsFromJson(r.custom_fields_json),
    playbookDoneIds: playbookDoneIdsOf(r.playbook_progress_json),
    createdAt: tsOf(r.created_at as string) ?? "",
    updatedAt: tsOf(r.updated_at as string) ?? "",
  };
}

function playbookDoneIdsOf(raw: unknown): string[] {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    const ids = (parsed as { doneIds?: unknown } | null)?.doneIds;
    return Array.isArray(ids) ? ids.map(String) : [];
  } catch {
    return [];
  }
}

async function enrichOpp(deps: ImsDeps, tenantId: number, r: Record<string, unknown>) {
  const partyName = r.party_id
    ? (await one<{ name: string }>(deps.db, `SELECT name FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, { tenantId, id: r.party_id }))?.name ?? ""
    : "";
  const contactName = r.primary_contact_id
    ? (await one<{ full_name: string }>(deps.db, `SELECT full_name FROM ims_crm_contacts WHERE tenant_id = :tenantId AND id = :id`, { tenantId, id: r.primary_contact_id }))?.full_name ?? ""
    : "";
  let soNo = "";
  if (r.sales_order_id) {
    soNo =
      (await one<{ so_no: string }>(deps.db, `SELECT so_no FROM ims_sales_orders WHERE tenant_id = :tenantId AND id = :id`, { tenantId, id: r.sales_order_id }).catch(() => null))
        ?.so_no ?? "";
  }
  let invNo = "";
  if (r.invoice_id) {
    invNo =
      (await one<{ invoice_no: string }>(deps.db, `SELECT invoice_no FROM ims_invoices WHERE tenant_id = :tenantId AND id = :id`, { tenantId, id: r.invoice_id }).catch(() => null))
        ?.invoice_no ?? "";
  }
  const act = await one<{ cnt: number }>(
    deps.db,
    `SELECT COUNT(*) AS cnt FROM ims_crm_opportunity_activities WHERE tenant_id = :tenantId AND opportunity_id = :id`,
    { tenantId, id: r.id },
  );
  return mapOpp(r, { partyName, contactName, soNo, invNo, activityCount: Number(act?.cnt ?? 0) });
}

/** Resolve BOM + latest BOM DC linked from a quotation (stock path). */
async function resolveBomFlowFromQuote(
  deps: ImsDeps,
  tenantId: number,
  quotationId: string | null | undefined,
): Promise<{ bomId: string | null; bomNo: string | null; bomDcId: string | null; bomDcNo: string | null }> {
  const empty = { bomId: null, bomNo: null, bomDcId: null, bomDcNo: null };
  if (!quotationId) return empty;
  const bom = await one<{ id: string; doc_no: string }>(
    deps.db,
    `SELECT b.id, b.doc_no
     FROM ims_quotations q
     INNER JOIN ims_bom_docs b ON b.tenant_id = q.tenant_id AND b.id = q.converted_bom_id
     WHERE q.tenant_id = :tenantId AND q.id = :qid
     LIMIT 1`,
    { tenantId, qid: quotationId },
  ).catch(() => null);
  if (!bom) return empty;
  const dc = await one<{ id: string; doc_no: string }>(
    deps.db,
    `SELECT id, doc_no FROM ims_bom_dcs
     WHERE tenant_id = :tenantId AND bom_doc_id = :bomId
     ORDER BY updated_at DESC LIMIT 1`,
    { tenantId, bomId: bom.id },
  ).catch(() => null);
  return {
    bomId: bom.id,
    bomNo: bom.doc_no,
    bomDcId: dc?.id ?? null,
    bomDcNo: dc?.doc_no ?? null,
  };
}

/** Latest SO delivery challan for the order path. */
async function resolveSoDelivery(
  deps: ImsDeps,
  tenantId: number,
  salesOrderId: string | null | undefined,
): Promise<{ deliveryId: string | null; deliveryNo: string | null }> {
  if (!salesOrderId) return { deliveryId: null, deliveryNo: null };
  const dc = await one<{ id: string; doc_no: string }>(
    deps.db,
    `SELECT id, doc_no FROM ims_so_dcs
     WHERE tenant_id = :tenantId AND sales_order_id = :soId
     ORDER BY updated_at DESC LIMIT 1`,
    { tenantId, soId: salesOrderId },
  ).catch(() => null);
  return { deliveryId: dc?.id ?? null, deliveryNo: dc?.doc_no ?? null };
}

/**
 * After Quote → BOM: ensure linked open opportunities reference the quote and
 * lightly advance early stages (qualify→propose, propose→negotiate).
 */
export async function syncOpportunityAfterBomConvert(
  deps: ImsDeps,
  opts: {
    tenantId: number;
    actorUserId: number | null;
    actorName: string;
    quotationId: string;
    quoteNo: string;
    bomId: string;
    bomNo: string;
    partyId: string | null;
  },
): Promise<void> {
  const opps = await rows<Record<string, unknown>>(
    deps.db,
    `SELECT o.* FROM ims_crm_opportunities o
     WHERE o.tenant_id = :tenantId
       AND o.stage NOT IN ('won', 'lost')
       AND (
         o.primary_quotation_id = :qid
         OR (o.party_id IS NOT NULL AND o.party_id = :partyId AND o.primary_quotation_id IS NULL)
         OR EXISTS (
           SELECT 1 FROM ims_enquiry_quotations eq
           WHERE eq.tenant_id = o.tenant_id AND eq.enquiry_id = o.enquiry_id AND eq.quotation_id = :qid
         )
       )
     ORDER BY o.updated_at DESC
     LIMIT 20`,
    { tenantId: opts.tenantId, qid: opts.quotationId, partyId: opts.partyId },
  ).catch(() => [] as Record<string, unknown>[]);

  for (const opp of opps) {
    const stage = normalizeOppStage(opp.stage);
    const next = nextOppStageAfterBom(stage);
    const probability = next ? OPP_STAGE_PROBABILITY[next] : Number(opp.probability ?? 0);
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET
         primary_quotation_id = COALESCE(primary_quotation_id, :qid),
         primary_quote_no = COALESCE(NULLIF(primary_quote_no, ''), :qno),
         stage = COALESCE(:nextStage, stage),
         probability = CASE WHEN :nextStage IS NOT NULL THEN :probability ELSE probability END,
         next_action = CASE
           WHEN :nextStage IS NOT NULL THEN CONCAT('BOM ', :bomNo, ' created — follow stock / DC')
           ELSE next_action
         END
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        qid: opts.quotationId,
        qno: opts.quoteNo,
        nextStage: next,
        probability,
        bomNo: opts.bomNo,
        tenantId: opts.tenantId,
        id: opp.id,
      },
    );
    await exec(
      deps.db,
      `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, details, actor_user_id, actor_name)
       VALUES (:id, :tenantId, :oppId, 'note', 'internal', :summary, :details, :uid, :name)`,
      {
        id: randomUUID(),
        tenantId: opts.tenantId,
        oppId: opp.id,
        summary: `Quotation converted to BOM ${opts.bomNo}`,
        details: next ? `Stage advanced ${stage} → ${next}` : `BOM ${opts.bomId}`,
        uid: opts.actorUserId,
        name: opts.actorName,
      },
    ).catch(() => undefined);
  }
}

/**
 * After quotation is approved by customer/finance: light stage push toward verbal_commit.
 */
export async function syncOpportunityAfterQuoteApproved(
  deps: ImsDeps,
  opts: {
    tenantId: number;
    actorUserId: number | null;
    actorName: string;
    quotationId: string;
    quoteNo: string;
    partyId: string | null;
  },
): Promise<void> {
  const opps = await rows<Record<string, unknown>>(
    deps.db,
    `SELECT o.* FROM ims_crm_opportunities o
     WHERE o.tenant_id = :tenantId
       AND o.stage NOT IN ('won', 'lost')
       AND (
         o.primary_quotation_id = :qid
         OR (o.party_id IS NOT NULL AND o.party_id = :partyId AND o.primary_quotation_id IS NULL)
         OR EXISTS (
           SELECT 1 FROM ims_enquiry_quotations eq
           WHERE eq.tenant_id = o.tenant_id AND eq.enquiry_id = o.enquiry_id AND eq.quotation_id = :qid
         )
       )
     ORDER BY o.updated_at DESC
     LIMIT 20`,
    { tenantId: opts.tenantId, qid: opts.quotationId, partyId: opts.partyId },
  ).catch(() => [] as Record<string, unknown>[]);

  for (const opp of opps) {
    const stage = normalizeOppStage(opp.stage);
    const next = nextOppStageAfterQuoteApproved(stage);
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET
         primary_quotation_id = COALESCE(primary_quotation_id, :qid),
         primary_quote_no = COALESCE(NULLIF(primary_quote_no, ''), :qno),
         stage = COALESCE(:nextStage, stage),
         probability = CASE WHEN :nextStage IS NOT NULL THEN :probability ELSE probability END,
         next_action = CASE
           WHEN :nextStage IS NOT NULL THEN CONCAT('Quote ', :qno, ' approved — confirm order / SO')
           ELSE next_action
         END
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        qid: opts.quotationId,
        qno: opts.quoteNo,
        nextStage: next,
        probability: next ? OPP_STAGE_PROBABILITY[next] : Number(opp.probability ?? 0),
        tenantId: opts.tenantId,
        id: opp.id,
      },
    );
    await exec(
      deps.db,
      `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, details, actor_user_id, actor_name)
       VALUES (:id, :tenantId, :oppId, 'note', 'internal', :summary, :details, :uid, :name)`,
      {
        id: randomUUID(),
        tenantId: opts.tenantId,
        oppId: opp.id,
        summary: `Quotation ${opts.quoteNo} approved`,
        details: next ? `Stage advanced ${stage} → ${next}` : null,
        uid: opts.actorUserId,
        name: opts.actorName,
      },
    ).catch(() => undefined);
    if (next) {
      await fireAutomation(deps, opts.tenantId, "opportunity.stage_changed", "opportunity", String(opp.id), {
        stage: next,
        partyId: opp.party_id,
      }).catch(() => undefined);
    }
  }
}

function mapTicket(r: Record<string, unknown>, extras?: { partyName?: string; contactName?: string; contactPhone?: string }) {
  const slaDue = tsOf(r.sla_due_at as string | null);
  const status = String(r.status ?? "open");
  const breached = !!slaDue && !["resolved", "closed"].includes(status) && Date.parse(slaDue) < Date.now();
  return {
    id: String(r.id),
    ticketNo: String(r.ticket_no),
    subject: String(r.subject),
    description: String(r.description ?? ""),
    status,
    priority: String(r.priority ?? "normal"),
    category: String(r.category ?? "other"),
    engagement: r.engagement ? String(r.engagement) : null,
    channel: String(r.channel ?? "portal"),
    partyId: r.party_id ? String(r.party_id) : null,
    partyName: extras?.partyName ?? "",
    contactId: r.contact_id ? String(r.contact_id) : null,
    contactName: extras?.contactName ?? "",
    contactPhone: extras?.contactPhone ?? "",
    slaDueAt: slaDue,
    slaBreached: breached,
    assignedToName: String(r.assigned_to_name ?? ""),
    raisedByName: String(r.raised_by_name ?? ""),
    createdAt: tsOf(r.created_at as string) ?? "",
    updatedAt: tsOf(r.updated_at as string) ?? "",
  };
}

async function upsertCrmAccount(
  deps: ImsDeps,
  tenantId: number,
  partyId: string,
  patch: {
    industry?: string | null;
    website?: string | null;
    accountTier?: string | null;
    parentPartyId?: string | null;
    lifecycleStage?: string | null;
    notes?: string | null;
  },
) {
  await exec(
    deps.db,
    `INSERT INTO ims_crm_accounts (party_id, tenant_id, industry, website, account_tier, parent_party_id, lifecycle_stage, notes)
     VALUES (:partyId, :tenantId, :industry, :website, :tier, :parentId, :lifecycle, :notes)
     ON DUPLICATE KEY UPDATE
       industry = COALESCE(VALUES(industry), industry),
       website = COALESCE(VALUES(website), website),
       account_tier = COALESCE(VALUES(account_tier), account_tier),
       parent_party_id = VALUES(parent_party_id),
       lifecycle_stage = COALESCE(VALUES(lifecycle_stage), lifecycle_stage),
       notes = COALESCE(VALUES(notes), notes)`,
    {
      partyId,
      tenantId,
      industry: patch.industry ?? null,
      website: patch.website ?? null,
      tier: normalizeAccountTier(patch.accountTier ?? "B"),
      parentId: patch.parentPartyId ?? null,
      lifecycle: normalizeLifecycle(patch.lifecycleStage ?? "prospect"),
      notes: patch.notes ?? null,
    },
  );
}

export async function createOpportunityFromEnquiry(
  deps: ImsDeps,
  opts: {
    tenantId: number;
    enquiry: {
      id: string;
      enquiry_no: string;
      subject: string;
      party_id: string | null;
      customer_name: string;
      estimated_value: number;
      expected_close_date: string | null;
      owner_user_id: number | null;
      owner_name: string | null;
      primary_quotation_id: string | null;
      primary_quote_no: string | null;
      opportunity_id: string | null;
    };
    actorUserId: number | null;
    actorName: string | null;
    companyCode: string;
  },
): Promise<{ id: string; oppNo: string }> {
  if (opts.enquiry.opportunity_id) {
    const existing = await one<{ id: string; opp_no: string }>(
      deps.db,
      `SELECT id, opp_no FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`,
      { tenantId: opts.tenantId, id: opts.enquiry.opportunity_id },
    );
    if (existing) return { id: existing.id, oppNo: existing.opp_no };
  }
  const id = randomUUID();
  const oppNo = await nextDocNo(deps.db, opts.tenantId, "crm_opp", "OPP", todayISO(), opts.companyCode);
  await exec(
    deps.db,
    `INSERT INTO ims_crm_opportunities (
      id, tenant_id, opp_no, name, stage, party_id, enquiry_id, enquiry_no, amount, probability,
      expected_close_date, owner_user_id, owner_name, primary_quotation_id, primary_quote_no,
      created_by_user_id, created_by_name
    ) VALUES (
      :id, :tenantId, :oppNo, :name, 'verbal_commit', :partyId, :enquiryId, :enquiryNo, :amount, 80,
      :closeDate, :ownerId, :ownerName, :quoteId, :quoteNo, :actorId, :actorName
    )`,
    {
      id,
      tenantId: opts.tenantId,
      oppNo,
      name: opts.enquiry.subject || `Deal · ${opts.enquiry.enquiry_no}`,
      partyId: opts.enquiry.party_id,
      enquiryId: opts.enquiry.id,
      enquiryNo: opts.enquiry.enquiry_no,
      amount: money(opts.enquiry.estimated_value),
      closeDate: opts.enquiry.expected_close_date,
      ownerId: opts.enquiry.owner_user_id,
      ownerName: opts.enquiry.owner_name,
      quoteId: opts.enquiry.primary_quotation_id,
      quoteNo: opts.enquiry.primary_quote_no,
      actorId: opts.actorUserId,
      actorName: opts.actorName,
    },
  );
  await exec(
    deps.db,
    `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, actor_user_id, actor_name)
     VALUES (:id, :tenantId, :oppId, 'stage_change', 'internal', :summary, :actorId, :actorName)`,
    {
      id: randomUUID(),
      tenantId: opts.tenantId,
      oppId: id,
      summary: `Created from enquiry ${opts.enquiry.enquiry_no}`,
      actorId: opts.actorUserId,
      actorName: opts.actorName,
    },
  );
  return { id, oppNo };
}

export async function fireAutomation(
  deps: ImsDeps,
  tenantId: number,
  trigger: AutomationTrigger,
  entityType: string,
  entityId: string,
  context: Record<string, unknown>,
  dryRun = false,
) {
  const rules = await rows<{
    id: string;
    name: string;
    trigger_key: string;
    conditions_json: unknown;
    actions_json: unknown;
    priority: number;
  }>(
    deps.db,
    `SELECT id, name, trigger_key, conditions_json, actions_json, priority
     FROM ims_crm_automation_rules
     WHERE tenant_id = :tenantId AND active = 1 AND trigger_key = :trigger
     ORDER BY priority ASC, created_at ASC`,
    { tenantId, trigger },
  );
  const out: Array<{
    id: string;
    ruleId: string;
    ruleName: string;
    trigger: AutomationTrigger;
    status: "success" | "skipped" | "failed";
    summary: string;
    entityType: string;
    entityId: string;
    createdAt: string;
  }> = [];

  for (const rule of rules) {
    const conditions = json<Record<string, unknown> | null>(rule.conditions_json, null);
    if (!matchAutomationConditions(conditions, context)) {
      continue;
    }
    const actions = parseAutomationActions(json(rule.actions_json, []));
    const runId = randomUUID();
    const summaries: string[] = [];
    let status: "success" | "skipped" | "failed" = actions.length ? "success" : "skipped";
    try {
      if (!dryRun) {
        for (const action of actions) {
          if (action.kind === "notify_inapp") {
            const title = String(action.title ?? rule.name).slice(0, 160);
            const body = String(action.body ?? `CRM automation: ${trigger}`).slice(0, 400);
            const path = crmNoticePath(entityType, entityId);
            const href = `${deps.host.appHref}${path}`;
            const targetUserId =
              action.targetUserId != null && Number(action.targetUserId) > 0
                ? Number(action.targetUserId)
                : context.ownerUserId != null && Number(context.ownerUserId) > 0
                  ? Number(context.ownerUserId)
                  : null;
            try {
              if (typeof deps.host.notifyPublic === "function") {
                await deps.host.notifyPublic(tenantId, {
                  eventType: "activity.staff_major_event",
                  title,
                  body,
                  href,
                  entityType,
                  entityId,
                  dedupeKey: `crm-auto:${rule.id}:${entityType}:${entityId}:${trigger}`,
                  severity: trigger.includes("breach") || trigger.includes("overdue") ? "urgent" : "attention",
                  ...(targetUserId != null ? { targetUserId } : {}),
                  meta: { source: "ims_crm_automation", ruleId: rule.id, trigger },
                  expiresInHours: 336,
                });
              }
              summaries.push(`notify: ${title}`);
            } catch (err) {
              summaries.push(`notify failed: ${err instanceof Error ? err.message : "error"}`);
            }
          } else if (action.kind === "create_service_ticket" && context.partyId) {
            const settings = await getSettings(deps, tenantId);
            const ticketId = randomUUID();
            const ticketNo = await nextDocNo(deps.db, tenantId, "ticket", "TKT", todayISO(), docSeriesCode(settings));
            const hours = Number(action.slaHours ?? settings.moduleConfigs.crm.serviceSlaHours ?? 24);
            await exec(
              deps.db,
              `INSERT INTO ims_tickets (
                id, tenant_id, ticket_no, subject, category, engagement, priority, status, description,
                party_id, channel, ticket_kind, sla_due_at, raised_by_name
              ) VALUES (
                :id, :tenantId, :ticketNo, :subject, 'other', 'gsr', 'normal', 'open', :desc,
                :partyId, 'portal', 'customer', DATE_ADD(NOW(), INTERVAL :hours HOUR), 'CRM Automation'
              )`,
              {
                id: ticketId,
                tenantId,
                ticketNo,
                subject: String(action.subject ?? `Auto: ${rule.name}`),
                desc: String(action.body ?? `Triggered by ${trigger}`),
                partyId: context.partyId,
                hours,
              },
            );
            summaries.push(`service ticket ${ticketNo}`);
          } else if (action.kind === "set_stage" && entityType === "opportunity" && action.stage) {
            const stage = normalizeOppStage(action.stage);
            await exec(deps.db, `UPDATE ims_crm_opportunities SET stage = :stage, probability = :prob WHERE tenant_id = :tenantId AND id = :id`, {
              stage,
              prob: OPP_STAGE_PROBABILITY[stage],
              tenantId,
              id: entityId,
            });
            summaries.push(`stage → ${stage}`);
          } else if (action.kind === "assign_owner") {
            let ownerId = action.ownerUserId != null ? Number(action.ownerUserId) : NaN;
            let ownerName = String(action.ownerName ?? "").trim();
            if (!Number.isFinite(ownerId) || ownerId <= 0) {
              const poolRaw = Array.isArray(action.ownerPool) ? action.ownerPool : [];
              const pool = poolRaw
                .map((p) => {
                  if (!p || typeof p !== "object") return null;
                  const uid = Number((p as { userId?: unknown }).userId);
                  const name = String((p as { name?: unknown }).name ?? "").trim();
                  return Number.isFinite(uid) && uid > 0 ? { userId: uid, name: name || `User ${uid}` } : null;
                })
                .filter((p): p is { userId: number; name: string } => !!p);
              const picked = pickRoundRobinOwner(pool, `${rule.id}:${entityId}`);
              if (picked) {
                ownerId = picked.userId;
                ownerName = picked.name;
              }
            }
            if (Number.isFinite(ownerId) && ownerId > 0) {
              if (entityType === "opportunity") {
                await exec(
                  deps.db,
                  `UPDATE ims_crm_opportunities SET owner_user_id = :ownerId, owner_name = COALESCE(NULLIF(:ownerName, ''), owner_name)
                   WHERE tenant_id = :tenantId AND id = :id`,
                  { ownerId, ownerName, tenantId, id: entityId },
                );
              } else if (entityType === "enquiry") {
                await exec(
                  deps.db,
                  `UPDATE ims_enquiries SET owner_user_id = :ownerId, owner_name = COALESCE(NULLIF(:ownerName, ''), owner_name)
                   WHERE tenant_id = :tenantId AND id = :id`,
                  { ownerId, ownerName, tenantId, id: entityId },
                ).catch(() => undefined);
              }
              summaries.push(`assign owner ${ownerId}${ownerName ? ` (${ownerName})` : ""}`);
            } else {
              summaries.push("assign_owner skipped (no owner)");
            }
          } else if (action.kind === "send_whatsapp_template") {
            const rawPhone = String(action.phone ?? context.phone ?? context.mobile ?? "").trim();
            const phone = normalizeImsWhatsAppPhone(rawPhone);
            const kind = (String(action.reminderKind ?? "followup") as CrmWaReminderKind) || "followup";
            const message = String(
              action.message ??
                action.body ??
                waReminderText(kind, {
                  partyName: String(context.partyName ?? ""),
                  title: String(context.title ?? context.invoiceNo ?? context.oppNo ?? entityId),
                  meta: String(context.meta ?? ""),
                }),
            ).trim();
            if (!phone || phone.length < 10) {
              summaries.push("whatsapp skipped (no phone)");
            } else if (!deps.host.sendWhatsApp) {
              summaries.push(`whatsapp link ${waMeUrl(phone, message).slice(0, 48)}`);
            } else {
              const sent = await deps.host
                .sendWhatsApp(null, tenantId, {
                  phones: [phone],
                  message,
                  kind: String(action.templateKey ?? "ims.crm.reminder"),
                  entityId,
                  refNo: String(context.refNo ?? context.invoiceNo ?? context.oppNo ?? ""),
                })
                .catch((err) => ({
                  delivered: false,
                  via: "whatsapp_link",
                  sent: [] as string[],
                  errors: [] as Array<{ phone?: string; error: string }>,
                  error: err instanceof Error ? err.message : "send failed",
                  hint: undefined as string | undefined,
                }));
              summaries.push(
                sent.delivered
                  ? `whatsapp ${sent.via}`
                  : `whatsapp fallback (${sent.error ?? sent.hint ?? "link"})`,
              );
            }
          } else if (action.kind === "send_email_template") {
            const to = String(action.to ?? context.email ?? "").trim();
            const subject = String(action.subject ?? action.title ?? `CRM · ${trigger}`).slice(0, 200);
            const body = String(
              action.body ?? action.message ?? `Automation “${rule.name}” fired for ${entityType} ${entityId}.`,
            ).slice(0, 4000);
            if (!to || !to.includes("@")) {
              summaries.push("email skipped (no address)");
            } else if (typeof deps.host.sendEmail !== "function") {
              summaries.push("email queued (no host.sendEmail)");
            } else {
              const sent = await deps.host
                .sendEmail(null, tenantId, {
                  entityType: `crm.${entityType}`,
                  entityId,
                  refNo: String(context.refNo ?? context.invoiceNo ?? context.oppNo ?? ""),
                  to,
                  subject,
                  body,
                  kind: String(action.templateKey ?? "ims.crm.email"),
                  meta: { source: "ims_crm_automation", ruleId: rule.id, trigger },
                })
                .catch((err) => ({
                  delivered: false,
                  via: "failed",
                  error: err instanceof Error ? err.message : "send failed",
                }));
              summaries.push(sent.delivered ? `email ${sent.via}` : `email failed (${sent.error ?? "undelivered"})`);
            }
          } else if (action.kind === "create_field_task") {
            const partyId = context.partyId ? String(context.partyId) : null;
            if (partyId) {
              const taskId = randomUUID();
              const title = String(action.title ?? `CRM follow-up · ${rule.name}`).slice(0, 200);
              await exec(
                deps.db,
                `INSERT INTO ims_field_tasks (
                   id, tenant_id, title, task_type, status, priority, party_id, party_name, due_on, notes, created_by_name
                 ) VALUES (
                   :id, :tenantId, :title, 'follow_up', 'open', 'normal', :partyId, :partyName, CURDATE(), :notes, 'CRM Automation'
                 )`,
                {
                  id: taskId,
                  tenantId,
                  title,
                  partyId,
                  partyName: String(context.partyName ?? "").slice(0, 200) || null,
                  notes: String(action.body ?? `Triggered by ${trigger}`).slice(0, 2000),
                },
              ).catch(() => undefined);
              summaries.push(`field task ${taskId.slice(0, 8)}`);
            } else {
              summaries.push("field task skipped (no party)");
            }
          } else {
            summaries.push(action.kind);
          }
        }
        await exec(
          deps.db,
          `INSERT INTO ims_crm_automation_runs (
            id, tenant_id, rule_id, rule_name, trigger_key, entity_type, entity_id, status, detail, actions_json
          ) VALUES (
            :id, :tenantId, :ruleId, :ruleName, :trigger, :entityType, :entityId, :status, :detail, :actions
          )`,
          {
            id: runId,
            tenantId,
            ruleId: rule.id,
            ruleName: rule.name,
            trigger,
            entityType,
            entityId,
            status: status === "success" ? "ok" : status,
            detail: summaries.join("; ").slice(0, 500),
            actions: JSON.stringify(actions),
          },
        );
      } else {
        summaries.push(`dry-run: ${actions.map((a) => a.kind).join(", ") || "no actions"}`);
      }
    } catch (err) {
      status = "failed";
      summaries.push(err instanceof Error ? err.message : "failed");
      if (!dryRun) {
        await exec(
          deps.db,
          `INSERT INTO ims_crm_automation_runs (
            id, tenant_id, rule_id, rule_name, trigger_key, entity_type, entity_id, status, detail, actions_json
          ) VALUES (
            :id, :tenantId, :ruleId, :ruleName, :trigger, :entityType, :entityId, 'failed', :detail, :actions
          )`,
          {
            id: runId,
            tenantId,
            ruleId: rule.id,
            ruleName: rule.name,
            trigger,
            entityType,
            entityId,
            detail: summaries.join("; ").slice(0, 500),
            actions: JSON.stringify(actions),
          },
        ).catch(() => undefined);
      }
    }
    out.push({
      id: runId,
      ruleId: rule.id,
      ruleName: rule.name,
      trigger,
      status,
      summary: summaries.join("; ") || "matched",
      entityType,
      entityId,
      createdAt: new Date().toISOString(),
    });
  }
  return out;
}

const AccountInput = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  contactPerson: optText(120),
  mobile: optText(40),
  email: optText(180),
  gstin: optText(20),
  city: optText(120),
  state: optText(80),
  address: optText(500),
  industry: optText(80),
  website: optText(240),
  accountTier: z.enum(ACCOUNT_TIERS).nullable().optional(),
  parentPartyId: optText(36),
  lifecycleStage: z.enum(ACCOUNT_LIFECYCLES).optional(),
  accountManagerId: z.number().int().positive().nullable().optional(),
  tags: z.array(z.string().trim().max(40)).max(20).optional(),
  notes: optText(4000),
  kind: z.enum(["customer", "both"]).optional(),
});

const CustomFieldValuesInput = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

const ContactInput = z.object({
  partyId: z.string().uuid(),
  name: z.string().trim().min(2).max(160),
  phone: optText(40),
  email: optText(180),
  title: optText(120),
  decisionRole: z.enum(CONTACT_DECISION_ROLES).nullable().optional(),
  isPrimary: z.boolean().optional(),
  whatsappOptIn: z.boolean().optional(),
  notes: optText(2000),
  customFields: CustomFieldValuesInput.optional(),
});

const OppInput = z.object({
  name: z.string().trim().min(2).max(240),
  partyId: z.string().uuid(),
  primaryContactId: z.string().uuid().nullable().optional(),
  enquiryId: optText(64),
  stage: z.enum(OPPORTUNITY_STAGES).optional(),
  amount: z.coerce.number().min(0).max(1e12).optional(),
  probability: z.coerce.number().int().min(0).max(100).optional(),
  expectedClose: isoDate.nullable().optional(),
  ownerUserId: z.number().int().positive().nullable().optional(),
  nextAction: optText(240),
  nextFollowUpAt: z.string().datetime({ offset: true }).nullable().optional().or(z.string().max(40).nullable().optional()),
  lostReason: optText(160),
  customFields: CustomFieldValuesInput.optional(),
});

/** Idempotent starter rules for a tenant (WhatsApp/field/ERP CRM, not a Salesforce clone). */
async function loadOwnerPool(
  deps: ImsDeps,
  tenantId: number,
  actor?: { userId: number | null; name: string | null },
): Promise<Array<{ userId: number; name: string }>> {
  if (!actor?.userId || typeof deps.host.users !== "function") return [];
  try {
    const users = await deps.host.users({
      tenantId,
      userId: actor.userId,
      role: "staff",
      name: actor.name ?? null,
      email: null,
    });
    return users
      .filter((u) => u.userId > 0 && u.role !== "viewer")
      .map((u) => ({ userId: u.userId, name: u.name || u.email || `User ${u.userId}` }))
      .slice(0, 24);
  } catch {
    return [];
  }
}

export async function ensureDefaultAutomationRules(
  deps: ImsDeps,
  tenantId: number,
  actor?: { userId: number | null; name: string | null },
): Promise<number> {
  const existing = await one<{ n: number }>(
    deps.db,
    `SELECT COUNT(*) AS n FROM ims_crm_automation_rules WHERE tenant_id = :tenantId`,
    { tenantId },
  );
  const ownerPool = await loadOwnerPool(deps, tenantId, actor);

  if (Number(existing?.n ?? 0) > 0) {
    // Idempotent: ensure at least one assign_owner round-robin seed exists for mature tenants.
    const hasAssign = await one<{ n: number }>(
      deps.db,
      `SELECT COUNT(*) AS n FROM ims_crm_automation_rules
       WHERE tenant_id = :tenantId AND actions_json LIKE '%assign_owner%'`,
      { tenantId },
    ).catch(() => ({ n: 0 }));
    if (Number(hasAssign?.n ?? 0) === 0 && ownerPool.length) {
      await exec(
        deps.db,
        `INSERT INTO ims_crm_automation_rules (
          id, tenant_id, name, trigger_key, conditions_json, actions_json, active, priority, created_by_user_id, created_by_name
        ) VALUES (
          :id, :tenantId, :name, :trigger, :conditions, :actions, 1, :priority, :actorId, :actorName
        )`,
        {
          id: randomUUID(),
          tenantId,
          name: "Round-robin new enquiry owner",
          trigger: "enquiry.created",
          conditions: JSON.stringify(null),
          actions: JSON.stringify([{ kind: "assign_owner", ownerPool }, { kind: "notify_inapp", title: "New enquiry assigned" }]),
          priority: 15,
          actorId: actor?.userId ?? null,
          actorName: actor?.name ?? "System",
        },
      );
      return 1;
    }
    return 0;
  }

  const seeds: Array<{
    name: string;
    trigger: AutomationTrigger;
    conditions: Record<string, unknown> | null;
    actions: Array<Record<string, unknown>>;
    priority: number;
  }> = [
    {
      name: "Notify on new enquiry",
      trigger: "enquiry.created",
      conditions: null,
      actions: [
        ...(ownerPool.length ? [{ kind: "assign_owner", ownerPool }] : []),
        { kind: "notify_inapp", title: "New enquiry", body: "A new lead landed in IMS CRM." },
      ],
      priority: 10,
    },
    {
      name: "Ack SLA breach → in-app alert",
      trigger: "ack.sla_breach",
      conditions: null,
      actions: [{ kind: "notify_inapp", title: "Ack SLA breached", body: "Acknowledge the enquiry now." }],
      priority: 20,
    },
    {
      name: "Overdue follow-up → WhatsApp + alert",
      trigger: "followup.overdue",
      conditions: null,
      actions: [
        { kind: "notify_inapp", title: "Follow-up overdue", body: "Call or WhatsApp the prospect today." },
        { kind: "send_whatsapp_template", reminderKind: "followup", templateKey: "ims.crm.followup" },
      ],
      priority: 30,
    },
    {
      name: "Service SLA breach → ticket note",
      trigger: "service.sla_breach",
      conditions: null,
      actions: [{ kind: "notify_inapp", title: "Service SLA breached", body: "Customer ticket needs attention." }],
      priority: 40,
    },
    {
      name: "Invoice overdue → collections nudge",
      trigger: "invoice.overdue",
      conditions: null,
      actions: [
        { kind: "notify_inapp", title: "Invoice overdue", body: "Collect payment or log an AR promise." },
        { kind: "create_field_task", title: "Collections visit / call", body: "Overdue invoice — confirm payment plan." },
        { kind: "send_whatsapp_template", reminderKind: "collections", templateKey: "ims.crm.collections" },
      ],
      priority: 50,
    },
  ];

  for (const seed of seeds) {
    await exec(
      deps.db,
      `INSERT INTO ims_crm_automation_rules (
        id, tenant_id, name, trigger_key, conditions_json, actions_json, active, priority, created_by_user_id, created_by_name
      ) VALUES (
        :id, :tenantId, :name, :trigger, :conditions, :actions, 1, :priority, :actorId, :actorName
      )`,
      {
        id: randomUUID(),
        tenantId,
        name: seed.name,
        trigger: seed.trigger,
        conditions: JSON.stringify(seed.conditions),
        actions: JSON.stringify(seed.actions),
        priority: seed.priority,
        actorId: actor?.userId ?? null,
        actorName: actor?.name ?? "System",
      },
    );
  }
  return seeds.length;
}

export function registerCrm(router: Router, deps: ImsDeps): void {
  /* ---------- Accounts ---------- */
  router.get("/crm/accounts", async (req, res) => {
    requireAnyPerm(res, ["crmAccounts", "enquiries", "sales", "suppliers"]);
    const actor = actorOf(res);
    const q = qstr(req.query.q, 80);
    const tier = qstr(req.query.tier, 8);
    const lifecycle = qstr(req.query.lifecycle, 24);
    const where = [`p.tenant_id = :tenantId`, `p.kind IN ('customer','both')`, `p.active = 1`];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };
    if (q) {
      where.push(`(p.name LIKE :q OR p.mobile LIKE :q OR p.email LIKE :q OR p.gstin LIKE :q)`);
      params.q = likeOf(q);
    }
    if (tier) {
      where.push(`COALESCE(c.account_tier, 'B') = :tier`);
      params.tier = tier.toUpperCase();
    }
    if (lifecycle) {
      where.push(`COALESCE(c.lifecycle_stage, 'prospect') = :lifecycle`);
      params.lifecycle = lifecycle;
    }
    const list = await rows<{ id: string }>(
      deps.db,
      `SELECT p.id
       FROM jbt_parties p
       LEFT JOIN ims_crm_accounts c ON c.party_id = p.id AND c.tenant_id = p.tenant_id
       WHERE ${where.join(" AND ")}
       ORDER BY p.name ASC
       LIMIT 500`,
      params,
    );
    const accounts = [];
    for (const row of list) accounts.push(await mapAccount(deps, actor.tenantId, row.id));
    res.json({ accounts });
  });

  router.get("/crm/accounts/:partyId", async (req, res) => {
    requireAnyPerm(res, ["crmAccounts", "enquiries", "sales", "suppliers"]);
    const account = await mapAccount(deps, actorOf(res).tenantId, String(req.params.partyId));
    res.json({ account });
  });

  router.post("/crm/accounts", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const body = parse(AccountInput.extend({ name: z.string().trim().min(2).max(200) }), req.body);
    const id = randomUUID();
    await tx(deps.db, async (conn) => {
      await exec(
        conn,
        `INSERT INTO jbt_parties (
          id, tenant_id, kind, name, contact_person, mobile, email, gstin, city, state, address,
          account_manager_id, tags, notes, active, created_by
        ) VALUES (
          :id, :tenantId, :kind, :name, :contact, :mobile, :email, :gstin, :city, :state, :address,
          :mgrId, :tags, :notes, 1, :createdBy
        )`,
        {
          id,
          tenantId: actor.tenantId,
          kind: body.kind ?? "customer",
          name: body.name,
          contact: body.contactPerson ?? null,
          mobile: body.mobile ?? null,
          email: body.email ?? null,
          gstin: body.gstin ?? null,
          city: body.city ?? null,
          state: body.state ?? null,
          address: body.address ?? null,
          mgrId: body.accountManagerId ?? actor.userId,
          tags: body.tags?.length ? body.tags.join(",") : null,
          notes: body.notes ?? null,
          createdBy: actor.userId,
        },
      );
    });
    await upsertCrmAccount(deps, actor.tenantId, id, body);
    await syncBosPartyProjection(deps.db as never, actor.tenantId, id).catch(() => undefined);
    await recordEvent(deps, actor, {
      type: "crm.account.create",
      entityType: "party",
      entityId: id,
      summary: `CRM account created: ${body.name}`,
      payload: { name: body.name },
    });
    res.status(201).json({ account: await mapAccount(deps, actor.tenantId, id) });
  });

  router.patch("/crm/accounts/:partyId", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const partyId = String(req.params.partyId);
    await loadParty(deps, actor.tenantId, partyId);
    const body = parse(AccountInput, req.body);
    const sets: string[] = [];
    const params: Record<string, unknown> = { tenantId: actor.tenantId, id: partyId };
    const map: Array<[keyof typeof body, string]> = [
      ["name", "name"],
      ["contactPerson", "contact_person"],
      ["mobile", "mobile"],
      ["email", "email"],
      ["gstin", "gstin"],
      ["city", "city"],
      ["state", "state"],
      ["address", "address"],
      ["notes", "notes"],
      ["kind", "kind"],
    ];
    for (const [k, col] of map) {
      if (body[k] !== undefined) {
        sets.push(`${col} = :${col}`);
        params[col] = body[k];
      }
    }
    if (body.accountManagerId !== undefined) {
      sets.push(`account_manager_id = :mgrId`);
      params.mgrId = body.accountManagerId;
    }
    if (body.tags) {
      sets.push(`tags = :tags`);
      params.tags = body.tags.join(",");
    }
    if (sets.length) {
      await exec(deps.db, `UPDATE jbt_parties SET ${sets.join(", ")} WHERE tenant_id = :tenantId AND id = :id`, params);
    }
    await upsertCrmAccount(deps, actor.tenantId, partyId, body);
    await syncBosPartyProjection(deps.db as never, actor.tenantId, partyId).catch(() => undefined);
    res.json({ account: await mapAccount(deps, actor.tenantId, partyId) });
  });

  /* ---------- Contacts ---------- */
  router.get("/crm/contacts", async (req, res) => {
    requireAnyPerm(res, ["crmAccounts", "enquiries", "crmOpportunities"]);
    const actor = actorOf(res);
    const partyId = qstr(req.query.partyId, 36);
    const q = qstr(req.query.q, 80);
    const where = [`c.tenant_id = :tenantId`, `c.active = 1`];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };
    if (partyId) {
      where.push(`c.party_id = :partyId`);
      params.partyId = partyId;
    }
    if (q) {
      where.push(`(c.full_name LIKE :q OR c.phone LIKE :q OR c.email LIKE :q)`);
      params.q = likeOf(q);
    }
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT c.*, p.name AS party_name
       FROM ims_crm_contacts c
       LEFT JOIN jbt_parties p ON p.id = c.party_id AND p.tenant_id = c.tenant_id
       WHERE ${where.join(" AND ")}
       ORDER BY c.is_primary DESC, c.full_name ASC
       LIMIT 500`,
      params,
    );
    res.json({ contacts: list.map((r) => mapContact(r, String(r.party_name ?? ""))) });
  });

  router.get("/crm/contacts/:id", async (req, res) => {
    requireAnyPerm(res, ["crmAccounts", "enquiries", "crmOpportunities"]);
    const actor = actorOf(res);
    const row = await one<Record<string, unknown>>(
      deps.db,
      `SELECT c.*, p.name AS party_name FROM ims_crm_contacts c
       LEFT JOIN jbt_parties p ON p.id = c.party_id AND p.tenant_id = c.tenant_id
       WHERE c.tenant_id = :tenantId AND c.id = :id`,
      { tenantId: actor.tenantId, id: String(req.params.id) },
    );
    if (!row) throw notFound("Contact");
    res.json({ contact: mapContact(row, String(row.party_name ?? "")) });
  });

  router.post("/crm/contacts", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const body = parse(ContactInput, req.body);
    await loadParty(deps, actor.tenantId, body.partyId);
    const phoneNorm = normalizePhone(body.phone);
    if (phoneNorm) {
      const dup = await one<{ id: string }>(
        deps.db,
        `SELECT id FROM ims_crm_contacts WHERE tenant_id = :tenantId AND phone_norm = :phone AND active = 1 LIMIT 1`,
        { tenantId: actor.tenantId, phone: phoneNorm },
      );
      if (dup) throw new ImsError(409, "A contact with this phone already exists", [`Existing contact: ${dup.id}`], "CONTACT_DUP");
    }
    const id = randomUUID();
    const customFieldsJson = await customFieldsJsonFor(deps, actor.tenantId, "contact", body.customFields ?? {});
    if (body.isPrimary) {
      await exec(deps.db, `UPDATE ims_crm_contacts SET is_primary = 0 WHERE tenant_id = :tenantId AND party_id = :partyId`, {
        tenantId: actor.tenantId,
        partyId: body.partyId,
      });
    }
    await exec(
      deps.db,
      `INSERT INTO ims_crm_contacts (
        id, tenant_id, party_id, full_name, title, decision_role, phone, phone_norm, email,
        whatsapp_opt_in, is_primary, notes, custom_fields_json, created_by_user_id, created_by_name
      ) VALUES (
        :id, :tenantId, :partyId, :name, :title, :role, :phone, :phoneNorm, :email,
        :wa, :primary, :notes, :customFieldsJson, :actorId, :actorName
      )`,
      {
        id,
        customFieldsJson,
        tenantId: actor.tenantId,
        partyId: body.partyId,
        name: body.name,
        title: body.title ?? null,
        role: normalizeDecisionRole(body.decisionRole ?? "user"),
        phone: body.phone ?? null,
        phoneNorm,
        email: body.email ?? null,
        wa: body.whatsappOptIn === false ? 0 : 1,
        primary: body.isPrimary ? 1 : 0,
        notes: body.notes ?? null,
        actorId: actor.userId,
        actorName: actorName(actor),
      },
    );
    const row = await one<Record<string, unknown>>(deps.db, `SELECT c.*, p.name AS party_name FROM ims_crm_contacts c LEFT JOIN jbt_parties p ON p.id = c.party_id AND p.tenant_id = c.tenant_id WHERE c.id = :id`, { id });
    res.status(201).json({ contact: mapContact(row!, String(row?.party_name ?? "")) });
  });

  router.patch("/crm/contacts/:id", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_contacts WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Contact");
    const body = parse(ContactInput.partial().extend({ partyId: z.string().uuid().optional() }), req.body);
    const customFieldsJson =
      body.customFields !== undefined ? await customFieldsJsonFor(deps, actor.tenantId, "contact", body.customFields) : null;
    if (body.isPrimary) {
      await exec(deps.db, `UPDATE ims_crm_contacts SET is_primary = 0 WHERE tenant_id = :tenantId AND party_id = :partyId`, {
        tenantId: actor.tenantId,
        partyId: body.partyId ?? existing.party_id,
      });
    }
    await exec(
      deps.db,
      `UPDATE ims_crm_contacts SET
        full_name = COALESCE(:name, full_name),
        title = COALESCE(:title, title),
        decision_role = COALESCE(:role, decision_role),
        phone = COALESCE(:phone, phone),
        phone_norm = COALESCE(:phoneNorm, phone_norm),
        email = COALESCE(:email, email),
        whatsapp_opt_in = COALESCE(:wa, whatsapp_opt_in),
        is_primary = COALESCE(:primary, is_primary),
        notes = COALESCE(:notes, notes),
        custom_fields_json = COALESCE(:customFieldsJson, custom_fields_json)
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        tenantId: actor.tenantId,
        id,
        customFieldsJson,
        name: body.name ?? null,
        title: body.title ?? null,
        role: body.decisionRole ? normalizeDecisionRole(body.decisionRole) : null,
        phone: body.phone ?? null,
        phoneNorm: body.phone !== undefined ? normalizePhone(body.phone) : null,
        email: body.email ?? null,
        wa: body.whatsappOptIn === undefined ? null : body.whatsappOptIn ? 1 : 0,
        primary: body.isPrimary === undefined ? null : body.isPrimary ? 1 : 0,
        notes: body.notes ?? null,
      },
    );
    const row = await one<Record<string, unknown>>(deps.db, `SELECT c.*, p.name AS party_name FROM ims_crm_contacts c LEFT JOIN jbt_parties p ON p.id = c.party_id AND p.tenant_id = c.tenant_id WHERE c.id = :id`, { id });
    res.json({ contact: mapContact(row!, String(row?.party_name ?? "")) });
  });

  router.delete("/crm/contacts/:id", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    await exec(deps.db, `UPDATE ims_crm_contacts SET active = 0 WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id: String(req.params.id),
    });
    res.status(204).end();
  });

  /* ---------- Opportunities ---------- */
  router.get("/crm/opportunities", async (req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "enquiries", "sales"]);
    const actor = actorOf(res);
    const stage = qstr(req.query.stage, 32);
    const partyId = qstr(req.query.partyId, 36);
    const q = qstr(req.query.q, 80);
    const openOnly = String(req.query.openOnly ?? "") === "true" || String(req.query.openOnly ?? "") === "1";
    const where = [`o.tenant_id = :tenantId`];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };
    if (stage) {
      where.push(`o.stage = :stage`);
      params.stage = stage;
    }
    if (partyId) {
      where.push(`o.party_id = :partyId`);
      params.partyId = partyId;
    }
    if (openOnly) where.push(`o.stage IN ('qualify','propose','negotiate','verbal_commit')`);
    if (q) {
      where.push(`(o.name LIKE :q OR o.opp_no LIKE :q)`);
      params.q = likeOf(q);
    }
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT o.* FROM ims_crm_opportunities o WHERE ${where.join(" AND ")} ORDER BY o.updated_at DESC LIMIT 500`,
      params,
    );
    const opportunities = [];
    for (const r of list) opportunities.push(await enrichOpp(deps, actor.tenantId, r));
    res.json({ opportunities });
  });

  router.get("/crm/opportunities/:id", async (req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "enquiries", "sales"]);
    const actor = actorOf(res);
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id: String(req.params.id),
    });
    if (!row) throw notFound("Opportunity");
    const opportunity = await enrichOpp(deps, actor.tenantId, row);
    const acts = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_crm_opportunity_activities WHERE tenant_id = :tenantId AND opportunity_id = :id ORDER BY created_at DESC LIMIT 100`,
      { tenantId: actor.tenantId, id: row.id },
    );
    const visitCount = opportunity.enquiryId
      ? Number(
          (
            await one<{ cnt: number }>(deps.db, `SELECT COUNT(*) AS cnt FROM ims_enquiry_site_visits WHERE tenant_id = :tenantId AND enquiry_id = :id`, {
              tenantId: actor.tenantId,
              id: opportunity.enquiryId,
            })
          )?.cnt ?? 0,
        )
      : 0;
    const bomFlow = await resolveBomFlowFromQuote(deps, actor.tenantId, opportunity.quotationId);
    const soDelivery = await resolveSoDelivery(deps, actor.tenantId, opportunity.salesOrderId);
    const documentFlow = toFlowLinks(
      buildDocumentFlow({
        enquiryId: opportunity.enquiryId,
        enquiryNo: opportunity.enquiryNo,
        hasSiteVisit: visitCount > 0,
        quotationId: opportunity.quotationId,
        quotationNo: opportunity.quoteNo,
        opportunityId: opportunity.id,
        opportunityNo: opportunity.oppNo,
        bomId: bomFlow.bomId,
        bomNo: bomFlow.bomNo,
        bomDcId: bomFlow.bomDcId,
        bomDcNo: bomFlow.bomDcNo,
        salesOrderId: opportunity.salesOrderId,
        salesOrderNo: opportunity.salesOrderNo,
        deliveryId: soDelivery.deliveryId,
        deliveryNo: soDelivery.deliveryNo,
        invoiceId: opportunity.invoiceId,
        invoiceNo: opportunity.invoiceNo,
      }),
    );
    res.json({
      opportunity,
      activities: acts.map((a) => ({
        id: String(a.id),
        opportunityId: String(a.opportunity_id),
        kind: String(a.kind),
        summary: String(a.summary),
        details: String(a.details ?? ""),
        actorName: String(a.actor_name ?? ""),
        createdAt: tsOf(a.created_at as string) ?? "",
      })),
      documentFlow,
    });
  });

  router.post("/crm/opportunities", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const body = parse(OppInput, req.body);
    await loadParty(deps, actor.tenantId, body.partyId);
    const settings = await getSettings(deps, actor.tenantId);
    const id = randomUUID();
    const stage = normalizeOppStage(body.stage ?? "qualify");
    const oppNo = await nextDocNo(deps.db, actor.tenantId, "crm_opp", "OPP", todayISO(), docSeriesCode(settings));
    let enquiryNo: string | null = null;
    if (body.enquiryId) {
      const enq = await one<{ enquiry_no: string }>(deps.db, `SELECT enquiry_no FROM ims_enquiries WHERE tenant_id = :tenantId AND id = :id`, {
        tenantId: actor.tenantId,
        id: body.enquiryId,
      });
      enquiryNo = enq?.enquiry_no ?? null;
    }
    const customFieldsJson = await customFieldsJsonFor(deps, actor.tenantId, "opportunity", body.customFields ?? {});
    await exec(
      deps.db,
      `INSERT INTO ims_crm_opportunities (
        id, tenant_id, opp_no, name, stage, party_id, primary_contact_id, enquiry_id, enquiry_no,
        amount, probability, expected_close_date, owner_user_id, owner_name, next_action, next_follow_up_at,
        custom_fields_json, created_by_user_id, created_by_name
      ) VALUES (
        :id, :tenantId, :oppNo, :name, :stage, :partyId, :contactId, :enquiryId, :enquiryNo,
        :amount, :prob, :closeDate, :ownerId, :ownerName, :nextAction, :nextFu,
        :customFieldsJson, :actorId, :actorName
      )`,
      {
        id,
        customFieldsJson,
        tenantId: actor.tenantId,
        oppNo,
        name: body.name,
        stage,
        partyId: body.partyId,
        contactId: body.primaryContactId ?? null,
        enquiryId: body.enquiryId ?? null,
        enquiryNo,
        amount: body.amount ?? 0,
        prob: body.probability ?? OPP_STAGE_PROBABILITY[stage],
        closeDate: body.expectedClose ?? null,
        ownerId: body.ownerUserId ?? actor.userId,
        ownerName: actorName(actor),
        nextAction: body.nextAction ?? null,
        nextFu: body.nextFollowUpAt ?? null,
        actorId: actor.userId,
        actorName: actorName(actor),
      },
    );
    if (body.enquiryId) {
      await exec(deps.db, `UPDATE ims_enquiries SET opportunity_id = :oppId, opportunity_no = :oppNo WHERE tenant_id = :tenantId AND id = :id`, {
        oppId: id,
        oppNo,
        tenantId: actor.tenantId,
        id: body.enquiryId,
      });
    }
    await fireAutomation(deps, actor.tenantId, "opportunity.stage_changed", "opportunity", id, {
      stage,
      partyId: body.partyId,
    }).catch(() => undefined);
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE id = :id`, { id });
    res.status(201).json({ opportunity: await enrichOpp(deps, actor.tenantId, row!) });
  });

  router.patch("/crm/opportunities/:id", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Opportunity");
    const body = parse(OppInput.partial(), req.body);
    if (body.stage) {
      const check = validateOppStageTransition(normalizeOppStage(body.stage), {
        lostReason: body.lostReason ?? (existing.lost_reason == null ? null : String(existing.lost_reason)),
      });
      if (!check.ok) throw new ImsError(400, check.reason);
    }
    const stage = body.stage ? normalizeOppStage(body.stage) : null;
    if (stage && stage !== existing.stage) {
      const crmCfg = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
      if (crmCfg.playbooksEnabled && crmCfg.playbookEnforceChecklist && stage !== "lost") {
        await assertPlaybookCompleteForOpp(
          deps,
          actor.tenantId,
          { stage: String(existing.stage), playbook_progress_json: existing.playbook_progress_json },
          true,
        );
      }
    }
    const customFieldsJson =
      body.customFields !== undefined ? await customFieldsJsonFor(deps, actor.tenantId, "opportunity", body.customFields) : null;
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET
        custom_fields_json = COALESCE(:customFieldsJson, custom_fields_json),
        name = COALESCE(:name, name),
        party_id = COALESCE(:partyId, party_id),
        primary_contact_id = COALESCE(:contactId, primary_contact_id),
        stage = COALESCE(:stage, stage),
        amount = COALESCE(:amount, amount),
        probability = COALESCE(:prob, probability),
        expected_close_date = COALESCE(:closeDate, expected_close_date),
        next_action = COALESCE(:nextAction, next_action),
        next_follow_up_at = COALESCE(:nextFu, next_follow_up_at),
        lost_reason = COALESCE(:lostReason, lost_reason),
        won_at = CASE WHEN :stage = 'won' THEN COALESCE(won_at, NOW()) ELSE won_at END,
        closed_at = CASE WHEN :stage IN ('won','lost') THEN COALESCE(closed_at, NOW()) ELSE closed_at END
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        tenantId: actor.tenantId,
        id,
        customFieldsJson,
        name: body.name ?? null,
        partyId: body.partyId ?? null,
        contactId: body.primaryContactId ?? null,
        stage,
        amount: body.amount ?? null,
        prob: body.probability ?? (stage ? OPP_STAGE_PROBABILITY[stage] : null),
        closeDate: body.expectedClose ?? null,
        nextAction: body.nextAction ?? null,
        nextFu: body.nextFollowUpAt ?? null,
        lostReason: body.lostReason ?? null,
      },
    );
    if (stage && stage !== existing.stage) {
      await exec(
        deps.db,
        `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, actor_user_id, actor_name)
         VALUES (:id, :tenantId, :oppId, 'stage_change', 'internal', :summary, :actorId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          oppId: id,
          summary: `Stage ${existing.stage} → ${stage}`,
          actorId: actor.userId,
          actorName: actorName(actor),
        },
      );
      await fireAutomation(deps, actor.tenantId, "opportunity.stage_changed", "opportunity", id, {
        stage,
        partyId: body.partyId ?? existing.party_id,
      }).catch(() => undefined);
    }
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE id = :id`, { id });
    res.json({ opportunity: await enrichOpp(deps, actor.tenantId, row!) });
  });

  router.post("/crm/opportunities/:id/activities", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Opportunity");
    const body = parse(
      z.object({
        kind: z.string().trim().max(24).optional(),
        summary: z.string().trim().min(2).max(300),
        details: optText(4000),
      }),
      req.body,
    );
    const actId = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, details, actor_user_id, actor_name)
       VALUES (:id, :tenantId, :oppId, :kind, 'outbound', :summary, :details, :actorId, :actorName)`,
      {
        id: actId,
        tenantId: actor.tenantId,
        oppId: id,
        kind: body.kind ?? "note",
        summary: body.summary,
        details: body.details ?? null,
        actorId: actor.userId,
        actorName: actorName(actor),
      },
    );
    const act = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunity_activities WHERE id = :id`, { id: actId });
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE id = :id`, { id });
    res.status(201).json({
      activity: {
        id: String(act!.id),
        opportunityId: id,
        kind: String(act!.kind),
        summary: String(act!.summary),
        details: String(act!.details ?? ""),
        actorName: String(act!.actor_name ?? ""),
        createdAt: tsOf(act!.created_at as string) ?? "",
      },
      opportunity: await enrichOpp(deps, actor.tenantId, row!),
    });
  });

  router.post("/crm/opportunities/:id/mark-won", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const body = parse(z.object({ createSalesOrder: z.boolean().optional() }), req.body ?? {});
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Opportunity");

    const settings = await getSettings(deps, actor.tenantId);
    let decisionRole: string | null = null;
    if (existing.primary_contact_id) {
      const contact = await one<{ decision_role: string | null }>(
        deps.db,
        `SELECT decision_role FROM ims_crm_contacts WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
        { tenantId: actor.tenantId, id: existing.primary_contact_id },
      );
      decisionRole = contact?.decision_role ? String(contact.decision_role) : null;
    }
    const crmCfg = settings.moduleConfigs.crm;
    const wonGate = requireBuyingCommitteeForWon({
      amount: money(existing.amount),
      primaryContactId: existing.primary_contact_id ? String(existing.primary_contact_id) : null,
      decisionRole,
      enabled: !!crmCfg.requireBuyingCommitteeOnHighValue,
      requirePrimaryContact: crmCfg.requirePrimaryContactOnHighValue !== false,
      thresholdInr: crmCfg.highValueWonContactInr,
    });
    if (!wonGate.ok) throw badRequest(wonGate.reason);
    if (crmCfg.playbooksEnabled && crmCfg.playbookEnforceChecklist) {
      await assertPlaybookCompleteForOpp(deps, actor.tenantId, {
        stage: String(existing.stage),
        playbook_progress_json: existing.playbook_progress_json,
      }, true);
    }

    let salesOrderId: string | null = existing.sales_order_id ? String(existing.sales_order_id) : null;
    let salesOrderNo: string | null = null;

    if (body.createSalesOrder && !salesOrderId && existing.party_id) {
      const party = await one<{
        id: string;
        name: string;
        gstin: string | null;
        email: string | null;
        mobile: string | null;
        address: string | null;
        city: string | null;
        state: string | null;
      }>(deps.db, `SELECT id, name, gstin, email, mobile, address, city, state FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
        tenantId: actor.tenantId,
        id: existing.party_id,
      });
      if (party) {
        const lineName = String(existing.name || existing.opp_no || "Deal").slice(0, 200);
        const rate = Math.max(0, money(existing.amount));
        const totals = computeTotals(
          [{ name: lineName, qty: 1, rate, gstRate: 18, unit: "NOS" }],
          intraStateFor(settings, party.state || gstStateName(party.gstin) || settings.state || null),
        );
        salesOrderId = randomUUID();
        salesOrderNo = await nextDocNo(deps.db, actor.tenantId, "sales_order", settings.soPrefix || "SO", todayISO(), docSeriesCode(settings));
        await exec(
          deps.db,
          `INSERT INTO ims_sales_orders
             (id, tenant_id, so_no, status, customer_id, customer_name, customer_gstin, customer_email, customer_mobile, bill_to_address,
              order_date, \`lines\`, subtotal, tax_total, grand_total, notes, created_by, created_by_name)
           VALUES
             (:id, :tenantId, :soNo, 'draft', :customerId, :customerName, :gstin, :email, :mobile, :billTo,
              :orderDate, :lines, :subtotal, :taxTotal, :grandTotal, :notes, :userId, :userName)`,
          {
            id: salesOrderId,
            tenantId: actor.tenantId,
            soNo: salesOrderNo,
            customerId: party.id,
            customerName: party.name,
            gstin: party.gstin,
            email: party.email,
            mobile: party.mobile,
            billTo: [party.address, party.city].filter(Boolean).join(", ") || null,
            orderDate: todayISO(),
            lines: JSON.stringify(totals.lines),
            subtotal: totals.subtotal,
            taxTotal: totals.taxTotal,
            grandTotal: totals.grandTotal,
            notes: `Created from won opportunity ${existing.opp_no}`,
            userId: actor.userId,
            userName: actorName(actor),
          },
        );
      }
    }

    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET stage = 'won', probability = 100,
         won_at = COALESCE(won_at, NOW()), closed_at = COALESCE(closed_at, NOW()),
         sales_order_id = COALESCE(:soId, sales_order_id)
       WHERE tenant_id = :tenantId AND id = :id`,
      { tenantId: actor.tenantId, id, soId: salesOrderId },
    );
    if (existing.enquiry_id) {
      await exec(
        deps.db,
        `UPDATE ims_enquiries SET stage = 'won', opportunity_id = :oppId, opportunity_no = :oppNo, closed_at = COALESCE(closed_at, NOW()), closed_by = :by
         WHERE tenant_id = :tenantId AND id = :enqId`,
        {
          oppId: id,
          oppNo: existing.opp_no,
          by: actorName(actor),
          tenantId: actor.tenantId,
          enqId: existing.enquiry_id,
        },
      );
    }
    if (existing.party_id) {
      await upsertCrmAccount(deps, actor.tenantId, String(existing.party_id), { lifecycleStage: "active" });
    }
    await exec(
      deps.db,
      `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, actor_user_id, actor_name)
       VALUES (:id, :tenantId, :oppId, 'stage_change', 'internal', :summary, :actorId, :actorName)`,
      {
        id: randomUUID(),
        tenantId: actor.tenantId,
        oppId: id,
        summary: salesOrderNo ? `Marked won · draft SO ${salesOrderNo}` : "Marked won",
        actorId: actor.userId,
        actorName: actorName(actor),
      },
    );
    await fireAutomation(deps, actor.tenantId, "opportunity.stage_changed", "opportunity", id, {
      stage: "won",
      partyId: existing.party_id,
    }).catch(() => undefined);
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE id = :id`, { id });
    res.json({
      opportunity: await enrichOpp(deps, actor.tenantId, row!),
      salesOrderId,
      salesOrderNo,
    });
  });

  router.post("/crm/opportunities/:id/mark-lost", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const body = parse(z.object({ lostReason: z.string().trim().min(2).max(160) }), req.body);
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Opportunity");
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET stage = 'lost', probability = 0, lost_reason = :reason, closed_at = COALESCE(closed_at, NOW())
       WHERE tenant_id = :tenantId AND id = :id`,
      { reason: body.lostReason, tenantId: actor.tenantId, id },
    );
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE id = :id`, { id });
    res.json({ opportunity: await enrichOpp(deps, actor.tenantId, row!) });
  });

  /* ---------- Customer 360 ---------- */
  router.get("/crm/customer-360/:partyId", async (req, res) => {
    requireAnyPerm(res, ["crmAccounts", "enquiries", "sales", "receivables"]);
    const actor = actorOf(res);
    const partyId = String(req.params.partyId);
    const account = await mapAccount(deps, actor.tenantId, partyId);

    const contacts = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT c.*, p.name AS party_name FROM ims_crm_contacts c
         LEFT JOIN jbt_parties p ON p.id = c.party_id AND p.tenant_id = c.tenant_id
         WHERE c.tenant_id = :tenantId AND c.party_id = :partyId AND c.active = 1
         ORDER BY c.is_primary DESC, c.full_name`,
        { tenantId: actor.tenantId, partyId },
      )
    ).map((r) => mapContact(r, String(r.party_name ?? "")));

    const enquiries = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT id, enquiry_no, subject, stage, estimated_value, owner_name, updated_at
         FROM ims_enquiries WHERE tenant_id = :tenantId AND party_id = :partyId
         ORDER BY updated_at DESC LIMIT 50`,
        { tenantId: actor.tenantId, partyId },
      )
    ).map((e) => ({
      id: String(e.id),
      enquiryNo: String(e.enquiry_no),
      subject: String(e.subject),
      stage: String(e.stage),
      estimatedValue: money(e.estimated_value),
      ownerName: String(e.owner_name ?? ""),
      updatedAt: tsOf(e.updated_at as string) ?? "",
    }));

    const oppRows = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND party_id = :partyId ORDER BY updated_at DESC LIMIT 50`,
      { tenantId: actor.tenantId, partyId },
    );
    const opportunities = [];
    for (const r of oppRows) opportunities.push(await enrichOpp(deps, actor.tenantId, r));

    const quotations = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT id, quote_no, status, grand_total, quote_date FROM ims_quotations
         WHERE tenant_id = :tenantId AND party_id = :partyId ORDER BY updated_at DESC LIMIT 50`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => [])
    ).map((q) => ({
      id: String(q.id),
      quoteNo: String(q.quote_no),
      status: String(q.status),
      grandTotal: money(q.grand_total),
      date: String(q.quote_date ?? "").slice(0, 10),
    }));

    const salesOrders = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT id, so_no, status, grand_total, order_date FROM ims_sales_orders
         WHERE tenant_id = :tenantId AND customer_id = :partyId ORDER BY updated_at DESC LIMIT 50`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => [])
    ).map((s) => ({
      id: String(s.id),
      soNo: String(s.so_no),
      status: String(s.status),
      grandTotal: money(s.grand_total),
      orderDate: String(s.order_date ?? "").slice(0, 10),
    }));

    const boms = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT id, doc_no, status, title, grand_total, doc_date FROM ims_bom_docs
         WHERE tenant_id = :tenantId AND party_id = :partyId
         ORDER BY updated_at DESC LIMIT 50`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => [])
    ).map((b) => ({
      id: String(b.id),
      docNo: String(b.doc_no),
      status: String(b.status ?? ""),
      title: String(b.title ?? ""),
      grandTotal: money(b.grand_total),
      docDate: String(b.doc_date ?? "").slice(0, 10),
    }));

    const bomDcs = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT d.id, d.doc_no, d.status, d.doc_date, d.bom_doc_id, b.doc_no AS bom_doc_no
         FROM ims_bom_dcs d
         INNER JOIN ims_bom_docs b ON b.id = d.bom_doc_id AND b.tenant_id = d.tenant_id
         WHERE d.tenant_id = :tenantId AND b.party_id = :partyId
         ORDER BY d.updated_at DESC LIMIT 50`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => [])
    ).map((d) => ({
      id: String(d.id),
      docNo: String(d.doc_no),
      status: String(d.status ?? ""),
      bomDocNo: String(d.bom_doc_no ?? ""),
      bomId: String(d.bom_doc_id ?? ""),
      docDate: String(d.doc_date ?? "").slice(0, 10),
    }));

    const invoices = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT id, invoice_no, status, grand_total, amount_paid, invoice_date, due_date FROM ims_invoices
         WHERE tenant_id = :tenantId AND customer_id = :partyId ORDER BY updated_at DESC LIMIT 50`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => [])
    ).map((i) => ({
      id: String(i.id),
      invoiceNo: String(i.invoice_no),
      status: String(i.status),
      grandTotal: money(i.grand_total),
      amountPaid: money(i.amount_paid),
      invoiceDate: String(i.invoice_date ?? "").slice(0, 10),
      dueDate: i.due_date ? String(i.due_date).slice(0, 10) : null,
    }));

    const outstanding = invoices
      .filter((i) => ["issued", "partial"].includes(i.status))
      .reduce((s, i) => s + Math.max(0, i.grandTotal - i.amountPaid), 0);
    const today = todayISO();
    const overdueInvs = invoices.filter((i) => ["issued", "partial"].includes(i.status) && i.dueDate && i.dueDate < today);
    const overdue = overdueInvs.reduce((s, i) => s + Math.max(0, i.grandTotal - i.amountPaid), 0);
    const maxOverdueDays = overdueInvs.reduce((max, i) => {
      const days = Math.max(0, Math.floor((Date.parse(today) - Date.parse(i.dueDate!)) / 86_400_000));
      return Math.max(max, days);
    }, 0);
    const crmCfg360 = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    const lifecycleHint = suggestLifecycleFromAr({
      current: account.lifecycleStage,
      overdueAmount: overdue,
      maxOverdueDays,
      atRiskAfterDays: crmCfg360.atRiskAfterOverdueDays,
    });
    if (lifecycleHint) {
      await upsertCrmAccount(deps, actor.tenantId, partyId, { lifecycleStage: lifecycleHint }).catch(() => undefined);
      account.lifecycleStage = lifecycleHint;
    }

    const promises = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT id, promise_amount AS amount, promise_date, notes AS note
         FROM ims_invoices
         WHERE tenant_id = :tenantId AND customer_id = :partyId
           AND promise_date IS NOT NULL
           AND status IN ('issued', 'partial')
           AND (grand_total - COALESCE(amount_paid, 0)) > 0.005
         ORDER BY promise_date ASC LIMIT 20`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => [])
    ).map((p) => ({
      id: String(p.id),
      amount: money(p.amount),
      promiseDate: String(p.promise_date ?? "").slice(0, 10),
      note: String(p.note ?? ""),
    }));

    const field = (
      await rows<Record<string, unknown>>(
        deps.db,
        `SELECT id, title, status, due_on, assignee_name FROM ims_field_tasks
         WHERE tenant_id = :tenantId AND party_id = :partyId
         ORDER BY COALESCE(due_on, DATE(created_at)) DESC LIMIT 30`,
        { tenantId: actor.tenantId, partyId },
      ).catch(() => [])
    ).map((f) => ({
      id: String(f.id),
      title: String(f.title ?? ""),
      status: String(f.status ?? ""),
      scheduledAt: f.due_on ? String(f.due_on).slice(0, 10) : null,
      assigneeName: String(f.assignee_name ?? ""),
    }));

    const ticketRows = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_tickets WHERE tenant_id = :tenantId AND party_id = :partyId AND ticket_kind = 'customer'
       ORDER BY updated_at DESC LIMIT 30`,
      { tenantId: actor.tenantId, partyId },
    ).catch(() => [] as Record<string, unknown>[]);
    const tickets = ticketRows.map((t) => mapTicket(t, { partyName: account.name }));

    const timeline = [
      ...enquiries.map((e) => ({
        id: `enq-${e.id}`,
        at: e.updatedAt,
        kind: "enquiry",
        title: e.enquiryNo,
        detail: `${e.stage} · ${e.subject}`,
        module: "enquiries" as const,
        open: e.id,
      })),
      ...opportunities.map((o) => ({
        id: `opp-${o.id}`,
        at: o.updatedAt,
        kind: "opportunity",
        title: o.oppNo,
        detail: `${o.stage} · ${o.name}`,
        module: "opportunities" as const,
        open: o.id,
      })),
      ...boms.map((b) => ({
        id: `bom-${b.id}`,
        at: b.docDate,
        kind: "bom",
        title: b.docNo,
        detail: `${b.status}${b.title ? ` · ${b.title}` : ""}`,
        module: "bom" as const,
        open: `open:${b.id}`,
      })),
      ...bomDcs.map((d) => ({
        id: `bomdc-${d.id}`,
        at: d.docDate,
        kind: "bom_dc",
        title: d.docNo,
        detail: `${d.status} · BOM ${d.bomDocNo}`,
        module: "bomDc" as const,
        open: `open:${d.id}`,
      })),
      ...invoices.map((i) => ({
        id: `inv-${i.id}`,
        at: i.invoiceDate,
        kind: "invoice",
        title: i.invoiceNo,
        detail: i.status,
        module: "sales" as const,
        open: i.id,
      })),
      ...tickets.map((t) => ({
        id: `tkt-${t.id}`,
        at: t.updatedAt,
        kind: "service",
        title: t.ticketNo,
        detail: t.subject,
        module: "crmService" as const,
        open: t.id,
      })),
    ]
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 80);

    const primaryEnq = enquiries[0];
    const primaryOpp = opportunities.find((o) => OPEN_OPPORTUNITY_STAGES.has(o.stage)) ?? opportunities[0];
    const primaryQuote = quotations[0];
    const primaryBom = boms[0];
    const primaryBomDc = bomDcs[0];
    const primarySo = salesOrders[0];
    const primaryInv = invoices[0];
    const quoteIdForBom = primaryQuote?.id ?? primaryOpp?.quotationId;
    const bomFromQuote = quoteIdForBom ? await resolveBomFlowFromQuote(deps, actor.tenantId, quoteIdForBom) : null;
    const soIdForDelivery = primarySo?.id ?? primaryOpp?.salesOrderId;
    const soDelivery = await resolveSoDelivery(deps, actor.tenantId, soIdForDelivery);
    const documentFlow = toFlowLinks(
      buildDocumentFlow({
        enquiryId: primaryEnq?.id,
        enquiryNo: primaryEnq?.enquiryNo,
        hasSiteVisit: field.length > 0,
        quotationId: primaryQuote?.id ?? primaryOpp?.quotationId,
        quotationNo: primaryQuote?.quoteNo ?? primaryOpp?.quoteNo,
        opportunityId: primaryOpp?.id,
        opportunityNo: primaryOpp?.oppNo,
        bomId: primaryBom?.id ?? bomFromQuote?.bomId,
        bomNo: primaryBom?.docNo ?? bomFromQuote?.bomNo,
        bomDcId: primaryBomDc?.id ?? bomFromQuote?.bomDcId,
        bomDcNo: primaryBomDc?.docNo ?? bomFromQuote?.bomDcNo,
        salesOrderId: soIdForDelivery,
        salesOrderNo: primarySo?.soNo ?? primaryOpp?.salesOrderNo,
        deliveryId: soDelivery.deliveryId,
        deliveryNo: soDelivery.deliveryNo,
        invoiceId: primaryInv?.id ?? primaryOpp?.invoiceId,
        invoiceNo: primaryInv?.invoiceNo ?? primaryOpp?.invoiceNo,
        paymentDone: outstanding <= 0 && invoices.some((i) => i.status === "paid" || i.amountPaid >= i.grandTotal),
      }),
    );

    res.json({
      account,
      contacts,
      enquiries,
      opportunities,
      quotations,
      salesOrders,
      boms,
      bomDcs,
      invoices,
      receivables: { outstanding, overdue, promises },
      field,
      tickets,
      timeline,
      documentFlow,
    });
  });

  /* ---------- Action Desk ---------- */
  router.get("/crm/action-desk", async (req, res) => {
    requireAnyPerm(res, ["enquiries", "crmOpportunities", "crmService", "field", "crmAccounts", "receivables", "sales"]);
    const actor = actorOf(res);
    const bucketFilter = qstr(req.query.bucket, 32);
    const today = todayISO();
    const crmCfg = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    const hotAmount = crmCfg.hotDealAmountInr;
    const hotProb = crmCfg.hotDealProbability;
    const items: Array<{
      id: string;
      kind: "enquiry" | "opportunity" | "service" | "field" | "collections";
      bucket: string;
      title: string;
      subtitle: string;
      partyId: string | null;
      partyName: string;
      phone: string;
      module: string;
      open: string;
      refId: string;
      dueAt: string | null;
      tone: "coral" | "amber" | "blue" | "emerald";
      meta?: string;
      balance?: number;
    }> = [];

    const enqs = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT id, enquiry_no, subject, stage, ack_status, ack_sla_due_at, next_follow_up_at, temperature,
              customer_name, customer_phone, party_id, estimated_value
       FROM ims_enquiries
       WHERE tenant_id = :tenantId AND stage NOT IN ('quoted','won','lost','disqualified')
       ORDER BY updated_at DESC LIMIT 200`,
      { tenantId: actor.tenantId },
    ).catch(() => [] as Record<string, unknown>[]);

    for (const e of enqs) {
      const ackDue = tsOf(e.ack_sla_due_at as string | null);
      const ackPending = e.ack_status === "pending" || e.ack_status === "failed";
      const fu = tsOf(e.next_follow_up_at as string | null);
      const base = {
        id: `enq-${e.id}`,
        kind: "enquiry" as const,
        title: String(e.enquiry_no),
        subtitle: String(e.subject),
        partyId: e.party_id ? String(e.party_id) : null,
        partyName: String(e.customer_name ?? ""),
        phone: String(e.customer_phone ?? ""),
        module: "enquiries",
        open: `open:${e.id}`,
        refId: String(e.id),
      };
      if (ackPending && ackDue && Date.parse(ackDue) < Date.now()) {
        items.push({ ...base, bucket: "ack_breached", dueAt: ackDue, tone: "coral", meta: "Ack SLA" });
      } else if (ackPending) {
        items.push({ ...base, bucket: "needs_ack", dueAt: ackDue, tone: "amber", meta: "Needs ack" });
      }
      if (fu && fu.slice(0, 10) < today) {
        items.push({ ...base, id: `enq-fu-${e.id}`, bucket: "followup_overdue", dueAt: fu, tone: "coral", meta: "Follow-up" });
      } else if (fu && fu.slice(0, 10) === today) {
        items.push({ ...base, id: `enq-today-${e.id}`, bucket: "today", dueAt: fu, tone: "blue", meta: "Follow-up today" });
      }
    }

    const opps = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT id, opp_no, name, stage, amount, next_follow_up_at, expected_close_date, party_id, probability
       FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND stage IN ('qualify','propose','negotiate','verbal_commit')
       ORDER BY amount DESC LIMIT 100`,
      { tenantId: actor.tenantId },
    ).catch(() => [] as Record<string, unknown>[]);

    for (const o of opps) {
      const party = o.party_id
        ? await one<{ name: string; mobile: string | null }>(deps.db, `SELECT name, mobile FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
            tenantId: actor.tenantId,
            id: o.party_id,
          })
        : null;
      const fu = tsOf(o.next_follow_up_at as string | null);
      const closeClass = classifyExpectedClose(today, o.expected_close_date ? String(o.expected_close_date) : null, normalizeOppStage(o.stage));
      const hot = Number(o.amount) >= hotAmount || Number(o.probability) >= hotProb || o.stage === "verbal_commit";
      const base = {
        id: `opp-${o.id}`,
        kind: "opportunity" as const,
        title: String(o.opp_no),
        subtitle: String(o.name),
        partyId: o.party_id ? String(o.party_id) : null,
        partyName: party?.name ?? "",
        phone: party?.mobile ?? "",
        module: "opportunities",
        open: `open:${o.id}`,
        refId: String(o.id),
      };
      if (hot) items.push({ ...base, bucket: "hot_deals", dueAt: fu, tone: "amber", meta: `₹${money(o.amount)}` });
      if (fu && fu.slice(0, 10) < today) {
        items.push({ ...base, id: `opp-fu-${o.id}`, bucket: "followup_overdue", dueAt: fu, tone: "coral" });
      } else if (fu && fu.slice(0, 10) === today) {
        items.push({ ...base, id: `opp-today-${o.id}`, bucket: "today", dueAt: fu, tone: "blue" });
      }
      if (closeClass === "overdue") {
        items.push({
          ...base,
          id: `opp-close-${o.id}`,
          bucket: "close_due",
          dueAt: String(o.expected_close_date).slice(0, 10),
          tone: "coral",
          meta: "Expected close overdue",
        });
      } else if (closeClass === "today") {
        items.push({
          ...base,
          id: `opp-close-${o.id}`,
          bucket: "close_due",
          dueAt: String(o.expected_close_date).slice(0, 10),
          tone: "amber",
          meta: "Expected close today",
        });
      }
    }

    const tickets = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_tickets
       WHERE tenant_id = :tenantId AND ticket_kind = 'customer' AND status IN ('open','in_progress','waiting')
         AND sla_due_at IS NOT NULL AND sla_due_at < NOW()
       ORDER BY sla_due_at ASC LIMIT 50`,
      { tenantId: actor.tenantId },
    ).catch(() => [] as Record<string, unknown>[]);

    for (const t of tickets) {
      const party = t.party_id
        ? await one<{ name: string; mobile: string | null }>(deps.db, `SELECT name, mobile FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
            tenantId: actor.tenantId,
            id: t.party_id,
          })
        : null;
      items.push({
        id: `svc-${t.id}`,
        kind: "service",
        bucket: "service_sla",
        title: String(t.ticket_no),
        subtitle: String(t.subject),
        partyId: t.party_id ? String(t.party_id) : null,
        partyName: party?.name ?? "",
        phone: party?.mobile ?? "",
        module: "crmService",
        open: `open:${t.id}`,
        refId: String(t.id),
        dueAt: tsOf(t.sla_due_at as string | null),
        tone: "coral",
        meta: "SLA breached",
      });
    }

    const fieldTasks = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT id, title, status, due_on, party_id, assignee_name FROM ims_field_tasks
       WHERE tenant_id = :tenantId AND status IN ('open','in_progress')
         AND due_on IS NOT NULL AND due_on <= :today
       ORDER BY due_on ASC LIMIT 50`,
      { tenantId: actor.tenantId, today },
    ).catch(() => [] as Record<string, unknown>[]);

    for (const f of fieldTasks) {
      const party = f.party_id
        ? await one<{ name: string; mobile: string | null }>(deps.db, `SELECT name, mobile FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
            tenantId: actor.tenantId,
            id: f.party_id,
          })
        : null;
      items.push({
        id: `fld-${f.id}`,
        kind: "field",
        bucket: "field_due",
        title: String(f.title ?? "Field visit"),
        subtitle: String(f.assignee_name ?? "Unassigned"),
        partyId: f.party_id ? String(f.party_id) : null,
        partyName: party?.name ?? "",
        phone: party?.mobile ?? "",
        module: "field",
        open: `open:${f.id}`,
        refId: String(f.id),
        dueAt: f.due_on ? String(f.due_on).slice(0, 10) : null,
        tone: "emerald",
      });
    }

    const overdueInvoices = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT i.id, i.invoice_no, i.customer_id AS party_id, i.customer_name, i.due_date, i.grand_total, i.amount_paid,
              i.promise_date, i.promise_amount, p.mobile AS party_mobile
       FROM ims_invoices i
       LEFT JOIN jbt_parties p ON p.tenant_id = i.tenant_id AND p.id = i.customer_id
       WHERE i.tenant_id = :tenantId
         AND i.status IN ('issued', 'partial')
         AND COALESCE(i.doc_kind, 'tax_invoice') IN ('tax_invoice', 'debit_note')
         AND i.due_date IS NOT NULL AND i.due_date < :today
         AND (i.grand_total - COALESCE(i.amount_paid, 0)) > 0.005
       ORDER BY i.due_date ASC LIMIT 40`,
      { tenantId: actor.tenantId, today },
    ).catch(() => [] as Record<string, unknown>[]);

    for (const inv of overdueInvoices) {
      const balance = Math.max(0, money(inv.grand_total) - money(inv.amount_paid));
      items.push({
        id: `ar-inv-${inv.id}`,
        kind: "collections",
        bucket: "collections",
        title: String(inv.invoice_no),
        subtitle: String(inv.customer_name ?? ""),
        partyId: inv.party_id ? String(inv.party_id) : null,
        partyName: String(inv.customer_name ?? ""),
        phone: String(inv.party_mobile ?? ""),
        module: inv.party_id ? "customer360" : "receivables",
        open: inv.party_id ? `open:${inv.party_id}` : `open:${inv.id}`,
        refId: String(inv.id),
        dueAt: inv.due_date ? String(inv.due_date).slice(0, 10) : null,
        tone: "coral",
        meta: `Overdue · ₹${balance.toLocaleString("en-IN")}`,
        balance,
      });
    }

    const duePromises = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT i.id, i.promise_amount AS amount, i.promise_date, i.notes AS note, i.customer_id AS party_id, i.invoice_no,
              i.customer_name AS party_name, p.mobile AS party_mobile
       FROM ims_invoices i
       LEFT JOIN jbt_parties p ON p.tenant_id = i.tenant_id AND p.id = i.customer_id
       WHERE i.tenant_id = :tenantId
         AND i.status IN ('issued', 'partial')
         AND i.promise_date IS NOT NULL AND i.promise_date <= :today
         AND (i.grand_total - COALESCE(i.amount_paid, 0)) > 0.005
       ORDER BY i.promise_date ASC LIMIT 30`,
      { tenantId: actor.tenantId, today },
    ).catch(() => [] as Record<string, unknown>[]);

    for (const pr of duePromises) {
      const broken = String(pr.promise_date ?? "").slice(0, 10) < today;
      items.push({
        id: `ar-pr-${pr.id}`,
        kind: "collections",
        bucket: "collections",
        title: broken ? `Broken promise · ${pr.invoice_no}` : `Promise due · ${pr.invoice_no}`,
        subtitle: String(pr.note || pr.party_name || "Payment promise"),
        partyId: pr.party_id ? String(pr.party_id) : null,
        partyName: String(pr.party_name ?? ""),
        phone: String(pr.party_mobile ?? ""),
        module: pr.party_id ? "customer360" : "receivables",
        open: pr.party_id ? `open:${pr.party_id}` : `open:${pr.id}`,
        refId: String(pr.id),
        dueAt: pr.promise_date ? String(pr.promise_date).slice(0, 10) : null,
        tone: broken ? "coral" : "amber",
        meta: `₹${money(pr.amount).toLocaleString("en-IN")}`,
        balance: money(pr.amount),
      });
    }

    const filtered = bucketFilter ? items.filter((i) => i.bucket === bucketFilter) : items;
    const bucketKeys = [
      "ack_breached",
      "needs_ack",
      "followup_overdue",
      "today",
      "close_due",
      "hot_deals",
      "service_sla",
      "field_due",
      "collections",
    ] as const;
    const labels: Record<(typeof bucketKeys)[number], string> = {
      ack_breached: "Ack breached",
      needs_ack: "Needs ack",
      followup_overdue: "Overdue follow-ups",
      today: "Today",
      close_due: "Close date due",
      hot_deals: "Hot deals",
      service_sla: "Service SLA",
      field_due: "Field visits due",
      collections: "Collections",
    };
    res.json({
      buckets: bucketKeys.map((key) => ({ key, label: labels[key], count: items.filter((i) => i.bucket === key).length })),
      items: filtered.slice(0, 200),
    });
  });

  /* ---------- Service tickets ---------- */
  router.get("/crm/service-tickets", async (req, res) => {
    requireAnyPerm(res, ["crmService", "crmAccounts"]);
    const actor = actorOf(res);
    const status = qstr(req.query.status, 16);
    const partyId = qstr(req.query.partyId, 36);
    const q = qstr(req.query.q, 80);
    const where = [`tenant_id = :tenantId`, `ticket_kind = 'customer'`];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };
    if (status) {
      where.push(`status = :status`);
      params.status = status;
    }
    if (partyId) {
      where.push(`party_id = :partyId`);
      params.partyId = partyId;
    }
    if (q) {
      where.push(`(subject LIKE :q OR ticket_no LIKE :q)`);
      params.q = likeOf(q);
    }
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_tickets WHERE ${where.join(" AND ")} ORDER BY updated_at DESC LIMIT 200`,
      params,
    );
    const tickets = [];
    for (const t of list) {
      const party = t.party_id
        ? await one<{ name: string }>(deps.db, `SELECT name FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
            tenantId: actor.tenantId,
            id: t.party_id,
          })
        : null;
      const contact = t.contact_id
        ? await one<{ full_name: string; phone: string | null }>(deps.db, `SELECT full_name, phone FROM ims_crm_contacts WHERE tenant_id = :tenantId AND id = :id`, {
            tenantId: actor.tenantId,
            id: t.contact_id,
          })
        : null;
      tickets.push(mapTicket(t, { partyName: party?.name ?? "", contactName: contact?.full_name ?? "", contactPhone: contact?.phone ?? "" }));
    }
    const countsRows = await rows<{ status: string; cnt: number }>(
      deps.db,
      `SELECT status, COUNT(*) AS cnt FROM ims_tickets WHERE tenant_id = :tenantId AND ticket_kind = 'customer' GROUP BY status`,
      { tenantId: actor.tenantId },
    );
    const counts: Record<string, number> = {};
    for (const c of countsRows) counts[c.status] = Number(c.cnt);
    res.json({ tickets, counts });
  });

  router.get("/crm/service-tickets/:id", async (req, res) => {
    requireAnyPerm(res, ["crmService", "crmAccounts"]);
    const actor = actorOf(res);
    const t = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_tickets WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id: String(req.params.id),
    });
    if (!t) throw notFound("Ticket");
    const party = t.party_id
      ? await one<{ name: string }>(deps.db, `SELECT name FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id`, {
          tenantId: actor.tenantId,
          id: t.party_id,
        })
      : null;
    const contact = t.contact_id
      ? await one<{ full_name: string; phone: string | null }>(
          deps.db,
          `SELECT full_name, phone FROM ims_crm_contacts WHERE tenant_id = :tenantId AND id = :id`,
          { tenantId: actor.tenantId, id: t.contact_id },
        )
      : null;
    res.json({
      ticket: mapTicket(t, {
        partyName: party?.name ?? "",
        contactName: contact?.full_name ?? "",
        contactPhone: contact?.phone ?? "",
      }),
    });
  });

  router.post("/crm/service-tickets", async (req, res) => {
    requirePerm(res, "crmService");
    const actor = actorOf(res);
    const body = parse(
      z.object({
        subject: z.string().trim().min(4).max(255),
        description: optText(8000),
        priority: z.enum(TICKET_PRIORITIES).optional(),
        channel: z.enum(SERVICE_CHANNELS).optional(),
        category: z.enum(QUOTE_CATEGORIES).optional(),
        engagement: z.enum(QUOTE_ENGAGEMENTS).optional(),
        partyId: z.string().uuid().nullable().optional(),
        contactId: z.string().uuid().nullable().optional(),
        assignedToUserId: z.number().int().positive().nullable().optional(),
      }),
      req.body,
    );
    const settings = await getSettings(deps, actor.tenantId);
    const slaHours = settings.moduleConfigs.crm.serviceSlaHours || 24;
    const id = randomUUID();
    const ticketNo = await nextDocNo(deps.db, actor.tenantId, "ticket", "TKT", todayISO(), docSeriesCode(settings));
    const category = normalizeQuoteCategory(body.category ?? "other");
    const engagement = normalizeQuoteEngagement(body.engagement ?? "gsr");
    await exec(
      deps.db,
      `INSERT INTO ims_tickets (
        id, tenant_id, ticket_no, subject, category, engagement, priority, status, description,
        party_id, contact_id, channel, ticket_kind, sla_due_at,
        raised_by, raised_by_name, assigned_to
      ) VALUES (
        :id, :tenantId, :ticketNo, :subject, :category, :engagement, :priority, 'open', :desc,
        :partyId, :contactId, :channel, 'customer', DATE_ADD(NOW(), INTERVAL :slaHours HOUR),
        :raisedBy, :raisedName, :assigned
      )`,
      {
        id,
        tenantId: actor.tenantId,
        ticketNo,
        subject: body.subject,
        category,
        engagement,
        priority: body.priority ?? "normal",
        desc: body.description ?? null,
        partyId: body.partyId ?? null,
        contactId: body.contactId ?? null,
        channel: body.channel ?? "portal",
        slaHours,
        raisedBy: actor.userId,
        raisedName: actorName(actor),
        assigned: body.assignedToUserId ?? null,
      },
    );
    const t = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_tickets WHERE id = :id`, { id });
    res.status(201).json({ ticket: mapTicket(t!) });
  });

  router.patch("/crm/service-tickets/:id", async (req, res) => {
    requirePerm(res, "crmService");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_tickets WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Ticket");
    const body = parse(
      z.object({
        subject: z.string().trim().min(4).max(255).optional(),
        description: optText(8000),
        priority: z.enum(TICKET_PRIORITIES).optional(),
        channel: z.enum(SERVICE_CHANNELS).optional(),
        category: z.enum(QUOTE_CATEGORIES).optional(),
        engagement: z.enum(QUOTE_ENGAGEMENTS).optional(),
        partyId: z.string().uuid().nullable().optional(),
        contactId: z.string().uuid().nullable().optional(),
        status: z.enum(TICKET_STATUSES).optional(),
        assignedToUserId: z.number().int().positive().nullable().optional(),
      }),
      req.body,
    );
    await exec(
      deps.db,
      `UPDATE ims_tickets SET
        subject = COALESCE(:subject, subject),
        description = COALESCE(:description, description),
        priority = COALESCE(:priority, priority),
        channel = COALESCE(:channel, channel),
        category = COALESCE(:category, category),
        engagement = COALESCE(:engagement, engagement),
        party_id = COALESCE(:partyId, party_id),
        contact_id = COALESCE(:contactId, contact_id),
        status = COALESCE(:status, status),
        assigned_to = COALESCE(:assigned, assigned_to),
        resolved_at = CASE WHEN :status IN ('resolved','closed') THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        tenantId: actor.tenantId,
        id,
        subject: body.subject ?? null,
        description: body.description ?? null,
        priority: body.priority ?? null,
        channel: body.channel ?? null,
        category: body.category != null ? normalizeQuoteCategory(body.category) : null,
        engagement: body.engagement != null ? normalizeQuoteEngagement(body.engagement) : null,
        partyId: body.partyId ?? null,
        contactId: body.contactId ?? null,
        status: body.status ?? null,
        assigned: body.assignedToUserId ?? null,
      },
    );
    const t = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_tickets WHERE id = :id`, { id });
    res.json({ ticket: mapTicket(t!) });
  });

  /* ---------- Automation ---------- */
  router.get("/crm/automation/rules", async (_req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    await ensureDefaultAutomationRules(deps, actor.tenantId, { userId: actor.userId, name: actorName(actor) });
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT r.*,
        (SELECT COUNT(*) FROM ims_crm_automation_runs x WHERE x.tenant_id = r.tenant_id AND x.rule_id = r.id) AS run_count,
        (SELECT MAX(created_at) FROM ims_crm_automation_runs x WHERE x.tenant_id = r.tenant_id AND x.rule_id = r.id) AS last_run_at
       FROM ims_crm_automation_rules r
       WHERE r.tenant_id = :tenantId
       ORDER BY r.priority ASC, r.created_at DESC`,
      { tenantId: actor.tenantId },
    );
    res.json({
      rules: list.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        trigger: String(r.trigger_key) as AutomationTrigger,
        conditionsJson: json(r.conditions_json, null),
        actionsJson: parseAutomationActions(json(r.actions_json, [])),
        active: !!Number(r.active),
        priority: Number(r.priority ?? 100),
        lastRunAt: tsOf(r.last_run_at as string | null),
        runCount: Number(r.run_count ?? 0),
        createdAt: tsOf(r.created_at as string) ?? "",
        updatedAt: tsOf(r.updated_at as string) ?? "",
      })),
    });
  });

  router.post("/crm/automation/rules", async (req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    const body = parse(
      z.object({
        name: z.string().trim().min(2).max(160),
        trigger: z.enum(AUTOMATION_TRIGGERS),
        conditionsJson: z.record(z.string(), z.unknown()).nullable().optional(),
        actionsJson: z.array(z.record(z.string(), z.unknown())).optional(),
        active: z.boolean().optional(),
        priority: z.coerce.number().int().min(1).max(9999).optional(),
      }),
      req.body,
    );
    const id = randomUUID();
    const actions = parseAutomationActions(body.actionsJson ?? []);
    await exec(
      deps.db,
      `INSERT INTO ims_crm_automation_rules (
        id, tenant_id, name, trigger_key, conditions_json, actions_json, active, priority, created_by_user_id, created_by_name
      ) VALUES (
        :id, :tenantId, :name, :trigger, :conditions, :actions, :active, :priority, :actorId, :actorName
      )`,
      {
        id,
        tenantId: actor.tenantId,
        name: body.name,
        trigger: body.trigger,
        conditions: JSON.stringify(body.conditionsJson ?? null),
        actions: JSON.stringify(actions),
        active: body.active === false ? 0 : 1,
        priority: body.priority ?? 100,
        actorId: actor.userId,
        actorName: actorName(actor),
      },
    );
    res.status(201).json({
      rule: {
        id,
        name: body.name,
        trigger: body.trigger,
        conditionsJson: body.conditionsJson ?? null,
        actionsJson: actions,
        active: body.active !== false,
        priority: body.priority ?? 100,
        lastRunAt: null,
        runCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });
  });

  router.patch("/crm/automation/rules/:id", async (req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_automation_rules WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Automation rule");
    const body = parse(
      z.object({
        name: z.string().trim().min(2).max(160).optional(),
        trigger: z.enum(AUTOMATION_TRIGGERS).optional(),
        conditionsJson: z.record(z.string(), z.unknown()).nullable().optional(),
        actionsJson: z.array(z.record(z.string(), z.unknown())).optional(),
        active: z.boolean().optional(),
        priority: z.coerce.number().int().min(1).max(9999).optional(),
      }),
      req.body,
    );
    await exec(
      deps.db,
      `UPDATE ims_crm_automation_rules SET
        name = COALESCE(:name, name),
        trigger_key = COALESCE(:trigger, trigger_key),
        conditions_json = COALESCE(:conditions, conditions_json),
        actions_json = COALESCE(:actions, actions_json),
        active = COALESCE(:active, active),
        priority = COALESCE(:priority, priority)
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        tenantId: actor.tenantId,
        id,
        name: body.name ?? null,
        trigger: body.trigger ?? null,
        conditions: body.conditionsJson !== undefined ? JSON.stringify(body.conditionsJson) : null,
        actions: body.actionsJson !== undefined ? JSON.stringify(parseAutomationActions(body.actionsJson)) : null,
        active: body.active === undefined ? null : body.active ? 1 : 0,
        priority: body.priority ?? null,
      },
    );
    const r = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_automation_rules WHERE id = :id`, { id });
    res.json({
      rule: {
        id,
        name: String(r!.name),
        trigger: String(r!.trigger_key) as AutomationTrigger,
        conditionsJson: json(r!.conditions_json, null),
        actionsJson: parseAutomationActions(json(r!.actions_json, [])),
        active: !!Number(r!.active),
        priority: Number(r!.priority ?? 100),
        lastRunAt: null,
        runCount: 0,
        createdAt: tsOf(r!.created_at as string) ?? "",
        updatedAt: tsOf(r!.updated_at as string) ?? "",
      },
    });
  });

  router.get("/crm/automation/runs", async (req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    const ruleId = qstr(req.query.ruleId, 36);
    const limit = Math.min(200, Math.max(1, qint(req.query.limit, 50)));
    const where = [`tenant_id = :tenantId`];
    const params: Record<string, unknown> = { tenantId: actor.tenantId, limit };
    if (ruleId) {
      where.push(`rule_id = :ruleId`);
      params.ruleId = ruleId;
    }
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_crm_automation_runs WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ${limit}`,
      params,
    );
    res.json({
      runs: list.map((r) => ({
        id: String(r.id),
        ruleId: String(r.rule_id),
        ruleName: String(r.rule_name),
        trigger: String(r.trigger_key) as AutomationTrigger,
        status: String(r.status) === "ok" ? "success" : String(r.status) === "failed" ? "failed" : "skipped",
        summary: String(r.detail ?? ""),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        createdAt: tsOf(r.created_at as string) ?? "",
      })),
    });
  });

  router.post("/crm/automation/run-now", async (req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    const body = parse(
      z.object({
        ruleId: z.string().uuid().optional(),
        dryRun: z.boolean().optional(),
      }),
      req.body,
    );
    const dryRun = !!body.dryRun;
    await ensureDefaultAutomationRules(deps, actor.tenantId, { userId: actor.userId, name: actorName(actor) });
    const today = todayISO();
    const runs: Awaited<ReturnType<typeof fireAutomation>> = [];

    const overdueFollowups = await rows<{
      id: string;
      enquiry_no: string;
      subject: string;
      customer_name: string | null;
      customer_phone: string | null;
      party_id: string | null;
      owner_user_id: number | null;
    }>(
      deps.db,
      `SELECT id, enquiry_no, subject, customer_name, customer_phone, party_id, owner_user_id
       FROM ims_enquiries
       WHERE tenant_id = :tenantId
         AND stage NOT IN ('quoted','won','lost','disqualified')
         AND next_follow_up_at IS NOT NULL AND DATE(next_follow_up_at) < :today
       ORDER BY next_follow_up_at ASC LIMIT 25`,
      { tenantId: actor.tenantId, today },
    ).catch(() => []);
    for (const e of overdueFollowups) {
      runs.push(
        ...(await fireAutomation(
          deps,
          actor.tenantId,
          "followup.overdue",
          "enquiry",
          String(e.id),
          {
            partyId: e.party_id,
            partyName: e.customer_name,
            phone: e.customer_phone,
            title: e.enquiry_no,
            oppNo: e.enquiry_no,
            ownerUserId: e.owner_user_id,
          },
          dryRun,
        )),
      );
    }

    const overdueInvoices = await rows<{
      id: string;
      invoice_no: string;
      party_id: string | null;
      customer_name: string | null;
      party_mobile: string | null;
      grand_total: number;
      amount_paid: number;
    }>(
      deps.db,
      `SELECT i.id, i.invoice_no, i.customer_id AS party_id, i.customer_name, p.mobile AS party_mobile, i.grand_total, i.amount_paid
       FROM ims_invoices i
       LEFT JOIN jbt_parties p ON p.tenant_id = i.tenant_id AND p.id = i.customer_id
       WHERE i.tenant_id = :tenantId
         AND i.status IN ('issued', 'partial')
         AND COALESCE(i.doc_kind, 'tax_invoice') IN ('tax_invoice', 'debit_note')
         AND i.due_date IS NOT NULL AND i.due_date < :today
         AND (i.grand_total - COALESCE(i.amount_paid, 0)) > 0.005
       ORDER BY i.due_date ASC LIMIT 25`,
      { tenantId: actor.tenantId, today },
    ).catch(() => []);
    for (const inv of overdueInvoices) {
      const balance = Math.max(0, money(inv.grand_total) - money(inv.amount_paid));
      runs.push(
        ...(await fireAutomation(
          deps,
          actor.tenantId,
          "invoice.overdue",
          "invoice",
          String(inv.id),
          {
            partyId: inv.party_id,
            partyName: inv.customer_name,
            phone: inv.party_mobile,
            invoiceNo: inv.invoice_no,
            title: inv.invoice_no,
            meta: `₹${balance.toLocaleString("en-IN")}`,
            refNo: inv.invoice_no,
          },
          dryRun,
        )),
      );
    }

    // Keep lightweight sweep hooks so rules still fire when queues are empty (dry probes).
    runs.push(
      ...(await fireAutomation(deps, actor.tenantId, "service.sla_breach", "sweep", "service", { dry: true }, dryRun)),
      ...(await fireAutomation(deps, actor.tenantId, "ack.sla_breach", "sweep", "ack", { dry: true }, dryRun)),
    );
    if (!overdueFollowups.length) {
      runs.push(
        ...(await fireAutomation(deps, actor.tenantId, "followup.overdue", "sweep", "followup", { dry: true }, dryRun)),
      );
    }
    if (!overdueInvoices.length) {
      runs.push(
        ...(await fireAutomation(deps, actor.tenantId, "invoice.overdue", "sweep", "invoice", { dry: true }, dryRun)),
      );
    }

    const filtered = body.ruleId ? runs.filter((r) => r.ruleId === body.ruleId) : runs;
    res.json({ runs: filtered, dryRun });
  });

  /* ---------- Cloud / link WhatsApp reminders (Action Desk) ---------- */
  router.post("/crm/reminders/whatsapp", async (req, res) => {
    requireAnyPerm(res, ["enquiries", "crmOpportunities", "crmService", "crmAccounts", "receivables", "sales", "field"]);
    const actor = actorOf(res);
    const body = parse(
      z.object({
        phone: z.string().min(8).max(40),
        kind: z.enum(["collections", "close_due", "followup", "ack", "service"]).optional(),
        bucket: optText(40),
        partyName: optText(200),
        title: optText(200),
        meta: optText(120),
        message: optText(1000),
        entityType: z.enum(["enquiry", "opportunity", "invoice", "service", "field", "party"]).optional(),
        entityId: optText(64),
        refNo: optText(64),
      }),
      req.body ?? {},
    );
    const kind: CrmWaReminderKind = body.kind ?? waKindFromDeskBucket(body.bucket ?? "followup");
    const phone = normalizeImsWhatsAppPhone(body.phone);
    if (!phone || phone.length < 10) throw badRequest("Valid mobile number required for WhatsApp");
    const message = (
      body.message?.trim() ||
      waReminderText(kind, {
        partyName: body.partyName ?? undefined,
        title: body.title ?? undefined,
        meta: body.meta ?? undefined,
      })
    ).trim();
    const link = waMeUrl(phone, message);
    let delivered = false;
    let via = "whatsapp_link";
    let error: string | undefined;
    let hint: string | undefined;
    if (typeof deps.host.sendWhatsApp === "function") {
      const sent = await deps.host
        .sendWhatsApp(actor, actor.tenantId, {
          phones: [phone],
          message,
          kind: `ims.crm.${kind}`,
          entityId: body.entityId ?? null,
          refNo: body.refNo ?? body.title ?? null,
        })
        .catch((err) => ({
          delivered: false,
          via: "whatsapp_link",
          sent: [] as string[],
          errors: [] as Array<{ phone?: string; error: string }>,
          error: err instanceof Error ? err.message : "send failed",
          hint: undefined as string | undefined,
        }));
      delivered = !!sent.delivered;
      via = sent.via || (delivered ? "cloud" : "whatsapp_link");
      error = sent.error;
      hint = sent.hint;
    }

    const auditSummary = `WhatsApp ${delivered ? "sent" : "link"} (${via}) · ${kind}${body.title ? ` · ${body.title}` : ""}`;
    const entityId = body.entityId?.trim() || "";
    if (entityId && body.entityType === "opportunity") {
      await exec(
        deps.db,
        `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, details, actor_user_id, actor_name)
         VALUES (:id, :tenantId, :oppId, 'whatsapp', 'outbound', :summary, :details, :actorId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          oppId: entityId,
          summary: auditSummary,
          details: message.slice(0, 500),
          actorId: actor.userId,
          actorName: actorName(actor),
        },
      ).catch(() => undefined);
    } else if (entityId && body.entityType === "enquiry") {
      await exec(
        deps.db,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name)
         VALUES
           (:id, :tenantId, :enquiryId, 'whatsapp', 'outbound', 'completed', :summary, :details, :actorUserId, :actorName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          enquiryId: entityId,
          summary: auditSummary,
          details: message.slice(0, 500),
          actorUserId: actor.userId,
          actorName: actorName(actor),
        },
      ).catch(() => undefined);
    } else if (entityId && body.entityType === "invoice") {
      await exec(
        deps.db,
        `INSERT INTO ims_ar_activity (id, tenant_id, party_id, party_name, invoice_id, kind, channel, message, status, created_by, created_by_name)
         VALUES (:id, :tenantId, NULL, :partyName, :invoiceId, 'reminder', 'whatsapp', :message, 'sent', :userId, :userName)`,
        {
          id: randomUUID(),
          tenantId: actor.tenantId,
          partyName: body.partyName ?? null,
          invoiceId: entityId,
          message: auditSummary,
          userId: actor.userId,
          userName: actorName(actor),
        },
      ).catch(() => undefined);
    }

    res.json({
      delivered,
      via,
      link,
      phone,
      message,
      kind,
      error: error ?? null,
      hint: hint ?? null,
      audited: Boolean(entityId && body.entityType),
    });
  });

  /* ---------- Action Desk: log AR promise on overdue invoice ---------- */
  router.post("/crm/collections/promise", async (req, res) => {
    requireAnyPerm(res, ["receivables", "sales", "crmAccounts"]);
    const actor = actorOf(res);
    const body = parse(
      z.object({
        invoiceId: z.string().min(8).max(64),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        amount: z.coerce.number().min(0).max(1e12).optional(),
        note: optText(500),
        sendWhatsApp: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const inv = await one<{
      id: string;
      invoice_no: string;
      status: string;
      party_id: string | null;
      customer_name: string | null;
      grand_total: number;
      amount_paid: number;
      party_mobile: string | null;
    }>(
      deps.db,
      `SELECT i.id, i.invoice_no, i.status, i.customer_id AS party_id, i.customer_name, i.grand_total, i.amount_paid, p.mobile AS party_mobile
       FROM ims_invoices i
       LEFT JOIN jbt_parties p ON p.tenant_id = i.tenant_id AND p.id = i.customer_id
       WHERE i.tenant_id = :tenantId AND i.id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id: body.invoiceId },
    );
    if (!inv) throw notFound("Invoice");
    if (!["issued", "partial"].includes(String(inv.status))) {
      throw badRequest("Promises can only be logged on issued or partial invoices");
    }
    const balance = Math.max(0, money(inv.grand_total) - money(inv.amount_paid));
    const amount = Math.min(body.amount && body.amount > 0 ? body.amount : balance, balance);
    await exec(
      deps.db,
      `UPDATE ims_ar_activity SET status = 'replaced'
       WHERE tenant_id = :tenantId AND invoice_id = :id AND kind = 'promise' AND status = 'open'`,
      { tenantId: actor.tenantId, id: inv.id },
    ).catch(() => undefined);
    await exec(
      deps.db,
      `UPDATE ims_invoices SET promise_date = :date, promise_amount = :amount WHERE tenant_id = :tenantId AND id = :id`,
      { tenantId: actor.tenantId, id: inv.id, date: body.date, amount },
    );
    await exec(
      deps.db,
      `INSERT INTO ims_ar_activity (id, tenant_id, party_id, party_name, invoice_id, kind, message, promise_date, promise_amount, status, created_by, created_by_name)
       VALUES (:id, :tenantId, :partyId, :partyName, :invoiceId, 'promise', :message, :promiseDate, :promiseAmount, 'open', :userId, :userName)`,
      {
        id: randomUUID(),
        tenantId: actor.tenantId,
        partyId: inv.party_id,
        partyName: inv.customer_name,
        invoiceId: inv.id,
        message: body.note ?? null,
        promiseDate: body.date,
        promiseAmount: amount,
        userId: actor.userId,
        userName: actorName(actor),
      },
    ).catch(() => undefined);

    let whatsapp: { delivered: boolean; via: string; link: string } | null = null;
    if (body.sendWhatsApp && inv.party_mobile) {
      const phone = normalizeImsWhatsAppPhone(String(inv.party_mobile));
      const message = waReminderText("collections", {
        partyName: inv.customer_name ?? undefined,
        title: inv.invoice_no,
        meta: `promise ₹${amount.toLocaleString("en-IN")} by ${body.date}`,
      });
      const link = waMeUrl(phone, message);
      let delivered = false;
      let via = "whatsapp_link";
      if (phone.length >= 10 && typeof deps.host.sendWhatsApp === "function") {
        const sent = await deps.host
          .sendWhatsApp(actor, actor.tenantId, {
            phones: [phone],
            message,
            kind: "ims.crm.collections.promise",
            entityId: inv.id,
            refNo: inv.invoice_no,
          })
          .catch(() => null);
        if (sent?.delivered) {
          delivered = true;
          via = sent.via || "cloud";
        }
      }
      whatsapp = { delivered, via, link };
    }

    await recordEvent(deps, actor, {
      type: "ar.promise",
      entityType: "invoice",
      entityId: inv.id,
      summary: `${inv.customer_name ?? "Customer"} promised ₹${amount.toLocaleString("en-IN")} by ${body.date} on ${inv.invoice_no}`,
    }).catch(() => undefined);

    res.json({
      ok: true,
      invoiceId: inv.id,
      invoiceNo: inv.invoice_no,
      promiseDate: body.date,
      promiseAmount: amount,
      whatsapp,
    });
  });

  /* ---------- Owner digest (Action Desk personal queue) ---------- */
  router.get("/crm/digest", async (req, res) => {
    requireAnyPerm(res, ["enquiries", "crmOpportunities", "crmAccounts", "receivables", "sales"]);
    const actor = actorOf(res);
    const ownerUserId = qint(req.query.ownerUserId, actor.userId ?? 0) || actor.userId || 0;
    const today = todayISO();
    const ownerFilter = ownerUserId > 0;

    const followupOverdue = await one<{ n: number }>(
      deps.db,
      `SELECT COUNT(*) AS n FROM ims_enquiries
       WHERE tenant_id = :tenantId
         AND stage NOT IN ('quoted','won','lost','disqualified')
         AND next_follow_up_at IS NOT NULL AND DATE(next_follow_up_at) < :today
         ${ownerFilter ? "AND owner_user_id = :ownerUserId" : ""}`,
      { tenantId: actor.tenantId, today, ownerUserId },
    ).catch(() => ({ n: 0 }));

    const closeDue = await one<{ n: number }>(
      deps.db,
      `SELECT COUNT(*) AS n FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId
         AND stage IN ('qualify','propose','negotiate','verbal_commit')
         AND expected_close_date IS NOT NULL AND expected_close_date <= :today
         ${ownerFilter ? "AND owner_user_id = :ownerUserId" : ""}`,
      { tenantId: actor.tenantId, today, ownerUserId },
    ).catch(() => ({ n: 0 }));

    const hotDeals = await one<{ n: number }>(
      deps.db,
      `SELECT COUNT(*) AS n FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId
         AND stage IN ('qualify','propose','negotiate','verbal_commit')
         AND (amount >= 100000 OR probability >= 60 OR stage = 'verbal_commit')
         ${ownerFilter ? "AND owner_user_id = :ownerUserId" : ""}`,
      { tenantId: actor.tenantId, ownerUserId },
    ).catch(() => ({ n: 0 }));

    const collections = await one<{ n: number }>(
      deps.db,
      `SELECT COUNT(*) AS n FROM ims_invoices
       WHERE tenant_id = :tenantId
         AND status IN ('issued', 'partial')
         AND COALESCE(doc_kind, 'tax_invoice') IN ('tax_invoice', 'debit_note')
         AND due_date IS NOT NULL AND due_date < :today
         AND (grand_total - COALESCE(amount_paid, 0)) > 0.005`,
      { tenantId: actor.tenantId, today },
    ).catch(() => ({ n: 0 }));

    const counts = {
      followupOverdue: Number(followupOverdue?.n ?? 0),
      closeDue: Number(closeDue?.n ?? 0),
      collections: Number(collections?.n ?? 0),
      hotDeals: Number(hotDeals?.n ?? 0),
    };
    res.json({
      ownerUserId: ownerFilter ? ownerUserId : null,
      counts,
      summary: buildOwnerDigestSummary(counts),
      generatedAt: new Date().toISOString(),
    });
  });

  /* ---------- Soft duplicate account suggestions (manual confirm) ---------- */
  router.get("/crm/accounts/duplicates", async (_req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const parties = await rows<{
      id: string;
      name: string;
      mobile: string | null;
      email: string | null;
      gstin: string | null;
    }>(
      deps.db,
      `SELECT id, name, mobile, email, gstin FROM jbt_parties
       WHERE tenant_id = :tenantId AND kind IN ('customer','both') AND active = 1
       ORDER BY name ASC LIMIT 400`,
      { tenantId: actor.tenantId },
    ).catch(() => []);

    const suggestions: Array<{
      a: { id: string; name: string };
      b: { id: string; name: string };
      score: number;
      reasons: string[];
    }> = [];
    for (let i = 0; i < parties.length; i++) {
      for (let j = i + 1; j < parties.length; j++) {
        const scored = scoreAccountDuplicatePair(parties[i]!, parties[j]!);
        if (scored.score < 70) continue;
        suggestions.push({
          a: { id: parties[i]!.id, name: parties[i]!.name },
          b: { id: parties[j]!.id, name: parties[j]!.name },
          score: scored.score,
          reasons: scored.reasons,
        });
        if (suggestions.length >= 40) break;
      }
      if (suggestions.length >= 40) break;
    }
    suggestions.sort((x, y) => y.score - x.score);
    res.json({ suggestions });
  });

  /* ---------- Confirmed account merge (hierarchy; no hard delete) ---------- */
  router.post("/crm/accounts/merge", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const body = parse(
      z.object({
        keepPartyId: z.string().min(8).max(64),
        mergePartyId: z.string().min(8).max(64),
        note: optText(500),
      }),
      req.body ?? {},
    );
    const gate = validateAccountMerge(body);
    if (!gate.ok) throw badRequest(gate.reason);

    const keep = await one<{ id: string; name: string }>(
      deps.db,
      `SELECT id, name FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id AND kind IN ('customer','both') LIMIT 1`,
      { tenantId: actor.tenantId, id: body.keepPartyId },
    );
    const merge = await one<{ id: string; name: string }>(
      deps.db,
      `SELECT id, name FROM jbt_parties WHERE tenant_id = :tenantId AND id = :id AND kind IN ('customer','both') LIMIT 1`,
      { tenantId: actor.tenantId, id: body.mergePartyId },
    );
    if (!keep || !merge) throw notFound("Account");

    const note = [
      `Merged into ${keep.name} (${keep.id}) by ${actorName(actor)}`,
      body.note?.trim() || null,
    ]
      .filter(Boolean)
      .join(" · ");

    await upsertCrmAccount(deps, actor.tenantId, merge.id, {
      parentPartyId: keep.id,
      lifecycleStage: "churned",
      notes: note,
    });
    await upsertCrmAccount(deps, actor.tenantId, keep.id, {
      notes: `Merged duplicate “${merge.name}” (${merge.id})${body.note?.trim() ? ` · ${body.note.trim()}` : ""}`,
    });
    // Re-home open CRM contacts from child → parent when phone/email not already present.
    await exec(
      deps.db,
      `UPDATE ims_crm_contacts c
       SET c.party_id = :keepId
       WHERE c.tenant_id = :tenantId AND c.party_id = :mergeId AND c.active = 1
         AND NOT EXISTS (
           SELECT 1 FROM ims_crm_contacts x
           WHERE x.tenant_id = c.tenant_id AND x.party_id = :keepId AND x.active = 1
             AND (
               (NULLIF(c.phone_norm, '') IS NOT NULL AND x.phone_norm = c.phone_norm)
               OR (
                 NULLIF(LOWER(TRIM(c.email)), '') IS NOT NULL
                 AND LOWER(TRIM(x.email)) = LOWER(TRIM(c.email))
               )
             )
         )`,
      { keepId: keep.id, mergeId: merge.id, tenantId: actor.tenantId },
    ).catch(() => undefined);

    const crmCfg = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    let rehomed: Record<string, number> = {};
    if (crmCfg.mergeRehomeDocs) {
      rehomed = await rehomeDocsOnMerge(deps, actor.tenantId, keep.id, merge.id);
      await writeMergeAudit(deps, {
        tenantId: actor.tenantId,
        keepPartyId: keep.id,
        mergePartyId: merge.id,
        rehomed,
        note: body.note,
        actorUserId: actor.userId,
        actorName: actorName(actor),
      });
    }

    await recordEvent(deps, actor, {
      type: "crm.account.merge",
      entityType: "party",
      entityId: keep.id,
      summary: `Merged CRM account “${merge.name}” into “${keep.name}”`,
      payload: { rehomed },
    }).catch(() => undefined);

    res.json({
      ok: true,
      keep: await mapAccount(deps, actor.tenantId, keep.id),
      merged: await mapAccount(deps, actor.tenantId, merge.id),
      rehomed,
    });
  });

  /* ---------- CRM settings (moduleConfigs.crm) ---------- */
  router.get("/crm/settings", async (_req, res) => {
    requireAnyPerm(res, ["crmAutomation", "crmAccounts", "crmOpportunities"]);
    const actor = actorOf(res);
    const settings = await getSettings(deps, actor.tenantId);
    res.json({ crm: settings.moduleConfigs.crm });
  });

  router.patch("/crm/settings", async (req, res) => {
    requireAnyPerm(res, ["crmAutomation", "crmAccounts"]);
    const actor = actorOf(res);
    const body = parse(
      z.object({
        enabled: z.boolean().optional(),
        showActionDesk: z.boolean().optional(),
        showAccounts: z.boolean().optional(),
        showContacts: z.boolean().optional(),
        showEnquiries: z.boolean().optional(),
        showOpportunities: z.boolean().optional(),
        showQuotations: z.boolean().optional(),
        showCustomer360: z.boolean().optional(),
        showService: z.boolean().optional(),
        showAutomation: z.boolean().optional(),
        requirePrimaryContactOnHighValue: z.boolean().optional(),
        requireBuyingCommitteeOnHighValue: z.boolean().optional(),
        highValueWonContactInr: z.coerce.number().min(10_000).max(1e9).optional(),
        hotDealAmountInr: z.coerce.number().min(0).max(1e9).optional(),
        hotDealProbability: z.coerce.number().min(0).max(100).optional(),
        atRiskAfterOverdueDays: z.coerce.number().min(1).max(365).optional(),
        defaultCreateSoOnWon: z.boolean().optional(),
        serviceSlaHours: z.coerce.number().min(1).max(720).optional(),
        digestPushEnabled: z.boolean().optional(),
        showRevenueCommand: z.boolean().optional(),
        digestCronEnabled: z.boolean().optional(),
        digestCronHourLocal: z.coerce.number().min(0).max(23).optional(),
        mergeRehomeDocs: z.boolean().optional(),
        lostReasonAnalyticsEnabled: z.boolean().optional(),
        dealIntelligenceEnabled: z.boolean().optional(),
        dealScoreWeightActivity: z.coerce.number().min(0).max(100).optional(),
        dealScoreWeightStageAge: z.coerce.number().min(0).max(100).optional(),
        dealScoreWeightCommittee: z.coerce.number().min(0).max(100).optional(),
        dealScoreWeightArHealth: z.coerce.number().min(0).max(100).optional(),
        dealScoreWeightAmount: z.coerce.number().min(0).max(100).optional(),
        forecastEnabled: z.boolean().optional(),
        forecastHorizonMonths: z.coerce.number().min(1).max(12).optional(),
        cadencesEnabled: z.boolean().optional(),
        cadenceQuietHourStart: z.coerce.number().min(0).max(23).optional(),
        cadenceQuietHourEnd: z.coerce.number().min(0).max(23).optional(),
        ticketToFieldEnabled: z.boolean().optional(),
        installedBaseEnabled: z.boolean().optional(),
        partsToStockHintEnabled: z.boolean().optional(),
        customFieldsEnabled: z.boolean().optional(),
        playbooksEnabled: z.boolean().optional(),
        playbookEnforceChecklist: z.boolean().optional(),
        quotasEnabled: z.boolean().optional(),
        sourceAnalyticsEnabled: z.boolean().optional(),
        atRiskRadarEnabled: z.boolean().optional(),
        staleDealDays: z.coerce.number().min(1).max(365).optional(),
        silentAccountDays: z.coerce.number().min(1).max(365).optional(),
        discountApprovalPct: z.coerce.number().min(0).max(100).optional(),
        creditApprovalInr: z.coerce.number().min(0).max(1e12).optional(),
        portalLiteEnabled: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const current = await getSettings(deps, actor.tenantId);
    const nextConfigs = mergeModuleConfigs(current.moduleConfigs, { crm: body });
    const updated = await updateSettings(deps, actor, { moduleConfigs: nextConfigs });
    res.json({ crm: updated.moduleConfigs.crm });
  });

  /* ---------- Push owner digests (notify_inapp) ---------- */
  router.post("/crm/digest/push", async (req, res) => {
    requireAnyPerm(res, ["crmAutomation", "crmOpportunities", "enquiries"]);
    const actor = actorOf(res);
    const body = parse(z.object({ dryRun: z.boolean().optional() }), req.body ?? {});
    const settings = await getSettings(deps, actor.tenantId);
    if (!settings.moduleConfigs.crm.digestPushEnabled) {
      throw badRequest("Owner digest push is disabled in CRM settings");
    }
    const today = todayISO();
    const owners = await rows<{ owner_user_id: number; owner_name: string | null }>(
      deps.db,
      `SELECT DISTINCT owner_user_id, owner_name FROM (
         SELECT owner_user_id, owner_name FROM ims_enquiries
         WHERE tenant_id = :tenantId AND owner_user_id IS NOT NULL AND owner_user_id > 0
           AND stage NOT IN ('quoted','won','lost','disqualified')
         UNION
         SELECT owner_user_id, owner_name FROM ims_crm_opportunities
         WHERE tenant_id = :tenantId AND owner_user_id IS NOT NULL AND owner_user_id > 0
           AND stage IN ('qualify','propose','negotiate','verbal_commit')
       ) o`,
      { tenantId: actor.tenantId },
    ).catch(() => []);

    const pushed: Array<{ ownerUserId: number; ownerName: string; summary: string; skipped: boolean }> = [];
    for (const o of owners) {
      const ownerUserId = Number(o.owner_user_id);
      if (!Number.isFinite(ownerUserId) || ownerUserId <= 0) continue;
      const followupOverdue = await one<{ n: number }>(
        deps.db,
        `SELECT COUNT(*) AS n FROM ims_enquiries
         WHERE tenant_id = :tenantId AND owner_user_id = :ownerUserId
           AND stage NOT IN ('quoted','won','lost','disqualified')
           AND next_follow_up_at IS NOT NULL AND DATE(next_follow_up_at) < :today`,
        { tenantId: actor.tenantId, ownerUserId, today },
      ).catch(() => ({ n: 0 }));
      const closeDue = await one<{ n: number }>(
        deps.db,
        `SELECT COUNT(*) AS n FROM ims_crm_opportunities
         WHERE tenant_id = :tenantId AND owner_user_id = :ownerUserId
           AND stage IN ('qualify','propose','negotiate','verbal_commit')
           AND expected_close_date IS NOT NULL AND expected_close_date <= :today`,
        { tenantId: actor.tenantId, ownerUserId, today },
      ).catch(() => ({ n: 0 }));
      const hotDeals = await one<{ n: number }>(
        deps.db,
        `SELECT COUNT(*) AS n FROM ims_crm_opportunities
         WHERE tenant_id = :tenantId AND owner_user_id = :ownerUserId
           AND stage IN ('qualify','propose','negotiate','verbal_commit')
           AND (amount >= 100000 OR probability >= 60 OR stage = 'verbal_commit')`,
        { tenantId: actor.tenantId, ownerUserId },
      ).catch(() => ({ n: 0 }));
      const counts = {
        followupOverdue: Number(followupOverdue?.n ?? 0),
        closeDue: Number(closeDue?.n ?? 0),
        collections: 0,
        hotDeals: Number(hotDeals?.n ?? 0),
      };
      const summary = buildOwnerDigestSummary(counts);
      if (!shouldPushOwnerDigest(counts)) {
        pushed.push({ ownerUserId, ownerName: String(o.owner_name ?? ""), summary, skipped: true });
        continue;
      }
      if (!body.dryRun && typeof deps.host.notifyPublic === "function") {
        try {
          await deps.host.notifyPublic(actor.tenantId, {
            eventType: "activity.staff_major_event",
            title: "CRM morning desk",
            body: summary,
            href: `${deps.host.appHref}?m=actionDesk`,
            entityType: "crm_digest",
            entityId: `owner-${ownerUserId}`,
            dedupeKey: `crm-digest:${actor.tenantId}:${ownerUserId}:${today}`,
            severity: "attention",
            targetUserId: ownerUserId,
            meta: { source: "ims_crm_digest", counts },
            expiresInHours: 36,
          });
        } catch {
          /* best-effort inbox push */
        }
      }
      pushed.push({ ownerUserId, ownerName: String(o.owner_name ?? ""), summary, skipped: false });
    }

    res.json({
      dryRun: !!body.dryRun,
      pushed: pushed.filter((p) => !p.skipped).length,
      skipped: pushed.filter((p) => p.skipped).length,
      owners: pushed,
    });
  });

  /* ---------- CRM Analytics (funnel) ---------- */
  router.get("/crm/analytics", async (_req, res) => {
    requireAnyPerm(res, ["crmAccounts", "crmOpportunities", "enquiries", "sales", "reports"]);
    const actor = actorOf(res);
    const tenantId = actor.tenantId;

    const enqStages = await rows<{ stage: string; cnt: number; value: number }>(
      deps.db,
      `SELECT stage, COUNT(*) AS cnt, COALESCE(SUM(estimated_value),0) AS value
       FROM ims_enquiries WHERE tenant_id = :tenantId GROUP BY stage`,
      { tenantId },
    ).catch(() => [] as Array<{ stage: string; cnt: number; value: number }>);

    const oppStages = await rows<{ stage: string; cnt: number; value: number }>(
      deps.db,
      `SELECT stage, COUNT(*) AS cnt, COALESCE(SUM(amount),0) AS value
       FROM ims_crm_opportunities WHERE tenant_id = :tenantId GROUP BY stage`,
      { tenantId },
    ).catch(() => [] as Array<{ stage: string; cnt: number; value: number }>);

    const enqTotal = enqStages.reduce((s, r) => s + Number(r.cnt), 0);
    const quoted = enqStages.filter((r) => r.stage === "quoted" || r.stage === "won").reduce((s, r) => s + Number(r.cnt), 0);
    const wonEnq = enqStages.filter((r) => r.stage === "won").reduce((s, r) => s + Number(r.cnt), 0);
    const wonOpp = oppStages.filter((r) => r.stage === "won").reduce((s, r) => s + Number(r.cnt), 0);
    const wonValue = oppStages.filter((r) => r.stage === "won").reduce((s, r) => s + money(r.value), 0);
    const openPipe = oppStages
      .filter((r) => ["qualify", "propose", "negotiate", "verbal_commit"].includes(r.stage))
      .reduce((s, r) => s + money(r.value), 0);

    const invoiced = await one<{ cnt: number; value: number }>(
      deps.db,
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(grand_total),0) AS value
       FROM ims_invoices WHERE tenant_id = :tenantId AND status IN ('issued','partial','paid')
         AND invoice_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)`,
      { tenantId },
    ).catch(() => ({ cnt: 0, value: 0 }));

    const owners = await rows<{ owner: string; openDeals: number; pipeline: number; won: number }>(
      deps.db,
      `SELECT COALESCE(owner_name, 'Unassigned') AS owner,
              SUM(CASE WHEN stage IN ('qualify','propose','negotiate','verbal_commit') THEN 1 ELSE 0 END) AS openDeals,
              COALESCE(SUM(CASE WHEN stage IN ('qualify','propose','negotiate','verbal_commit') THEN amount ELSE 0 END),0) AS pipeline,
              SUM(CASE WHEN stage = 'won' THEN 1 ELSE 0 END) AS won
       FROM ims_crm_opportunities WHERE tenant_id = :tenantId
       GROUP BY COALESCE(owner_name, 'Unassigned')
       ORDER BY pipeline DESC LIMIT 12`,
      { tenantId },
    ).catch(() => [] as Array<{ owner: string; openDeals: number; pipeline: number; won: number }>);

    res.json({
      funnel: [
        { key: "enquiries", label: "Enquiries", count: enqTotal, value: enqStages.reduce((s, r) => s + money(r.value), 0) },
        { key: "quoted", label: "Quoted+", count: quoted, value: 0 },
        { key: "won", label: "Won deals", count: Math.max(wonEnq, wonOpp), value: wonValue },
        { key: "invoiced_90d", label: "Invoiced (90d)", count: Number(invoiced?.cnt ?? 0), value: money(invoiced?.value) },
      ],
      openPipelineValue: openPipe,
      byEnquiryStage: enqStages.map((r) => ({ stage: r.stage, count: Number(r.cnt), value: money(r.value) })),
      byOpportunityStage: oppStages.map((r) => ({ stage: r.stage, count: Number(r.cnt), value: money(r.value) })),
      owners: owners.map((o) => ({
        owner: o.owner,
        openDeals: Number(o.openDeals),
        pipeline: money(o.pipeline),
        won: Number(o.won),
      })),
    });
  });

  /* Link quotation onto opportunity */
  router.post("/crm/opportunities/:id/link-quotation", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const id = String(req.params.id);
    const body = parse(z.object({ quotationId: z.string().min(8).max(64) }), req.body);
    const existing = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!existing) throw notFound("Opportunity");
    const quote = await one<{ id: string; quote_no: string }>(
      deps.db,
      `SELECT id, quote_no FROM ims_quotations WHERE tenant_id = :tenantId AND id = :qid LIMIT 1`,
      { tenantId: actor.tenantId, qid: body.quotationId },
    );
    if (!quote) throw notFound("Quotation");
    const nextStage = stageAfterLinkQuotation(normalizeOppStage(existing.stage));
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET primary_quotation_id = :qid, primary_quote_no = :qno,
          stage = :stage,
          probability = CASE WHEN :stage <> stage THEN :prob ELSE probability END
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        qid: quote.id,
        qno: quote.quote_no,
        stage: nextStage,
        prob: OPP_STAGE_PROBABILITY[nextStage],
        tenantId: actor.tenantId,
        id,
      },
    );
    await exec(
      deps.db,
      `INSERT INTO ims_crm_opportunity_activities (id, tenant_id, opportunity_id, kind, direction, summary, actor_user_id, actor_name)
       VALUES (:id, :tenantId, :oppId, 'note', 'internal', :summary, :actorId, :actorName)`,
      {
        id: randomUUID(),
        tenantId: actor.tenantId,
        oppId: id,
        summary: `Linked quotation ${quote.quote_no}${nextStage !== existing.stage ? ` · stage ${existing.stage} → ${nextStage}` : ""}`,
        actorId: actor.userId,
        actorName: actorName(actor),
      },
    );
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_opportunities WHERE id = :id`, { id });
    res.json({ opportunity: await enrichOpp(deps, actor.tenantId, row!) });
  });
}
