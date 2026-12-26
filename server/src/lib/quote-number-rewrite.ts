import type { Pool, PoolConnection } from "mysql2/promise";
import { pool } from "../db.js";

type Queryable = Pool | PoolConnection;

function parseJson(raw: unknown): Record<string, unknown> {
  if (raw == null) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseHistory(raw: unknown): Array<{ ts: string; event: string }> {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      value = [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter((h) => h && typeof h === "object")
    .map((h) => {
      const row = h as { ts?: unknown; event?: unknown };
      return { ts: String(row.ts ?? ""), event: String(row.event ?? "") };
    });
}

function historyWithEvent(raw: unknown, event: string): Array<{ ts: string; event: string }> {
  return [...parseHistory(raw), { ts: new Date().toISOString(), event }];
}

/** True when another quotation on this profile already uses `quoteNo`. */
export async function quotationNumberTaken(
  profileId: number,
  quoteNo: string,
  exceptId: string,
  db: Queryable = pool,
): Promise<boolean> {
  const [v1Rows] = await db.query(
    `SELECT id FROM document_records
     WHERE business_profile_id = :profileId AND tool_id = 'quotationv1'
       AND doc_no = :quoteNo AND id <> :exceptId
     LIMIT 1`,
    { profileId, quoteNo, exceptId },
  );
  if (Array.isArray(v1Rows) && v1Rows.length > 0) return true;

  try {
    const [imsRows] = await db.query(
      `SELECT id FROM ims_quotations
       WHERE tenant_id = :profileId AND quote_no = :quoteNo AND id <> :exceptId
       LIMIT 1`,
      { profileId, quoteNo, exceptId },
    );
    if (Array.isArray(imsRows) && imsRows.length > 0) return true;
  } catch {
    /* IMS quotations table is absent on some deployments */
  }
  return false;
}

/**
 * Keep V1, IMS, enquiry, and CRM copies of this quotation on the new number.
 * Missing tables are ignored so V1-only and IMS-only tenants both work.
 */
export async function rewriteQuotationNumber(opts: {
  profileId: number;
  quotationId: string;
  nextQuoteNo: string;
  historyEvent: string;
  db?: Queryable;
}): Promise<void> {
  const db = opts.db ?? pool;
  const { profileId, quotationId, nextQuoteNo, historyEvent } = opts;

  const [v1Rows] = await db.query(
    `SELECT data FROM document_records
     WHERE id = :id AND business_profile_id = :profileId AND tool_id = 'quotationv1'
     LIMIT 1`,
    { id: quotationId, profileId },
  );
  const v1Row = Array.isArray(v1Rows) ? (v1Rows[0] as { data: unknown } | undefined) : undefined;
  if (v1Row) {
    const data = parseJson(v1Row.data);
    data.quoteNo = nextQuoteNo;
    data.history = historyWithEvent(data.history, historyEvent);
    await db.query(
      `UPDATE document_records SET doc_no = :nextQuoteNo, data = :data
       WHERE id = :id AND business_profile_id = :profileId AND tool_id = 'quotationv1'`,
      { nextQuoteNo, data: JSON.stringify(data), id: quotationId, profileId },
    );
  }

  try {
    const [imsRows] = await db.query(
      `SELECT history_json FROM ims_quotations
       WHERE id = :id AND tenant_id = :profileId LIMIT 1`,
      { id: quotationId, profileId },
    );
    const imsRow = Array.isArray(imsRows)
      ? (imsRows[0] as { history_json: unknown } | undefined)
      : undefined;
    if (imsRow) {
      await db.query(
        `UPDATE ims_quotations SET quote_no = :nextQuoteNo, history_json = :historyJson
         WHERE id = :id AND tenant_id = :profileId`,
        {
          nextQuoteNo,
          historyJson: JSON.stringify(historyWithEvent(imsRow.history_json, historyEvent)),
          id: quotationId,
          profileId,
        },
      );
    }
  } catch {
    /* IMS quotations table is absent on some deployments */
  }

  try {
    await db.query(
      `UPDATE ims_enquiry_quotations SET quote_no = :nextQuoteNo
       WHERE tenant_id = :profileId AND quotation_id = :quotationId`,
      { nextQuoteNo, profileId, quotationId },
    );
  } catch {
    /* enquiry tables may be absent */
  }

  try {
    await db.query(
      `UPDATE ims_enquiries SET primary_quote_no = :nextQuoteNo
       WHERE tenant_id = :profileId AND primary_quotation_id = :quotationId`,
      { nextQuoteNo, profileId, quotationId },
    );
  } catch {
    /* enquiry tables may be absent */
  }

  try {
    await db.query(
      `UPDATE ims_crm_opportunities SET primary_quote_no = :nextQuoteNo
       WHERE tenant_id = :profileId AND primary_quotation_id = :quotationId`,
      { nextQuoteNo, profileId, quotationId },
    );
  } catch {
    /* CRM tables may be absent */
  }
}
