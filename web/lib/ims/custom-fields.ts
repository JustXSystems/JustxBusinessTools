import { del, get, post, put } from "./api";

export type CustomFieldEntity = "party" | "invoice" | "quotation";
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
