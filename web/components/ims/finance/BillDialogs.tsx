"use client";

import { useMemo, useState } from "react";
import { Alert, Button, Dialog, Field, FormGrid, Input, Segmented, Select, Switch, Textarea } from "@/components/bos";
import type { PartyOption } from "@/lib/ims/api";
import { BILL_BADGE, commonCurrenciesFor, finance, fxPreview, gstStateName, intraStateFor, methodLabel, normalizeCurrencyCode, parseCurrencyCode, RUN_BADGE, type BillInput, type ImsBill, type ImsPayment, type PaymentInput, type PaymentRun, type PayMethod } from "@/lib/ims/finance";
import { addDaysISO, computeTotals, dateLabel, downloadCsv, inrExact, moneyFmt, num, round2 } from "@/lib/ims/format";
import { purchase } from "@/lib/ims/purchase";
import { Loaded, StatusBadge, useIms, useImsAction, useImsData, usePrint } from "../core";
import { lineKey, LineEditor, toLineInputs, type EditableLine } from "../shared/LineEditor";
import { fillRelated, ForceRelatedToggle, PartySelect } from "../shared/pickers";
import { ConfirmDialog, KeyValues, MethodSelect, PaymentDialog, Stats } from "./shared";

/* ---------- Supplier on-account advance ---------- */

export function SupplierAdvanceDialog({ onClose }: { onClose: () => void }) {
  const { session } = useIms();
  const { run, busy } = useImsAction();
  const [supplier, setSupplier] = useState<{ id: string | null; name: string }>({ id: null, name: "" });
  const [payOpen, setPayOpen] = useState(false);
  const ready = Boolean(supplier.name.trim());

  return (
    <>
      <Dialog
        open={!payOpen}
        onClose={onClose}
        title="Pay supplier on account"
        description="Record an advance paid to a supplier. Apply it later against their open bills."
        icon={{ tone: "blue", name: "wallet" }}
        actions={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!ready} onClick={() => setPayOpen(true)}>
              Continue
            </Button>
          </>
        }
      >
        <Field label="Supplier *">
          {({ id }) => (
            <PartySelect
              id={id}
              kind="supplier"
              value={supplier}
              onChange={(next) => setSupplier({ id: next.id, name: next.name.trim() })}
              placeholder="Search or type a supplier"
            />
          )}
        </Field>
      </Dialog>
      <PaymentDialog
        open={payOpen}
        onClose={() => {
          setPayOpen(false);
          onClose();
        }}
        title={`Advance to ${supplier.name.trim() || "supplier"}`}
        description="Cash leaves now; the amount stays unapplied until you attach it to a bill."
        balance={null}
        today={session.today}
        defaultMethod="bank"
        confirmLabel="Record advance"
        busy={busy === "advance"}
        onSubmit={async (input) => {
          const pay: PaymentInput = "payments" in input && Array.isArray(input.payments) ? input.payments[0]! : (input as PaymentInput);
          const out = await run(
            "advance",
            () =>
              finance.recordSupplierAdvance({
                ...pay,
                supplierId: supplier.id,
                supplierName: supplier.name.trim(),
              }),
            { success: `Advance of ${inrExact(pay.amount)} recorded for ${supplier.name.trim()}` },
          );
          if (out) onClose();
          return out;
        }}
      />
    </>
  );
}

/* ---------- Apply unapplied advance to a bill ---------- */

