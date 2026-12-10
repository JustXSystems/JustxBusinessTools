import { del, get, post, put } from "./api";

export type CustomFieldEntity = "party" | "invoice" | "quotation" | "opportunity" | "contact";
export type CustomFieldType = "text" | "number" | "date" | "bool";

export type CustomFieldDef = {
  id: string;
  entity: CustomFieldEntity;
  key: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  showOnDoc: boolean;
  sortNo: number;
  active: boolean;
};

export type CustomFieldInput = {
  entity: CustomFieldEntity;
  key: string;
  label: string;
  type?: CustomFieldType;
  required?: boolean;
  showOnDoc?: boolean;
  sortNo?: number;
  active?: boolean;
};

export const customFieldsApi = {
  list: (entity?: CustomFieldEntity) =>
    get<{ fields: CustomFieldDef[] }>("/custom-fields", entity ? { entity } : undefined),
  create: (input: CustomFieldInput) => post<{ field: CustomFieldDef }>("/custom-fields", input),
  update: (id: string, input: Partial<CustomFieldInput>) =>
    put<{ field: CustomFieldDef }>(`/custom-fields/${encodeURIComponent(id)}`, input),
  remove: (id: string) => del(`/custom-fields/${encodeURIComponent(id)}`),
};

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
