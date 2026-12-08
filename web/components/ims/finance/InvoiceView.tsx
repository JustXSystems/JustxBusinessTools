"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Alert, Badge, Button, Card, Dialog, Field, FormGrid, Input, Textarea, WidgetCard } from "@/components/bos";
import { bom, type BomDc } from "@/lib/ims/bom";
import {
  DOC_KIND_LABEL,
  finance,
  INVOICE_BADGE,
  invoiceShareText,
  methodLabel,
  whatsappShareLink,
  type InvoiceDetail,
} from "@/lib/ims/finance";
import { dateLabel, inrExact, moneyFmt, stampLabel } from "@/lib/ims/format";
import { buildMailtoHref } from "@/lib/mailto";
import { imsSystem, saveBlob } from "@/lib/ims/system";
import { Loaded, Stack, StatusBadge, useIms, useImsAction, useImsData, usePrint } from "../core";
import { DocRefLink } from "../bom/DocRefLink";
import { EntityAttachments } from "../shared/EntityAttachments";
import { CustomerPortalCard, PaymentPlanCard } from "./InvoiceExtras";
import { activityTone, BackLink, ConfirmDialog, InvoicePaper, KeyValues, PaymentDialog, ReasonDialog, Stats, Timeline, type TimelineItem } from "./shared";

type Dlg =
  | null
  | "pay"
  | "cancel"
  | "reject"
  | "delete"
  | "share"
  | "email"
  | "einvoice"
  | "eway"
  | { voidId: string; amount: number };

export function InvoiceView({ id, onBack, onEdit }: { id: string; onBack: () => void; onEdit: (id: string) => void }) {
  const state = useImsData(() => finance.invoice(id), [id]);
  return (
    <Stack gap={16}>
      <BackLink onClick={onBack}>All invoices</BackLink>
      <Loaded state={state} rows={3}>
        {(d) => <InvoiceBody detail={d} onEdit={onEdit} onGone={onBack} onReload={state.reload} />}
      </Loaded>
    </Stack>
  );
}

