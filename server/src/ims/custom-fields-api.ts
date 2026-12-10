import type { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertCustomFieldEntity, type CustomFieldType } from "./custom-fields.js";
import { actorOf, parse, recordEvent, requireAnyPerm, requirePerm, type ImsDeps } from "./context.js";
import { exec, one, rows } from "./db.js";
import { badRequest, notFound } from "./host.js";

const DefInput = z.object({
  entity: z.enum(["party", "invoice", "quotation", "opportunity", "contact"]),
  key: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{1,63}$/, "Use snake_case starting with a letter"),
  label: z.string().trim().min(1).max(120),
  type: z.enum(["text", "number", "date", "bool"]).default("text"),
  required: z.boolean().optional(),
  showOnDoc: z.boolean().optional(),
  sortNo: z.coerce.number().int().min(0).max(999).optional(),
  active: z.boolean().optional(),
});

type DefRow = {
  id: string;
  entity: string;
  field_key: string;
  label: string;
  field_type: string;
  required: number;
  show_on_doc: number;
  sort_no: number;
  active: number;
};

const mapDef = (r: DefRow) => ({
  id: r.id,
  entity: r.entity,
  key: r.field_key,
  label: r.label,
  type: r.field_type as CustomFieldType,
  required: Boolean(r.required),
  showOnDoc: Boolean(r.show_on_doc),
  sortNo: Number(r.sort_no) || 0,
  active: Boolean(r.active),
});

export function registerCustomFields(router: Router, deps: ImsDeps): void {
  router.get("/custom-fields", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["settings", "sales", "suppliers", "quotations", "crmAccounts", "crmOpportunities"]);
    const entity = req.query.entity ? assertCustomFieldEntity(String(req.query.entity)) : null;
    const list = await rows<DefRow>(
      deps.db,
      `SELECT * FROM ims_custom_field_defs
       WHERE tenant_id = :tenantId ${entity ? "AND entity = :entity" : ""}
       ORDER BY entity, sort_no, field_key`,
      { tenantId: actor.tenantId, entity },
    );
    res.json({ fields: list.map(mapDef) });
  });

  router.post("/custom-fields", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "settings");
    const input = parse(DefInput, req.body);
    const id = randomUUID();
    try {
      await exec(
        deps.db,
        `INSERT INTO ims_custom_field_defs
           (id, tenant_id, entity, field_key, label, field_type, required, show_on_doc, sort_no, active)
         VALUES
           (:id, :tenantId, :entity, :key, :label, :type, :required, :showOnDoc, :sortNo, :active)`,
        {
          id,
          tenantId: actor.tenantId,
          entity: input.entity,
          key: input.key,
          label: input.label,
          type: input.type,
          required: input.required ? 1 : 0,
          showOnDoc: input.showOnDoc ? 1 : 0,
          sortNo: input.sortNo ?? 0,
          active: input.active === false ? 0 : 1,
        },
      );
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") throw badRequest(`Field key “${input.key}” already exists on ${input.entity}`);
      throw err;
    }
    await recordEvent(deps, actor, {
      type: "custom_field.created",
      entityType: "custom_field",
      entityId: id,
      summary: `Added custom field ${input.label} (${input.entity})`,
    });
    const row = await one<DefRow>(deps.db, `SELECT * FROM ims_custom_field_defs WHERE id = :id LIMIT 1`, { id });
    res.status(201).json({ field: mapDef(row!) });
  });

  router.put("/custom-fields/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "settings");
    const id = String(req.params.id);
    const existing = await one<DefRow>(
      deps.db,
      `SELECT * FROM ims_custom_field_defs WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id },
    );
    if (!existing) throw notFound("Custom field");
    const input = parse(DefInput.partial().extend({ entity: z.enum(["party", "invoice", "quotation"]).optional() }), req.body);
    await exec(
      deps.db,
      `UPDATE ims_custom_field_defs
       SET label = COALESCE(:label, label),
           field_type = COALESCE(:type, field_type),
           required = COALESCE(:required, required),
           show_on_doc = COALESCE(:showOnDoc, show_on_doc),
           sort_no = COALESCE(:sortNo, sort_no),
           active = COALESCE(:active, active)
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        id,
        tenantId: actor.tenantId,
        label: input.label ?? null,
        type: input.type ?? null,
        required: input.required == null ? null : input.required ? 1 : 0,
        showOnDoc: input.showOnDoc == null ? null : input.showOnDoc ? 1 : 0,
        sortNo: input.sortNo ?? null,
        active: input.active == null ? null : input.active ? 1 : 0,
      },
    );
    const row = await one<DefRow>(
      deps.db,
      `SELECT * FROM ims_custom_field_defs WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
      { tenantId: actor.tenantId, id },
    );
    res.json({ field: mapDef(row!) });
  });

  router.delete("/custom-fields/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "settings");
    const id = String(req.params.id);
    const out = await exec(deps.db, `DELETE FROM ims_custom_field_defs WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    if (!out.affectedRows) throw notFound("Custom field");
    res.status(204).end();
  });
}
