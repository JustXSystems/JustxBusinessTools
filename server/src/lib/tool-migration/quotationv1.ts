import crypto from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import type {
  ToolMigrationAdapter,
  ToolMigrationExportContext,
  ToolMigrationHealthReport,
  ToolMigrationImportContext,
  ToolMigrationPack,
  ToolMigrationPreflight,
  ToolMigrationSlice,
} from "./types.js";
import { finalizeToolPack } from "./pack.js";
import { partyCodeOrNull } from "@jbt/shared";
import { findPartyByCode } from "../../parties/index.js";

const TOOL_ID = "quotationv1";
const CONFIG_BASE_KEYS = [
  "quotation_v1_company",
  "quotation_v1_history",
  "quotation_v1_notifications",
  "quotation_v1_counters",
] as const;

type Db = Pool | PoolConnection;

function cfgKey(base: string, orgId: number): string {
  return `${base}:${orgId}`;
}

async function schemaFingerprint(db: Db): Promise<string> {
  try {
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT id FROM schema_migrations WHERE id LIKE '%document%' OR id LIKE '%party%' OR id = '001_schema_migrations' ORDER BY id`,
    );
    const ids = (Array.isArray(rows) ? rows : []).map((r) => String(r.id ?? "")).filter(Boolean);
    return crypto.createHash("sha256").update(`quotationv1\n${ids.join("\n")}`, "utf8").digest("hex");
  } catch {
    return crypto.createHash("sha256").update("quotationv1:missing-schema", "utf8").digest("hex");
  }
}

async function loadDocuments(db: Db, profileId: number): Promise<Array<Record<string, unknown>>> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id, business_profile_id, tool_id, doc_no, doc_date, extra_date, party_name, grand_total, status, data, created_at, updated_at
     FROM document_records
     WHERE business_profile_id = :profileId AND tool_id = :toolId
     ORDER BY updated_at ASC`,
    { profileId, toolId: TOOL_ID },
  );
  return (Array.isArray(rows) ? rows : []).map((r) => {
    const out: Record<string, unknown> = { ...r };
    if (typeof out.data === "string") {
      try {
        out.data = JSON.parse(out.data);
      } catch {
        /* keep string */
      }
    }
    return out;
  });
}