function InvoiceBody({
  detail,
  onEdit,
  onGone,
  onReload,
}: {
  detail: InvoiceDetail;
  onEdit: (id: string) => void;
  onGone: () => void;
  onReload: () => void;
}) {
  const { session, can, navigate } = useIms();
  const { run, busy } = useImsAction();
  const print = usePrint();
  const [dlg, setDlg] = useState<Dlg>(null);
  const inv = detail.invoice;
  const money = (n: number) => moneyFmt(n, inv.currencyCode);
  const canWrite = can("sales");
  const canCollect = can("sales") || can("receivables");
  const isDraft = inv.status === "draft";
  const isPending = inv.status === "pending_approval";
  const isIssued = inv.status === "issued";
  const canApprove = can("approvals");
  const shareSeller = { name: session.settings.businessName, gstin: session.settings.gstin, phone: session.settings.phone };
  const shareText = invoiceShareText(inv, shareSeller);
  const defaultEmailSubject = `${DOC_KIND_LABEL[inv.docKind] || "Invoice"} ${inv.isDraftNo ? "draft" : inv.invoiceNo} — ${shareSeller.name || "Invoice"}`;
  const [emailTo, setEmailTo] = useState(String(inv.customerEmail ?? "").trim());
  const [emailCc, setEmailCc] = useState("");
  const [emailSubject, setEmailSubject] = useState(defaultEmailSubject);
  const [emailBody, setEmailBody] = useState(shareText.replace(/\*/g, ""));
  const [emailSendAfter, setEmailSendAfter] = useState("");

  useEffect(() => {
    if (dlg !== "email") return;
    setEmailTo(String(inv.customerEmail ?? "").trim());
    setEmailCc("");
    setEmailSubject(defaultEmailSubject);
    setEmailBody(shareText.replace(/\*/g, ""));
    setEmailSendAfter("");
  }, [dlg, inv.customerEmail, inv.docKind, inv.isDraftNo, inv.invoiceNo, defaultEmailSubject, shareText]);

  const timeline: TimelineItem[] = [
    ...detail.payments.map((p) => ({
      key: `p-${p.id}`,
      at: p.createdAt ?? p.paidOn,
      text: `Received ${money(p.amount)} by ${methodLabel(p.method)}${p.reference ? ` · ${p.reference}` : ""}`,
      meta: `${dateLabel(p.paidOn)} · ${p.createdByName ?? "—"}`,
      tone: "good" as const,
    })),
    ...detail.activity.map((a) => ({
      key: `a-${a.id}`,
      at: a.createdAt ?? "",
      text: activityText(a.kind, a.channel, a.message, a.promiseDate, a.promiseAmount),
      meta: `${stampLabel(a.createdAt)} · ${a.createdByName ?? "System"}`,
      tone: activityTone(a.kind, a.status),
    })),
    ...(inv.issuedAt ? [{ key: "issued", at: inv.issuedAt, text: `Issued as ${inv.invoiceNo}`, meta: stampLabel(inv.issuedAt), tone: null }] : []),
    ...(inv.cancelledAt ? [{ key: "cancelled", at: inv.cancelledAt, text: `Cancelled${inv.cancelReason ? ` — ${inv.cancelReason}` : ""}`, meta: stampLabel(inv.cancelledAt), tone: "bad" as const }] : []),
    { key: "created", at: inv.createdAt ?? "", text: "Created", meta: `${stampLabel(inv.createdAt)} · ${inv.createdByName ?? "—"}`, tone: null },
  ]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  return (
    <>
      <div className="fin-doc-page">
        <div style={{ minWidth: 0 }}>
          <InvoicePaper detail={detail} session={session} />
        </div>

        <aside className="fin-doc-side" aria-label="Invoice actions">
          <Card interactive={false}>
            <div className="ims-between" style={{ marginBottom: 10 }}>
              <span className="ims-strong" style={{ fontSize: 16 }}>
                {inv.isDraftNo ? "Draft invoice" : inv.invoiceNo}
              </span>
              <StatusBadge view={INVOICE_BADGE[inv.displayStatus]} />
            </div>
            {inv.sourceTool && inv.sourceTool !== "pos" ? (
              <div style={{ marginBottom: 10, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <Badge
                  tag={inv.sourceTool === "tally" ? "blue" : "lavender"}
                  title={inv.sourceTool === "ims_bom" ? "Created from Bill of Materials" : inv.sourceTool === "tally" ? "Imported from Tally" : "Created from quotation"}
                >
                  {inv.sourceTool === "ims_bom" ? "From BOM" : inv.sourceTool === "tally" ? "From Tally" : "From Quotation"}
                </Badge>
                {inv.sourceTool === "ims_bom" && inv.sourceLabel ? (
                  <DocRefLink module="bom" intent={inv.sourceRef ? `open:${inv.sourceRef}` : undefined} enabled={can("bom") && Boolean(inv.sourceRef)}>
                    {inv.sourceLabel}
                  </DocRefLink>
                ) : null}
              </div>
            ) : null}
            <Stats
              items={[
                { label: "Total", value: money(inv.grandTotal) },
                { label: "Received", value: money(inv.amountPaid), tone: inv.amountPaid > 0 ? "emerald" : null },
                { label: "Balance", value: money(inv.balance), tone: inv.daysOverdue > 0 ? "coral" : inv.balance > 0 ? "amber" : null },
              ]}
            />
            <div style={{ marginTop: 12 }}>
              <KeyValues
                rows={[
                  ["Customer", inv.customerName],
                  ...(inv.docKind && inv.docKind !== "tax_invoice"
                    ? ([["Document", DOC_KIND_LABEL[inv.docKind] || inv.docKind]] as Array<[string, ReactNode]>)
                    : inv.reserveInvoice
                      ? ([["Document", "Reserve invoice"]] as Array<[string, ReactNode]>)
                      : []),
                  ...(inv.advanceApplied > 0.005 ? ([["Advance applied", inrExact(inv.advanceApplied)]] as Array<[string, ReactNode]>) : []),
                  ...(isPending && inv.approvalNote ? ([["Approval note", inv.approvalNote]] as Array<[string, ReactNode]>) : []),
                  ...(inv.againstInvoiceNo
                    ? ([
                        [
                          "Against",
                          inv.againstInvoiceId ? (
                            <DocRefLink key="against" module="sales" intent={`open:${inv.againstInvoiceId}`} enabled>
                              {inv.againstInvoiceNo}
                            </DocRefLink>
                          ) : (
                            inv.againstInvoiceNo
                          ),
                        ],
                      ] as Array<[string, ReactNode]>)
                    : []),
                  ...(inv.customerPoNo ? ([["Customer PO", inv.customerPoNo]] as Array<[string, ReactNode]>) : []),
                  ...(inv.shipToName || inv.shipToAddress ? ([["Ship to", [inv.shipToName, inv.shipToAddress].filter(Boolean).join(" · ")]] as Array<[string, ReactNode]>) : []),
                  ...(inv.creditApplied > 0.005 ? ([["Credits applied", inrExact(inv.creditApplied)]] as Array<[string, ReactNode]>) : []),
                  ...(inv.sourceTool === "ims_bom" && inv.sourceLabel
                    ? ([
                        [
                          "BOM",
                          <DocRefLink key="bom" module="bom" intent={inv.sourceRef ? `open:${inv.sourceRef}` : undefined} enabled={can("bom") && Boolean(inv.sourceRef)}>
                            {inv.sourceLabel}
                          </DocRefLink>,
                        ],
                      ] as Array<[string, ReactNode]>)
                    : []),
                  ["Due", inv.status === "issued" ? `${dateLabel(inv.dueDate)}${inv.daysOverdue > 0 ? ` · ${inv.daysOverdue} days overdue` : ""}` : dateLabel(inv.dueDate)],
                  ["Tax", inv.intraState ? `CGST ${inrExact(inv.cgst)} + SGST ${inrExact(inv.sgst)}` : `IGST ${inrExact(inv.igst)}`],
                  [
                    "e-Invoice",
                    inv.irn
                      ? `Pushed · IRN ${inv.irn.slice(0, 12)}…`
                      : inv.einvStatus === "failed"
                        ? "Push failed — retry"
                        : inv.einvStatus || (inv.status === "issued" && (inv.docKind || "tax_invoice") === "tax_invoice" ? "Yet to push" : "Not applicable"),
                  ],
                  [
                    "Stock",
                    inv.dcLinks?.length ? (
                      <span>
                        {inv.stockPosted ? `Via ${inv.dcLinks.length} DC${inv.dcLinks.length === 1 ? "" : "s"} · ` : "DC linked · "}
                        {inv.dcLinks.map((d, i) => (
                          <span key={d.id}>
                            <DocRefLink module="bomDc" intent={`open:${d.id}`} enabled={can("bom")}>
                              {d.docNo}
                            </DocRefLink>
                            {i < inv.dcLinks!.length - 1 ? ", " : ""}
                          </span>
                        ))}
                      </span>
                    ) : inv.reserveInvoice && isIssued && !inv.stockPosted ? (
                      "Reserved · deliver later"
                    ) : inv.reserveInvoice && inv.stockPosted ? (
                      "Delivered (was reserved)"
                    ) : inv.stockPosted ? (
                      "Moved out"
                    ) : isDraft ? (
                      inv.reserveInvoice ? "Reserves on issue · delivers later" : "Moves when issued"
                    ) : detail.activity.some((a) => /stock remains on delivery challan/i.test(String(a.message ?? ""))) ? (
                      "Remained on delivery challans"
                    ) : detail.activity.some((a) => /no stock was delivered/i.test(String(a.message ?? ""))) ? (
                      "Never delivered"
                    ) : (
                      "Returned"
                    ),
                  ],
                  ...(inv.promiseDate ? ([["Promise", `${inrExact(inv.promiseAmount ?? inv.balance)} by ${dateLabel(inv.promiseDate)}`]] as Array<[string, ReactNode]>) : []),
                  ...(inv.disputed ? ([["Dispute", inv.disputeReason ?? "Disputed"]] as Array<[string, ReactNode]>) : []),
                ]}
              />
            </div>

            <div className="ims-row" style={{ marginTop: 14 }}>
              {isIssued && inv.balance > 0 && canCollect ? (
                <Button variant="success" icon="wallet" onClick={() => setDlg("pay")}>
                  Record payment
                </Button>
              ) : null}
              {isIssued && canWrite && inv.reserveInvoice && !inv.stockPosted && !inv.dcLinks?.length ? (
                <Button
                  variant="primary"
                  icon="box"
                  disabled={busy === "deliver"}
                  onClick={() =>
                    run("deliver", () => finance.deliverStock(inv.id), { success: "Stock delivered" }).then(() => onReload())
                  }
                >
                  {busy === "deliver" ? "Delivering…" : "Deliver stock"}
                </Button>
              ) : null}
              {isDraft && canWrite ? (
                <>
                  <Button
                    variant="primary"
                    icon="check"
                    disabled={busy === "issue"}
                    onClick={() =>
                      run("issue", () => finance.issueInvoice(inv.id), {
                        success: inv.dcLinks?.length
                          ? "Invoice issued — stock stays on linked DCs"
                          : inv.reserveInvoice
                            ? "Reserve invoice issued — deliver stock when goods ship"
                            : "Invoice issued — stock updated",
                      }).then((out) => {
                        if (out?.invoice.status === "pending_approval") onReload();
                      })
                    }
                  >
                    {busy === "issue" ? "Issuing…" : "Issue"}
                  </Button>
                  <Button icon="edit" onClick={() => onEdit(inv.id)}>
                    Edit
                  </Button>
                </>
              ) : null}
              {isPending && canApprove ? (
                <>
                  <Button
                    variant="success"
                    icon="check"
                    disabled={busy === "approve"}
                    onClick={() => run("approve", () => finance.approveInvoice(inv.id), { success: "Approved and issued" }).then(() => onReload())}
                  >
                    {busy === "approve" ? "Approving…" : "Approve & issue"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDlg("reject")}>
                    Reject…
                  </Button>
                </>
              ) : null}
              {isPending && canWrite ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === "withdraw"}
                  onClick={() => run("withdraw", () => finance.withdrawInvoiceApproval(inv.id), { success: "Withdrawn to draft" }).then(() => onReload())}
                >
                  {busy === "withdraw" ? "Withdrawing…" : "Withdraw"}
                </Button>
              ) : null}
              <Button icon="printer" onClick={print}>
                Print
              </Button>
              <Button icon="sparkle" onClick={() => setDlg("share")}>
                WhatsApp
              </Button>
              {(canWrite || canCollect) ? (
                <Button onClick={() => setDlg("email")}>
                  Email
                </Button>
              ) : null}
              {isIssued && inv.sourceTool !== "tally" && (canWrite || can("integrations") || can("audit")) ? (
                <Button
                  icon="download"
                  disabled={busy === "tally-xml"}
                  onClick={() =>
                    void run(
                      "tally-xml",
                      async () => {
                        const file = await imsSystem.exportInvoiceTally(inv.id);
                        saveBlob(file);
                        return file;
                      },
                      { success: "Tally XML downloaded", description: "Import it in Tally: Gateway of Tally → Import → Transactions.", refresh: false },
                    )
                  }
                >
                  {busy === "tally-xml" ? "Preparing…" : "Tally XML"}
                </Button>
              ) : null}
            </div>
            <div className="ims-row" style={{ marginTop: 8 }}>
              {canWrite && isIssued && (inv.docKind || "tax_invoice") === "tax_invoice" ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === "cn"}
                    onClick={async () => {
                      const out = await run("cn", () => finance.createCreditNote(inv.id), { success: "Credit note draft created" });
                      if (out) onEdit(out.invoice.id);
                    }}
                  >
                    {busy === "cn" ? "Creating…" : "Credit note"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === "dn"}
                    onClick={async () => {
                      const out = await run("dn", () => finance.createDebitNote(inv.id), { success: "Debit note draft created" });
                      if (out) onEdit(out.invoice.id);
                    }}
                  >
                    {busy === "dn" ? "Creating…" : "Debit note"}
                  </Button>
                </>
              ) : null}
              {canWrite && (inv.docKind || "tax_invoice") === "proforma" && inv.status !== "cancelled" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === "pf"}
                  onClick={async () => {
                    const out = await run("pf", () => finance.convertProforma(inv.id), { success: "Tax invoice draft created from proforma" });
                    if (out) onEdit(out.invoice.id);
                  }}
                >
                  {busy === "pf" ? "Converting…" : "Convert to tax invoice"}
                </Button>
              ) : null}
              {canWrite ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === "dup"}
                  onClick={async () => {
                    const out = await run("dup", () => finance.duplicateInvoice(inv.id), { success: "Copied into a new draft" });
                    if (out) onEdit(out.invoice.id);
                  }}
                >
                  Duplicate
                </Button>
              ) : null}
              {inv.sourceTool === "tally" ? (
                <Button size="sm" variant="ghost" onClick={() => navigate("integrations", "import")}>
                  Tally import
                </Button>
              ) : null}
              {isIssued && can("receivables") ? (
                <Button size="sm" variant="ghost" onClick={() => navigate("receivables", `open:${inv.id}`)}>
                  Collections view
                </Button>
              ) : null}
              {isIssued && canWrite ? (
                <Button size="sm" variant="ghost" onClick={() => setDlg("cancel")} disabled={inv.amountPaid > 0.005} title={inv.amountPaid > 0.005 ? "Void the payments first" : undefined}>
                  Cancel invoice
                </Button>
              ) : null}
              {isDraft && canWrite ? (
                <Button size="sm" variant="ghost" onClick={() => setDlg("delete")}>
                  Delete draft
                </Button>
              ) : null}
            </div>
          </Card>

          {inv.status === "cancelled" ? (
            <Alert tone="blue" title="Cancelled">
              {inv.cancelReason ?? "This invoice was cancelled"}.{" "}
              {detail.activity.some((a) => /stock remains on delivery challan/i.test(String(a.message ?? "")))
                ? "Stock remains on the linked delivery challans."
                : "Stock was returned."}{" "}
              Duplicate it to issue a corrected invoice.
            </Alert>
          ) : null}

          {isIssued && (inv.docKind || "tax_invoice") !== "proforma" ? (
            <WidgetCard
              title="e-Invoice / IRP"
              note={inv.irn ? "Pushed" : inv.einvStatus === "failed" ? "Push failed" : inv.einvStatus === "yet_to_push" ? "Yet to push" : inv.einvStatus === "marked_cancelled" ? "Marked cancelled" : inv.customerGstin ? "Ready" : "B2C"}
            >
              <p className="fin-note" style={{ marginBottom: 8 }}>
                {inv.irn
                  ? "IRN is on this document."
                  : inv.customerGstin
                    ? "B2B document is IRP-eligible. Push it through your GSP (Integrations → GSP / e-Invoice), or associate an IRN generated on the portal."
                    : "No buyer GSTIN — e-Invoice is not required for this B2C sale."}
              </p>
              {!inv.irn && inv.einvStatus === "failed" ? (
                <Alert tone="coral" title="IRP push failed">
                  {detail.activity.find((a) => a.kind === "e_invoice" && a.status === "failed")?.message ?? "The GSP did not accept this invoice."}
                </Alert>
              ) : null}
              {inv.irn ? (
                <KeyValues
                  rows={[
                    ["IRN", <span key="irn" className="ims-mono" style={{ fontSize: 11 }}>{inv.irn}</span>],
                    ...(inv.ackNo ? ([["Ack no.", inv.ackNo]] as Array<[string, ReactNode]>) : []),
                    ...(inv.ewayBillNo
                      ? ([
                          [
                            "E-Way bill",
                            <span key="ewb" className="ims-mono">
                              {inv.ewayBillNo}
                              {inv.ewayValidUpto ? ` · until ${dateLabel(inv.ewayValidUpto)}` : ""}
                            </span>,
                          ],
                        ] as Array<[string, ReactNode]>)
                      : []),
                  ]}
                />
              ) : null}
              <div className="ims-row" style={{ marginTop: 8 }}>
                {!inv.irn && inv.customerGstin && (inv.einvStatus === "yet_to_push" || inv.einvStatus === "failed") && (canWrite || can("integrations") || can("audit")) ? (
                  <Button size="sm" variant="primary" disabled={busy === "einv-push"} onClick={() => void run("einv-push", () => finance.pushEInvoice(inv.id), { success: "IRN generated" })}>
                    {busy === "einv-push" ? "Pushing…" : inv.einvStatus === "failed" ? "Retry push to IRP" : "Push to IRP"}
                  </Button>
                ) : null}
                {canWrite || can("integrations") || can("audit") ? (
                  <Button size="sm" variant="ghost" onClick={() => setDlg("einvoice")}>
                    {inv.irn ? "Update IRN" : "Associate IRN"}
                  </Button>
                ) : null}
                {inv.irn && !inv.ewayBillNo && inv.einvStatus !== "marked_cancelled" && (canWrite || can("integrations") || can("audit")) ? (
                  <Button size="sm" variant="secondary" onClick={() => setDlg("eway")}>
                    Generate e-Way bill
                  </Button>
                ) : null}
                {inv.ewayBillNo && (canWrite || can("integrations")) ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === "eway-cancel"}
                    onClick={() =>
                      void run("eway-cancel", () => finance.cancelEwayBill(inv.id, "Cancelled in IMS"), {
                        success: "e-Way bill cleared — cancel on the portal if still active",
                      })
                    }
                  >
                    Clear e-Way bill
                  </Button>
                ) : null}
                {inv.irn && inv.einvStatus !== "marked_cancelled" && (canWrite || can("integrations")) ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === "einv-cancel"}
                    onClick={() =>
                      void run("einv-cancel", () => finance.markEInvoiceCancelled(inv.id, "Cancelled in IMS"), {
                        success: "Marked cancelled in IMS — also cancel on the GST portal if needed",
                      })
                    }
                  >
                    Mark IRN cancelled
                  </Button>
                ) : null}
              </div>
            </WidgetCard>
          ) : null}

          {isDraft && inv.sourceTool === "ims_bom" && inv.sourceRef && canWrite ? (
            <InvoiceBomDcLinks
              invoiceId={inv.id}
              bomDocId={inv.sourceRef}
              linkedIds={inv.dcIds ?? inv.dcLinks?.map((d) => d.id) ?? []}
              onChanged={onReload}
            />
          ) : null}

          {isIssued && (inv.dcLinks?.length ?? 0) > 0 ? (
            <WidgetCard title="Delivery challans" note={`${inv.dcLinks!.length} linked`}>
              <p className="fin-note" style={{ marginBottom: 8 }}>
                Stock was issued via these DCs. Return or reverse on a DC is blocked until this invoice is cancelled.
              </p>
              <div style={{ display: "grid", gap: 6 }}>
                {inv.dcLinks!.map((dc) => (
                  <div key={dc.id} className="ims-row" style={{ justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontSize: 13 }}>
                      <DocRefLink module="bomDc" intent={`open:${dc.id}`} enabled={can("bom")}>
                        {dc.docNo}
                      </DocRefLink>
                      {dc.status ? ` · ${dc.status}` : ""}
                      {dc.stockPosted ? " · stock out" : ""}
                    </span>
                  </div>
                ))}
              </div>
            </WidgetCard>
          ) : null}

          <PaymentPlanCard inv={inv} today={session.today} canWrite={canWrite || canCollect} />
          <CustomerPortalCard inv={inv} canWrite={canWrite} />
          <InvoiceGlPreviewCard invoiceId={inv.id} issued={isIssued} />

          {detail.payments.length ? (
            <WidgetCard title="Payments" note={`${detail.payments.length}`}>
              <div className="fin-table-wrap">
                <table className="fin-table">
                  <tbody>
                    {detail.payments.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <span className="ims-cell-stack">
                            <span>{dateLabel(p.paidOn)}</span>
                            <small>
                              {methodLabel(p.method)}
                              {p.reference ? ` · ${p.reference}` : ""}
                            </small>
                          </span>
                        </td>
                        <td className="is-num">{money(p.amount)}</td>
                        <td style={{ width: 1 }}>
                          {canCollect ? (
                            <Button size="sm" variant="ghost" onClick={() => setDlg({ voidId: p.id, amount: p.amount })}>
                              Void
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </WidgetCard>
          ) : null}

          <EntityAttachments
            entityType="invoice"
            entityId={inv.id}
            entityLabel={inv.isDraftNo ? "Draft" : inv.invoiceNo}
            category="invoice"
            canWrite={canWrite || canCollect}
            emptyHint="PO copies, delivery proofs, or customer POs — up to 2 MB."
          />

          <WidgetCard title="Activity">
            <Timeline items={timeline} />
          </WidgetCard>
        </aside>
      </div>

      <PaymentDialog
        open={dlg === "pay"}
        onClose={() => setDlg(null)}
        title={`Record payment · ${inv.invoiceNo}`}
        description={`From ${inv.customerName}`}
        balance={inv.balance}
        today={session.today}
        busy={busy === "pay"}
        onSubmit={(input) => {
          const total =
            "payments" in input ? input.payments.reduce((s, p) => s + p.amount, 0) : input.amount;
          const n = "payments" in input ? input.payments.length : 1;
          return run("pay", () => finance.recordInvoicePayment(inv.id, input), {
            success: n > 1 ? `Recorded ${n} payments · ${money(total)}` : `Payment of ${money(total)} recorded`,
          });
        }}
      />
      <EInvoiceAssociateDialog
        open={dlg === "einvoice"}
        onClose={() => setDlg(null)}
        invoiceNo={inv.invoiceNo}
        initial={{ irn: inv.irn, ackNo: inv.ackNo, ewayBillNo: inv.ewayBillNo }}
        busy={busy === "einv"}
        onSubmit={async (input) => {
          const out = await run("einv", () => finance.associateEInvoice(inv.id, input), { success: "IRN associated" });
          if (out) setDlg(null);
        }}
      />
      <EwayGenerateDialog
        open={dlg === "eway"}
        onClose={() => setDlg(null)}
        invoiceNo={inv.invoiceNo}
        busy={busy === "eway"}
        onSubmit={async (input) => {
          const out = await run("eway", () => finance.generateEwayBill(inv.id, input), {
            success: "e-Way bill generated",
          });
          if (out) setDlg(null);
        }}
      />
      <ReasonDialog
        open={dlg === "cancel"}
        onClose={() => setDlg(null)}
        title={`Cancel ${inv.invoiceNo}?`}
        description={
          inv.dcLinks?.length
            ? "Stock stays on the linked delivery challans. The invoice stops counting towards sales and dues. This can’t be undone."
            : "Stock on this invoice goes back into inventory and the invoice stops counting towards sales and dues. This can’t be undone."
        }
        confirmLabel="Cancel invoice"
        destructive
        busy={busy === "cancel"}
        suggestions={["Wrong customer", "Wrong items or rates", "Duplicate invoice", "Order cancelled by customer"]}
        onConfirm={async (reason) => {
          const out = await run("cancel", () => finance.cancelInvoice(inv.id, reason), {
            success: inv.dcLinks?.length ? "Invoice cancelled — stock remains on delivery challans" : "Invoice cancelled — stock returned",
          });
          if (out) setDlg(null);
        }}
      />
      <ReasonDialog
        open={dlg === "reject"}
        onClose={() => setDlg(null)}
        title="Reject this invoice?"
        description="It returns to draft so the raiser can fix it and re-submit."
        confirmLabel="Reject"
        destructive
        busy={busy === "reject"}
        suggestions={["Price too high", "Wrong customer", "Wrong items or rates", "Needs manager review"]}
        onConfirm={async (reason) => {
          const out = await run("reject", () => finance.rejectInvoice(inv.id, reason), { success: "Rejected — back to draft" });
          if (out) setDlg(null);
        }}
      />
      <ConfirmDialog
        open={dlg === "delete"}
        onClose={() => setDlg(null)}
        title="Delete this draft?"
        description="The draft is removed. No stock or invoice number was used."
        confirmLabel="Delete draft"
        destructive
        busy={busy === "delete"}
        onConfirm={async () => {
          const out = await run("delete", () => finance.deleteInvoice(inv.id).then(() => true), { success: "Draft deleted" });
          if (out) onGone();
        }}
      />
      <ConfirmDialog
        open={typeof dlg === "object" && dlg !== null}
        onClose={() => setDlg(null)}
        title="Void this payment?"
        description={typeof dlg === "object" && dlg ? `${inrExact(dlg.amount)} will be removed and the invoice balance goes back up.` : undefined}
        confirmLabel="Void payment"
        destructive
        busy={busy === "void"}
        onConfirm={async () => {
          if (typeof dlg !== "object" || !dlg) return;
          const out = await run("void", () => finance.voidPayment(dlg.voidId).then(() => true), { success: "Payment voided" });
          if (out) setDlg(null);
        }}
      />
      <Dialog
        open={dlg === "share"}
        onClose={() => setDlg(null)}
        title="Share on WhatsApp"
        description={inv.customerMobile ? `Opens WhatsApp with a message to ${inv.customerMobile}.` : "No mobile on file — WhatsApp will ask who to send it to."}
        wide
        actions={
          <>
            <Button variant="ghost" onClick={() => void navigator.clipboard?.writeText(shareText)}>
              Copy text
            </Button>
            <Button variant="primary" onClick={() => window.open(whatsappShareLink(shareText, inv.customerMobile), "_blank", "noopener,noreferrer")}>
              Open WhatsApp
            </Button>
          </>
        }
      >
        <div className="fin-lg">
          <pre className="fin-share">{shareText}</pre>
          <p className="fin-note" style={{ marginTop: 8 }}>
            Tip: print or save the invoice as PDF and attach it in the chat for a formal copy.
          </p>
        </div>
      </Dialog>
      <Dialog
        open={dlg === "email"}
        onClose={() => setDlg(null)}
        title={`Email ${inv.isDraftNo ? "draft" : inv.invoiceNo}`}
        description="Sends through Email Outbox when delivery is configured. Otherwise queues a copy and opens your mail client."
        wide
        actions={
          <>
            <Button variant="ghost" onClick={() => setDlg(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={busy === "email" || !emailTo.trim() || !emailSubject.trim() || !emailBody.trim()}
              onClick={() =>
                void run(
                  "email",
                  async () => {
                    const sendAfter = emailSendAfter.trim()
                      ? new Date(emailSendAfter.trim()).toISOString()
                      : undefined;
                    const res = await finance.sendInvoiceEmail(inv.id, {
                      to: emailTo.trim(),
                      cc: emailCc.trim() || undefined,
                      subject: emailSubject.trim(),
                      message: emailBody.trim(),
                      fromName: shareSeller.name || undefined,
                      fromEmail: session.settings.email || undefined,
                      replyTo: session.settings.email || undefined,
                      sendAfter,
                      queueOnly: Boolean(sendAfter),
                    });
                    if (!res.delivered && !sendAfter) {
                      window.open(
                        buildMailtoHref({
                          to: emailTo.trim(),
                          cc: emailCc.trim(),
                          subject: emailSubject.trim(),
                          body: emailBody.trim(),
                        }),
                        "_blank",
                      );
                    }
                    setDlg(null);
                    onReload();
                    return res;
                  },
                  {
                    success: emailSendAfter.trim()
                      ? `Email scheduled for ${emailTo.trim()}`
                      : emailTo.trim()
                        ? `Email sent toward ${emailTo.trim()}`
                        : "Email prepared",
                    description: emailSendAfter.trim()
                      ? "Queued in Email Outbox until the scheduled time."
                      : "If delivery isn't configured, check Email Outbox or your mail client.",
                    refresh: false,
                  },
                )
              }
            >
              {busy === "email" ? "Sending…" : emailSendAfter.trim() ? "Schedule email" : "Send email"}
            </Button>
          </>
        }
      >
        <FormGrid>
          <Field label="To *">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="email"
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="customer@example.com"
                autoFocus
              />
            )}
          </Field>
          <Field label="Cc">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="email"
                value={emailCc}
                onChange={(e) => setEmailCc(e.target.value)}
                placeholder="optional"
              />
            )}
          </Field>
          <Field label="Schedule send" hint="Leave blank to send now">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="datetime-local"
                value={emailSendAfter}
                onChange={(e) => setEmailSendAfter(e.target.value)}
              />
            )}
          </Field>
          <Field label="Subject *" full>
            {({ id, describedBy }) => (
              <Input id={id} aria-describedby={describedBy} value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} />
            )}
          </Field>
          <Field label="Message *" full>
            {({ id, describedBy }) => (
              <Textarea id={id} aria-describedby={describedBy} rows={10} value={emailBody} onChange={(e) => setEmailBody(e.target.value)} />
            )}
          </Field>
        </FormGrid>
        <p className="fin-note" style={{ marginTop: 8 }}>
          Tip: print or save the invoice as PDF and attach it from Email Outbox when you need a formal copy.
        </p>
      </Dialog>
    </>
  );
}