export function ApplyBillAdvanceDialog({
  bill,
  onClose,
}: {
  bill: ImsBill;
  onClose: () => void;
}) {
  const { run, busy } = useImsAction();
  const state = useImsData(
    () => finance.supplierAdvances({ supplierId: bill.supplierId ?? undefined }),
    [bill.supplierId],
  );
  const [paymentId, setPaymentId] = useState("");
  const [amount, setAmount] = useState("");
  const advances = (state.data?.advances ?? []).filter((a) => a.unapplied > 0.005);
  const selected = advances.find((a) => a.id === paymentId) ?? null;
  const max = selected ? round2(Math.min(selected.unapplied, bill.balance)) : 0;
  const value = amount.trim() ? round2(num(amount)) : max;
  const invalid = !selected || !(value > 0) || value > max + 0.005;

  const save = async () => {
    if (invalid || !selected) return;
    const out = await run(
      "apply-advance",
      () => finance.applyBillAdvance(bill.id, { paymentId: selected.id, amount: value }),
      { success: `Applied ${inrExact(value)} advance to ${bill.billNo}` },
    );
    if (out) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Apply advance · ${bill.billNo}`}
      description={`Balance due ${inrExact(bill.balance)}. Pick an unapplied supplier advance.`}
      icon={{ tone: "blue", name: "wallet" }}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="check" disabled={invalid || busy === "apply-advance" || state.loading} onClick={save}>
            {busy === "apply-advance" ? "Applying…" : `Apply ${value > 0 ? inrExact(value) : ""}`}
          </Button>
        </>
      }
    >
      <Loaded state={state}>
        {() =>
          advances.length ? (
            <FormGrid columns="1fr 1fr">
              <Field label="Advance *" full>
                {({ id }) => (
                  <Select
                    id={id}
                    value={paymentId}
                    onChange={(e) => {
                      setPaymentId(e.target.value);
                      setAmount("");
                    }}
                  >
                    <option value="">Select…</option>
                    {advances.map((a: ImsPayment & { unapplied: number }) => (
                      <option key={a.id} value={a.id}>
                        {dateLabel(a.paidOn)} · {inrExact(a.unapplied)} left · {methodLabel(a.method)}
                        {a.reference ? ` · ${a.reference}` : ""}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Amount to apply" hint={selected ? `Up to ${inrExact(max)}` : undefined}>
                {({ id }) => (
                  <Input
                    id={id}
                    type="number"
                    min={0}
                    step="0.01"
                    max={max || undefined}
                    placeholder={selected ? String(max) : ""}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={!selected}
                  />
                )}
              </Field>
            </FormGrid>
          ) : (
            <Alert tone="amber" title="No unapplied advances">
              Record a supplier advance from Accounts Payable first
              {bill.supplierName ? ` for ${bill.supplierName}` : ""}, then apply it here.
            </Alert>
          )
        }
      </Loaded>
    </Dialog>
  );
}

/* ---------- Add / edit bill ---------- */

export function BillEditorDialog({ bill, canApprove, onClose, onSaved }: { bill: ImsBill | null; canApprove: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const { session } = useIms();
  const settings = session.settings;
  const { run, busy } = useImsAction();
  const today = session.today;
  const [supplier, setSupplier] = useState<{ id: string | null; name: string }>({ id: bill?.supplierId ?? null, name: bill?.supplierName ?? "" });
  const [party, setParty] = useState<PartyOption | null>(null);
  const [supplierBillNo, setSupplierBillNo] = useState(bill?.supplierBillNo ?? "");
  const [poId, setPoId] = useState(bill?.poId ?? "");
  const [billDate, setBillDate] = useState(bill?.billDate ?? today);
  const [dueDate, setDueDate] = useState(bill?.dueDate ?? addDaysISO(today, settings.paymentTermsDays));
  const [mode, setMode] = useState<"lines" | "amount">(bill && !bill.lines?.length ? "amount" : "lines");
  const [lines, setLines] = useState<EditableLine[]>(() => (bill?.lines ?? []).map((l) => ({ key: lineKey(), itemId: l.itemId ?? null, name: l.name, sku: l.sku ?? null, hsn: l.hsn ?? null, unit: l.unit ?? null, qty: l.qty, rate: l.rate, discountPct: l.discountPct, gstRate: l.gstRate })));
  const [amount, setAmount] = useState(bill && !bill.lines?.length ? String(bill.subtotal) : "");
  const [taxAmount, setTaxAmount] = useState(bill && !bill.lines?.length ? String(bill.taxTotal) : "");
  const [category, setCategory] = useState(bill?.category ?? "");
  const [notes, setNotes] = useState(bill?.notes ?? "");
  const [approveNow, setApproveNow] = useState(canApprove);
  const baseCurrency = normalizeCurrencyCode(settings.baseCurrency);
  const currencyChoices = useMemo(() => [...new Set<string>([baseCurrency, ...commonCurrenciesFor(settings)])], [baseCurrency, settings]);
  const startCurrency = normalizeCurrencyCode(bill?.currencyCode, baseCurrency);
  const [currencyChoice, setCurrencyChoice] = useState<string>(currencyChoices.includes(startCurrency) ? startCurrency : "__other");
  const [currencyCustom, setCurrencyCustom] = useState(currencyChoices.includes(startCurrency) ? "" : startCurrency);
  const [fxRate, setFxRate] = useState(bill && startCurrency !== baseCurrency && bill.fxRate > 0 ? String(bill.fxRate) : "");
  const [touched, setTouched] = useState(false);
  const [forceRelatedFill, setForceRelatedFill] = useState(false);
  const currencyCode = currencyChoice === "__other" ? (parseCurrencyCode(currencyCustom) ?? "") : currencyChoice;
  const foreign = currencyCode !== "" && currencyCode !== baseCurrency;
  const fxRateNum = Number(fxRate);

  const intraState = intraStateFor(settings, party?.state || gstStateName(party?.gstin) || null);
  const totals = useMemo(() => computeTotals(toLineInputs(lines), intraState), [lines, intraState]);
  const grand = mode === "lines" ? totals.grandTotal : round2(num(amount) + num(taxAmount));
  const errors = {
    supplier: !supplier.name.trim() ? "Pick a supplier or type a name" : null,
    total: !(grand > 0) ? (mode === "lines" ? "Add at least one line" : "Enter the bill amount") : null,
    due: dueDate && dueDate < billDate ? "The due date can't be before the bill date" : null,
    currency: currencyChoice === "__other" && !currencyCode ? "Enter a 3-letter currency code (e.g. SGD)" : null,
    fx: foreign && !(fxRateNum > 0) ? "Enter the locked FX rate (base currency per 1 unit)" : null,
  };
  const invalid = Object.values(errors).some(Boolean);
  const fx = fxPreview({ currencyCode: currencyCode || baseCurrency, fxRate: fxRateNum, baseCurrency, grandTotal: grand });
  const money = (n: number) => moneyFmt(n, currencyCode || baseCurrency);
  const poList = useImsData(async () => {
    if (!supplier.id) return { orders: [] as Array<{ id: string; poNo: string; status: string; grandTotal: number }> };
    const raw = await purchase.orders({ supplierId: supplier.id });
    const linkable = new Set(["approved", "sent", "partially_received", "received"]);
    return { orders: (raw.orders ?? []).filter((o) => linkable.has(o.status)) };
  }, [supplier.id]);

  const save = async () => {
    setTouched(true);
    if (invalid) return;
    const input: BillInput = {
      supplierId: supplier.id,
      supplierName: supplier.name.trim(),
      supplierBillNo: supplierBillNo.trim() || null,
      poId: poId || null,
      billDate,
      dueDate: dueDate || null,
      ...(mode === "lines" ? { lines: toLineInputs(lines) } : { lines: [], amount: round2(num(amount)), taxAmount: round2(num(taxAmount)) }),
      category: category || null,
      notes: notes.trim() || null,
      currencyCode: currencyCode || baseCurrency,
      fxRate: foreign ? fxRateNum : 1,
    };
    const out = await run("bill", () => (bill ? finance.updateBill(bill.id, input) : finance.createBill({ ...input, approveNow: canApprove && approveNow })), {
      success: bill ? "Bill updated" : canApprove && approveNow ? "Bill added and approved" : "Bill added — sent for approval",
    });
    if (out) onSaved(out.bill.id);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={bill ? `Edit bill ${bill.billNo}` : "Add supplier bill"}
      description="Record a purchase or expense bill you need to pay. Bills from received purchase orders are created automatically."
      wide
      actions={
        <>
          <span className="ims-muted" style={{ marginRight: "auto", fontSize: 13 }}>
            Total <b className="ims-num">{money(grand)}</b>
            {foreign && fxRateNum > 0 ? ` · ≈ ${moneyFmt(fx.fxBaseTotal, baseCurrency)}` : ""}
          </span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="check" onClick={save} disabled={busy === "bill"}>
            {busy === "bill" ? "Saving…" : bill ? "Save changes" : "Add bill"}
          </Button>
        </>
      }
    >
      <div className="fin-xl">
        <div className="ims-force-related-row">
          <ForceRelatedToggle checked={forceRelatedFill} onChange={setForceRelatedFill} />
        </div>
        <FormGrid columns="1fr 1fr">
          <Field label="Supplier *" error={touched ? errors.supplier : undefined}>
            {({ id }) => (
              <PartySelect
                id={id}
                kind="supplier"
                value={supplier}
                onChange={(v, meta) => {
                  setSupplier({ id: v.id, name: v.name });
                  setParty(v.party);
                  setPoId("");
                  if (v.party?.paymentTermsDays == null) return;
                  // Due starts on settings default for new bills — treat that as "empty" for empty-only fill.
                  // Force (list pick only) overwrites a custom due; never clear when supplier has no terms.
                  const force = Boolean(meta?.picked && forceRelatedFill);
                  const next = addDaysISO(billDate, v.party.paymentTermsDays);
                  const atSettingsDefault = dueDate === addDaysISO(billDate, settings.paymentTermsDays);
                  if (force || !dueDate.trim() || (!bill && atSettingsDefault)) {
                    fillRelated(dueDate, next, setDueDate, true);
                  }
                }}
              />
            )}
          </Field>
          <Field label="Supplier's bill / invoice no.">{({ id }) => <Input id={id} value={supplierBillNo} onChange={(e) => setSupplierBillNo(e.target.value)} maxLength={64} placeholder="As printed on their invoice" />}</Field>
          <Field label="Purchase order" hint={supplier.id ? "Optional — links this bill for match against receipts" : "Pick a supplier to list their open POs"}>
            {({ id }) => (
              <Select
                id={id}
                value={poId}
                onChange={(e) => setPoId(e.target.value)}
                disabled={!supplier.id}
              >
                <option value="">No PO link</option>
                {(poList.data?.orders ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.poNo} · {o.status.replace(/_/g, " ")} · {inrExact(o.grandTotal)}
                  </option>
                ))}
                {bill?.poId && !(poList.data?.orders ?? []).some((o) => o.id === bill.poId) ? (
                  <option value={bill.poId}>{bill.poNo || bill.poId}</option>
                ) : null}
              </Select>
            )}
          </Field>
          <Field label="Bill date">{({ id }) => <Input id={id} type="date" max={today} value={billDate} onChange={(e) => setBillDate(e.target.value)} />}</Field>
          <Field label="Due date" error={touched ? errors.due : undefined}>
            {({ id, describedBy, invalid: bad }) => <Input id={id} aria-describedby={describedBy} aria-invalid={bad} type="date" min={billDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />}
          </Field>
          <Field label="Currency" error={touched ? (errors.currency ?? undefined) : undefined} hint={`Base currency is ${baseCurrency}`}>
            {({ id, describedBy }) => (
              <Select id={id} aria-describedby={describedBy} value={currencyChoice} onChange={(e) => setCurrencyChoice(e.target.value)}>
                {currencyChoices.map((c) => (
                  <option key={c} value={c}>
                    {c}
                    {c === baseCurrency ? " (base)" : ""}
                  </option>
                ))}
                <option value="__other">Other…</option>
              </Select>
            )}
          </Field>
          {currencyChoice === "__other" ? (
            <Field label="Currency code">
              {({ id }) => <Input id={id} className="ims-mono" maxLength={3} placeholder="SGD" value={currencyCustom} onChange={(e) => setCurrencyCustom(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} />}
            </Field>
          ) : null}
          {foreign ? (
            <Field
              label={`FX rate (${baseCurrency} per 1 ${currencyCode})`}
              error={touched ? (errors.fx ?? undefined) : undefined}
              hint={fxRateNum > 0 ? `Locked on save · ${money(grand)} ≈ ${moneyFmt(fx.fxBaseTotal, baseCurrency)}` : "Rate is locked on this bill when you save"}
            >
              {({ id, describedBy, invalid: bad }) => <Input id={id} aria-describedby={describedBy} aria-invalid={bad} type="number" min={0} step="0.0001" inputMode="decimal" value={fxRate} onChange={(e) => setFxRate(e.target.value)} placeholder="e.g. 83.25" />}
            </Field>
          ) : null}
        </FormGrid>

        <div className="fin-section" style={{ marginTop: 14 }}>
          <div className="ims-between" style={{ marginBottom: 10 }}>
            <h3 className="fin-section-title" style={{ margin: 0 }}>
              Bill contents
            </h3>
            <Segmented
              size="sm"
              aria-label="Bill entry mode"
              value={mode}
              onChange={setMode}
              options={[
                { value: "lines", label: "Itemised (GST lines)" },
                { value: "amount", label: "Amount only" },
              ]}
            />
          </div>
          {mode === "lines" ? (
            <LineEditor
              lines={lines}
              onChange={setLines}
              intraState={intraState}
              price="purchase"
              currencyCode={currencyCode || baseCurrency}
              baseEquivalent={foreign && fxRateNum > 0 ? { code: baseCurrency, amount: fx.fxBaseTotal } : null}
            />
          ) : (
            <FormGrid columns="1fr 1fr 1fr">
              <Field label={`Taxable amount (${foreign ? currencyCode : "₹"}) *`} error={touched && errors.total ? errors.total : undefined}>
                {({ id, describedBy, invalid: bad }) => <Input id={id} aria-describedby={describedBy} aria-invalid={bad} type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />}
              </Field>
              <Field label={`GST amount (${foreign ? currencyCode : "₹"})`}>{({ id }) => <Input id={id} type="number" min={0} step="0.01" value={taxAmount} onChange={(e) => setTaxAmount(e.target.value)} />}</Field>
              <Field label="Category">
                {({ id }) => (
                  <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="">Purchase</option>
                    {settings.taxonomy.expenseCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </FormGrid>
          )}
          {touched && mode === "lines" && errors.total ? (
            <p className="ims-neg" role="alert" style={{ fontSize: 12.5 }}>
              {errors.total}
            </p>
          ) : null}
        </div>

        <FormGrid columns="1fr">
          <Field label="Notes">{({ id }) => <Textarea id={id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />}</Field>
        </FormGrid>
        {!bill ? (
          canApprove ? (
            <label className="ims-row" style={{ marginTop: 10, fontSize: 13 }}>
              <Switch checked={approveNow} onChange={setApproveNow} aria-label="Approve for payment now" />
              Approve for payment now
            </label>
          ) : (
            <p className="fin-note" style={{ marginTop: 10 }}>
              The bill goes to an approver before it can be paid.
            </p>
          )
        ) : null}
      </div>
    </Dialog>
  );
}

/* ---------- Schedule ---------- */

export function ScheduleDialog({ bill, today, onClose }: { bill: ImsBill; today: string; onClose: () => void }) {
  const { run, busy } = useImsAction();
  const [date, setDate] = useState(bill.scheduledOn ?? (bill.dueDate && bill.dueDate >= today ? bill.dueDate : today));
  const [method, setMethod] = useState<PayMethod>((bill.payMethod as PayMethod) || "bank");
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Schedule payment · ${bill.billNo}`}
      description={`${bill.supplierName} · ${inrExact(bill.balance)} due ${dateLabel(bill.dueDate)}`}
      icon={{ tone: "blue", name: "calendar" }}
      wide
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!date || busy === "schedule"}
            onClick={async () => {
              const out = await run("schedule", () => finance.scheduleBill(bill.id, date, method), { success: `Scheduled for ${dateLabel(date)}` });
              if (out) onClose();
            }}
          >
            Schedule
          </Button>
        </>
      }
    >
      <FormGrid columns="1fr 1fr">
        <Field label="Pay on">{({ id }) => <Input id={id} type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label="Method">{({ id }) => <MethodSelect id={id} value={method} onChange={setMethod} />}</Field>
      </FormGrid>
    </Dialog>
  );
}

