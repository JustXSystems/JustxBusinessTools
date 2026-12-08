import type { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { actorName, actorOf, can, isoDate, optText, parse, recordEvent, requirePerm, type ImsDeps } from "./context.js";
import { exec, isoOf, json, one, rows, tsOf, tx, type Queryable } from "./db.js";
import { badRequest, conflict, notFound, type ImsActor } from "./host.js";
import { advanceRecurringDate, dueDateFor, todayISO } from "./logic.js";
import { createBillFromInput } from "./payables.js";
import { LineInput } from "./sales.js";
import { getSettings } from "./settings.js";

const FREQUENCIES = ["days", "weeks", "months", "years"] as const;

const RecurringBillInput = z.object({
  profileName: z.string().trim().min(1, "Name this recurring profile").max(160),
  frequency: z.enum(FREQUENCIES).default("months"),
  repeatEvery: z.coerce.number().int().min(1).max(120).default(1),
  startOn: isoDate.optional(),
  endOn: isoDate.nullable().optional(),
  autoApprove: z.boolean().default(false),
  supplierId: z.string().uuid().nullable().optional(),
  supplierName: z.string().trim().min(1).max(200),
  category: optText(60),
  lines: z.array(LineInput).min(1).max(300),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).nullable().optional(),
  notes: optText(2000),
  status: z.enum(["active", "paused", "ended"]).optional(),
});

type RecurringBillRow = {
  id: string;
  profile_name: string;
  status: string;
  frequency: string;
  repeat_every: number;
  start_on: unknown;
  next_run_on: unknown;
  end_on: unknown;
  auto_approve: number;
  supplier_id: string | null;
  supplier_name: string;
  category: string | null;
  lines: unknown;
  payment_terms_days: number | null;
  notes: string | null;
  last_run_on: unknown;
  last_bill_id: string | null;
  last_bill_no: string | null;
  run_count: number;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
};

const mapRecurringBill = (r: RecurringBillRow) => ({
  id: r.id,
  profileName: r.profile_name,
  status: r.status as "active" | "paused" | "ended",
  frequency: r.frequency as (typeof FREQUENCIES)[number],
  repeatEvery: Number(r.repeat_every) || 1,
  startOn: isoOf(r.start_on),
  nextRunOn: isoOf(r.next_run_on),
  endOn: r.end_on ? isoOf(r.end_on) : null,
  autoApprove: Boolean(r.auto_approve),
  supplierId: r.supplier_id,
  supplierName: r.supplier_name,
  category: r.category,
  lines: json(r.lines, []),
  paymentTermsDays: r.payment_terms_days == null ? null : Number(r.payment_terms_days),
  notes: r.notes,
  lastRunOn: r.last_run_on ? isoOf(r.last_run_on) : null,
  lastBillId: r.last_bill_id,
  lastBillNo: r.last_bill_no,
  runCount: Number(r.run_count) || 0,
  createdByName: r.created_by_name,
  createdAt: tsOf(r.created_at),
  updatedAt: tsOf(r.updated_at),
});

async function loadRecurringBill(db: Queryable, tenantId: number, id: string, lock = false): Promise<RecurringBillRow> {
  const r = lock
    ? await one<RecurringBillRow>(db, `SELECT * FROM ims_recurring_bills WHERE tenant_id = :tenantId AND id = :id FOR UPDATE`, { tenantId, id })
    : await one<RecurringBillRow>(db, `SELECT * FROM ims_recurring_bills WHERE tenant_id = :tenantId AND id = :id LIMIT 1`, { tenantId, id });
  if (!r) throw notFound("Recurring bill profile");
  return r;
}

async function generateFromProfile(deps: ImsDeps, actor: ImsActor, profile: RecurringBillRow, opts: { approve: boolean; canApprove: boolean }) {
  const settings = await getSettings(deps, actor.tenantId);
  const lines = json<Array<{ itemId?: string | null; name: string; sku?: string | null; hsn?: string | null; unit?: string | null; qty: number; rate: number; discountPct?: number; gstRate: number }>>(
    profile.lines,
    [],
  );
  if (!lines.length) throw badRequest("Add at least one line to the recurring profile");
  const billDate = todayISO();
  const termsDays = profile.payment_terms_days ?? settings.paymentTermsDays;
  const dueDate = dueDateFor(billDate, termsDays, settings.paymentTermsDays);
  return createBillFromInput(
    deps,
    actor,
    {
      supplierId: profile.supplier_id,
      supplierName: profile.supplier_name,
      billDate,
      dueDate,
      lines: lines.map((l) => ({
        itemId: l.itemId ?? null,
        name: l.name,
        sku: l.sku ?? null,
        hsn: l.hsn ?? null,
        unit: l.unit ?? null,
        qty: l.qty,
        rate: l.rate,
        discountPct: l.discountPct,
        gstRate: l.gstRate,
      })),
      category: profile.category,
      notes: profile.notes,
      approveNow: opts.approve,
    },
    { canApprove: opts.canApprove, recurringId: profile.id, skipRequiredFields: true },
  );
}