function EwayGenerateDialog({
  open,
  onClose,
  invoiceNo,
  busy,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  invoiceNo: string;
  busy: boolean;
  onSubmit: (input: {
    vehicleNo?: string | null;
    transporter?: string | null;
    distanceKm?: number | null;
  }) => void | Promise<void>;
}) {
  const [vehicleNo, setVehicleNo] = useState("");
  const [transporter, setTransporter] = useState("");
  const [distanceKm, setDistanceKm] = useState("");
  useEffect(() => {
    if (!open) return;
    setVehicleNo("");
    setTransporter("");
    setDistanceKm("");
  }, [open]);
  const dist = distanceKm.trim() ? Number(distanceKm) : null;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`e-Way bill · ${invoiceNo}`}
      description="Uses the IRN already on this invoice. Leave vehicle/transporter blank to pull from a linked delivery challan when available."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              void onSubmit({
                vehicleNo: vehicleNo.trim() || null,
                transporter: transporter.trim() || null,
                distanceKm: dist != null && Number.isFinite(dist) ? Math.round(dist) : null,
              })
            }
          >
            {busy ? "Generating…" : "Generate e-Way bill"}
          </Button>
        </>
      }
    >
      <FormGrid columns="1fr">
        <FormGrid columns="1fr 1fr">
          <Field label="Vehicle no.">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="ims-mono"
                value={vehicleNo}
                maxLength={40}
                onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                placeholder="KA01AB1234"
              />
            )}
          </Field>
          <Field label="Distance (km)">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                inputMode="numeric"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value.replace(/[^\d]/g, ""))}
                placeholder="Optional"
              />
            )}
          </Field>
        </FormGrid>
        <Field label="Transporter name or GSTIN">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              value={transporter}
              maxLength={200}
              onChange={(e) => setTransporter(e.target.value)}
              placeholder="Optional if vehicle is set / DC has it"
            />
          )}
        </Field>
      </FormGrid>
    </Dialog>
  );
}

