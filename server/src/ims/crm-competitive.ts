/**
 * Competitive CRM APIs (W14–W18) — intelligence, forecast, cadences, contracts,
 * playbooks, quotas, radar, portal lite, merge re-home helpers.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Router } from "express";
import { z } from "zod";
import {
  actorName,
  actorOf,
  optText,
  parse,
  qstr,
  requireAnyPerm,
  requirePerm,
  type ImsDeps,
} from "./context.js";
import {
  OPEN_OPPORTUNITY_STAGES,
  normalizeOppStage,
  validateAccountMerge,
} from "./crm-logic.js";
import {
  MERGE_REHOME_TARGETS,
  aggregateLostReasons,
  approvalGateRequired,
  buildForecastPulse,
  computeDealHealthScore,
  contractRenewalBucket,
  detectAtRiskDeals,
  detectSilentAccounts,
  nextCadenceDueAt,
  parseCadenceSteps,
  planMergeRehome,
  playbookProgress,
  quotaAttainment,
  sourceAttributionRollup,
  type PlaybookItem,
} from "./crm-intelligence.js";
import { exec, money, one, rows, tsOf } from "./db.js";
import { badRequest, notFound } from "./host.js";
import { getSettings } from "./settings.js";
import { todayISO } from "./logic.js";

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function registerCrmCompetitive(router: Router, deps: ImsDeps): void {
  /* ---------- Analytics extensions: lost reasons + sources + forecast ---------- */
  router.get("/crm/analytics/lost-reasons", async (_req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "reports", "enquiries"]);
    const actor = actorOf(res);
    const settings = await getSettings(deps, actor.tenantId);
    if (!settings.moduleConfigs.crm.lostReasonAnalyticsEnabled) {
      res.json({ enabled: false, reasons: [] });
      return;
    }
    const lost = await rows<{ lost_reason: string | null; amount: number }>(
      deps.db,
      `SELECT lost_reason, amount FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND stage = 'lost'`,
      { tenantId: actor.tenantId },
    ).catch(() => []);
    res.json({
      enabled: true,
      reasons: aggregateLostReasons(lost.map((r) => ({ lostReason: r.lost_reason, amount: money(r.amount) }))),
    });
  });

  router.get("/crm/analytics/sources", async (_req, res) => {
    requireAnyPerm(res, ["crmAccounts", "enquiries", "reports"]);
    const actor = actorOf(res);
    const settings = await getSettings(deps, actor.tenantId);
    if (!settings.moduleConfigs.crm.sourceAnalyticsEnabled) {
      res.json({ enabled: false, sources: [] });
      return;
    }
    const enq = await rows<{ source: string | null; cnt: number; value: number }>(
      deps.db,
      `SELECT COALESCE(NULLIF(TRIM(source),''),'unknown') AS source,
              COUNT(*) AS cnt, COALESCE(SUM(estimated_value),0) AS value
       FROM ims_enquiries WHERE tenant_id = :tenantId
       GROUP BY COALESCE(NULLIF(TRIM(source),''),'unknown')
       ORDER BY value DESC LIMIT 40`,
      { tenantId: actor.tenantId },
    ).catch(() => []);
    res.json({
      enabled: true,
      sources: sourceAttributionRollup(
        enq.map((r) => ({ source: r.source, count: Number(r.cnt), value: money(r.value) })),
      ),
    });
  });

  router.get("/crm/forecast", async (_req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "reports", "sales"]);
    const actor = actorOf(res);
    const settings = await getSettings(deps, actor.tenantId);
    const crm = settings.moduleConfigs.crm;
    if (!crm.forecastEnabled) {
      res.json({ enabled: false, months: [], totalWeighted: 0, totalBestCase: 0, undatedWeighted: 0 });
      return;
    }
    const deals = await rows<{
      id: string;
      amount: number;
      probability: number;
      expected_close_date: string | null;
      stage: string;
    }>(
      deps.db,
      `SELECT id, amount, probability, expected_close_date, stage FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND stage IN ('qualify','propose','negotiate','verbal_commit')`,
      { tenantId: actor.tenantId },
    ).catch(() => []);
    const pulse = buildForecastPulse(
      deals.map((d) => ({
        id: d.id,
        amount: money(d.amount),
        probability: Number(d.probability) || 0,
        expectedClose: d.expected_close_date ? String(d.expected_close_date).slice(0, 10) : null,
        stage: d.stage,
      })),
      { todayISO: todayISO(), horizonMonths: crm.forecastHorizonMonths },
    );
    res.json({ enabled: true, ...pulse });
  });

  /* ---------- Deal intelligence ---------- */
  router.get("/crm/opportunities/:id/health", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const settings = await getSettings(deps, actor.tenantId);
    const crm = settings.moduleConfigs.crm;
    if (!crm.dealIntelligenceEnabled) {
      res.json({ enabled: false, score: null });
      return;
    }
    const id = String(req.params.id);
    const opp = await one<{
      id: string;
      stage: string;
      amount: number;
      probability: number;
      party_id: string | null;
      primary_contact_id: string | null;
      updated_at: Date | string | null;
      expected_close_date: string | null;
    }>(
      deps.db,
      `SELECT id, stage, amount, probability, party_id, primary_contact_id, updated_at, expected_close_date
       FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`,
      { tenantId: actor.tenantId, id },
    );
    if (!opp) throw notFound("Opportunity");

    const lastAct = await one<{ created_at: Date | string }>(
      deps.db,
      `SELECT created_at FROM ims_crm_opportunity_activities
       WHERE tenant_id = :tenantId AND opportunity_id = :id ORDER BY created_at DESC LIMIT 1`,
      { tenantId: actor.tenantId, id },
    ).catch(() => null);

    const contact = opp.primary_contact_id
      ? await one<{ decision_role: string }>(
          deps.db,
          `SELECT decision_role FROM ims_crm_contacts WHERE tenant_id = :tenantId AND id = :id`,
          { tenantId: actor.tenantId, id: opp.primary_contact_id },
        ).catch(() => null)
      : null;

    let overdueAr = 0;
    if (opp.party_id) {
      const ar = await one<{ overdue: number }>(
        deps.db,
        `SELECT COALESCE(SUM(grand_total - COALESCE(amount_paid,0)),0) AS overdue
         FROM ims_invoices
         WHERE tenant_id = :tenantId AND party_id = :partyId
           AND status IN ('issued','partial')
           AND due_date IS NOT NULL AND due_date < CURDATE()`,
        { tenantId: actor.tenantId, partyId: opp.party_id },
      ).catch(() => ({ overdue: 0 }));
      overdueAr = money(ar?.overdue);
    }

    const today = todayISO();
    const actAt = lastAct?.created_at ? String(tsOf(lastAct.created_at)).slice(0, 10) : null;
    const updAt = opp.updated_at ? String(tsOf(opp.updated_at)).slice(0, 10) : null;
    const daysSinceActivity = actAt ? daysBetween(actAt, today) : updAt ? daysBetween(updAt, today) : null;
    const daysInStage = updAt ? daysBetween(updAt, today) : null;
    const role = String(contact?.decision_role ?? "");
    const health = computeDealHealthScore({
      stage: opp.stage,
      amount: money(opp.amount),
      probability: Number(opp.probability) || 0,
      daysSinceActivity,
      daysInStage,
      hasChampionOrEconomic: role === "champion" || role === "economic",
      hasPrimaryContact: !!opp.primary_contact_id,
      overdueArAmount: overdueAr,
      hotDealAmountInr: crm.hotDealAmountInr,
      weights: {
        activity: crm.dealScoreWeightActivity,
        stageAge: crm.dealScoreWeightStageAge,
        committee: crm.dealScoreWeightCommittee,
        arHealth: crm.dealScoreWeightArHealth,
        amountFit: crm.dealScoreWeightAmount,
      },
    });
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET health_score = :score WHERE tenant_id = :tenantId AND id = :id`,
      { score: health.score, tenantId: actor.tenantId, id },
    ).catch(() => undefined);
    res.json({ enabled: true, ...health });
  });

  /* ---------- At-risk radar ---------- */
  router.get("/crm/radar", async (_req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "crmAccounts", "enquiries"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.atRiskRadarEnabled) {
      res.json({ enabled: false, deals: [], accounts: [] });
      return;
    }
    const today = todayISO();
    const opps = await rows<{
      id: string;
      name: string;
      stage: string;
      amount: number;
      health_score: number | null;
      expected_close_date: string | null;
      updated_at: Date | string | null;
      last_act: Date | string | null;
    }>(
      deps.db,
      `SELECT o.id, o.name, o.stage, o.amount, o.health_score, o.expected_close_date, o.updated_at,
              (SELECT MAX(a.created_at) FROM ims_crm_opportunity_activities a
               WHERE a.tenant_id = o.tenant_id AND a.opportunity_id = o.id) AS last_act
       FROM ims_crm_opportunities o
       WHERE o.tenant_id = :tenantId AND o.stage IN ('qualify','propose','negotiate','verbal_commit')
       LIMIT 300`,
      { tenantId: actor.tenantId },
    ).catch(() => []);

    const dealInputs = opps.map((o) => {
      const close = o.expected_close_date ? String(o.expected_close_date).slice(0, 10) : null;
      const act = o.last_act ? String(tsOf(o.last_act)).slice(0, 10) : o.updated_at ? String(tsOf(o.updated_at)).slice(0, 10) : null;
      return {
        id: o.id,
        stage: o.stage,
        daysSinceActivity: act ? daysBetween(act, today) : null,
        daysPastClose: close && close < today ? daysBetween(close, today) : null,
        healthScore: o.health_score == null ? null : Number(o.health_score),
        name: o.name,
        amount: money(o.amount),
      };
    });
    const signals = detectAtRiskDeals(dealInputs, { staleDealDays: crm.staleDealDays });
    const byId = new Map(dealInputs.map((d) => [d.id, d]));
    const deals = signals.map((s) => ({
      ...s,
      name: byId.get(s.id)?.name ?? "",
      amount: byId.get(s.id)?.amount ?? 0,
    }));

    const parties = await rows<{ party_id: string; name: string; touched: string | null; pipeline: number }>(
      deps.db,
      `SELECT p.id AS party_id, p.name,
              GREATEST(
                COALESCE((SELECT MAX(e.updated_at) FROM ims_enquiries e WHERE e.tenant_id = p.tenant_id AND e.party_id = p.id), '1970-01-01'),
                COALESCE((SELECT MAX(o.updated_at) FROM ims_crm_opportunities o WHERE o.tenant_id = p.tenant_id AND o.party_id = p.id), '1970-01-01')
              ) AS touched,
              COALESCE((SELECT SUM(o.amount) FROM ims_crm_opportunities o
                        WHERE o.tenant_id = p.tenant_id AND o.party_id = p.id
                          AND o.stage IN ('qualify','propose','negotiate','verbal_commit')),0) AS pipeline
       FROM jbt_parties p
       WHERE p.tenant_id = :tenantId AND p.kind IN ('customer','both') AND p.active = 1
       LIMIT 400`,
      { tenantId: actor.tenantId },
    ).catch(() => []);

    const silent = detectSilentAccounts(
      parties.map((p) => {
        const touch = p.touched ? String(tsOf(p.touched)).slice(0, 10) : null;
        return {
          partyId: p.party_id,
          daysSinceTouch: touch && touch !== "1970-01-01" ? daysBetween(touch, today) : 999,
          openPipeline: money(p.pipeline),
        };
      }),
      { silentAccountDays: crm.silentAccountDays },
    );
    const nameBy = new Map(parties.map((p) => [p.party_id, p.name]));
    res.json({
      enabled: true,
      deals,
      accounts: silent.map((a) => ({ ...a, name: nameBy.get(a.partyId) ?? "" })),
    });
  });

  /* ---------- Revenue command center ---------- */
  router.get("/crm/command-center", async (_req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "crmAccounts", "receivables", "reports", "sales"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.showRevenueCommand) {
      res.json({ enabled: false });
      return;
    }
    const today = todayISO();
    const openPipe = await one<{ n: number; value: number }>(
      deps.db,
      `SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS value FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND stage IN ('qualify','propose','negotiate','verbal_commit')`,
      { tenantId: actor.tenantId },
    ).catch(() => ({ n: 0, value: 0 }));
    const wonMonth = await one<{ n: number; value: number }>(
      deps.db,
      `SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS value FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND stage = 'won'
         AND DATE_FORMAT(COALESCE(closed_at, updated_at), '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')`,
      { tenantId: actor.tenantId },
    ).catch(() => ({ n: 0, value: 0 }));
    const collections = await one<{ n: number; value: number }>(
      deps.db,
      `SELECT COUNT(*) AS n, COALESCE(SUM(grand_total - COALESCE(amount_paid,0)),0) AS value
       FROM ims_invoices
       WHERE tenant_id = :tenantId AND status IN ('issued','partial')
         AND due_date IS NOT NULL AND due_date < :today`,
      { tenantId: actor.tenantId, today },
    ).catch(() => ({ n: 0, value: 0 }));
    const sla = await one<{ n: number }>(
      deps.db,
      `SELECT COUNT(*) AS n FROM ims_tickets
       WHERE tenant_id = :tenantId AND ticket_kind = 'customer'
         AND status NOT IN ('resolved','closed','cancelled')
         AND sla_due_at IS NOT NULL AND sla_due_at < NOW()`,
      { tenantId: actor.tenantId },
    ).catch(() => ({ n: 0 }));
    const renewals = crm.installedBaseEnabled
      ? await one<{ n: number }>(
          deps.db,
          `SELECT COUNT(*) AS n FROM ims_crm_contracts
           WHERE tenant_id = :tenantId AND status = 'active'
             AND ends_on IS NOT NULL AND ends_on <= DATE_ADD(CURDATE(), INTERVAL 30 DAY)`,
          { tenantId: actor.tenantId },
        ).catch(() => ({ n: 0 }))
      : { n: 0 };

    res.json({
      enabled: true,
      openDeals: Number(openPipe?.n ?? 0),
      openPipelineValue: money(openPipe?.value),
      wonThisMonth: Number(wonMonth?.n ?? 0),
      wonThisMonthValue: money(wonMonth?.value),
      overdueInvoices: Number(collections?.n ?? 0),
      overdueValue: money(collections?.value),
      serviceSlaBreaches: Number(sla?.n ?? 0),
      renewalsDueSoon: Number(renewals?.n ?? 0),
      generatedAt: new Date().toISOString(),
    });
  });

  /* ---------- Cadences ---------- */
  router.get("/crm/cadences", async (_req, res) => {
    requireAnyPerm(res, ["crmAutomation", "crmOpportunities"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.cadencesEnabled) {
      res.json({ enabled: false, cadences: [] });
      return;
    }
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_crm_cadences WHERE tenant_id = :tenantId ORDER BY updated_at DESC LIMIT 100`,
      { tenantId: actor.tenantId },
    ).catch(() => []);
    res.json({
      enabled: true,
      cadences: list.map((r) => mapCadence(r)),
    });
  });

  router.post("/crm/cadences", async (req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.cadencesEnabled) throw badRequest("WhatsApp cadences are disabled in CRM settings");
    const body = parse(
      z.object({
        name: z.string().trim().min(2).max(160),
        targetKind: z.enum(["opportunity", "enquiry"]).default("opportunity"),
        steps: z.array(z.record(z.string(), z.unknown())).min(1).max(20),
        active: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const steps = parseCadenceSteps(body.steps);
    if (!steps.length) throw badRequest("Add at least one valid cadence step");
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_crm_cadences
         (id, tenant_id, name, target_kind, active, steps_json, created_by_user_id, created_by_name)
       VALUES (:id, :tenantId, :name, :targetKind, :active, :stepsJson, :userId, :userName)`,
      {
        id,
        tenantId: actor.tenantId,
        name: body.name,
        targetKind: body.targetKind,
        active: body.active === false ? 0 : 1,
        stepsJson: JSON.stringify(steps),
        userId: actor.userId,
        userName: actorName(actor),
      },
    );
    const row = await one<Record<string, unknown>>(deps.db, `SELECT * FROM ims_crm_cadences WHERE id = :id`, { id });
    res.json({ cadence: mapCadence(row!) });
  });

  router.post("/crm/cadences/:id/enroll", async (req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "enquiries", "crmAutomation"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.cadencesEnabled) throw badRequest("Cadences disabled");
    const cadenceId = String(req.params.id);
    const body = parse(
      z.object({
        targetKind: z.enum(["opportunity", "enquiry"]),
        targetId: z.string().min(8).max(64),
        partyId: z.string().min(8).max(64).optional(),
        ownerUserId: z.coerce.number().int().positive().optional(),
      }),
      req.body ?? {},
    );
    const cadence = await one<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_crm_cadences WHERE tenant_id = :tenantId AND id = :id AND active = 1`,
      { tenantId: actor.tenantId, id: cadenceId },
    );
    if (!cadence) throw notFound("Cadence");
    const steps = parseCadenceSteps(safeJson(cadence.steps_json));
    const enrolledAt = new Date().toISOString();
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_crm_cadence_enrollments
         (id, tenant_id, cadence_id, target_kind, target_id, party_id, step_index, status, next_due_at, owner_user_id)
       VALUES (:id, :tenantId, :cadenceId, :targetKind, :targetId, :partyId, 0, 'active', :nextDue, :ownerUserId)`,
      {
        id,
        tenantId: actor.tenantId,
        cadenceId,
        targetKind: body.targetKind,
        targetId: body.targetId,
        partyId: body.partyId ?? null,
        nextDue: nextCadenceDueAt(enrolledAt, steps, 0)?.slice(0, 19).replace("T", " ") ?? null,
        ownerUserId: body.ownerUserId ?? actor.userId ?? null,
      },
    );
    res.json({ enrollment: { id, cadenceId, stepIndex: 0, status: "active" } });
  });

  /* ---------- Contracts / installed base ---------- */
  router.get("/crm/contracts", async (req, res) => {
    requireAnyPerm(res, ["crmAccounts", "crmService"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.installedBaseEnabled) {
      res.json({ enabled: false, contracts: [] });
      return;
    }
    const partyId = qstr(req.query.partyId);
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT c.*, p.name AS party_name FROM ims_crm_contracts c
       LEFT JOIN jbt_parties p ON p.id = c.party_id AND p.tenant_id = c.tenant_id
       WHERE c.tenant_id = :tenantId ${partyId ? "AND c.party_id = :partyId" : ""}
       ORDER BY COALESCE(c.ends_on, '9999-12-31') ASC LIMIT 200`,
      { tenantId: actor.tenantId, partyId },
    ).catch(() => []);
    const today = todayISO();
    res.json({
      enabled: true,
      contracts: list.map((r) => ({
        id: String(r.id),
        partyId: String(r.party_id),
        partyName: String(r.party_name ?? ""),
        kind: String(r.kind ?? "amc"),
        title: String(r.title ?? ""),
        serialNo: String(r.serial_no ?? ""),
        productName: String(r.product_name ?? ""),
        startsOn: r.starts_on ? String(r.starts_on).slice(0, 10) : null,
        endsOn: r.ends_on ? String(r.ends_on).slice(0, 10) : null,
        amount: money(r.amount),
        status: String(r.status ?? "active"),
        notes: String(r.notes ?? ""),
        renewal: contractRenewalBucket(r.ends_on ? String(r.ends_on) : null, today),
      })),
    });
  });

  router.post("/crm/contracts", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.installedBaseEnabled) throw badRequest("Installed-base / AMC is disabled in CRM settings");
    const body = parse(
      z.object({
        partyId: z.string().min(8).max(64),
        kind: z.enum(["amc", "warranty", "installed", "subscription"]).default("amc"),
        title: z.string().trim().min(2).max(200),
        serialNo: optText(120),
        productName: optText(200),
        startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
        endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
        amount: z.coerce.number().min(0).max(1e12).optional(),
        status: z.enum(["active", "expired", "cancelled"]).optional(),
        notes: optText(2000),
      }),
      req.body ?? {},
    );
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_crm_contracts
         (id, tenant_id, party_id, kind, title, serial_no, product_name, starts_on, ends_on, amount, status, notes, created_by_user_id, created_by_name)
       VALUES (:id, :tenantId, :partyId, :kind, :title, :serialNo, :productName, :startsOn, :endsOn, :amount, :status, :notes, :userId, :userName)`,
      {
        id,
        tenantId: actor.tenantId,
        partyId: body.partyId,
        kind: body.kind,
        title: body.title,
        serialNo: body.serialNo ?? null,
        productName: body.productName ?? null,
        startsOn: body.startsOn ?? null,
        endsOn: body.endsOn ?? null,
        amount: body.amount ?? 0,
        status: body.status ?? "active",
        notes: body.notes ?? null,
        userId: actor.userId,
        userName: actorName(actor),
      },
    );
    res.json({ id, ok: true });
  });

  /* ---------- Playbooks ---------- */
  router.get("/crm/playbooks", async (req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "crmAutomation"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.playbooksEnabled) {
      res.json({ enabled: false, playbooks: [] });
      return;
    }
    const stage = qstr(req.query.stage);
    const list = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_crm_playbooks WHERE tenant_id = :tenantId AND active = 1
         ${stage ? "AND stage = :stage" : ""}
       ORDER BY stage ASC, name ASC`,
      { tenantId: actor.tenantId, stage },
    ).catch(() => []);
    res.json({
      enabled: true,
      enforceChecklist: crm.playbookEnforceChecklist,
      playbooks: list.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        stage: String(r.stage),
        checklist: normalizePlaybookChecklist(safeJson(r.checklist_json)),
        active: true,
      })),
    });
  });

  router.post("/crm/playbooks", async (req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.playbooksEnabled) throw badRequest("Playbooks disabled in CRM settings");
    const body = parse(
      z.object({
        name: z.string().trim().min(2).max(160),
        stage: z.enum(["qualify", "propose", "negotiate", "verbal_commit"]),
        checklist: z.array(z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(160), required: z.boolean().optional() })).min(1).max(30),
      }),
      req.body ?? {},
    );
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_crm_playbooks (id, tenant_id, name, stage, checklist_json, active)
       VALUES (:id, :tenantId, :name, :stage, :checklist, 1)`,
      {
        id,
        tenantId: actor.tenantId,
        name: body.name,
        stage: body.stage,
        checklist: JSON.stringify(body.checklist),
      },
    );
    res.json({ id, ok: true });
  });

  router.post("/crm/opportunities/:id/playbook-progress", async (req, res) => {
    requirePerm(res, "crmOpportunities");
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.playbooksEnabled) throw badRequest("Playbooks disabled");
    const id = String(req.params.id);
    const body = parse(z.object({ doneIds: z.array(z.string()).max(40) }), req.body ?? {});
    const opp = await one<{ stage: string; playbook_progress_json: unknown }>(
      deps.db,
      `SELECT stage, playbook_progress_json FROM ims_crm_opportunities WHERE tenant_id = :tenantId AND id = :id`,
      { tenantId: actor.tenantId, id },
    );
    if (!opp) throw notFound("Opportunity");
    const pb = await one<{ checklist_json: unknown }>(
      deps.db,
      `SELECT checklist_json FROM ims_crm_playbooks
       WHERE tenant_id = :tenantId AND stage = :stage AND active = 1 ORDER BY name ASC, updated_at DESC LIMIT 1`,
      { tenantId: actor.tenantId, stage: normalizeOppStage(opp.stage) },
    ).catch(() => null);
    const checklist = normalizePlaybookChecklist(safeJson(pb?.checklist_json));
    const progress = playbookProgress(checklist, body.doneIds);
    await exec(
      deps.db,
      `UPDATE ims_crm_opportunities SET playbook_progress_json = :json WHERE tenant_id = :tenantId AND id = :id`,
      { json: JSON.stringify({ doneIds: body.doneIds, ...progress }), tenantId: actor.tenantId, id },
    );
    res.json({ progress, enforceChecklist: crm.playbookEnforceChecklist });
  });

  /* ---------- Quotas ---------- */
  router.get("/crm/quotas", async (req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "reports"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.quotasEnabled) {
      res.json({ enabled: false, quotas: [] });
      return;
    }
    const periodYm = qstr(req.query.periodYm) || todayISO().slice(0, 7);
    const quotas = await rows<Record<string, unknown>>(
      deps.db,
      `SELECT * FROM ims_crm_owner_quotas WHERE tenant_id = :tenantId AND period_ym = :periodYm`,
      { tenantId: actor.tenantId, periodYm },
    ).catch(() => []);
    const won = await rows<{ owner_user_id: number; won_deals: number; won_amount: number }>(
      deps.db,
      `SELECT owner_user_id,
              SUM(CASE WHEN stage = 'won' THEN 1 ELSE 0 END) AS won_deals,
              COALESCE(SUM(CASE WHEN stage = 'won' THEN amount ELSE 0 END),0) AS won_amount
       FROM ims_crm_opportunities
       WHERE tenant_id = :tenantId AND owner_user_id IS NOT NULL
         AND DATE_FORMAT(COALESCE(closed_at, updated_at), '%Y-%m') = :periodYm
       GROUP BY owner_user_id`,
      { tenantId: actor.tenantId, periodYm },
    ).catch(() => []);
    const wonBy = new Map(won.map((w) => [Number(w.owner_user_id), w]));
    res.json({
      enabled: true,
      periodYm,
      quotas: quotas.map((q) => {
        const ownerUserId = Number(q.owner_user_id);
        const w = wonBy.get(ownerUserId);
        const targetAmount = money(q.target_amount);
        const targetDeals = Number(q.target_deals) || 0;
        const wonAmount = money(w?.won_amount);
        const wonDeals = Number(w?.won_deals) || 0;
        return {
          id: String(q.id),
          ownerUserId,
          ownerName: String(q.owner_name ?? ""),
          periodYm: String(q.period_ym),
          targetAmount,
          targetDeals,
          wonAmount,
          wonDeals,
          ...quotaAttainment({ targetAmount, wonAmount, targetDeals, wonDeals }),
        };
      }),
    });
  });

  router.post("/crm/quotas", async (req, res) => {
    requirePerm(res, "crmAutomation");
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.quotasEnabled) throw badRequest("Quotas disabled in CRM settings");
    const body = parse(
      z.object({
        ownerUserId: z.coerce.number().int().positive(),
        ownerName: optText(120),
        periodYm: z.string().regex(/^\d{4}-\d{2}$/),
        targetAmount: z.coerce.number().min(0).max(1e12),
        targetDeals: z.coerce.number().int().min(0).max(1_000_000).optional(),
      }),
      req.body ?? {},
    );
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_crm_owner_quotas
         (id, tenant_id, owner_user_id, owner_name, period_ym, target_amount, target_deals)
       VALUES (:id, :tenantId, :ownerUserId, :ownerName, :periodYm, :targetAmount, :targetDeals)
       ON DUPLICATE KEY UPDATE
         owner_name = VALUES(owner_name),
         target_amount = VALUES(target_amount),
         target_deals = VALUES(target_deals),
         id = IF(id IS NULL OR id = '', VALUES(id), id)`,
      {
        id,
        tenantId: actor.tenantId,
        ownerUserId: body.ownerUserId,
        ownerName: body.ownerName ?? null,
        periodYm: body.periodYm,
        targetAmount: body.targetAmount,
        targetDeals: body.targetDeals ?? 0,
      },
    );
    res.json({ ok: true });
  });

  /* ---------- Approval gate check ---------- */
  router.post("/crm/approvals/check", async (req, res) => {
    requireAnyPerm(res, ["crmOpportunities", "quotations", "sales"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    const body = parse(
      z.object({
        discountPct: z.coerce.number().min(0).max(100).default(0),
        creditExposureInr: z.coerce.number().min(0).max(1e12).default(0),
      }),
      req.body ?? {},
    );
    res.json(
      approvalGateRequired({
        discountPct: body.discountPct,
        discountApprovalPct: crm.discountApprovalPct,
        creditExposureInr: body.creditExposureInr,
        creditApprovalInr: crm.creditApprovalInr,
      }),
    );
  });

  /* ---------- Parts used → stock hint (lite) ---------- */
  router.post("/crm/service-tickets/:id/parts-used", async (req, res) => {
    requireAnyPerm(res, ["crmService", "stockOut", "items"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.partsToStockHintEnabled) throw badRequest("Parts → stock hint is disabled in CRM settings");
    const id = String(req.params.id);
    const body = parse(
      z.object({
        parts: z
          .array(
            z.object({
              sku: z.string().trim().min(1).max(64).optional(),
              name: z.string().trim().min(1).max(160),
              qty: z.coerce.number().positive().max(1e6),
              itemId: z.string().min(8).max(64).optional(),
            }),
          )
          .min(1)
          .max(40),
        note: optText(500),
      }),
      req.body ?? {},
    );
    const ticket = await one<{ id: string; ticket_no: string; party_id: string | null; subject: string }>(
      deps.db,
      `SELECT id, ticket_no, party_id, subject FROM ims_tickets
       WHERE tenant_id = :tenantId AND id = :id AND ticket_kind = 'customer'`,
      { tenantId: actor.tenantId, id },
    );
    if (!ticket) throw notFound("Service ticket");

    const hints: Array<{ name: string; sku: string; qty: number; itemId: string | null; onHand: number | null; stockOutSuggested: boolean }> = [];
    for (const p of body.parts) {
      let itemId = p.itemId ?? null;
      let onHand: number | null = null;
      if (!itemId && p.sku) {
        const item = await one<{ id: string; current_stock: number }>(
          deps.db,
          `SELECT id, current_stock FROM ims_items WHERE tenant_id = :tenantId AND sku = :sku AND active = 1 LIMIT 1`,
          { tenantId: actor.tenantId, sku: p.sku },
        ).catch(() => null);
        itemId = item?.id ?? null;
        if (item) onHand = Number(item.current_stock);
      }
      if (itemId && onHand == null) {
        const stock = await one<{ current_stock: number }>(
          deps.db,
          `SELECT current_stock FROM ims_items WHERE tenant_id = :tenantId AND id = :itemId LIMIT 1`,
          { tenantId: actor.tenantId, itemId },
        ).catch(() => null);
        onHand = stock ? Number(stock.current_stock) : null;
      }
      hints.push({
        name: p.name,
        sku: p.sku ?? "",
        qty: p.qty,
        itemId,
        onHand,
        stockOutSuggested: true,
      });
    }

    await exec(
      deps.db,
      `UPDATE ims_tickets SET description = CONCAT(COALESCE(description,''), :trail)
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        trail: `\n[parts ${new Date().toISOString().slice(0, 10)}] ${hints
          .map((h) => `${h.name}×${h.qty}`)
          .join(", ")}${body.note ? ` · ${body.note}` : ""}`,
        tenantId: actor.tenantId,
        id,
      },
    ).catch(() => undefined);

    res.json({
      ok: true,
      ticketId: ticket.id,
      ticketNo: ticket.ticket_no,
      partyId: ticket.party_id,
      hints,
      nextStep: "Open Stock Out with these lines, or create a BOM DC for site consumption.",
      deepLinks: {
        stockOut: "?m=stockout",
        bomDc: "?m=bomDc",
      },
    });
  });

  /* ---------- Ticket → field task ---------- */
  router.post("/crm/service-tickets/:id/dispatch-field", async (req, res) => {
    requireAnyPerm(res, ["crmService", "field"]);
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.ticketToFieldEnabled) throw badRequest("Ticket → field dispatch is disabled in CRM settings");
    const id = String(req.params.id);
    const body = parse(
      z.object({
        title: optText(200),
        dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
        notes: optText(2000),
      }),
      req.body ?? {},
    );
    const ticket = await one<{
      id: string;
      subject: string;
      party_id: string | null;
      party_name: string | null;
      field_task_id: string | null;
      sla_due_at: Date | string | null;
    }>(
      deps.db,
      `SELECT t.id, t.subject, t.party_id, p.name AS party_name, t.field_task_id, t.sla_due_at
       FROM ims_tickets t
       LEFT JOIN jbt_parties p ON p.id = t.party_id AND p.tenant_id = t.tenant_id
       WHERE t.tenant_id = :tenantId AND t.id = :id AND t.ticket_kind = 'customer'`,
      { tenantId: actor.tenantId, id },
    );
    if (!ticket) throw notFound("Service ticket");
    if (ticket.field_task_id) {
      res.json({ ok: true, fieldTaskId: ticket.field_task_id, alreadyLinked: true });
      return;
    }
    if (!ticket.party_id) throw badRequest("Link a customer account before dispatching field");
    const taskId = randomUUID();
    const dueOn =
      body.dueOn ||
      (ticket.sla_due_at ? String(tsOf(ticket.sla_due_at)).slice(0, 10) : todayISO());
    await exec(
      deps.db,
      `INSERT INTO ims_field_tasks (
         id, tenant_id, title, task_type, status, priority, party_id, party_name, due_on, notes, created_by_name
       ) VALUES (
         :id, :tenantId, :title, 'service', 'open', :priority, :partyId, :partyName, :dueOn, :notes, :actorName
       )`,
      {
        id: taskId,
        tenantId: actor.tenantId,
        title: body.title?.trim() || `Service: ${ticket.subject}`,
        priority: body.priority ?? "normal",
        partyId: ticket.party_id,
        partyName: ticket.party_name ?? "",
        dueOn,
        notes: body.notes ?? `Dispatched from CRM ticket ${ticket.id}`,
        actorName: actorName(actor),
      },
    );
    await exec(
      deps.db,
      `UPDATE ims_tickets SET field_task_id = :taskId WHERE tenant_id = :tenantId AND id = :id`,
      { taskId, tenantId: actor.tenantId, id },
    ).catch(() => undefined);
    res.json({ ok: true, fieldTaskId: taskId, alreadyLinked: false });
  });

  /* ---------- Portal lite ---------- */
  router.post("/crm/portal-tokens", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const crm = (await getSettings(deps, actor.tenantId)).moduleConfigs.crm;
    if (!crm.portalLiteEnabled) throw badRequest("Customer portal lite is disabled in CRM settings");
    const body = parse(
      z.object({
        partyId: z.string().min(8).max(64),
        purpose: z.enum(["status", "quote", "service"]).default("status"),
        expiresInDays: z.coerce.number().int().min(1).max(90).optional(),
      }),
      req.body ?? {},
    );
    const raw = randomBytes(24).toString("base64url");
    const id = randomUUID();
    const expires = new Date();
    expires.setUTCDate(expires.getUTCDate() + (body.expiresInDays ?? 14));
    await exec(
      deps.db,
      `INSERT INTO ims_crm_portal_tokens
         (id, tenant_id, party_id, token_hash, purpose, expires_at, created_by_user_id)
       VALUES (:id, :tenantId, :partyId, :hash, :purpose, :expires, :userId)`,
      {
        id,
        tenantId: actor.tenantId,
        partyId: body.partyId,
        hash: hashToken(raw),
        purpose: body.purpose,
        expires: expires.toISOString().slice(0, 19).replace("T", " "),
        userId: actor.userId,
      },
    );
    const path = `/public/crm-portal/${raw}`;
    res.json({
      id,
      token: raw,
      path,
      expiresAt: expires.toISOString(),
      purpose: body.purpose,
    });
  });

  router.get("/crm/merge/preview", async (req, res) => {
    requirePerm(res, "crmAccounts");
    const actor = actorOf(res);
    const keepPartyId = qstr(req.query.keepPartyId);
    const mergePartyId = qstr(req.query.mergePartyId);
    const gate = validateAccountMerge({ keepPartyId, mergePartyId });
    if (!gate.ok) throw badRequest(gate.reason);
    const counts: Record<string, number> = {};
    for (const t of MERGE_REHOME_TARGETS) {
      const row = await one<{ n: number }>(
        deps.db,
        `SELECT COUNT(*) AS n FROM ${t.table} WHERE tenant_id = :tenantId AND ${t.column} = :mergeId`,
        { tenantId: actor.tenantId, mergeId: mergePartyId },
      ).catch(() => ({ n: 0 }));
      counts[t.table] = Number(row?.n ?? 0);
    }
    res.json({
      mergeRehomeDocs: (await getSettings(deps, actor.tenantId)).moduleConfigs.crm.mergeRehomeDocs,
      plan: planMergeRehome(counts),
    });
  });
}

/** Re-home open docs from merge → keep party. Returns counts per table. */
export async function rehomeDocsOnMerge(
  deps: ImsDeps,
  tenantId: number,
  keepPartyId: string,
  mergePartyId: string,
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of MERGE_REHOME_TARGETS) {
    try {
      const before = await one<{ n: number }>(
        deps.db,
        `SELECT COUNT(*) AS n FROM ${t.table} WHERE tenant_id = :tenantId AND ${t.column} = :mergeId`,
        { tenantId, mergeId: mergePartyId },
      );
      await exec(
        deps.db,
        `UPDATE ${t.table} SET ${t.column} = :keepId
         WHERE tenant_id = :tenantId AND ${t.column} = :mergeId`,
        { keepId: keepPartyId, mergeId: mergePartyId, tenantId },
      );
      out[t.table] = Number(before?.n ?? 0);
    } catch {
      out[t.table] = 0;
    }
  }
  return out;
}

export async function writeMergeAudit(
  deps: ImsDeps,
  input: {
    tenantId: number;
    keepPartyId: string;
    mergePartyId: string;
    rehomed: Record<string, number>;
    note?: string | null;
    actorUserId?: number | null;
    actorName?: string | null;
  },
): Promise<void> {
  await exec(
    deps.db,
    `INSERT INTO ims_crm_merge_audit
       (id, tenant_id, keep_party_id, merge_party_id, rehomed_json, note, actor_user_id, actor_name)
     VALUES (:id, :tenantId, :keepId, :mergeId, :rehomed, :note, :actorUserId, :actorName)`,
    {
      id: randomUUID(),
      tenantId: input.tenantId,
      keepId: input.keepPartyId,
      mergeId: input.mergePartyId,
      rehomed: JSON.stringify(input.rehomed),
      note: input.note ?? null,
      actorUserId: input.actorUserId ?? null,
      actorName: input.actorName ?? null,
    },
  ).catch(() => undefined);
}

function mapCadence(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name),
    targetKind: String(r.target_kind ?? "opportunity"),
    active: Number(r.active) === 1,
    steps: parseCadenceSteps(safeJson(r.steps_json)),
    createdByName: String(r.created_by_name ?? ""),
    updatedAt: r.updated_at ? String(tsOf(r.updated_at)) : null,
  };
}

function safeJson(raw: unknown): unknown {
  if (raw == null) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

function normalizePlaybookChecklist(raw: unknown): PlaybookItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, i) => {
      if (!item || typeof item !== "object") return null;
      const o = item as Record<string, unknown>;
      const id = String(o.id ?? `step-${i + 1}`).slice(0, 40);
      const label = String(o.label ?? "").trim().slice(0, 160);
      if (!label) return null;
      return { id, label, required: Boolean(o.required) };
    })
    .filter(Boolean) as PlaybookItem[];
}

function daysBetween(fromISO: string, toISO: string): number {
  const a = Date.parse(`${fromISO}T00:00:00.000Z`);
  const b = Date.parse(`${toISO}T00:00:00.000Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

/** Enforce playbook completeness for stage advance / Mark Won when Settings gate is on. */
export async function assertPlaybookCompleteForOpp(
  deps: ImsDeps,
  tenantId: number,
  opp: { stage: string; playbook_progress_json?: unknown },
  enforce: boolean,
): Promise<void> {
  if (!enforce) return;
  const stage = normalizeOppStage(opp.stage);
  if (!OPEN_OPPORTUNITY_STAGES.has(stage)) return;
  const pb = await one<{ checklist_json: unknown }>(
    deps.db,
    `SELECT checklist_json FROM ims_crm_playbooks
     WHERE tenant_id = :tenantId AND stage = :stage AND active = 1 ORDER BY name ASC, updated_at DESC LIMIT 1`,
    { tenantId, stage },
  ).catch(() => null);
  const checklist = normalizePlaybookChecklist(safeJson(pb?.checklist_json));
  if (!checklist.length) return;
  const doneIds = (() => {
    const raw = safeJson(opp.playbook_progress_json);
    if (raw && typeof raw === "object" && Array.isArray((raw as { doneIds?: unknown }).doneIds)) {
      return (raw as { doneIds: unknown[] }).doneIds.map(String);
    }
    return [] as string[];
  })();
  const progress = playbookProgress(checklist, doneIds);
  if (!progress.complete) {
    throw badRequest(
      `Complete playbook first: ${progress.missingRequired.slice(0, 3).join(", ") || "checklist incomplete"}`,
    );
  }
}
