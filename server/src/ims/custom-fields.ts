import { round2 } from "./logic.js";

export type CustomFieldEntity = "party" | "invoice" | "quotation" | "opportunity" | "contact";
export type CustomFieldType = "text" | "number" | "date" | "bool";

export type CustomFieldDef = {
  key: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  showOnDoc: boolean;
  sortNo: number;
  active: boolean;
};

const KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
const ENTITIES = new Set<CustomFieldEntity>(["party", "invoice", "quotation", "opportunity", "contact"]);
const TYPES = new Set<CustomFieldType>(["text", "number", "date", "bool"]);

export function normalizeCustomFieldDefs(raw: unknown): CustomFieldDef[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomFieldDef[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.min(raw.length, 40); i++) {
    const row = raw[i] as Record<string, unknown>;
    const key = String(row?.key ?? row?.fieldKey ?? "")
      .trim()
      .toLowerCase();
    if (!KEY_RE.test(key) || seen.has(key)) continue;
    const type = String(row?.type ?? row?.fieldType ?? "text").toLowerCase() as CustomFieldType;
    if (!TYPES.has(type)) continue;
    seen.add(key);
    out.push({
      key,
      label: String(row?.label ?? key).trim().slice(0, 120) || key,
      type,
      required: Boolean(row?.required),
      showOnDoc: Boolean(row?.showOnDoc ?? row?.show_on_doc),
      sortNo: Number.isFinite(Number(row?.sortNo ?? row?.sort_no)) ? Math.trunc(Number(row.sortNo ?? row.sort_no)) : i,
      active: row?.active === false ? false : true,
    });
  }
  return out.sort((a, b) => a.sortNo - b.sortNo || a.key.localeCompare(b.key));
}

export function assertCustomFieldEntity(v: string): CustomFieldEntity {
  if (!ENTITIES.has(v as CustomFieldEntity)) throw new Error(`Unsupported custom-field entity: ${v}`);
  return v as CustomFieldEntity;
}

/**
 * Keep only known active keys; coerce types; enforce required.
 * Unknown keys are stripped (forward-compatible clients).
 */
export function mergeCustomFieldValues(
  defs: CustomFieldDef[],
  raw: unknown,
  opts: { enforceRequired?: boolean } = {},
): Record<string, string | number | boolean | null> {
  const incoming =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, string | number | boolean | null> = {};
  const active = defs.filter((d) => d.active);
  for (const def of active) {
    const has = Object.prototype.hasOwnProperty.call(incoming, def.key);
    const v = has ? incoming[def.key] : undefined;
    if (v == null || v === "") {
      if (opts.enforceRequired && def.required) throw new Error(`Custom field “${def.label}” is required`);
      out[def.key] = null;
      continue;
    }
    out[def.key] = coerce(def.type, v, def.label);
  }
  return out;
}

function coerce(type: CustomFieldType, v: unknown, label: string): string | number | boolean {
  if (type === "bool") return v === true || v === 1 || v === "1" || String(v).toLowerCase() === "true";
  if (type === "number") {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`Custom field “${label}” must be a number`);
    return round2(n);
  }
  if (type === "date") {
    const s = String(v).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Custom field “${label}” must be YYYY-MM-DD`);
    return s;
  }
  return String(v).trim().slice(0, 500);
}

export function customFieldsFromJson(raw: unknown): Record<string, string | number | boolean | null> {
  if (raw == null) return {};
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, string | number | boolean | null>;
  } catch {
    return {};
  }
}

/** Active defs with showOnDoc that have a printable value — for invoice/quote paper meta. */
export function docVisibleCustomFields(
  defs: ReadonlyArray<Pick<CustomFieldDef, "key" | "label" | "type" | "showOnDoc" | "active" | "sortNo">>,
  values: Record<string, string | number | boolean | null> | null | undefined,
): Array<{ key: string; label: string; value: string }> {
  const map = values && typeof values === "object" ? values : {};
  const out: Array<{ key: string; label: string; value: string }> = [];
  for (const def of [...defs].sort((a, b) => a.sortNo - b.sortNo || a.key.localeCompare(b.key))) {
    if (!def.active || !def.showOnDoc) continue;
    const raw = map[def.key];
    if (raw == null || raw === "") continue;
    let value: string;
    if (def.type === "bool") value = raw === true || raw === 1 || raw === "1" || String(raw).toLowerCase() === "true" ? "Yes" : "No";
    else if (def.type === "number") value = String(raw);
    else value = String(raw).trim();
    if (!value) continue;
    out.push({ key: def.key, label: def.label, value });
  }
  return out;
}