function EInvoiceAssociateDialog({
  open,
  onClose,
  invoiceNo,
  initial,
  busy,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  invoiceNo: string;
  initial: { irn: string | null; ackNo: string | null; ewayBillNo: string | null };
  busy: boolean;
  onSubmit: (input: { irn: string; ackNo?: string | null; ewayBillNo?: string | null }) => void | Promise<void>;
}) {
  const [irn, setIrn] = useState(initial.irn ?? "");
  const [ackNo, setAckNo] = useState(initial.ackNo ?? "");
  const [ewayBillNo, setEway] = useState(initial.ewayBillNo ?? "");
  useEffect(() => {
    if (!open) return;
    setIrn(initial.irn ?? "");
    setAckNo(initial.ackNo ?? "");
    setEway(initial.ewayBillNo ?? "");
  }, [open, initial.irn, initial.ackNo, initial.ewayBillNo]);
  const trimmed = irn.trim();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`e-Invoice · ${invoiceNo}`}
      description="Paste the IRN (and optional Ack / e-Way bill) from the IRP or your GSP. Use Retry push when GSP is configured; associate when the IRN was created outside IMS or a duplicate response returned an IRN."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy || trimmed.length < 8}
            onClick={() => void onSubmit({ irn: trimmed, ackNo: ackNo.trim() || null, ewayBillNo: ewayBillNo.trim() || null })}
          >
            {busy ? "Saving…" : "Associate IRN"}
          </Button>
        </>
      }
    >
      <FormGrid columns="1fr">
        <Field label="IRN *">
          {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} className="ims-mono" value={irn} maxLength={64} onChange={(e) => setIrn(e.target.value)} placeholder="64-char IRN" />}
        </Field>
        <FormGrid columns="1fr 1fr">
          <Field label="Ack no.">
            {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} className="ims-mono" value={ackNo} maxLength={64} onChange={(e) => setAckNo(e.target.value)} />}
          </Field>
          <Field label="E-Way bill no.">
            {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} className="ims-mono" value={ewayBillNo} maxLength={24} onChange={(e) => setEway(e.target.value)} />}
          </Field>
        </FormGrid>
      </FormGrid>
    </Dialog>
  );
}

