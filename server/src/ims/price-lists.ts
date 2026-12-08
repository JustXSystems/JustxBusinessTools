import type { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { actorOf, optText, parse, recordEvent, requireAnyPerm, requirePerm, type ImsDeps } from "./context.js";
import { exec, one, rows, type Queryable } from "./db.js";
import { badRequest, notFound } from "./host.js";
import { round2 } from "./logic.js";
import { resolveItemRate } from "./price-resolve.js";

const ListInput = z.object({
  code: optText(40),
  name: z.string().trim().min(1).max(200),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).optional(),
  active: z.boolean().optional(),
  notes: optText(1000),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        sku: optText(64),
        rate: z.coerce.number().min(0).max(1e10),
        active: z.boolean().optional(),
      }),
    )
    .max(2000)
    .optional(),
});

type ListRow = {
  id: string;
  code: string | null;
  name: string;
  currency: string;
  active: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  line_count?: number;
};

type LineRow = {
  id: string;
  price_list_id: string;
  item_id: string;
  sku: string | null;
  rate: string | number;
  active: number;
  item_name?: string | null;
};

const mapList = (r: ListRow, lines?: ReturnType<typeof mapLine>[]) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  currency: r.currency || "INR",
  active: Boolean(r.active),
  notes: r.notes,
  lineCount: r.line_count == null ? lines?.length ?? 0 : Number(r.line_count),
  lines,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapLine = (r: LineRow) => ({
  id: r.id,
  priceListId: r.price_list_id,
  itemId: r.item_id,
  sku: r.sku,
  rate: round2(Number(r.rate) || 0),
  active: Boolean(r.active),
  itemName: r.item_name ?? null,
});

async function loadLines(deps: ImsDeps, tenantId: number, listId: string) {
  const list = await rows<LineRow>(
    deps.db,
    `SELECT l.*, i.name AS item_name
     FROM ims_price_list_lines l
     LEFT JOIN ims_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
     WHERE l.tenant_id = :tenantId AND l.price_list_id = :listId
     ORDER BY i.name, l.sku`,
    { tenantId, listId },
  );
  return list.map(mapLine);
}

async function loadList(deps: ImsDeps, tenantId: number, id: string) {
  const r = await one<ListRow>(
    deps.db,
    `SELECT * FROM ims_price_lists WHERE tenant_id = :tenantId AND id = :id LIMIT 1`,
    { tenantId, id },
  );
  if (!r) return null;
  return mapList(r, await loadLines(deps, tenantId, id));
}

async function replaceLines(
  db: Queryable,
  tenantId: number,
  listId: string,
  lines: z.infer<typeof ListInput>["lines"],
) {
  await exec(db, `DELETE FROM ims_price_list_lines WHERE tenant_id = :tenantId AND price_list_id = :listId`, {
    tenantId,
    listId,
  });
  for (const line of lines ?? []) {
    await exec(
      db,
      `INSERT INTO ims_price_list_lines (id, tenant_id, price_list_id, item_id, sku, rate, active)
       VALUES (:id, :tenantId, :listId, :itemId, :sku, :rate, :active)`,
      {
        id: randomUUID(),
        tenantId,
        listId,
        itemId: line.itemId,
        sku: line.sku ?? null,
        rate: round2(line.rate),
        active: line.active === false ? 0 : 1,
      },
    );
  }
}

export function registerPriceLists(router: Router, deps: ImsDeps): void {
  router.get("/price-lists", async (_req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["settings", "sales", "suppliers"]);
    const list = await rows<ListRow & { line_count: number }>(
      deps.db,
      `SELECT c.*,
          (SELECT COUNT(*) FROM ims_price_list_lines l WHERE l.tenant_id = c.tenant_id AND l.price_list_id = c.id) AS line_count
       FROM ims_price_lists c
       WHERE c.tenant_id = :tenantId
       ORDER BY c.active DESC, c.name ASC`,
      { tenantId: actor.tenantId },
    );
    res.json({ priceLists: list.map((r) => mapList(r)) });
  });

  router.get("/price-lists/:id", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["settings", "sales", "suppliers"]);
    const card = await loadList(deps, actor.tenantId, String(req.params.id));
    if (!card) throw notFound("Price list");
    res.json({ priceList: card });
  });

  router.get("/price-lists/:id/rate", async (req, res) => {
    const actor = actorOf(res);
    requireAnyPerm(res, ["sales", "settings"]);
    const itemId = String(req.query.itemId ?? "").trim();
    if (!itemId) throw badRequest("itemId is required");
    const resolved = await resolveItemRate(deps.db, {
      tenantId: actor.tenantId,
      itemId,
      priceListId: String(req.params.id),
    });
    res.json({ rate: resolved });
  });

  router.post("/price-lists", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "settings");
    const input = parse(ListInput, req.body);
    const id = randomUUID();
    await exec(
      deps.db,
      `INSERT INTO ims_price_lists (id, tenant_id, code, name, currency, active, notes, created_by)
       VALUES (:id, :tenantId, :code, :name, :currency, :active, :notes, :userId)`,
      {
        id,
        tenantId: actor.tenantId,
        code: input.code ?? null,
        name: input.name,
        currency: (input.currency || "INR").toUpperCase(),
        active: input.active === false ? 0 : 1,
        notes: input.notes ?? null,
        userId: actor.userId,
      },
    );
    if (input.lines) await replaceLines(deps.db, actor.tenantId, id, input.lines);
    await recordEvent(deps, actor, {
      type: "price_list.created",
      entityType: "price_list",
      entityId: id,
      summary: `Created price list ${input.name}`,
    });
    res.status(201).json({ priceList: await loadList(deps, actor.tenantId, id) });
  });

  router.put("/price-lists/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "settings");
    const id = String(req.params.id);
    const existing = await loadList(deps, actor.tenantId, id);
    if (!existing) throw notFound("Price list");
    const input = parse(ListInput, req.body);
    await exec(
      deps.db,
      `UPDATE ims_price_lists
       SET code = :code, name = :name, currency = :currency, active = :active, notes = :notes
       WHERE tenant_id = :tenantId AND id = :id`,
      {
        id,
        tenantId: actor.tenantId,
        code: input.code ?? null,
        name: input.name,
        currency: (input.currency || existing.currency || "INR").toUpperCase(),
        active: input.active === false ? 0 : 1,
        notes: input.notes ?? null,
      },
    );
    if (input.lines) await replaceLines(deps.db, actor.tenantId, id, input.lines);
    await recordEvent(deps, actor, {
      type: "price_list.updated",
      entityType: "price_list",
      entityId: id,
      summary: `Updated price list ${input.name}`,
    });
    res.json({ priceList: await loadList(deps, actor.tenantId, id) });
  });

  router.delete("/price-lists/:id", async (req, res) => {
    const actor = actorOf(res);
    requirePerm(res, "settings");
    const id = String(req.params.id);
    const existing = await loadList(deps, actor.tenantId, id);
    if (!existing) throw notFound("Price list");
    await exec(deps.db, `UPDATE ims_parties SET price_list_id = NULL WHERE tenant_id = :tenantId AND price_list_id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    await exec(deps.db, `DELETE FROM ims_price_list_lines WHERE tenant_id = :tenantId AND price_list_id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    await exec(deps.db, `DELETE FROM ims_price_lists WHERE tenant_id = :tenantId AND id = :id`, {
      tenantId: actor.tenantId,
      id,
    });
    res.status(204).end();
  });
}
