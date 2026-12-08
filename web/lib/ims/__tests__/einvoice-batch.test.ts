import { describe, expect, it } from "vitest";
import { filterPushableEInvoiceIds } from "../einvoice-batch";
import type { ImsInvoice } from "../finance";

const base = {
  status: "issued",
  irn: null,
  customerGstin: "29AAAAA0000A1Z5",
  einvStatus: "yet_to_push",
  docKind: "tax_invoice",
} as Pick<ImsInvoice, "id" | "status" | "irn" | "customerGstin" | "einvStatus" | "docKind">;

describe("filterPushableEInvoiceIds", () => {
  it("keeps issued B2B without IRN", () => {
    expect(filterPushableEInvoiceIds([{ ...base, id: "a" }, { ...base, id: "b", irn: "X" }])).toEqual(["a"]);
  });

  it("skips drafts and missing GSTIN", () => {
    expect(
      filterPushableEInvoiceIds([
        { ...base, id: "d", status: "draft" },
        { ...base, id: "g", customerGstin: null },
        { ...base, id: "ok" },
      ]),
    ).toEqual(["ok"]);
  });
});
