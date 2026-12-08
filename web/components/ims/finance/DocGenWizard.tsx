"use client";

import { useMemo, useState } from "react";
import { Button, Dialog, EmptyState, Field, FormGrid, Input, Select, Switch } from "@/components/bos";
import { dateLabel } from "@/lib/ims/format";
import { salesOrders } from "@/lib/ims/sales-orders";
import { Loaded, useIms, useImsAction, useImsData } from "../core";

export function DocGenWizard({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (invoiceIds: string[]) => void;
}) {
  const { session } = useIms();
  const { run, busy } = useImsAction();
  const printPackMax = Math.max(1, Math.min(200, session.settings.printPackMax ?? 25));
  const state = useImsData(() => (open ? salesOrders.docGenDeliveries(100) : Promise.resolve({ deliveries: [] })), [open]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupBy, setGroupBy] = useState<"order" | "delivery">("order");
  const [issue, setIssue] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState(session.today);
  const [result, setResult] = useState<{
    created: number;
    skipped: number;
    failed: Array<{ error: string }>;
    capped: boolean;
    max: number;
  } | null>(null);

  const deliveries = state.data?.deliveries ?? [];
  const liveSelected = useMemo(
    () => new Set([...selected].filter((id) => deliveries.some((d) => d.id === id))),
    [selected, deliveries],
  );
  const hasBom = deliveries.some((d) => d.source === "bom");

  if (!open) return null;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Document generation"
      description="Create tax invoices from approved, unbilled SO and BOM delivery challans. Stock already moved on DC approve — invoices only bill. Selecting any BOM DC invoices the whole BOM (all approved DCs)."
      wide
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            disabled={!liveSelected.size || busy === "doc-gen"}
            onClick={() =>
              void run(
                "doc-gen",
                async () => {
                  const picked = deliveries.filter((d) => liveSelected.has(d.id));
                  const res = await salesOrders.docGenInvoices({
                    soDcIds: picked.filter((d) => d.source === "so").map((d) => d.id).slice(0, printPackMax * 4),
                    bomDcIds: picked.filter((d) => d.source === "bom").map((d) => d.id).slice(0, printPackMax * 4),
                    groupBy,
                    issue,
                    invoiceDate,
                  });
                  setResult({
                    created: res.created.length,
                    skipped: res.skipped.length,
                    failed: res.failed.map((f) => ({ error: f.error })),
                    capped: res.capped,
                    max: res.max,
                  });
                  setSelected(new Set());
                  state.reload();
                  if (res.created.length) onCreated(res.created.map((c) => c.invoiceId));
                  return res;
                },
                {
                  success: "Document generation finished",
                  description: "Open the new invoices from Sales when ready.",
                  refresh: false,
                },
              )
            }
          >
            {busy === "doc-gen"
              ? "Creating…"
              : `Create ${issue ? "issued" : "draft"} invoice(s)${liveSelected.size ? ` · ${liveSelected.size}` : ""}`}
          </Button>
        </>
      }
    >
      <FormGrid columns="1fr 1fr 1fr">
        <Field label="Group by" hint={hasBom ? "BOM always one invoice per BOM" : undefined}>
          {({ id }) => (
            <Select id={id} value={groupBy} onChange={(e) => setGroupBy(e.target.value as "order" | "delivery")}>
              <option value="order">One invoice per sales order</option>
              <option value="delivery">One invoice per SO delivery</option>
            </Select>
          )}
        </Field>
        <Field label="Invoice date">
          {({ id }) => (
            <Input id={id} type="date" value={invoiceDate} max={session.today} onChange={(e) => setInvoiceDate(e.target.value || session.today)} />
          )}
        </Field>
        <Field label="Issue immediately" hint={`Capped at ${printPackMax} invoices`}>
          {() => <Switch checked={issue} onChange={setIssue} aria-label="Issue invoices immediately" />}
        </Field>
      </FormGrid>

      {result ? (
        <p className="ims-muted" style={{ marginTop: 12 }}>
          Last run: {result.created} created · {result.skipped} skipped · {result.failed.length} failed
          {result.capped ? ` · capped at ${result.max} invoices` : ""}
          {result.failed[0] ? ` · ${result.failed[0].error}` : ""}
        </p>
      ) : null}

      <Loaded state={state} rows={4}>
        {(data) =>
          data.deliveries.length ? (
            <div style={{ marginTop: 12, maxHeight: 360, overflow: "auto" }}>
              <table className="bos-inv-paper-table" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th style={{ width: 36 }} />
                    <th>Source</th>
                    <th>DC</th>
                    <th>Date</th>
                    <th>Order / BOM</th>
                    <th>Customer</th>
                    <th>Lines</th>
                    <th>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {data.deliveries.map((d) => {
                    const on = liveSelected.has(d.id);
                    return (
                      <tr key={d.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => {
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (d.source === "bom" && d.bomId) {
                                  const siblingIds = data.deliveries.filter((x) => x.source === "bom" && x.bomId === d.bomId).map((x) => x.id);
                                  const turnOn = !prev.has(d.id);
                                  for (const sid of siblingIds) {
                                    if (turnOn) next.add(sid);
                                    else next.delete(sid);
                                  }
                                  return next;
                                }
                                if (next.has(d.id)) next.delete(d.id);
                                else next.add(d.id);
                                return next;
                              });
                            }}
                            aria-label={`Select ${d.docNo}`}
                          />
                        </td>
                        <td>{d.source === "bom" ? "BOM" : "SO"}</td>
                        <td className="ims-mono">{d.docNo}</td>
                        <td>{dateLabel(d.docDate)}</td>
                        <td className="ims-mono">{d.orderRef}</td>
                        <td>{d.customerName}</td>
                        <td>{d.lineCount}</td>
                        <td>{d.qty}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ marginTop: 16 }}>
              <EmptyState title="No unbilled deliveries">
                Approve SO or BOM delivery challans first — already billed DCs stay hidden here.
              </EmptyState>
            </div>
          )
        }
      </Loaded>
    </Dialog>
  );
}