export function registerRecurringBills(deps: ImsDeps, router: Router): void {
  router.get("/recurring-bills", async (_req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "payables");
    const list = await rows<RecurringBillRow>(
      deps.db,
      `SELECT * FROM ims_recurring_bills WHERE tenant_id = :tenantId ORDER BY status ASC, next_run_on ASC, updated_at DESC LIMIT 500`,
      { tenantId: actor.tenantId },
    );
    res.json({ profiles: list.map(mapRecurringBill) });
  });

  router.get("/recurring-bills/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "payables");
    res.json({ profile: mapRecurringBill(await loadRecurringBill(deps.db, actor.tenantId, req.params.id)) });
  });

  router.post("/recurring-bills", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "payables");
    const settings = await getSettings(deps, actor.tenantId);
    const input = parse(RecurringBillInput, req.body ?? {});
    const startOn = input.startOn ?? todayISO();
    if (input.endOn && input.endOn < startOn) throw badRequest("End date can't be before the start date");
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_recurring_bills
         (id, tenant_id, profile_name, status, frequency, repeat_every, start_on, next_run_on, end_on, auto_approve,
          supplier_id, supplier_name, category, \`lines\`, payment_terms_days, notes, created_by, created_by_name)
       VALUES
         (:id, :tenantId, :profileName, 'active', :frequency, :repeatEvery, :startOn, :nextRunOn, :endOn, :autoApprove,
          :supplierId, :supplierName, :category, :lines, :paymentTermsDays, :notes, :userId, :userName)`,
      {
        id,
        tenantId: actor.tenantId,
        profileName: input.profileName,
        frequency: input.frequency,
        repeatEvery: input.repeatEvery,
        startOn,
        nextRunOn: startOn,
        endOn: input.endOn ?? null,
        autoApprove: input.autoApprove ? 1 : 0,
        supplierId: input.supplierId ?? null,
        supplierName: input.supplierName,
        category: input.category ?? null,
        lines: JSON.stringify(input.lines),
        paymentTermsDays: input.paymentTermsDays ?? settings.paymentTermsDays,
        notes: input.notes ?? null,
        userId: actor.userId,
        userName: actorName(actor),
      },
    );
    await recordEvent(deps, actor, {
      type: "recurring_bill.created",
      entityType: "recurring_bill",
      entityId: id,
      summary: `Recurring bill profile “${input.profileName}” for ${input.supplierName}`,
    });
    res.status(201).json({ profile: mapRecurringBill(await loadRecurringBill(deps.db, actor.tenantId, id)) });
  });

  router.patch("/recurring-bills/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "payables");
    const input = parse(RecurringBillInput.partial().extend({ nextRunOn: isoDate.optional() }), req.body);
    await tx(deps.db, async (conn) => {
      const existing = await loadRecurringBill(conn, actor.tenantId, req.params.id, true);
      if (existing.status === "ended" && input.status !== "active") throw conflict("This recurring profile has ended");
      const next = {
        profileName: input.profileName ?? existing.profile_name,
        frequency: input.frequency ?? existing.frequency,
        repeatEvery: input.repeatEvery ?? existing.repeat_every,
        endOn: input.endOn !== undefined ? input.endOn : existing.end_on ? isoOf(existing.end_on) : null,
        autoApprove: input.autoApprove !== undefined ? (input.autoApprove ? 1 : 0) : existing.auto_approve,
        supplierId: input.supplierId !== undefined ? input.supplierId : existing.supplier_id,
        supplierName: input.supplierName ?? existing.supplier_name,
        category: input.category !== undefined ? input.category : existing.category,
        lines: input.lines ? JSON.stringify(input.lines) : existing.lines,
        paymentTermsDays: input.paymentTermsDays !== undefined ? input.paymentTermsDays : existing.payment_terms_days,
        notes: input.notes !== undefined ? input.notes : existing.notes,
        status: input.status ?? existing.status,
        nextRunOn: input.nextRunOn ?? isoOf(existing.next_run_on),
      };
      await exec(
        conn,
        `UPDATE ims_recurring_bills SET profile_name = :profileName, frequency = :frequency, repeat_every = :repeatEvery, end_on = :endOn, auto_approve = :autoApprove,
           supplier_id = :supplierId, supplier_name = :supplierName, category = :category, \`lines\` = :lines,
           payment_terms_days = :paymentTermsDays, notes = :notes, status = :status, next_run_on = :nextRunOn
         WHERE tenant_id = :tenantId AND id = :id`,
        { ...next, tenantId: actor.tenantId, id: existing.id },
      );
    });
    res.json({ profile: mapRecurringBill(await loadRecurringBill(deps.db, actor.tenantId, req.params.id)) });
  });

  router.post("/recurring-bills/:id/run", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "payables");
    const body = parse(z.object({ approve: z.boolean().optional() }), req.body ?? {});
    const today = todayISO();
    const out = await tx(deps.db, async (conn) => {
      const profile = await loadRecurringBill(conn, actor.tenantId, req.params.id, true);
      if (profile.status !== "active") throw conflict("Only active recurring profiles can generate bills");
      if (profile.end_on && isoOf(profile.end_on) < today) {
        await exec(conn, `UPDATE ims_recurring_bills SET status = 'ended' WHERE tenant_id = :tenantId AND id = :id`, {
          tenantId: actor.tenantId,
          id: profile.id,
        });
        throw conflict("This recurring profile has reached its end date");
      }
      return { profile, approve: body.approve ?? Boolean(profile.auto_approve) };
    });
    const detail = await generateFromProfile(deps, actor, out.profile, { approve: out.approve, canApprove: can(res, "approvals") });
    const nextRun = advanceRecurringDate(today, out.profile.frequency as "days" | "weeks" | "months" | "years", out.profile.repeat_every);
    const ended = out.profile.end_on && isoOf(out.profile.end_on) < nextRun;
    await exec(
      deps.db,
      `UPDATE ims_recurring_bills SET last_run_on = :today, last_bill_id = :billId, last_bill_no = :billNo, run_count = run_count + 1,
         next_run_on = :nextRun, status = IF(:ended, 'ended', status)
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        tenantId: actor.tenantId,
        id: out.profile.id,
        today,
        billId: detail.bill.id,
        billNo: detail.bill.billNo,
        nextRun,
        ended: ended ? 1 : 0,
      },
    );
    await recordEvent(deps, actor, {
      type: "recurring_bill.run",
      entityType: "recurring_bill",
      entityId: out.profile.id,
      summary: `Generated ${detail.bill.billNo} from “${out.profile.profile_name}”`,
      payload: { billId: detail.bill.id, approved: out.approve },
    });
    res.status(201).json({ bill: detail, profile: mapRecurringBill(await loadRecurringBill(deps.db, actor.tenantId, out.profile.id)) });
  });

  router.post("/recurring-bills/tick", async (_req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "payables");
    const today = todayISO();
    const due = await rows<RecurringBillRow>(
      deps.db,
      `SELECT * FROM ims_recurring_bills WHERE tenant_id = :tenantId AND status = 'active' AND next_run_on <= :today
         AND (end_on IS NULL OR end_on >= :today) ORDER BY next_run_on ASC LIMIT 100`,
      { tenantId: actor.tenantId, today },
    );
    const created: Array<{ profileId: string; billId: string; billNo: string }> = [];
    const errors: Array<{ profileId: string; error: string }> = [];
    const canApprove = can(res, "approvals");
    for (const profile of due) {
      try {
        const detail = await generateFromProfile(deps, actor, profile, { approve: Boolean(profile.auto_approve), canApprove });
        const nextRun = advanceRecurringDate(today, profile.frequency as "days" | "weeks" | "months" | "years", profile.repeat_every);
        const ended = profile.end_on && isoOf(profile.end_on) < nextRun;
        await exec(
          deps.db,
          `UPDATE ims_recurring_bills SET last_run_on = :today, last_bill_id = :billId, last_bill_no = :billNo, run_count = run_count + 1,
             next_run_on = :nextRun, status = IF(:ended, 'ended', status)
           WHERE tenant_id = :tenantId AND id = :id`,
          {
            tenantId: actor.tenantId,
            id: profile.id,
            today,
            billId: detail.bill.id,
            billNo: detail.bill.billNo,
            nextRun,
            ended: ended ? 1 : 0,
          },
        );
        created.push({ profileId: profile.id, billId: detail.bill.id, billNo: detail.bill.billNo });
      } catch (err) {
        errors.push({ profileId: profile.id, error: err instanceof Error ? err.message : "Failed" });
      }
    }
    res.json({ today, due: due.length, created, errors });
  });
}
