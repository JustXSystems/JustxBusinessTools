"use client";

import { Field, FormGrid, Input, Switch } from "@/components/bos";
import type { CustomFieldDef } from "@/lib/ims/custom-fields";

export type CustomFieldValues = Record<string, string | number | boolean | null>;

/** Compact editors for active custom-field defs (party / invoice / quotation). */
export function CustomFieldsEditor({
  defs,
  values,
  onChange,
  readOnly,
}: {
  defs: ReadonlyArray<CustomFieldDef>;
  values: CustomFieldValues;
  onChange: (next: CustomFieldValues) => void;
  readOnly?: boolean;
}) {
  const active = defs.filter((d) => d.active);
  if (!active.length) return null;

  const set = (key: string, v: string | number | boolean | null) => onChange({ ...values, [key]: v });

  return (
    <FormGrid>
      {active.map((d) => {
        const raw = values[d.key];
        if (d.type === "bool") {
          return (
            <Field key={d.id} label={`${d.label}${d.required ? " *" : ""}`}>
              {() => (
                <Switch
                  checked={raw === true || raw === 1 || raw === "1" || String(raw).toLowerCase() === "true"}
                  onChange={(v) => set(d.key, v)}
                  aria-label={d.label}
                  disabled={readOnly}
                />
              )}
            </Field>
          );
        }
        if (d.type === "number") {
          return (
            <Field key={d.id} label={`${d.label}${d.required ? " *" : ""}`}>
              {({ id }) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  disabled={readOnly}
                  value={raw == null ? "" : String(raw)}
                  onChange={(e) => {
                    const t = e.target.value.trim();
                    set(d.key, t === "" ? null : Number(t));
                  }}
                />
              )}
            </Field>
          );
        }
        if (d.type === "date") {
          return (
            <Field key={d.id} label={`${d.label}${d.required ? " *" : ""}`}>
              {({ id }) => (
                <Input
                  id={id}
                  type="date"
                  disabled={readOnly}
                  value={raw == null ? "" : String(raw).slice(0, 10)}
                  onChange={(e) => set(d.key, e.target.value || null)}
                />
              )}
            </Field>
          );
        }
        return (
          <Field key={d.id} label={`${d.label}${d.required ? " *" : ""}`} full>
            {({ id }) => (
              <Input
                id={id}
                disabled={readOnly}
                value={raw == null ? "" : String(raw)}
                maxLength={500}
                onChange={(e) => set(d.key, e.target.value)}
              />
            )}
          </Field>
        );
      })}
    </FormGrid>
  );
}
