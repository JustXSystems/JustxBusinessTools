"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Alert, Badge, Button, Dialog, Field, Input } from "@/components/bos";
import { withBasePath } from "@/lib/base-path";
import { ims, type ImsSettings } from "@/lib/ims/api";
import { bomQuotationStatusesSummary } from "@/lib/ims/bom-quotation-status";
import { docRequiredFieldsSummary } from "@/lib/ims/doc-required-fields";
import { STOCK_STATUS_LABEL } from "@/lib/ims/format";
import { purchase } from "@/lib/ims/purchase";
import { downloadWorkbook, settingsApi, type SheetSpec } from "@/lib/ims/settings";
import { useIms, useImsAction } from "../core";
import { SectionCard } from "./parts";

type HybridStatus = Awaited<ReturnType<typeof settingsApi.hybridSyncStatus>>;

async function itemsSheet(): Promise<SheetSpec> {
  const { items } = await ims.items({ includeInactive: true });
  return {
    name: "Items",
    rows: [
      ["Name", "SKU", "Barcode", "Category", "Brand", "Unit", "HSN", "GST %", "Supplier", "Purchase price", "Selling price", "MRP", "Stock", "Damaged", "Min stock", "Max stock", "Reorder qty", "Location", "Status", "Stock value", "Active"],
      ...items.map((i) => [
        i.name,
        i.sku,
        i.barcode,
        i.category,
        i.brand,
        i.unit,
        i.hsn,
        i.gstRate,
        i.supplierName,
        i.purchasePrice,
        i.sellingPrice,
        i.mrp,
        i.currentStock,
        i.damagedStock,
        i.minStock,
        i.maxStock,
        i.reorderQty,
        i.location,
        STOCK_STATUS_LABEL[i.status],
        i.stockValue,
        i.active ? "Yes" : "No",
      ]),
    ],
  };
}

async function partiesSheet(): Promise<SheetSpec> {
  const { parties } = await purchase.exportParties();
  return {
    name: "Parties",
    rows: [
      ["Name", "Type", "Contact person", "Mobile", "Email", "GSTIN", "PAN", "Address", "City", "State", "State code", "Payment terms (days)", "Credit limit", "Opening balance", "Account manager", "Tags", "Receivable", "Payable", "Net balance", "Active"],
      ...parties.map((p) => [
        p.name,
        p.kind,
        p.contactPerson,
        p.mobile,
        p.email,
        p.gstin,
        p.pan,
        p.address,
        p.city,
        p.state,
        p.stateCode,
        p.paymentTermsDays,
        p.creditLimit,
        p.openingBalance,
        p.accountManagerName,
        p.tags.join(", "),
        p.stats.receivable,
        p.stats.payable,
        p.stats.netBalance,
        p.active ? "Yes" : "No",
      ]),
    ],
  };
}