/** Link approved BOM delivery challans so issue skips invoice stock OUT. */
function InvoiceBomDcLinks({
  invoiceId,
  bomDocId,
  linkedIds,
  onChanged,
}: {
  invoiceId: string;
  bomDocId: string;
  linkedIds: string[];
  onChanged: () => void;
}) {
  const { run, busy } = useImsAction();
  const dcsState = useImsData(() => bom.listDcs(bomDocId), [bomDocId]);
  const [selected, setSelected] = useState<string[]>(linkedIds);
  useEffect(() => {
    setSelected(linkedIds);
  }, [linkedIds.join("|")]);
  const allDcs = dcsState.data?.dcs ?? [];
  const approved = allDcs.filter((d: BomDc) => d.status === "approved" && d.stockPosted);
  const approvedIds = new Set(approved.map((d) => d.id));
  const orphanLinked = linkedIds.filter((id) => !approvedIds.has(id));
  const dirty = selected.slice().sort().join("|") !== linkedIds.slice().sort().join("|");
  const linkable = approved.filter((dc) => !dc.invoiceLinked || linkedIds.includes(dc.id) || dc.invoiceId === invoiceId);
  const blockedElsewhere = approved.filter((dc) => dc.invoiceLinked && !linkedIds.includes(dc.id) && dc.invoiceId !== invoiceId);

  return (
    <WidgetCard title="Delivery challans" note={selected.length ? `${selected.length} linked` : "required if DCs own stock"}>
      <p className="fin-note" style={{ marginBottom: 8 }}>
        Link every approved DC so issuing does not post stock again and returns stay blocked while this invoice is live.
      </p>
      {dcsState.loading && !dcsState.data ? (
        <span className="ims-muted" style={{ fontSize: 13 }}>
          Loading DCs…
        </span>
      ) : (
        <div style={{ display: "grid", gap: 6 }}>
          {linkable.map((dc) => (
            <label key={dc.id} style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={selected.includes(dc.id)}
                onChange={() =>
                  setSelected((prev) => (prev.includes(dc.id) ? prev.filter((x) => x !== dc.id) : [...prev, dc.id]))
                }
              />
              <span>
                <b>{dc.docNo}</b> · {dc.docDate}
                {(dc.lines ?? []).length ? ` · ${(dc.lines ?? []).reduce((s, l) => s + l.qty, 0)} units` : ""}
              </span>
            </label>
          ))}
          {blockedElsewhere.map((dc) => (
            <div key={dc.id} style={{ fontSize: 13, opacity: 0.75 }}>
              <b>{dc.docNo}</b> — already on {dc.invoiceNo || "another invoice"}; unlink there first
            </div>
          ))}
          {orphanLinked.map((id) => {
            const dc = allDcs.find((d) => d.id === id);
            return (
              <label key={id} style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={selected.includes(id)}
                  onChange={() =>
                    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
                  }
                />
                <span style={{ opacity: 0.85 }}>
                  <b>{dc?.docNo ?? id.slice(0, 8)}</b>
                  {dc ? ` · ${dc.status}` : " · missing"} — not linkable; untick and save to clear
                </span>
              </label>
            );
          })}
          {!approved.length && !orphanLinked.length ? (
            <span className="ims-muted" style={{ fontSize: 13 }}>
              No approved delivery challans on this BOM yet. Create and approve DCs from the BOM, then link them here.
            </span>
          ) : null}
          {linkable.length > 0 && selected.filter((id) => approvedIds.has(id)).length < linkable.length ? (
            <Alert tone="amber" title="Link all approved DCs">
              Issue is blocked until every approved delivery challan on this BOM is linked (or cancel those DCs first).
            </Alert>
          ) : null}
          {approved.length || orphanLinked.length || dirty ? (
            <Button
              size="sm"
              disabled={Boolean(busy) || !dirty}
              onClick={async () => {
                // Only persist approved+posted IDs (orphans must be cleared, not re-saved).
                const next = selected.filter((id) => approvedIds.has(id));
                const out = await run("dc-links", () => bom.setInvoiceDcLinks(invoiceId, next), {
                  success: next.length ? "Delivery challans linked" : "Delivery challan links cleared",
                });
                if (out) {
                  setSelected(next);
                  onChanged();
                }
              }}
            >
              {busy === "dc-links" ? "Saving…" : dirty ? "Save DC links" : "Links saved"}
            </Button>
          ) : null}
        </div>
      )}
    </WidgetCard>
  );
}