async function loadConfig(db: Db, orgId: number): Promise<Array<Record<string, unknown>>> {
  const keys = CONFIG_BASE_KEYS.map((k) => cfgKey(k, orgId));
  if (keys.length === 0) return [];
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT config_key, value FROM platform_config WHERE config_key IN (${keys.map((_, i) => `:k${i}`).join(",")})`,
    Object.fromEntries(keys.map((k, i) => [`k${i}`, k])),
  );
  return (Array.isArray(rows) ? rows : []).map((r) => {
    let value: unknown = r.value;
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        /* keep */
      }
    }
    const key = String(r.config_key ?? "");
    const base = CONFIG_BASE_KEYS.find((b) => key === cfgKey(b, orgId)) ?? key;
    return { baseKey: base, value };
  });
}

async function loadParties(db: Db, profileId: number, docs: Array<Record<string, unknown>>): Promise<{
  parties: Array<Record<string, unknown>>;
  origins: Array<Record<string, unknown>>;
}> {
  const partyIds = new Set<string>();
  for (const d of docs) {
    const data = d.data && typeof d.data === "object" ? (d.data as Record<string, unknown>) : {};
    const pid = data.partyId != null ? String(data.partyId) : "";
    if (pid) partyIds.add(pid);
  }
  try {
    const [origins] = await db.query<RowDataPacket[]>(
      `SELECT tenant_id, party_id, source_tool, source_ref, created_at
       FROM jbt_party_origins
       WHERE tenant_id = :tenantId AND source_tool = :toolId`,
      { tenantId: profileId, toolId: TOOL_ID },
    );
    for (const o of Array.isArray(origins) ? origins : []) {
      if (o.party_id) partyIds.add(String(o.party_id));
    }
    if (partyIds.size === 0) {
      return { parties: [], origins: Array.isArray(origins) ? (origins as Array<Record<string, unknown>>) : [] };
    }
    const ids = [...partyIds];
    const [parties] = await db.query<RowDataPacket[]>(
      `SELECT * FROM jbt_parties WHERE tenant_id = :tenantId AND id IN (${ids.map((_, i) => `:p${i}`).join(",")})`,
      { tenantId: profileId, ...Object.fromEntries(ids.map((id, i) => [`p${i}`, id])) },
    );
    return {
      parties: Array.isArray(parties) ? (parties as Array<Record<string, unknown>>) : [],
      origins: Array.isArray(origins) ? (origins as Array<Record<string, unknown>>) : [],
    };
  } catch {
    return { parties: [], origins: [] };
  }
}

async function buildSlices(ctx: ToolMigrationExportContext): Promise<ToolMigrationSlice[]> {
  const docs = await loadDocuments(ctx.db, ctx.profileId);
  const config = await loadConfig(ctx.db, ctx.orgId);
  const { parties, origins } = await loadParties(ctx.db, ctx.profileId, docs);
  return [
    { name: "documents", rows: docs },
    { name: "config", rows: config },
    { name: "parties", rows: parties },
    { name: "party_origins", rows: origins },
  ];
}

async function deleteToolDocuments(db: Db, profileId: number): Promise<void> {
  await db.query(`DELETE FROM document_records WHERE business_profile_id = :profileId AND tool_id = :toolId`, {
    profileId,
    toolId: TOOL_ID,
  });
}

async function deleteToolConfig(db: Db, orgId: number): Promise<void> {
  for (const base of CONFIG_BASE_KEYS) {
    await db.query(`DELETE FROM platform_config WHERE config_key = :key`, { key: cfgKey(base, orgId) });
  }
}

async function deleteToolOrigins(db: Db, profileId: number): Promise<void> {
  try {
    await db.query(`DELETE FROM jbt_party_origins WHERE tenant_id = :tenantId AND source_tool = :toolId`, {
      tenantId: profileId,
      toolId: TOOL_ID,
    });
  } catch {
    /* table may be absent */
  }
}

function serializeJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

async function insertDocuments(db: Db, profileId: number, rows: Array<Record<string, unknown>>): Promise<void> {
  for (const r of rows) {
    const id = String(r.id ?? "");
    if (!id) continue;
    const data = r.data != null ? serializeJson(r.data) : "{}";
    await db.query(
      `INSERT INTO document_records
       (id, business_profile_id, tool_id, doc_no, doc_date, extra_date, party_name, grand_total, status, data, created_at, updated_at)
       VALUES (:id, :profileId, :toolId, :docNo, :docDate, :extraDate, :partyName, :grandTotal, :status, :data, COALESCE(:createdAt, CURRENT_TIMESTAMP), COALESCE(:updatedAt, CURRENT_TIMESTAMP))
       ON DUPLICATE KEY UPDATE
         business_profile_id = VALUES(business_profile_id),
         doc_no = VALUES(doc_no),
         doc_date = VALUES(doc_date),
         extra_date = VALUES(extra_date),
         party_name = VALUES(party_name),
         grand_total = VALUES(grand_total),
         status = VALUES(status),
         data = VALUES(data),
         updated_at = VALUES(updated_at)`,
      {
        id,
        profileId,
        toolId: TOOL_ID,
        docNo: String(r.doc_no ?? r.docNo ?? id).slice(0, 48),
        docDate: r.doc_date ?? r.docDate ?? new Date().toISOString().slice(0, 10),
        extraDate: r.extra_date ?? r.extraDate ?? null,
        partyName: r.party_name ?? r.partyName ?? null,
        grandTotal: Number(r.grand_total ?? r.grandTotal ?? 0),
        status: String(r.status ?? "draft").slice(0, 20),
        data,
        createdAt: r.created_at ?? r.createdAt ?? null,
        updatedAt: r.updated_at ?? r.updatedAt ?? null,
      },
    );
  }
}

async function insertConfig(db: Db, orgId: number, rows: Array<Record<string, unknown>>): Promise<void> {
  for (const r of rows) {
    const base = String(r.baseKey ?? "");
    if (!CONFIG_BASE_KEYS.includes(base as (typeof CONFIG_BASE_KEYS)[number])) continue;
    await db.query(
      `INSERT INTO platform_config (config_key, value) VALUES (:key, :value)
       ON DUPLICATE KEY UPDATE value = :value`,
      { key: cfgKey(base, orgId), value: serializeJson(r.value) },
    );
  }
}

async function upsertParties(
  db: Db,
  profileId: number,
  parties: Array<Record<string, unknown>>,
  origins: Array<Record<string, unknown>>,
): Promise<void> {
  for (const p of parties) {
    const id = String(p.id ?? "");
    if (!id) continue;
    try {
      let code = partyCodeOrNull(p.code);
      if (code) {
        const owner = await findPartyByCode(db, profileId, code, id);
        if (owner) code = null;
      }
      await db.query(
        `INSERT INTO jbt_parties
         (id, tenant_id, kind, name, code, company, contact_person, mobile, email, gstin, pan, address, city, state, state_code,
          payment_terms_days, credit_limit, opening_balance, account_manager_id, account_manager_name, tags, notes, active, created_by)
         VALUES
         (:id, :tenantId, :kind, :name, :code, :company, :contactPerson, :mobile, :email, :gstin, :pan, :address, :city, :state, :stateCode,
          :paymentTermsDays, :creditLimit, :openingBalance, :accountManagerId, :accountManagerName, :tags, :notes, :active, :createdBy)
         ON DUPLICATE KEY UPDATE
           kind = VALUES(kind),
           name = VALUES(name),
           code = COALESCE(VALUES(code), code),
           company = VALUES(company),
           contact_person = VALUES(contact_person),
           mobile = VALUES(mobile),
           email = VALUES(email),
           gstin = VALUES(gstin),
           pan = VALUES(pan),
           address = VALUES(address),
           city = VALUES(city),
           state = VALUES(state),
           state_code = VALUES(state_code),
           tags = VALUES(tags),
           notes = VALUES(notes),
           active = VALUES(active)`,
        {
          id,
          tenantId: profileId,
          kind: String(p.kind ?? "customer").slice(0, 10),
          name: String(p.name ?? "Customer").slice(0, 200),
          code,
          company: p.company ?? null,
          contactPerson: p.contact_person ?? p.contactPerson ?? null,
          mobile: p.mobile ?? null,
          email: p.email ?? null,
          gstin: p.gstin ?? null,
          pan: p.pan ?? null,
          address: p.address ?? null,
          city: p.city ?? null,
          state: p.state ?? null,
          stateCode: p.state_code ?? p.stateCode ?? null,
          paymentTermsDays: p.payment_terms_days ?? p.paymentTermsDays ?? null,
          creditLimit: p.credit_limit ?? p.creditLimit ?? null,
          openingBalance: Number(p.opening_balance ?? p.openingBalance ?? 0),
          accountManagerId: p.account_manager_id ?? p.accountManagerId ?? null,
          accountManagerName: p.account_manager_name ?? p.accountManagerName ?? null,
          tags: p.tags ?? null,
          notes: p.notes ?? null,
          active: p.active == null ? 1 : Number(p.active) ? 1 : 0,
          createdBy: p.created_by ?? p.createdBy ?? null,
        },
      );
    } catch (err) {
      console.warn("[tool-migration:quotationv1] party upsert skipped", err instanceof Error ? err.message : err);
    }
  }
  for (const o of origins) {
    const partyId = String(o.party_id ?? o.partyId ?? "");
    const sourceRef = String(o.source_ref ?? o.sourceRef ?? "");
    if (!partyId || !sourceRef) continue;
    try {
      await db.query(
        `INSERT INTO jbt_party_origins (tenant_id, party_id, source_tool, source_ref)
         VALUES (:tenantId, :partyId, :toolId, :sourceRef)
         ON DUPLICATE KEY UPDATE party_id = VALUES(party_id)`,
        { tenantId: profileId, partyId, toolId: TOOL_ID, sourceRef },
      );
    } catch {
      /* ignore */
    }
  }
}

function sliceRows(pack: ToolMigrationPack, name: string): Array<Record<string, unknown>> {
  return pack.slices.find((s) => s.name === name)?.rows ?? [];
}

export const quotationV1MigrationAdapter: ToolMigrationAdapter = {
  toolId: TOOL_ID,
  toolName: "Quotation",

  async preflight(ctx): Promise<ToolMigrationPreflight> {
    const slices = await buildSlices(ctx);
    const sliceCounts: Record<string, number> = {};
    let totalRows = 0;
    for (const s of slices) {
      sliceCounts[s.name] = s.rows.length;
      totalRows += s.rows.length;
    }
    return {
      toolId: TOOL_ID,
      toolName: "Quotation",
      sourceOrgId: ctx.orgId,
      sourceProfileId: ctx.profileId,
      schemaFingerprint: await schemaFingerprint(ctx.db),
      sliceCounts,
      totalRows,
      empty: totalRows === 0,
    };
  },

  async exportPack(ctx) {
    const slices = await buildSlices(ctx);
    return finalizeToolPack({
      formatVersion: 3,
      toolId: TOOL_ID,
      exportedAt: new Date().toISOString(),
      sourceOrgId: ctx.orgId,
      sourceProfileId: ctx.profileId,
      schemaFingerprint: await schemaFingerprint(ctx.db),
      sliceCounts: Object.fromEntries(slices.map((s) => [s.name, s.rows.length])),
      slices,
    });
  },

  async snapshot(ctx) {
    return buildSlices({ db: ctx.db, orgId: ctx.orgId, profileId: ctx.profileId });
  },

  async restore(ctx, slices) {
    const docs = slices.find((s) => s.name === "documents")?.rows ?? [];
    const config = slices.find((s) => s.name === "config")?.rows ?? [];
    const parties = slices.find((s) => s.name === "parties")?.rows ?? [];
    const origins = slices.find((s) => s.name === "party_origins")?.rows ?? [];
    await deleteToolDocuments(ctx.db, ctx.profileId);
    await deleteToolConfig(ctx.db, ctx.orgId);
    await deleteToolOrigins(ctx.db, ctx.profileId);
    await insertDocuments(ctx.db, ctx.profileId, docs);
    await insertConfig(ctx.db, ctx.orgId, config);
    await upsertParties(ctx.db, ctx.profileId, parties, origins);
  },

  async importPack(ctx, pack) {
    if (pack.toolId !== TOOL_ID) {
      throw Object.assign(new Error(`Pack toolId ${pack.toolId} does not match quotationv1`), {
        status: 400,
        code: "TOOL_MISMATCH",
      });
    }
    const docs = sliceRows(pack, "documents");
    const config = sliceRows(pack, "config");
    const parties = sliceRows(pack, "parties");
    const origins = sliceRows(pack, "party_origins");
    const sliceCounts = {
      documents: docs.length,
      config: config.length,
      parties: parties.length,
      party_origins: origins.length,
    };
    const totalRows = Object.values(sliceCounts).reduce((a, b) => a + b, 0);

    if (ctx.dryRun) {
      return { sliceCounts, totalRows };
    }

    if (ctx.replaceExisting) {
      await deleteToolDocuments(ctx.db, ctx.profileId);
      await deleteToolConfig(ctx.db, ctx.orgId);
      await deleteToolOrigins(ctx.db, ctx.profileId);
    }
    await insertDocuments(ctx.db, ctx.profileId, docs);
    await insertConfig(ctx.db, ctx.orgId, config);
    await upsertParties(ctx.db, ctx.profileId, parties, origins);
    return { sliceCounts, totalRows };
  },

  async healthCheck(ctx, pack): Promise<ToolMigrationHealthReport> {
    const issues: ToolMigrationHealthReport["issues"] = [];
    const expectedDocs = sliceRows(pack, "documents").length;
    const [countRows] = await ctx.db.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM document_records WHERE business_profile_id = :profileId AND tool_id = :toolId`,
      { profileId: ctx.profileId, toolId: TOOL_ID },
    );
    const actualDocs = Number(Array.isArray(countRows) ? countRows[0]?.cnt ?? 0 : 0);
    if (!ctx.dryRun && actualDocs !== expectedDocs) {
      issues.push({
        code: "DOC_COUNT_MISMATCH",
        severity: "error",
        message: `Expected ${expectedDocs} quotations, found ${actualDocs}`,
        slice: "documents",
      });
    }

    for (const base of CONFIG_BASE_KEYS) {
      const expected = sliceRows(pack, "config").some((r) => r.baseKey === base);
      if (!expected) continue;
      const [cfg] = await ctx.db.query<RowDataPacket[]>(
        `SELECT config_key FROM platform_config WHERE config_key = :key LIMIT 1`,
        { key: cfgKey(base, ctx.orgId) },
      );
      const found = Array.isArray(cfg) && cfg[0];
      if (!ctx.dryRun && !found) {
        issues.push({
          code: "CONFIG_MISSING",
          severity: "error",
          message: `Missing config key ${base}`,
          slice: "config",
        });
      }
    }

    if (!ctx.dryRun && expectedDocs > 0 && actualDocs > 0) {
      const sampleId = String(sliceRows(pack, "documents")[0]?.id ?? "");
      if (sampleId) {
        const [one] = await ctx.db.query<RowDataPacket[]>(
          `SELECT id FROM document_records WHERE id = :id AND business_profile_id = :profileId AND tool_id = :toolId LIMIT 1`,
          { id: sampleId, profileId: ctx.profileId, toolId: TOOL_ID },
        );
        if (!(Array.isArray(one) && one[0])) {
          issues.push({
            code: "SAMPLE_DOC_MISSING",
            severity: "error",
            message: `Sample quotation ${sampleId} not found after import`,
            slice: "documents",
          });
        }
      }
    }

    const expectedRows = Object.values(pack.sliceCounts ?? {}).reduce((a, b) => a + Number(b || 0), 0);
    return {
      ok: issues.filter((i) => i.severity === "error").length === 0,
      toolId: TOOL_ID,
      expectedRows,
      actualRows: actualDocs + sliceRows(pack, "config").length,
      issues,
      checkedAt: new Date().toISOString(),
    };
  },
};

/** Heal helpers used by apply orchestration (retry-friendly). */
export async function healQuotationV1AfterImport(
  db: Db,
  profileId: number,
  orgId: number,
  pack: ToolMigrationPack,
): Promise<boolean> {
  // Re-upsert docs that failed unique collisions / remap profile ids.
  try {
    await insertDocuments(db, profileId, sliceRows(pack, "documents"));
    await insertConfig(db, orgId, sliceRows(pack, "config"));
    await upsertParties(db, profileId, sliceRows(pack, "parties"), sliceRows(pack, "party_origins"));
    return true;
  } catch (err) {
    console.warn("[tool-migration:quotationv1] heal failed", err instanceof Error ? err.message : err);
    return false;
  }
}

export async function countQuotationDocs(db: Db, profileId: number): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM document_records WHERE business_profile_id = :profileId AND tool_id = :toolId`,
    { profileId, toolId: TOOL_ID },
  );
  return Number(Array.isArray(rows) ? rows[0]?.cnt ?? 0 : 0);
}

// silence unused import if ResultSetHeader unused
void (0 as unknown as ResultSetHeader);