const settingsSheet = (s: ImsSettings): SheetSpec => ({
  name: "Settings",
  rows: [
    ["Setting", "Value"],
    ["Business name", s.businessName],
    ["Document series code", s.seriesCode],
    ["Business type", s.businessType],
    ["GSTIN", s.gstin],
    ["State", s.state ? `${s.state} (${s.stateCode ?? "—"})` : null],
    ["Enquiry prefix", s.enquirySettings?.enquiryPrefix || "ENQ"],
    ["Quotation prefix", s.quoteSettings?.quotePrefix || "Auto"],
    ["Quotation numbering mode", s.quoteSettings?.numberingMode || "v1_category"],
    ["Sales order prefix", s.soPrefix],
    ["SO DC prefix", s.soDcPrefix],
    ["Invoice prefix", s.invoicePrefix],
    ["Proforma prefix", s.proformaPrefix],
    ["Retainer prefix", s.retainerPrefix],
    ["Credit note prefix", s.cnPrefix],
    ["Debit note prefix", s.dnPrefix],
    ["PO prefix", s.poPrefix],
    ["Bill prefix", s.billPrefix],
    ["Payment run prefix", s.payrunPrefix || "RUN"],
    ["BOM prefix", s.bomPrefix],
    ["BOM DC prefix", s.bomDcPrefix],
    ["BOM DC return prefix", s.bomDcReturnPrefix],
    ["Return prefix", s.returnPrefix],
    ["Stock check prefix", s.checkPrefix],
    ["Ticket prefix", s.ticketPrefix],
    ["Print pack max", s.printPackMax],
    ["Attachment max (bytes)", s.attachmentMaxBytes],
    ["Aging breaks (days)", (s.agingBreaks ?? []).join(", ")],
    ["AR priority (crit/high/med)", s.arPriority ? `${s.arPriority.critical}/${s.arPriority.high}/${s.arPriority.medium}` : null],
    ["AP due soon (days)", s.apDueSoonDays],
    ["BOM document purpose", s.bomPaperTemplate],
    ["BOM industry pack", s.bomIndustryPack],
    ["BOM paper tone", s.bomPaperTone],
    ["BOM hide margin", s.bomHideMargin ? "Yes" : "No"],
    ["BOM confirm needs approval", s.bomConfirmNeedsApproval ? "Yes" : "No"],
    ["BOM quotation statuses", bomQuotationStatusesSummary(s.bomQuotationStatuses)],
    ["Required fields before finalising", docRequiredFieldsSummary(s.docRequiredFields, Boolean(s.bomRequireQuotationRef))],
    ["BOM schedule columns", s.bomScheduleColumns?.length ? s.bomScheduleColumns.join(", ") : "Pack defaults"],
    ["PO approval limit", s.poApprovalLimit],
    ["Invoice approval limit", s.invoiceApprovalLimit],
    ["Base currency", s.baseCurrency],
    ["Dunning levels", (s.dunningSequences ?? []).map((l) => `${l.key}: ${l.label} (${l.minDaysOverdue}d, ${l.tone})`).join("; ")],
    ["MSME / UDYAM", s.msmeRegistered ? s.msmeUdyam || "Registered" : "No"],
    ["Default payment terms (days)", s.paymentTermsDays],
    ["Default GST %", s.defaultGstRate],
    ["Payment term presets (days)", (s.paymentTermPresets ?? []).join(", ")],
    ["Default round to rupee", s.defaultRoundToRupee ? "Yes" : "No"],
    ["Default retention %", s.defaultRetentionPct],
    ["GST rate options", (s.gstRateOptions ?? []).join(", ")],
    ["Payment methods", (s.payMethods ?? []).join(", ")],
    ["Default payment method", s.defaultPayMethod],
    ["POS payment methods", (s.posPayMethods ?? []).join(", ")],
    ["POS round to rupee", s.posRoundToRupee ? "Yes" : "No"],
    ["Default installments", s.defaultInstallmentCount],
    ["Installment every (months)", s.installmentEveryMonths],
    ["Max installments", s.maxInstallments],
    ["Reorder fallback (× min)", s.reorderFallbackFactor],
    ["Bank match (window days / auto score / amount tolerance)", s.bankMatchDefaults ? `${s.bankMatchDefaults.windowDays} / ${s.bankMatchDefaults.autoScore} / ${s.bankMatchDefaults.amountTolerance}` : null],
    [
      "Audit rules (AR days / AP days / large adj / large write-off / GST tol / unreconciled days / B2C limit)",
      s.auditRules
        ? [s.auditRules.overdueArDays, s.auditRules.overdueApDays, s.auditRules.largeAdjustment, s.auditRules.largeWriteOff, s.auditRules.gstTolerance, s.auditRules.unreconciledDays, s.auditRules.b2cLargeLimit].join(" / ")
        : null,
    ],
    ["Audit severity (critical / high ₹)", s.auditSeverityAmount ? `${s.auditSeverityAmount.critical} / ${s.auditSeverityAmount.high}` : null],
    ["Dunning firm: pay within (days)", s.dunningFirmPayWithinDays],
    ["Common currencies", (s.commonCurrencies ?? []).join(", ")],
    ["Default unit", s.moduleConfigs?.inventory?.defaultUnit ?? "pcs"],
    ["Stock check auto-approve variance (₹)", s.moduleConfigs?.inventory?.stockCheckAutoApproveMax ?? 0],
    ["Require serials on Stock Out / Invoices", s.moduleConfigs?.inventory?.requireSerialsOnOut ? "Yes" : "No"],
    ["Supplier bill approval limit (₹)", s.moduleConfigs?.purchasing?.billApprovalLimit ?? 0],
    ["PO auto-create bill on GRN", s.moduleConfigs?.purchasing?.poAutoCreateBill === false ? "No" : "Yes"],
    ["Default customer credit limit (₹)", s.moduleConfigs?.purchasing?.defaultCreditLimit ?? 0],
    ["Credit limit policy", s.moduleConfigs?.sales?.creditLimitAction ?? "warn"],
    ["Max line discount % (non-approvers)", s.moduleConfigs?.sales?.maxDiscountPct ?? 100],
    ["POS default customer", s.moduleConfigs?.sales?.posDefaultCustomer ?? "Walk-in Customer"],
    ["Recurring auto-issue default", s.moduleConfigs?.sales?.recurringAutoIssue ? "Yes" : "No"],
    ["BOM default margin %", s.moduleConfigs?.bom?.defaultMarginPct ?? 0],
    ["BOM default validity (days)", s.moduleConfigs?.bom?.defaultValidityDays ?? 15],
    ["BOM default convert mode", s.moduleConfigs?.bom?.defaultConvertMode ?? "lump_sum"],
    ["Closing variance note / alert (₹)", `${s.moduleConfigs?.closing?.varianceNoteThreshold ?? 1} / ${s.moduleConfigs?.closing?.varianceAlertThreshold ?? 100}`],
    ["Field GPS (max acc m / min step m / max km/h)", `${s.moduleConfigs?.field?.maxAccuracyM ?? 250} / ${s.moduleConfigs?.field?.minStepM ?? 50} / ${s.moduleConfigs?.field?.maxSpeedKmh ?? 160}`],
    ["Field require GPS on check-in", s.moduleConfigs?.field?.requireGpsOnCheckin ? "Yes" : "No"],
    ["Help Desk SLA (hours)", s.moduleConfigs?.helpdesk?.slaHours ?? 24],
    ["CRM suite enabled", s.moduleConfigs?.crm?.enabled === false ? "No" : "Yes"],
    ["CRM high-value Mark Won (₹)", s.moduleConfigs?.crm?.highValueWonContactInr ?? 100000],
    ["CRM require buying committee", s.moduleConfigs?.crm?.requireBuyingCommitteeOnHighValue ? "Yes" : "No"],
    ["CRM hot deal amount / probability", `${s.moduleConfigs?.crm?.hotDealAmountInr ?? 100000} / ${s.moduleConfigs?.crm?.hotDealProbability ?? 60}%`],
    ["CRM at_risk after overdue (days)", s.moduleConfigs?.crm?.atRiskAfterOverdueDays ?? 30],
    ["CRM service SLA (hours)", s.moduleConfigs?.crm?.serviceSlaHours ?? 24],
    ["CRM digest push", s.moduleConfigs?.crm?.digestPushEnabled === false ? "No" : "Yes"],
    ["Categories", s.taxonomy.categories.map((c) => c.name).join(", ")],
  ],
});

