/**
 * Billable time entries and invoice-from-timesheet (#215).
 */
import type { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { actorName, actorOf, isoDate, optText, parse, qstr, recordEvent, requirePerm, type ImsDeps } from "./context.js";
import { exec, isoOf, money, one, rows, tx } from "./db.js";
import { badRequest, conflict, notFound } from "./host.js";
import { formatINR, round2, todayISO } from "./logic.js";
import { createLinkedInvoice } from "./sales.js";
import { getSettings } from "./settings.js";
import { assertSameCustomer, timeEntriesToInvoiceLines } from "./timesheet-logic.js";

type TimeEntryRow = {
  id: string;
  entry_date: unknown;
  customer_id: string | null;
  customer_name: string;
  project_name: string | null;
  task_name: string | null;
  description: string | null;
  hours: string | number;
  rate: string | number;
  gst_rate: string | number;
  billable: number;
  invoice_id: string | null;
  billed_at: string | null;
  user_id: number | null;
  user_name: string | null;
  created_by_name: string | null;
  created_at: string;
};

function mapEntry(r: TimeEntryRow) {
  return {
    id: r.id,
    entryDate: isoOf(r.entry_date),
    customerId: r.customer_id,
    customerName: r.customer_name,
    projectName: r.project_name,
    taskName: r.task_name,
    description: r.description,
    hours: round2(money(r.hours)),
    rate: round2(money(r.rate)),
    gstRate: round2(money(r.gst_rate)),
    billable: Boolean(r.billable),
    invoiceId: r.invoice_id,
    billedAt: r.billed_at,
    userId: r.user_id == null ? null : Number(r.user_id),
    userName: r.user_name,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    amount: round2(money(r.hours) * money(r.rate)),
  };
}

const EntryInput = z.object({
  entryDate: isoDate,
  customerId: z.string().uuid().nullable().optional(),
  customerName: z.string().trim().min(1, "Pick a customer or type a name").max(200),
  projectName: optText(200),
  taskName: optText(200),
  description: optText(500),
  hours: z.coerce.number().positive("Hours must be more than zero").max(24 * 31),
  rate: z.coerce.number().min(0).max(1e10),
  gstRate: z.coerce.number().min(0).max(100).optional(),
  billable: z.boolean().optional(),
  userName: optText(120),
});

export function registerTimesheets(router: Router, deps: ImsDeps): void {
  router.get("/time-entries", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "sales");
    const unbilled = String(req.query.unbilled ?? "") === "1" || String(req.query.unbilled ?? "").toLowerCase() === "true";
    const customerId = qstr(req.query.customerId);
    const where = ["tenant_id = :tenantId"];
    const params: Record<string, unknown> = { tenantId: actor.tenantId };
    if (unbilled) {
      where.push("billable = 1 AND invoice_id IS NULL");
    }
    if (customerId) {
      where.push("customer_id = :customerId");
      params.customerId = customerId;
    }
    const list = await rows<TimeEntryRow>(
      deps.db,
      `SELECT * FROM ims_time_entries WHERE ${where.join(" AND ")} ORDER BY entry_date DESC, created_at DESC LIMIT 500`,
      params,
    );
    res.json({ entries: list.map(mapEntry) });
  });

  router.post("/time-entries", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "sales");
    const settings = await getSettings(deps, actor.tenantId);
    const input = parse(EntryInput, req.body);
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_time_entries
         (id, tenant_id, entry_date, customer_id, customer_name, project_name, task_name, description,
          hours, rate, gst_rate, billable, user_id, user_name, created_by, created_by_name)
       VALUES
         (:id, :tenantId, :entryDate, :customerId, :customerName, :projectName, :taskName, :description,
          :hours, :rate, :gstRate, :billable, :userId, :userName, :createdBy, :createdByName)`,
      {
        id,
        tenantId: actor.tenantId,
        entryDate: input.entryDate,
        customerId: input.customerId ?? null,
        customerName: input.customerName.trim(),
        projectName: input.projectName?.trim() || null,
        taskName: input.taskName?.trim() || null,
        description: input.description?.trim() || null,
        hours: round2(input.hours),
        rate: round2(input.rate),
        gstRate: input.gstRate == null ? settings.defaultGstRate : round2(input.gstRate),
        billable: input.billable === false ? 0 : 1,
        userId: actor.userId,
        userName: input.userName?.trim() || actorName(actor),
        createdBy: actor.userId,
        createdByName: actorName(actor),
      },
    );
    await recordEvent(deps, actor, {
      type: "time_entry.created",
      entityType: "time_entry",
      entityId: id,
      summary: `Logged ${input.hours}h for ${input.customerName.trim()}`,
    });
    const row = await one<TimeEntryRow>(deps.db, `SELECT * FROM ims_time_entries WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    res.status(201).json({ entry: mapEntry(row!) });
  });

  router.patch("/time-entries/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "sales");
    const settings = await getSettings(deps, actor.tenantId);
    const input = parse(EntryInput.partial(), req.body);
    await tx(deps.db, async (conn) => {
      const existing = await one<TimeEntryRow>(
        conn,
        `SELECT * FROM ims_time_entries WHERE tenant_id = :tenantId AND id = :id LIMIT 1 FOR UPDATE`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!existing) throw notFound("Time entry");
      if (existing.invoice_id) throw conflict("This time entry is already billed — edit the invoice instead");
      await exec(
        conn,
        `UPDATE ims_time_entries SET
           entry_date = COALESCE(:entryDate, entry_date),
           customer_id = COALESCE(:customerId, customer_id),
           customer_name = COALESCE(:customerName, customer_name),
           project_name = COALESCE(:projectName, project_name),
           task_name = COALESCE(:taskName, task_name),
           description = COALESCE(:description, description),
           hours = COALESCE(:hours, hours),
           rate = COALESCE(:rate, rate),
           gst_rate = COALESCE(:gstRate, gst_rate),
           billable = COALESCE(:billable, billable),
           user_name = COALESCE(:userName, user_name)
         WHERE tenant_id = :tenantId AND id = :id AND invoice_id IS NULL`,
        {
          tenantId: actor.tenantId,
          id: existing.id,
          entryDate: input.entryDate ?? null,
          customerId: input.customerId === undefined ? null : input.customerId,
          customerName: input.customerName?.trim() || null,
          projectName: input.projectName === undefined ? null : input.projectName?.trim() || null,
          taskName: input.taskName === undefined ? null : input.taskName?.trim() || null,
          description: input.description === undefined ? null : input.description?.trim() || null,
          hours: input.hours == null ? null : round2(input.hours),
          rate: input.rate == null ? null : round2(input.rate),
          gstRate: input.gstRate == null ? null : round2(input.gstRate ?? settings.defaultGstRate),
          billable: input.billable === undefined ? null : input.billable ? 1 : 0,
          userName: input.userName === undefined ? null : input.userName?.trim() || null,
        },
      );
    });
    const row = await one<TimeEntryRow>(deps.db, `SELECT * FROM ims_time_entries WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id: req.params.id,
    });
    res.json({ entry: mapEntry(row!) });
  });

  router.delete("/time-entries/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "sales");
    const deleted = await exec(
      deps.db,
      `DELETE FROM ims_time_entries WHERE tenant_id = :tenantId AND id = :id AND invoice_id IS NULL`,
      { tenantId: actor.tenantId, id: req.params.id },
    );
    if (!deleted.affectedRows) {
      const exists = await one<{ invoice_id: string | null }>(
        deps.db,
        `SELECT invoice_id FROM ims_time_entries WHERE tenant_id = :tenantId AND id = :id`,
        { tenantId: actor.tenantId, id: req.params.id },
      );
      if (!exists) throw notFound("Time entry");
      throw conflict("Billed time entries can't be deleted");
    }
    res.json({ ok: true });
  });

  /** Create a tax invoice from unbilled billable time entries. */
  router.post("/time-entries/invoice", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "sales");
    const input = parse(
      z.object({
        entryIds: z.array(z.string().uuid()).min(1, "Pick at least one time entry").max(100),
        issue: z.boolean().optional(),
        invoiceDate: isoDate.optional(),
        notes: optText(4000),
      }),
      req.body,
    );
    const settings = await getSettings(deps, actor.tenantId);
    const invoiceDate = input.invoiceDate ?? todayISO();

    const preview = await rows<TimeEntryRow>(
      deps.db,
      `SELECT * FROM ims_time_entries WHERE tenant_id = :tenantId AND id IN (${input.entryIds.map((_, i) => `:e${i}`).join(",")})`,
      Object.fromEntries([["tenantId", actor.tenantId], ...input.entryIds.map((id, i) => [`e${i}`, id])]),
    );
    if (preview.length !== input.entryIds.length) throw notFound("One or more time entries");
    let customer: { customerId: string | null; customerName: string };
    try {
      customer = assertSameCustomer(preview.map((e) => ({ customerId: e.customer_id, customerName: e.customer_name })));
    } catch (err) {
      throw badRequest(err instanceof Error ? err.message : "Invalid selection");
    }
    const lines = timeEntriesToInvoiceLines(
      preview.map((e) => ({
        id: e.id,
        entryDate: isoOf(e.entry_date),
        projectName: e.project_name,
        taskName: e.task_name,
        description: e.description,
        hours: money(e.hours),
        rate: money(e.rate),
        gstRate: money(e.gst_rate),
        userName: e.user_name,
      })),
    );

    const detail = await createLinkedInvoice(
      deps,
      actor,
      {
        customerId: customer.customerId,
        customerName: customer.customerName,
        invoiceDate,
        dueDate: null,
        docKind: "tax_invoice",
        lines,
        roundToRupee: settings.defaultRoundToRupee,
        notes: input.notes?.trim() || `Billed from ${preview.length} time entr${preview.length === 1 ? "y" : "ies"}`,
        terms: settings.moduleConfigs.sales.invoiceTerms || settings.terms || null,
        issue: Boolean(input.issue),
        sourceTool: "timesheet",
        sourceRef: preview[0]!.id,
      },
      {
        before: async (conn) => {
          const params: Record<string, unknown> = { tenantId: actor.tenantId };
          const placeholders = input.entryIds.map((id, i) => {
            params[`e${i}`] = id;
            return `:e${i}`;
          });
          const list = await rows<TimeEntryRow>(
            conn,
            `SELECT * FROM ims_time_entries WHERE tenant_id = :tenantId AND id IN (${placeholders.join(",")}) FOR UPDATE`,
            params,
          );
          if (list.length !== input.entryIds.length) throw notFound("One or more time entries");
          for (const e of list) {
            if (!e.billable) throw conflict(`Time entry on ${isoOf(e.entry_date)} is marked non-billable`);
            if (e.invoice_id) throw conflict(`Time entry on ${isoOf(e.entry_date)} is already billed`);
          }
        },
        after: async (conn, invoiceId) => {
          const params: Record<string, unknown> = { tenantId: actor.tenantId, invoiceId };
          const placeholders = input.entryIds.map((id, i) => {
            params[`e${i}`] = id;
            return `:e${i}`;
          });
          const updated = await exec(
            conn,
            `UPDATE ims_time_entries
             SET invoice_id = :invoiceId, billed_at = CURRENT_TIMESTAMP
             WHERE tenant_id = :tenantId AND id IN (${placeholders.join(",")})
               AND billable = 1 AND invoice_id IS NULL`,
            params,
          );
          if (Number(updated.affectedRows) !== input.entryIds.length) {
            throw conflict("Another user billed one of these time entries — refresh and try again");
          }
        },
      },
    );

    await recordEvent(deps, actor, {
      type: "time_entry.invoiced",
      entityType: "invoice",
      entityId: detail.invoice.id,
      summary: `Invoiced ${preview.length} time entr${preview.length === 1 ? "y" : "ies"} for ${customer.customerName} (${formatINR(detail.invoice.grandTotal)})`,
    });

    res.status(201).json({
      invoice: detail,
      entryIds: input.entryIds,
    });
  });
}
