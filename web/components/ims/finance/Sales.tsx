"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, DataTable, Dialog, EmptyState, Field, Grid, Input, KpiCard, SearchInput, Segmented, Select, type BosColumn } from "@/components/bos";
import { filterPushableEInvoiceIds } from "@/lib/ims/einvoice-batch";
import { DOC_KIND_LABEL, finance, INVOICE_BADGE, type ImsInvoice, type InvoiceDetail, type InvoiceDisplayStatus, type InvoiceDocKind } from "@/lib/ims/finance";
import { dateLabel, downloadCsv, inr, inrCompact, inrExact, pct } from "@/lib/ims/format";
import { Loaded, PageHeader, RequirePerm, Stack, StatusBadge, SubTabs, useIms, useImsData, usePrint } from "../core";
import { usePartyOptions } from "../shared/pickers";
import { DocGenWizard } from "./DocGenWizard";
import { TimesheetWizard } from "./TimesheetWizard";
import { InvoiceEditor } from "./InvoiceEditor";
import { InvoiceView } from "./InvoiceView";
import { PosCounter } from "./Pos";
import { RecurringPanel } from "./Recurring";
import { InvoicePaper, PeriodSelect, type PeriodOrAll } from "./shared";

type View = { kind: "list" } | { kind: "edit"; id: string | null } | { kind: "view"; id: string };
type Tab = "invoices" | "recurring" | "pos";

const STATUS_TABS: ReadonlyArray<{ value: "all" | InvoiceDisplayStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "pending_approval", label: "Pending approval" },
  { value: "unpaid", label: "Unpaid" },
  { value: "partial", label: "Partly paid" },
  { value: "paid", label: "Paid" },
  { value: "overdue", label: "Overdue" },
  { value: "cancelled", label: "Cancelled" },
];

export const sourceBadge = (inv: Pick<ImsInvoice, "sourceTool" | "sourceLabel">) => {
  if (inv.sourceTool === "pos") return <Badge tag="mint">{inv.sourceLabel ? `POS · ${inv.sourceLabel}` : "POS"}</Badge>;
  if (inv.sourceTool === "tally")
    return (
      <Badge tag="blue" title="Imported from Tally">
        Tally
      </Badge>
    );
  if (inv.sourceTool === "ims_bom")
    return (
      <Badge tag="lavender" title="Created from Bill of Materials">
        {inv.sourceLabel ? `BOM · ${inv.sourceLabel}` : "From BOM"}
      </Badge>
    );
  if (inv.sourceTool === "timesheet")
    return (
      <Badge tag="mint" title="Created from billable time entries">
        Timesheet
      </Badge>
    );
  if (inv.sourceTool)
    return (
      <Badge tag="lavender" title={`Created from ${inv.sourceTool}`}>
        {inv.sourceLabel ? `Quote · ${inv.sourceLabel}` : "From Quotation"}
      </Badge>
    );
  return null;
};

