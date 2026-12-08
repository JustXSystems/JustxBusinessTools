import { describe, expect, it } from "vitest";
import { docVisibleCustomFields, mergeCustomFieldValues, normalizeCustomFieldDefs } from "./custom-fields.js";

const defs = normalizeCustomFieldDefs([
  { key: "site_code", label: "Site", type: "text", required: true, showOnDoc: true },
  { key: "priority", label: "Priority", type: "number", required: false },
  { key: "warranty", label: "Warranty", type: "bool" },
]);

describe("custom fields", () => {
  it("normalizes defs and drops bad keys", () => {
    expect(defs.map((d) => d.key)).toEqual(["site_code", "priority", "warranty"]);
    expect(normalizeCustomFieldDefs([{ key: "1bad" }, { key: "ok_field", type: "text" }])).toHaveLength(1);
  });

  it("strips unknown keys and coerces types", () => {
    expect(
      mergeCustomFieldValues(defs, { site_code: "BLR-01", priority: "3", warranty: "true", junk: "x" }),
    ).toEqual({ site_code: "BLR-01", priority: 3, warranty: true });
  });

  it("enforces required fields", () => {
    expect(() => mergeCustomFieldValues(defs, {}, { enforceRequired: true })).toThrow(/Site/);
  });

  it("lists only showOnDoc fields with values for paper", () => {
    expect(
      docVisibleCustomFields(defs, { site_code: "BLR-01", priority: 3, warranty: true }),
    ).toEqual([{ key: "site_code", label: "Site", value: "BLR-01" }]);
    expect(docVisibleCustomFields(defs, { site_code: "", priority: 3 })).toEqual([]);
  });
});
