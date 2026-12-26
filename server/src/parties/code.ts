import { partyCodeOrNull } from "@jbt/shared";
import { one, type PartyDb } from "./db.js";

export class PartyCodeConflictError extends Error {
  readonly status = 409;
  readonly code = "PARTY_CODE_TAKEN";
  readonly ownerId: string;
  readonly ownerName: string;
  readonly partyCode: string;

  constructor(partyCode: string, ownerId: string, ownerName: string) {
    super(`Client / party code ${partyCode} is already used by ${ownerName}`);
    this.name = "PartyCodeConflictError";
    this.ownerId = ownerId;
    this.ownerName = ownerName;
    this.partyCode = partyCode;
  }
}

export function isPartyCodeConflict(err: unknown): err is PartyCodeConflictError {
  return err instanceof PartyCodeConflictError || (err instanceof Error && err.name === "PartyCodeConflictError");
}

export function isDuplicatePartyCodeError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  const message = err instanceof Error ? err.message : String(err ?? "");
  return code === "ER_DUP_ENTRY" && /uq_jbt_parties_tenant_code|jbt_parties.*code/i.test(message);
}

export type PartyCodeOwner = { id: string; name: string; code: string };

export async function findPartyByCode(
  db: PartyDb,
  tenantId: number,
  rawCode: unknown,
  exceptId?: string | null,
): Promise<PartyCodeOwner | null> {
  const code = partyCodeOrNull(rawCode);
  if (!code) return null;
  const row = await one<{ id: string; name: string; code: string }>(
    db,
    `SELECT id, name, code FROM jbt_parties
     WHERE tenant_id = :tenantId AND code = :code AND id <> :exceptId
     LIMIT 1`,
    { tenantId, code, exceptId: exceptId ?? "" },
  );
  return row ? { id: row.id, name: row.name, code: partyCodeOrNull(row.code) ?? code } : null;
}

export async function assertUniquePartyCode(
  db: PartyDb,
  tenantId: number,
  rawCode: unknown,
  exceptId?: string | null,
): Promise<string | null> {
  const code = partyCodeOrNull(rawCode);
  if (!code) return null;
  const owner = await findPartyByCode(db, tenantId, code, exceptId);
  if (owner) throw new PartyCodeConflictError(code, owner.id, owner.name);
  return code;
}

export async function checkPartyCodeAvailability(
  db: PartyDb,
  tenantId: number,
  rawCode: unknown,
  opts: { exceptId?: string | null; name?: string | null } = {},
): Promise<{ code: string | null; available: boolean; owner: PartyCodeOwner | null }> {
  const code = partyCodeOrNull(rawCode);
  if (!code) return { code: null, available: true, owner: null };
  const owner = await findPartyByCode(db, tenantId, code, opts.exceptId);
  if (!owner) return { code, available: true, owner: null };
  const sameName = Boolean(opts.name && owner.name.trim().toLowerCase() === String(opts.name).trim().toLowerCase());
  return { code, available: sameName, owner };
}

export function partyCodeConflictFromUnknown(err: unknown, fallbackCode?: string | null): PartyCodeConflictError | null {
  if (isPartyCodeConflict(err)) return err;
  if (isDuplicatePartyCodeError(err)) {
    return new PartyCodeConflictError(fallbackCode || "this code", "", "another party");
  }
  return null;
}