export function SalesModule() {
  const { takeIntent } = useIms();
  const [intent] = useState(() => takeIntent("sales"));
  const [view, setView] = useState<View>(() => {
    if (intent === "new") return { kind: "edit", id: null };
    if (intent?.startsWith("open:")) return { kind: "view", id: intent.slice(5) };
    return { kind: "list" };
  });
  const [tab, setTab] = useState<Tab>(intent === "pos" ? "pos" : "invoices");
  const [docGenOpen, setDocGenOpen] = useState(false);
  const [timesheetOpen, setTimesheetOpen] = useState(false);

  return (
    <RequirePerm perm="sales" what="invoices & billing">
      {view.kind === "edit" ? (
        <InvoiceEditor id={view.id} onClose={(id) => setView(id ? { kind: "view", id } : { kind: "list" })} />
      ) : view.kind === "view" ? (
        <InvoiceView id={view.id} onBack={() => setView({ kind: "list" })} onEdit={(id) => setView({ kind: "edit", id })} />
      ) : (
        <Stack>
          <PageHeader
            title="Invoices & Billing"
            sub="GST tax invoices, recurring schedules, payments and the POS counter."
            actions={
              tab === "invoices" ? (
                <div className="ims-row">
                  <Button size="sm" variant="secondary" onClick={() => setTimesheetOpen(true)}>
                    From timesheet
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setDocGenOpen(true)}>
                    From deliveries
                  </Button>
                  <NewInvoiceButton onClick={() => setView({ kind: "edit", id: null })} />
                </div>
              ) : null
            }
          />
          <DocGenWizard
            open={docGenOpen}
            onClose={() => setDocGenOpen(false)}
            onCreated={(ids) => {
              setDocGenOpen(false);
              if (ids[0]) setView({ kind: "view", id: ids[0] });
            }}
          />
          <TimesheetWizard
            open={timesheetOpen}
            onClose={() => setTimesheetOpen(false)}
            onCreated={(id) => {
              setTimesheetOpen(false);
              setView({ kind: "view", id });
            }}
          />
          <SubTabs
            label="Sales sections"
            value={tab}
            onChange={setTab}
            options={[
              { value: "invoices", label: "Invoices" },
              { value: "recurring", label: "Recurring" },
              { value: "pos", label: "POS counter" },
            ]}
          />
          {tab === "invoices" ? (
            <InvoiceList onOpen={(id) => setView({ kind: "view", id })} onNew={() => setView({ kind: "edit", id: null })} />
          ) : tab === "recurring" ? (
            <RecurringPanel
              onOpenInvoice={(id) => {
                setTab("invoices");
                setView({ kind: "view", id });
              }}
            />
          ) : (
            <PosCounter onOpen={(id) => setView({ kind: "view", id })} />
          )}
        </Stack>
      )}
    </RequirePerm>
  );
}

function NewInvoiceButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="primary" icon="plus" onClick={onClick}>
      New invoice
    </Button>
  );
}