function InvoiceGlPreviewCard({ invoiceId, issued }: { invoiceId: string; issued: boolean }) {
  const money = (n: number) => inrExact(n);
  const state = useImsData(() => finance.invoiceGlPreview(invoiceId), [invoiceId]);
  const vouchers = state.data?.vouchers ?? [];
  return (
    <WidgetCard title="Journal preview" note={vouchers.length ? `${vouchers.length}` : undefined}>
      {!issued ? (
        <p className="fin-note" style={{ margin: 0 }}>
          Issue the invoice to preview Sales and Receipt journals (same engine as Audit → Books).
        </p>
      ) : (
        <Loaded state={state} rows={2}>
          {(data) =>
            data.vouchers.length ? (
              <div style={{ display: "grid", gap: 12 }}>
                {data.vouchers.map((v, i) => (
                  <div key={`${v.type}-${v.ref}-${i}`}>
                    <div className="ims-between" style={{ marginBottom: 4 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 650 }}>
                        {v.type}
                        {v.ref ? ` · ${v.ref}` : ""}
                      </span>
                      <span className="ims-muted" style={{ fontSize: 12 }}>
                        {dateLabel(v.date)}
                      </span>
                    </div>
                    <table className="fin-table" style={{ width: "100%", fontSize: 12 }}>
                      <thead>
                        <tr>
                          <th>Account</th>
                          <th style={{ textAlign: "right" }}>Dr</th>
                          <th style={{ textAlign: "right" }}>Cr</th>
                        </tr>
                      </thead>
                      <tbody>
                        {v.lines.map((l, j) => (
                          <tr key={`${l.account}-${j}`}>
                            <td>{l.name}</td>
                            <td style={{ textAlign: "right" }}>{l.dr ? money(l.dr) : "—"}</td>
                            <td style={{ textAlign: "right" }}>{l.cr ? money(l.cr) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            ) : (
              <p className="fin-note" style={{ margin: 0 }}>
                {data.hint || "No journal lines for this document."}
              </p>
            )
          }
        </Loaded>
      )}
    </WidgetCard>
  );
}

function activityText(kind: string, channel: string | null, message: string | null, promiseDate: string | null, promiseAmount: number | null): string {
  if (kind === "reminder") return `Reminder sent${channel ? ` by ${channel === "whatsapp" ? "WhatsApp" : channel.toUpperCase()}` : ""}`;
  if (kind === "promise") return promiseDate ? `Promised ${promiseAmount != null ? inrExact(promiseAmount) : "payment"} by ${dateLabel(promiseDate)}${message ? ` — ${message}` : ""}` : (message ?? "Promise updated");
  if (kind === "dispute") return message ?? "Dispute updated";
  if (kind === "call") return `Call${message ? ` — ${message}` : ""}`;
  if (kind === "escalation") return `Escalated${message ? ` — ${message}` : ""}`;
  return message ?? kind;
}