/* ---------- Payment runs ---------- */

export function CreateRunDialog({ bills, today, onClose, onCreated }: { bills: ImsBill[]; today: string; onClose: () => void; onCreated: (run: PaymentRun) => void }) {
  const { run, busy } = useImsAction();
  const [runDate, setRunDate] = useState(today);
  const [method, setMethod] = useState<PayMethod>("bank");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [markPaid, setMarkPaid] = useState(false);
  const total = round2(bills.reduce((s, b) => s + b.balance, 0));
  const suppliers = new Set(bills.map((b) => b.supplierId ?? b.supplierName)).size;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Create payment run"
      description={`${bills.length} bill${bills.length === 1 ? "" : "s"} · ${suppliers} supplier${suppliers === 1 ? "" : "s"} · ${inrExact(total)}`}
      icon={{ tone: "blue", name: "wallet" }}
      wide
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={markPaid ? "success" : "primary"}
            disabled={!bills.length || busy === "run" || (markPaid && runDate > today)}
            onClick={async () => {
              const out = await run("run", () => finance.createPaymentRun({ billIds: bills.map((b) => b.id), runDate, method, reference: reference.trim() || null, notes: notes.trim() || null, markPaid }), {
                success: markPaid ? "Payment run paid" : "Payment run scheduled",
              });
              if (out?.run) onCreated(out.run);
            }}
          >
            {busy === "run" ? "Working…" : markPaid ? `Pay ${inrExact(total)} now` : "Schedule run"}
          </Button>
        </>
      }
    >
      <div className="fin-lg">
        <div className="fin-table-wrap" style={{ maxHeight: 220, overflowY: "auto", marginBottom: 12 }}>
          <table className="fin-table">
            <tbody>
              {bills.map((b) => (
                <tr key={b.id}>
                  <td>
                    <span className="ims-cell-stack">
                      <span className="ims-strong">{b.supplierName}</span>
                      <small>
                        {b.billNo}
                        {b.supplierBillNo ? ` · ${b.supplierBillNo}` : ""} · due {dateLabel(b.dueDate)}
                      </small>
                    </span>
                  </td>
                  <td className="is-num">{inrExact(b.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="is-num">{inrExact(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <FormGrid columns="1fr 1fr">
          <Field label="Run date">{({ id }) => <Input id={id} type="date" value={runDate} onChange={(e) => setRunDate(e.target.value)} />}</Field>
          <Field label="Method">{({ id }) => <MethodSelect id={id} value={method} onChange={setMethod} />}</Field>
          <Field label="Reference / batch id">{({ id }) => <Input id={id} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />}</Field>
          <Field label="Notes">{({ id }) => <Input id={id} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}</Field>
        </FormGrid>
        <label className="ims-row" style={{ marginTop: 12, fontSize: 13 }}>
          <Switch checked={markPaid} onChange={setMarkPaid} aria-label="Mark all as paid now" />
          Mark all as paid now (otherwise the bills are scheduled for the run date)
        </label>
        {markPaid && runDate > today ? (
          <div style={{ marginTop: 10 }}>
            <Alert tone="amber" title="Future date">
              Payments can only be marked paid for today or earlier.
            </Alert>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export function exportRunCsv(run: PaymentRun, bills: ImsBill[]) {
  downloadCsv(`payment-run-${run.runNo}`, bills, [
    { header: "Beneficiary", value: (b) => b.supplierName },
    { header: "Amount", value: (b) => (run.status === "paid" ? b.amountPaid : b.balance) },
    { header: "Payment date", value: () => run.runDate },
    { header: "Mode", value: () => methodLabel(run.method) },
    { header: "Narration", value: (b) => `${run.runNo} ${b.supplierBillNo || b.billNo}`.slice(0, 30) },
    { header: "Bill no", value: (b) => b.billNo },
    { header: "Supplier bill no", value: (b) => b.supplierBillNo },
    { header: "Supplier GSTIN", value: (b) => b.supplierGstin },
    { header: "Supplier mobile", value: (b) => b.supplierMobile },
    { header: "Supplier email", value: (b) => b.supplierEmail },
    { header: "Due date", value: (b) => b.dueDate },
    { header: "Reference", value: () => run.reference },
  ]);
}

export function RunDetailDialog({ runId, today, canPay, onClose, onOpenBill }: { runId: string; today: string; canPay: boolean; onClose: () => void; onOpenBill: (id: string) => void }) {
  const { session } = useIms();
  const { run, busy } = useImsAction();
  const print = usePrint();
  const state = useImsData(() => finance.paymentRun(runId), [runId]);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  const r = state.data?.run ?? null;
  return (
    <>
      <Dialog
        open={!paying && !cancelling && !printing}
        onClose={onClose}
        title={r ? `Payment run ${r.runNo}` : "Payment run"}
        wide
        actions={
          r ? (
            <>
              <Button variant="ghost" icon="download" onClick={() => state.data && exportRunCsv(state.data.run, state.data.bills)}>
                Bank CSV
              </Button>
              <Button variant="ghost" icon="printer" onClick={() => setPrinting(true)} disabled={!state.data?.bills.length}>
                Remittance
              </Button>
              {canPay && r.status === "scheduled" ? (
                <>
                  <Button variant="ghost" onClick={() => setCancelling(true)}>
                    Cancel run
                  </Button>
                  <Button variant="success" icon="check" onClick={() => setPaying(true)}>
                    Mark paid
                  </Button>
                </>
              ) : null}
            </>
          ) : undefined
        }
      >
        <div className="fin-lg">
          <Loaded state={state} rows={1}>
            {(d) => (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="ims-row">
                  <StatusBadge view={RUN_BADGE[d.run.status]} />
                  <span className="ims-muted" style={{ fontSize: 13 }}>
                    {dateLabel(d.run.runDate)} · {methodLabel(d.run.method)}
                    {d.run.reference ? ` · ${d.run.reference}` : ""}
                  </span>
                </div>
                <Stats
                  items={[
                    { label: "Bills", value: d.run.billCount },
                    { label: "Total", value: inrExact(d.run.total) },
                    { label: "Paid out", value: inrExact(round2(d.payments.reduce((s, p) => s + p.amount, 0))), tone: d.payments.length ? "emerald" : null },
                  ]}
                />
                <div className="fin-table-wrap">
                  <table className="fin-table">
                    <thead>
                      <tr>
                        <th>Bill</th>
                        <th>Status</th>
                        <th className="is-num">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.bills.map((b) => (
                        <tr key={b.id} className="is-click" onClick={() => onOpenBill(b.id)}>
                          <td>
                            <span className="ims-cell-stack">
                              <span className="ims-strong">{b.supplierName}</span>
                              <small>
                                {b.billNo}
                                {b.supplierBillNo ? ` · ${b.supplierBillNo}` : ""}
                              </small>
                            </span>
                          </td>
                          <td>
                            <StatusBadge view={BILL_BADGE[b.displayStatus]} />
                          </td>
                          <td className="is-num">{inrExact(b.grandTotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <KeyValues
                  rows={[
                    ["Created by", d.run.createdByName],
                    ["Paid at", d.run.paidAt],
                    ["Notes", d.run.notes],
                  ]}
                />
              </div>
            )}
          </Loaded>
        </div>
      </Dialog>
      {paying && r ? (
        <Dialog
          open
          onClose={() => setPaying(false)}
          title={`Mark ${r.runNo} paid`}
          description={`Records a payment for every bill still open in this run (${inrExact(r.total)} scheduled).`}
          icon={{ tone: "emerald", name: "check" }}
          wide
          actions={
            <>
              <Button variant="ghost" onClick={() => setPaying(false)}>
                Back
              </Button>
              <Button
                variant="success"
                disabled={busy === "payrun" || paidOn > today}
                onClick={async () => {
                  const out = await run("payrun", () => finance.payPaymentRun(r.id, { paidOn, reference: reference.trim() || null }), { success: "Payment run marked paid" });
                  if (out) setPaying(false);
                }}
              >
                {busy === "payrun" ? "Saving…" : "Mark paid"}
              </Button>
            </>
          }
        >
          <FormGrid columns="1fr 1fr">
            <Field label="Paid on">{({ id }) => <Input id={id} type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}</Field>
            <Field label="Bank reference / UTR">{({ id }) => <Input id={id} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />}</Field>
          </FormGrid>
        </Dialog>
      ) : null}
      <ConfirmDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={r ? `Cancel ${r.runNo}?` : "Cancel run?"}
        description="The bills go back to approved and can be paid or scheduled again."
        confirmLabel="Cancel run"
        destructive
        busy={busy === "cancelrun"}
        onConfirm={async () => {
          if (!r) return;
          const out = await run("cancelrun", () => finance.cancelPaymentRun(r.id), { success: "Payment run cancelled" });
          if (out) {
            setCancelling(false);
            onClose();
          }
        }}
      />
      {printing && state.data ? (
        <Dialog
          open
          onClose={() => setPrinting(false)}
          title={`Remittance · ${state.data.run.runNo}`}
          description="Payment advice for this run — print or save as PDF."
          wide
          actions={
            <>
              <Button variant="ghost" onClick={() => setPrinting(false)}>
                Close
              </Button>
              <Button variant="primary" icon="printer" onClick={print}>
                Print
              </Button>
            </>
          }
        >
          <div className="fin-remittance" style={{ padding: 8 }}>
            <div style={{ marginBottom: 16 }}>
              <div className="ims-strong" style={{ fontSize: 18 }}>
                {session.settings.businessName || "Payment advice"}
              </div>
              <div className="ims-muted" style={{ fontSize: 13 }}>
                Remittance / payment advice · {state.data.run.runNo} · {dateLabel(state.data.run.runDate)} · {methodLabel(state.data.run.method)}
                {state.data.run.reference ? ` · Ref ${state.data.run.reference}` : ""}
              </div>
            </div>
            <table className="fin-table" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Bill</th>
                  <th>Supplier bill</th>
                  <th className="is-num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {state.data.bills.map((b) => (
                  <tr key={b.id}>
                    <td>{b.supplierName}</td>
                    <td>{b.billNo}</td>
                    <td>{b.supplierBillNo || "—"}</td>
                    <td className="is-num">
                      {inrExact(
                        state.data!.run.status === "paid"
                          ? b.amountPaid || b.grandTotal - (b.creditApplied ?? 0) - (b.advanceApplied ?? 0)
                          : b.balance,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="ims-strong">
                    Total
                  </td>
                  <td className="is-num ims-strong">{inrExact(state.data.run.total)}</td>
                </tr>
              </tfoot>
            </table>
            {state.data.run.notes ? (
              <p className="ims-muted" style={{ marginTop: 12, fontSize: 13 }}>
                Notes: {state.data.run.notes}
              </p>
            ) : null}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