function InvoiceList({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const { navigate, can, session } = useIms();
  const printPackMax = Math.max(1, Math.min(200, session.settings.printPackMax ?? 25));
  const [status, setStatus] = useState<"all" | InvoiceDisplayStatus>("all");
  const [period, setPeriod] = useState<PeriodOrAll>("all");
  const [q, setQ] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [source, setSource] = useState<"" | "pos" | "quotation" | "bom" | "tally">("");
  const [docKind, setDocKind] = useState<"" | InvoiceDocKind | "notes">("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [printIds, setPrintIds] = useState<string[] | null>(null);
  const [irpBusy, setIrpBusy] = useState(false);
  const [irpResult, setIrpResult] = useState<{ ok: string[]; failed: Array<{ id: string; error: string }>; capped: boolean; max: number } | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailScheduleOpen, setEmailScheduleOpen] = useState(false);
  const [emailSendAfter, setEmailSendAfter] = useState("");
  const [emailPendingIds, setEmailPendingIds] = useState<string[]>([]);
  const [emailResult, setEmailResult] = useState<{
    ok: string[];
    skipped: Array<{ id: string; reason: string }>;
    failed: Array<{ id: string; error: string }>;
    capped: boolean;
    max: number;
    hint?: string;
  } | null>(null);
  const customers = usePartyOptions("customer");
  const state = useImsData(
    () =>
      finance.invoices({
        period,
        status,
        q: q.trim() || undefined,
        customerId: customerId || undefined,
        source: source || undefined,
        docKind: docKind || undefined,
      }),
    [period, status, q, customerId, source, docKind],
  );
  const liveSelected = useMemo(() => {
    const rows = state.data?.invoices ?? [];
    return new Set([...selected].filter((id) => rows.some((r) => r.id === id)));
  }, [selected, state.data?.invoices]);

  const columns: BosColumn<ImsInvoice>[] = [
    {
      key: "no",
      header: "Invoice",
      cell: (i) => (
        <span className="ims-cell-stack">
          <span className="ims-strong">{i.isDraftNo ? "Draft" : i.invoiceNo}</span>
          <small>
            {dateLabel(i.invoiceDate)}
            {i.docKind && i.docKind !== "tax_invoice" ? ` · ${DOC_KIND_LABEL[i.docKind]}` : ""}
            {i.reserveInvoice ? " · Reserve" : ""}
          </small>
        </span>
      ),
    },
    {
      key: "customer",
      header: "Customer",
      cell: (i) => (
        <span className="ims-cell-stack">
          <span className="ims-row" style={{ gap: 6, flexWrap: "nowrap" }}>
            <span className="ims-strong" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {i.customerName}
            </span>
            {sourceBadge(i)}
          </span>
          <small>{[i.customerGstin, `${i.lineCount} line${i.lineCount === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</small>
        </span>
      ),
    },
    {
      key: "due",
      header: "Due",
      cell: (i) =>
        i.status !== "issued" ? (
          <span className="ims-faint">—</span>
        ) : i.daysOverdue > 0 ? (
          <span className="ims-cell-stack">
            <span className="ims-neg">{dateLabel(i.dueDate)}</span>
            <small>{i.daysOverdue}d overdue</small>
          </span>
        ) : (
          dateLabel(i.dueDate)
        ),
    },
    { key: "total", header: "Total", align: "right", mono: true, cell: (i) => inrExact(i.grandTotal) },
    { key: "balance", header: "Balance", align: "right", mono: true, cell: (i) => (i.balance > 0 ? <span className={i.daysOverdue > 0 ? "ims-neg" : undefined}>{inrExact(i.balance)}</span> : <span className="ims-faint">—</span>) },
    { key: "status", header: "Status", cell: (i) => <StatusBadge view={INVOICE_BADGE[i.displayStatus]} /> },
  ];

  return (
    <Loaded state={state}>
      {(data) => {
        const k = data.kpis;
        const mtdDelta = k.salesLastMonthToDate > 0 ? ((k.salesMtd - k.salesLastMonthToDate) / k.salesLastMonthToDate) * 100 : null;
        return (
          <Stack gap={16}>
            <Grid cols={4} min={150}>
              <KpiCard
                label="Sales this month"
                value={inrCompact(k.salesMtd)}
                chip={{ color: "sage", glyph: "🧾" }}
                delta={mtdDelta === null ? `${k.invoicesMtd} invoices` : `${mtdDelta >= 0 ? "▲" : "▼"} ${pct(Math.abs(mtdDelta))} vs last month`}
                deltaTone={mtdDelta === null ? "muted" : mtdDelta >= 0 ? "up" : "down"}
              />
              <KpiCard label="Outstanding" value={inrCompact(k.outstanding)} chip={{ color: "blue", glyph: "💰" }} delta="Unpaid balance on issued invoices" deltaTone="muted" />
              <KpiCard
                label="Overdue"
                value={inrCompact(k.overdue)}
                valueTone={k.overdue > 0 ? "coral" : undefined}
                chip={{ color: "rose", glyph: "⏰" }}
                delta={k.overdueCount ? `${k.overdueCount} invoice${k.overdueCount === 1 ? "" : "s"} past due` : "Nothing overdue"}
                deltaTone={k.overdueCount ? "down" : "up"}
              />
              <KpiCard label="Average invoice" value={inr(k.avgInvoice)} chip={{ color: "lavender", glyph: "≈" }} delta={`${k.periodCount} issued in view`} deltaTone="muted" />
            </Grid>

            <Card interactive={false}>
              <div className="ims-toolbar">
                <SearchInput wrapperClassName="ims-grow" placeholder="Search invoice no., customer, GSTIN, mobile…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search invoices" />
                <Select size="sm" value={customerId} onChange={(e) => setCustomerId(e.target.value)} aria-label="Customer" style={{ maxWidth: 220 }}>
                  <option value="">All customers</option>
                  {(customers.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                <Select size="sm" value={docKind} onChange={(e) => setDocKind(e.target.value as "" | InvoiceDocKind | "notes")} aria-label="Document kind" style={{ maxWidth: 170 }}>
                  <option value="">All documents</option>
                  <option value="tax_invoice">Tax invoices</option>
                  <option value="proforma">Proforma</option>
                  <option value="retainer">Retainer / advance</option>
                  <option value="credit_note">Credit notes</option>
                  <option value="notes">Credit & debit notes</option>
                </Select>
                <Select size="sm" value={source} onChange={(e) => setSource(e.target.value as "" | "pos" | "quotation" | "bom" | "tally")} aria-label="Source" style={{ maxWidth: 170 }}>
                  <option value="">All sources</option>
                  <option value="pos">POS counter</option>
                  <option value="tally">From Tally</option>
                  <option value="quotation">From quotations</option>
                  <option value="bom">From BOM</option>
                </Select>
                {can("integrations") || can("sales") ? (
                  <Button size="sm" variant="ghost" icon="file" onClick={() => navigate("integrations", "import")}>
                    Import Tally
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  icon="download"
                  disabled={!data.invoices.length}
                  onClick={() =>
                    downloadCsv(`invoices-${period}`, data.invoices, [
                      { header: "Invoice no", value: (i) => (i.isDraftNo ? "DRAFT" : i.invoiceNo) },
                      { header: "Date", value: (i) => i.invoiceDate },
                      { header: "Customer", value: (i) => i.customerName },
                      { header: "GSTIN", value: (i) => i.customerGstin },
                      { header: "Place of supply", value: (i) => i.placeOfSupply },
                      { header: "Taxable", value: (i) => i.taxable },
                      { header: "CGST", value: (i) => i.cgst },
                      { header: "SGST", value: (i) => i.sgst },
                      { header: "IGST", value: (i) => i.igst },
                      { header: "Total", value: (i) => i.grandTotal },
                      { header: "Paid", value: (i) => i.amountPaid },
                      { header: "Balance", value: (i) => i.balance },
                      { header: "Due date", value: (i) => i.dueDate },
                      { header: "Status", value: (i) => INVOICE_BADGE[i.displayStatus].text },
                    ])
                  }
                >
                  Export
                </Button>
                <Button
                  size="sm"
                  icon="printer"
                  disabled={!liveSelected.size}
                  onClick={() => setPrintIds([...liveSelected].slice(0, printPackMax))}
                >
                  Print pack{liveSelected.size ? ` · ${Math.min(liveSelected.size, printPackMax)}` : ""}
                </Button>
                <Button
                  size="sm"
                  disabled={!liveSelected.size || irpBusy}
                  onClick={() => {
                    const selectedInvs = data.invoices.filter((i) => liveSelected.has(i.id));
                    const ids = filterPushableEInvoiceIds(selectedInvs).slice(0, printPackMax);
                    const skipped = liveSelected.size - ids.length;
                    if (!ids.length) {
                      setIrpResult({
                        ok: [],
                        failed: [{ id: "", error: skipped ? `${skipped} selected invoice(s) are not pushable (need issued B2B without IRN)` : "Nothing to push" }],
                        capped: false,
                        max: printPackMax,
                      });
                      return;
                    }
                    setIrpBusy(true);
                    void finance
                      .pushEInvoiceBatch(ids)
                      .then((r) => {
                        setIrpResult({
                          ...r,
                          failed:
                            skipped > 0
                              ? [...r.failed, { id: "", error: `Skipped ${skipped} not eligible for IRP` }]
                              : r.failed,
                        });
                        state.reload();
                      })
                      .catch((e) => {
                        setIrpResult({
                          ok: [],
                          failed: [{ id: ids[0] ?? "", error: e instanceof Error ? e.message : "Batch push failed" }],
                          capped: false,
                          max: printPackMax,
                        });
                      })
                      .finally(() => setIrpBusy(false));
                  }}
                >
                  {irpBusy ? "Pushing IRP…" : `Push IRP${liveSelected.size ? ` · ${Math.min(liveSelected.size, printPackMax)}` : ""}`}
                </Button>
                <Button
                  size="sm"
                  disabled={!liveSelected.size || emailBusy || irpBusy}
                  onClick={() => {
                    const selectedInvs = data.invoices.filter((i) => liveSelected.has(i.id) && i.status === "issued");
                    const ids = selectedInvs.map((i) => i.id).slice(0, printPackMax);
                    const skippedNotIssued = liveSelected.size - selectedInvs.length;
                    if (!ids.length) {
                      setEmailResult({
                        ok: [],
                        skipped: skippedNotIssued
                          ? [{ id: "", reason: `${skippedNotIssued} selected invoice(s) are not issued` }]
                          : [],
                        failed: [{ id: "", error: "Nothing to email — select issued invoices" }],
                        capped: false,
                        max: printPackMax,
                      });
                      return;
                    }
                    setEmailPendingIds(ids);
                    setEmailSendAfter("");
                    setEmailScheduleOpen(true);
                  }}
                >
                  {emailBusy ? "Emailing…" : `Email${liveSelected.size ? ` · ${Math.min(liveSelected.size, printPackMax)}` : ""}`}
                </Button>
              </div>
              <div className="ims-toolbar">
                <PeriodSelect value={period} onChange={setPeriod} />
              </div>
              <div style={{ marginBottom: 12 }}>
                <Segmented
                  size="sm"
                  scroll
                  role="tabs"
                  aria-label="Invoice status"
                  value={status}
                  onChange={setStatus}
                  options={STATUS_TABS.map((t) => ({ value: t.value, label: `${t.label} · ${data.counts[t.value] ?? 0}` }))}
                />
              </div>
              <DataTable
                caption="Invoices"
                columns={columns}
                rows={data.invoices}
                rowKey={(i) => i.id}
                onRowClick={(i) => onOpen(i.id)}
                chevron
                selection={{ selected: liveSelected, onChange: setSelected }}
                empty={
                  <EmptyState
                    glyph="🧾"
                    title={q || customerId || source || status !== "all" || period !== "all" ? "No invoices match these filters" : "No invoices yet"}
                    actions={
                      <Button variant="primary" icon="plus" onClick={onNew}>
                        New invoice
                      </Button>
                    }
                  >
                    Create a GST invoice, or ring up a counter sale from the POS tab.
                  </EmptyState>
                }
              />
            </Card>
            {printIds ? <BatchInvoicePrint ids={printIds} onClose={() => setPrintIds(null)} /> : null}
            {irpResult ? (
              <Dialog open onClose={() => setIrpResult(null)} title="Batch IRP push">
                <p className="ims-muted" style={{ marginTop: 0 }}>
                  {irpResult.ok.length} pushed · {irpResult.failed.length} failed
                  {irpResult.capped ? ` · capped at ${irpResult.max}` : ""}
                </p>
                {irpResult.failed.length ? (
                  <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 13 }}>
                    {irpResult.failed.slice(0, 20).map((f) => (
                      <li key={f.id}>
                        <code>{f.id.slice(0, 8)}</code> — {f.error}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ marginBottom: 0 }}>All selected invoices were pushed successfully.</p>
                )}
                <div className="ims-row" style={{ marginTop: 16 }}>
                  <Button variant="primary" onClick={() => setIrpResult(null)}>
                    Done
                  </Button>
                </div>
              </Dialog>
            ) : null}
            {emailScheduleOpen ? (
              <Dialog
                open
                onClose={() => setEmailScheduleOpen(false)}
                title="Batch invoice email"
                description={`Queue ${emailPendingIds.length} issued invoice(s) through Email Outbox. Optional schedule waits until the worker can deliver.`}
                actions={
                  <>
                    <Button variant="ghost" onClick={() => setEmailScheduleOpen(false)}>
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      disabled={emailBusy}
                      onClick={() => {
                        const ids = emailPendingIds;
                        const sendAfter = emailSendAfter.trim() ? new Date(emailSendAfter.trim()).toISOString() : undefined;
                        setEmailScheduleOpen(false);
                        setEmailBusy(true);
                        void finance
                          .sendInvoiceEmailBatch(ids, { sendAfter })
                          .then((r) => {
                            setEmailResult(r);
                            state.reload();
                          })
                          .catch((e) => {
                            setEmailResult({
                              ok: [],
                              skipped: [],
                              failed: [{ id: ids[0] ?? "", error: e instanceof Error ? e.message : "Batch email failed" }],
                              capped: false,
                              max: printPackMax,
                            });
                          })
                          .finally(() => setEmailBusy(false));
                      }}
                    >
                      {emailSendAfter.trim() ? "Schedule" : "Queue now"}
                    </Button>
                  </>
                }
              >
                <Field label="Schedule send" hint="Leave blank to queue immediately">
                  {({ id }) => (
                    <Input id={id} type="datetime-local" value={emailSendAfter} onChange={(e) => setEmailSendAfter(e.target.value)} />
                  )}
                </Field>
              </Dialog>
            ) : null}
            {emailResult ? (
              <Dialog open onClose={() => setEmailResult(null)} title="Batch invoice email">
                <p className="ims-muted" style={{ marginTop: 0 }}>
                  {emailResult.ok.length} queued · {emailResult.skipped.length} skipped · {emailResult.failed.length} failed
                  {emailResult.capped ? ` · capped at ${emailResult.max}` : ""}
                </p>
                {emailResult.hint ? <p className="ims-muted">{emailResult.hint}</p> : null}
                {emailResult.skipped.length || emailResult.failed.length ? (
                  <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 13 }}>
                    {emailResult.skipped.slice(0, 15).map((s, i) => (
                      <li key={`s-${s.id}-${i}`}>
                        {s.id ? <code>{s.id.slice(0, 8)}</code> : null}
                        {s.id ? " — " : null}
                        {s.reason}
                      </li>
                    ))}
                    {emailResult.failed.slice(0, 15).map((f, i) => (
                      <li key={`f-${f.id}-${i}`}>
                        {f.id ? <code>{f.id.slice(0, 8)}</code> : null}
                        {f.id ? " — " : null}
                        {f.error}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ marginBottom: 0 }}>Selected invoices were queued to Email Outbox.</p>
                )}
                <div className="ims-row" style={{ marginTop: 16 }}>
                  <Button variant="primary" onClick={() => setEmailResult(null)}>
                    Done
                  </Button>
                </div>
              </Dialog>
            ) : null}
          </Stack>
        );
      }}
    </Loaded>
  );
}

function BatchInvoicePrint({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const { session } = useIms();
  const print = usePrint();
  const [details, setDetails] = useState<InvoiceDetail[] | null>(null);
  const [failed, setFailed] = useState<Array<{ id: string; error: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const settled = await Promise.all(
          ids.map(async (id) => {
            try {
              return { ok: true as const, detail: await finance.invoice(id) };
            } catch (e) {
              return { ok: false as const, id, error: e instanceof Error ? e.message : "Load failed" };
            }
          }),
        );
        if (cancelled) return;
        setDetails(settled.filter((r): r is { ok: true; detail: InvoiceDetail } => r.ok).map((r) => r.detail));
        setFailed(settled.filter((r): r is { ok: false; id: string; error: string } => !r.ok).map((r) => ({ id: r.id, error: r.error })));
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load invoices");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ids]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Print pack · ${ids.length} invoice${ids.length === 1 ? "" : "s"}`}
      description="Each invoice prints on its own page. Use your browser’s Save as PDF for a multi-page pack."
      wide
    >
      <div className="ims-row no-print" style={{ marginBottom: 12 }}>
        <Button variant="primary" icon="printer" disabled={!details?.length} onClick={print}>
          Print{details?.length ? ` · ${details.length}` : ""}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {error ? <p className="ims-neg">{error}</p> : null}
      {failed.length ? (
        <p className="ims-muted no-print" style={{ marginTop: 0 }}>
          {failed.length} could not load{failed[0] ? ` · ${failed[0].error}` : ""}
        </p>
      ) : null}
      {!details && !error ? <p className="ims-muted">Loading invoices…</p> : null}
      <div className="bos-inv-print-pack" style={{ display: "grid", gap: 24 }}>
        {(details ?? []).map((d) => (
          <InvoicePaper key={d.invoice.id} detail={d} session={session} />
        ))}
      </div>
    </Dialog>
  );
}

export default SalesModule;
