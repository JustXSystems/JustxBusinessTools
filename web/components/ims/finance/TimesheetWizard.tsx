"use client";

import { useMemo, useState } from "react";
import { Button, Checkbox, Dialog, EmptyState, Field, FormGrid, Input, Switch } from "@/components/bos";
import { dateLabel, inrExact } from "@/lib/ims/format";
import { timesheets, type TimeEntryInput } from "@/lib/ims/timesheets";
import { Loaded, useIms, useImsAction, useImsData } from "../core";
import { PartySelect } from "../shared/pickers";

export function TimesheetWizard({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (invoiceId: string) => void;
}) {
  const { session } = useIms();
  const { run, busy } = useImsAction();
  const state = useImsData(() => (open ? timesheets.list({ unbilled: true }) : Promise.resolve({ entries: [] })), [open]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [issue, setIssue] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState(session.today);
  const [showLog, setShowLog] = useState(false);
  const [log, setLog] = useState<TimeEntryInput>({
    entryDate: session.today,
    customerId: null,
    customerName: "",
    projectName: "",
    taskName: "",
    description: "",
    hours: 1,
    rate: 0,
    gstRate: session.settings.defaultGstRate,
    billable: true,
  });

  const entries = state.data?.entries ?? [];
  const liveSelected = useMemo(
    () => new Set([...selected].filter((id) => entries.some((e) => e.id === id))),
    [selected, entries],
  );
  const picked = entries.filter((e) => liveSelected.has(e.id));
  const hours = picked.reduce((s, e) => s + e.hours, 0);
  const amount = picked.reduce((s, e) => s + e.amount, 0);

  if (!open) return null;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Invoice from timesheet"
      description="Log billable hours, then raise a tax invoice for one customer. Each entry becomes a line (hours × rate)."
      wide
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            disabled={!liveSelected.size || busy === "ts-inv"}
            onClick={() =>
              void run(
                "ts-inv",
                async () => {
                  const res = await timesheets.invoice({
                    entryIds: [...liveSelected],
                    issue,
                    invoiceDate,
                  });
                  setSelected(new Set());
                  state.reload();
                  onCreated(res.invoice.invoice.id);
                  return res;
                },
                {
                  success: issue ? "Timesheet invoice issued" : "Timesheet invoice draft created",
                  refresh: false,
                },
              )
            }
          >
            {busy === "ts-inv"
              ? "Creating…"
              : `Create ${issue ? "issued" : "draft"} invoice${liveSelected.size ? ` · ${liveSelected.size}` : ""}`}
          </Button>
        </>
      }
    >
      <FormGrid columns="1fr 1fr 1fr">
        <Field label="Invoice date">
          {({ id }) => <Input id={id} type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />}
        </Field>
        <Field label="Issue now" hint="Skip draft when you are ready to bill">
          {() => <Switch checked={issue} onChange={setIssue} aria-label="Issue invoice immediately" />}
        </Field>
        <Field label="Log time">
          {() => (
            <Button size="sm" variant="secondary" onClick={() => setShowLog((v) => !v)}>
              {showLog ? "Hide form" : "Add entry"}
            </Button>
          )}
        </Field>
      </FormGrid>

      {showLog ? (
        <div className="fin-box" style={{ marginTop: 12 }}>
          <div className="fin-box-label">New time entry</div>
          <FormGrid columns="1fr 1fr">
            <Field label="Customer" full>
              {({ id }) => (
                <PartySelect
                  id={id}
                  kind="customer"
                  value={{ id: log.customerId ?? null, name: log.customerName }}
                  onChange={(p) =>
                    setLog((prev) => ({
                      ...prev,
                      customerId: p.id,
                      customerName: p.name,
                    }))
                  }
                  placeholder="Customer"
                />
              )}
            </Field>
            <Field label="Date">
              {({ id }) => (
                <Input
                  id={id}
                  type="date"
                  value={log.entryDate}
                  onChange={(e) => setLog((prev) => ({ ...prev, entryDate: e.target.value }))}
                />
              )}
            </Field>
            <Field label="Project">
              {({ id }) => (
                <Input
                  id={id}
                  value={log.projectName ?? ""}
                  onChange={(e) => setLog((prev) => ({ ...prev, projectName: e.target.value }))}
                  placeholder="Optional"
                />
              )}
            </Field>
            <Field label="Task">
              {({ id }) => (
                <Input
                  id={id}
                  value={log.taskName ?? ""}
                  onChange={(e) => setLog((prev) => ({ ...prev, taskName: e.target.value }))}
                  placeholder="Optional"
                />
              )}
            </Field>
            <Field label="Hours">
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={0.25}
                  step={0.25}
                  value={String(log.hours)}
                  onChange={(e) => setLog((prev) => ({ ...prev, hours: Number(e.target.value) || 0 }))}
                />
              )}
            </Field>
            <Field label="Rate / hour">
              {({ id }) => (
                <Input
                  id={id}
                  type="number"
                  min={0}
                  step={1}
                  value={String(log.rate)}
                  onChange={(e) => setLog((prev) => ({ ...prev, rate: Number(e.target.value) || 0 }))}
                />
              )}
            </Field>
            <Field label="Notes" full>
              {({ id }) => (
                <Input
                  id={id}
                  value={log.description ?? ""}
                  onChange={(e) => setLog((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="What was done"
                />
              )}
            </Field>
          </FormGrid>
          <div className="ims-row" style={{ marginTop: 10 }}>
            <Button
              size="sm"
              variant="primary"
              disabled={!log.customerName.trim() || !(log.hours > 0) || busy === "ts-log"}
              onClick={() =>
                void run(
                  "ts-log",
                  async () => {
                    await timesheets.create({
                      ...log,
                      customerName: log.customerName.trim(),
                      projectName: log.projectName?.trim() || null,
                      taskName: log.taskName?.trim() || null,
                      description: log.description?.trim() || null,
                    });
                    setShowLog(false);
                    setLog((prev) => ({ ...prev, description: "", hours: 1 }));
                    state.reload();
                  },
                  { success: "Time entry logged", refresh: false },
                )
              }
            >
              {busy === "ts-log" ? "Saving…" : "Save entry"}
            </Button>
          </div>
        </div>
      ) : null}

      <div style={{ marginTop: 14 }}>
        <Loaded state={state} rows={3}>
          {() =>
            entries.length ? (
              <div style={{ display: "grid", gap: 8 }}>
                <div className="ims-between">
                  <span className="ims-muted" style={{ fontSize: 12.5 }}>
                    Unbilled · {entries.length}
                    {liveSelected.size
                      ? ` · selected ${liveSelected.size} (${hours}h · ${inrExact(amount)})`
                      : ""}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelected(liveSelected.size === entries.length ? new Set() : new Set(entries.map((e) => e.id)))}
                  >
                    {liveSelected.size === entries.length ? "Clear" : "Select all"}
                  </Button>
                </div>
                {entries.map((e) => (
                  <label
                    key={e.id}
                    className="fin-box"
                    style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer", margin: 0, padding: "10px 12px" }}
                  >
                    <Checkbox
                      checked={liveSelected.has(e.id)}
                      onChange={(on) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (on) next.add(e.id);
                          else next.delete(e.id);
                          return next;
                        })
                      }
                      aria-label={`Select ${e.customerName} ${e.entryDate}`}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ims-between" style={{ gap: 8 }}>
                        <strong style={{ fontSize: 13 }}>
                          {e.projectName || e.taskName || e.customerName}
                          {e.projectName && e.taskName ? ` · ${e.taskName}` : ""}
                        </strong>
                        <span style={{ fontSize: 12.5 }}>{inrExact(e.amount)}</span>
                      </div>
                      <div className="ims-muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {e.customerName} · {dateLabel(e.entryDate)} · {e.hours}h @ {inrExact(e.rate)}
                        {e.userName ? ` · ${e.userName}` : ""}
                        {e.description ? ` — ${e.description}` : ""}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            ) : (
              <EmptyState title="No unbilled time">Log billable hours above, then select them to raise an invoice.</EmptyState>
            )
          }
        </Loaded>
      </div>
    </Dialog>
  );
}