export function DataTab() {
  const { session, can } = useIms();
  const { isPlatformAdmin } = useAuth();
  const { run, busy } = useImsAction();
  const stamp = session.today;
  const canItems = can("items") || can("reports") || can("settings");
  const canParties = can("suppliers") || can("sales") || can("po") || can("settings");
  const canHybrid = can("settings") || can("integrations") || can("audit") || can("reports");
  const [clearOpen, setClearOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [hybrid, setHybrid] = useState<HybridStatus | null>(null);
  const [hybridErr, setHybridErr] = useState<string | null>(null);

  useEffect(() => {
    if (!canHybrid) return;
    let cancelled = false;
    void settingsApi
      .hybridSyncStatus()
      .then((row) => {
        if (!cancelled) {
          setHybrid(row);
          setHybridErr(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setHybridErr(err instanceof Error ? err.message : "Could not load Hybrid status");
      });
    return () => {
      cancelled = true;
    };
  }, [canHybrid]);

  const exportBook = (key: string, filename: string, build: () => Promise<SheetSpec[]>) =>
    run(
      key,
      async () => {
        await downloadWorkbook(filename, await build());
        return true;
      },
      { success: "Download ready", description: `${filename}.xlsx`, refresh: false },
    );

  const businessName = session.settings.businessName.trim();
  const nameMatches = confirmName.trim().toLowerCase() === businessName.toLowerCase() && businessName.length > 0;

  const clearOperational = () =>
    run(
      "clear-ops",
      async () => {
        const out = await settingsApi.clearOperational(confirmName.trim());
        setClearOpen(false);
        setConfirmName("");
        return out;
      },
      {
        success: "IMS data cleared",
        description: "Stock items and all IMS module data are empty — Quotation untouched; settings, team and integrations kept.",
      },
    );

  const outbox = hybrid?.outbox;
  const problemCount = (outbox?.failed ?? 0) + (outbox?.dead ?? 0);

  return (
    <>
      {canHybrid ? (
        <SectionCard
          title="Hybrid sync status"
          desc="Local outbox for Cloud ↔ On-Prem draft sync. Stock quantities and issued/confirmed documents stay on this site."
        >
          {hybridErr ? <Alert tone="coral" title="Could not load status">{hybridErr}</Alert> : null}
          {!hybridErr && !hybrid ? <div className="ims-muted">Loading Hybrid status…</div> : null}
          {hybrid && !hybrid.available ? (
            <Alert tone="amber" title="Hybrid tables not installed">
              Apply shared-erp migration 076 on this database, then enable the link under Subscription → On-Premise licenses.
            </Alert>
          ) : null}
          {hybrid?.available && outbox ? (
            <div style={{ display: "grid", gap: 12 }}>
              <div className="ims-row" style={{ flexWrap: "wrap", gap: 8 }}>
                <Badge tone={outbox.pending ? "amber" : "neutral"}>Pending {outbox.pending}</Badge>
                <Badge tone="blue">Sent {outbox.sent}</Badge>
                <Badge tone={outbox.failed ? "coral" : "neutral"}>Failed {outbox.failed}</Badge>
                <Badge tone={outbox.dead ? "coral" : "neutral"}>Dead {outbox.dead}</Badge>
              </div>
              <p className="ims-muted" style={{ margin: 0 }}>
                {hybrid.note}{" "}
                <a href={withBasePath("/subscription#onprem-licenses")}>Open On-Premise licenses</a>
              </p>
              {problemCount > 0 ? (
                <div style={{ display: "grid", gap: 8 }}>
                  <strong>Recent failed / dead rows</strong>
                  {outbox.recentProblems.map((row) => (
                    <div key={row.id} className="ims-cell-stack" style={{ fontSize: 13 }}>
                      <span>
                        <Badge tone="coral">{row.status}</Badge> {row.entityType} · {row.op} · attempts {row.attemptCount}
                      </span>
                      <span className="ims-faint">{row.lastError || "No error detail stored"}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <Alert tone="emerald" title="Outbox healthy">
                  No failed or dead Hybrid changes for this business.
                </Alert>
              )}
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      <SectionCard title="Export data" desc="Excel workbooks for your accountant, a backup or bulk edits. Items and parties re-import from their own modules.">
        <div className="ims-export-grid">
          <div className="ims-export">
            <div className="ims-export-title">Items & stock</div>
            <div className="ims-export-desc">Every item with prices, GST, stock levels and value — archived items included.</div>
            <div>
              <Button size="sm" icon="download" disabled={!canItems || Boolean(busy)} onClick={() => exportBook("items", `items-${stamp}`, async () => [await itemsSheet()])}>
                {busy === "items" ? "Preparing…" : "Download items"}
              </Button>
            </div>
          </div>
          <div className="ims-export">
            <div className="ims-export-title">Suppliers & customers</div>
            <div className="ims-export-desc">Contacts, GSTIN, terms and current balances for every party.</div>
            <div>
              <Button size="sm" icon="download" disabled={!canParties || Boolean(busy)} onClick={() => exportBook("parties", `parties-${stamp}`, async () => [await partiesSheet()])}>
                {busy === "parties" ? "Preparing…" : "Download parties"}
              </Button>
            </div>
          </div>
          <div className="ims-export">
            <div className="ims-export-title">Full workbook</div>
            <div className="ims-export-desc">Items, parties and a summary of these settings in one file.</div>
            <div>
              <Button
                size="sm"
                variant="primary"
                icon="download"
                disabled={!canItems || !canParties || Boolean(busy)}
                onClick={() => exportBook("all", `ims-export-${stamp}`, async () => [await itemsSheet(), await partiesSheet(), settingsSheet(session.settings)])}
              >
                {busy === "all" ? "Preparing…" : "Download everything"}
              </Button>
            </div>
          </div>
        </div>
      </SectionCard>

      {isPlatformAdmin ? (
        <SectionCard
          title="Clear operational data"
          desc="JBT Super Admin only. Permanently delete every IMS-created row for this business — stock items, parties, BOM packages, documents, finance, field, audit and other submodules — so you can load a fresh dataset."
        >
          <Alert tone="coral" title="Irreversible for this profile">
            Deletes stock items and all IMS module / submodule data. Keeps IMS settings, team roles and integration connection config. Never touches Quotation V1 (or any other non-IMS tool) — live quotes stay intact. Active business: <strong>{businessName || "—"}</strong>.
          </Alert>
          <div style={{ marginTop: 14 }}>
            <Button
              size="sm"
              variant="destructive"
              icon="warning"
              disabled={!businessName || Boolean(busy)}
              onClick={() => {
                setConfirmName("");
                setClearOpen(true);
              }}
            >
              Clear all IMS data…
            </Button>
          </div>

          <Dialog
            open={clearOpen}
            onClose={() => {
              if (busy === "clear-ops") return;
              setClearOpen(false);
              setConfirmName("");
            }}
            title="Clear all IMS data?"
            description={`This deletes stock items and every IMS module record for “${businessName}”. Quotation module data is never touched. Settings, team and integrations stay. Type the business name to confirm.`}
            icon={{ tone: "coral", name: "warning" }}
            dismissible={busy !== "clear-ops"}
            actions={
              <>
                <Button
                  variant="ghost"
                  disabled={busy === "clear-ops"}
                  onClick={() => {
                    setClearOpen(false);
                    setConfirmName("");
                  }}
                >
                  Cancel
                </Button>
                <Button variant="destructive" disabled={!nameMatches || busy === "clear-ops"} onClick={() => void clearOperational()}>
                  {busy === "clear-ops" ? "Clearing…" : "Clear permanently"}
                </Button>
              </>
            }
          >
            <Field label={`Type “${businessName}” to confirm`}>
              {({ id }) => (
                <Input
                  id={id}
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={businessName}
                  autoComplete="off"
                  disabled={busy === "clear-ops"}
                />
              )}
            </Field>
          </Dialog>
        </SectionCard>
      ) : null}
    </>
  );
}
