"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, FormGrid, Input, Select, Textarea, WidgetCard, useToast } from "@/components/bos";
import {
  ACK_STATUS_META,
  ACTIVITY_KIND_META,
  FEASIBILITY_META,
  imsEnquiries,
  OUTCOME_LABELS,
  PIPELINE_STAGES,
  PRIORITY_META,
  SOURCE_META,
  STAGE_META,
  TEMP_META,
  waHref,
  type EnquiryActivityKind,
  type EnquiryActivityOutcome,
  type EnquiryBant,
  type EnquiryStage,
  type ImsEnquiry,
  type ImsEnquiryActivity,
  type ImsEnquiryDuplicate,
  type ImsEnquiryLinkedQuote,
  type ImsEnquiryMeta,
  type ImsEnquirySiteVisit,
} from "@/lib/ims/enquiries";
import { DOCUMENT_FLOW_NODES, HIGH_VALUE_WON_CONTACT_INR, type DocumentFlowLink } from "@/lib/ims/crm";
import { inr, timeAgo } from "@/lib/ims/format";
import { SubTabs, useIms } from "../core";
import { DocumentFlow } from "../crm/DocumentFlow";
import { EntityAttachments } from "../shared/EntityAttachments";
import { AcknowledgeModal, CloseLostModal, LinkQuotationModal, SiteVisitModal } from "./EnquiryModals";

type DetailTab = "timeline" | "visits" | "analysis" | "quotations" | "attachments";

type Props = {
  enquiryId: string;
  meta: ImsEnquiryMeta | null;
  onBack: () => void;
  onEdit: (enq: ImsEnquiry) => void;
  onOpenOther: (id: string) => void;
  onChanged: () => void;
};

export function EnquiryDetailWorkspace({ enquiryId, meta, onBack, onEdit, onOpenOther, onChanged }: Props) {
  const { navigate, can, session } = useIms();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [enquiry, setEnquiry] = useState<ImsEnquiry | null>(null);
  const [activities, setActivities] = useState<ImsEnquiryActivity[]>([]);
  const [siteVisits, setSiteVisits] = useState<ImsEnquirySiteVisit[]>([]);
  const [linkedQuotes, setLinkedQuotes] = useState<ImsEnquiryLinkedQuote[]>([]);
  const [duplicates, setDuplicates] = useState<ImsEnquiryDuplicate[]>([]);
  const [tab, setTab] = useState<DetailTab>("timeline");
  const [tick, setTick] = useState(0);

  // Modals
  const [ackOpen, setAckOpen] = useState(false);
  const [visitModal, setVisitModal] = useState<{ open: boolean; visit: ImsEnquirySiteVisit | null }>({ open: false, visit: null });
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [lostModalOpen, setLostModalOpen] = useState(false);

  // Quick follow-up discussion form
  const [actKind, setActKind] = useState<EnquiryActivityKind>("call");
  const [actOutcome, setActOutcome] = useState<EnquiryActivityOutcome>("connected");
  const [actSummary, setActSummary] = useState("");
  const [actDetails, setActDetails] = useState("");
  const [actDuration, setActDuration] = useState("");
  const [actNextFu, setActNextFu] = useState("");
  const [actNextAction, setActNextAction] = useState("");
  const [loggingAct, setLoggingAct] = useState(false);

  // Requirement / BANT analysis editor state
  const [analysisNotes, setAnalysisNotes] = useState("");
  const [bant, setBant] = useState<EnquiryBant>({});
  const [estValue, setEstValue] = useState("");
  const [svRequired, setSvRequired] = useState(false);
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const [convertingParty, setConvertingParty] = useState(false);
  const [markingWon, setMarkingWon] = useState(false);
  const [wonDialogOpen, setWonDialogOpen] = useState(false);
  const [wonCreateSo, setWonCreateSo] = useState(() => session.settings?.moduleConfigs?.crm?.defaultCreateSoOnWon !== false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    imsEnquiries
      .get(enquiryId)
      .then((res) => {
        if (!alive) return;
        setEnquiry(res.enquiry);
        setActivities(res.activities);
        setSiteVisits(res.siteVisits);
        setLinkedQuotes(res.linkedQuotations);
        setDuplicates(res.duplicates);
        setAnalysisNotes(res.enquiry.analysisNotes);
        setBant(res.enquiry.bant ?? {});
        setEstValue(res.enquiry.estimatedValue > 0 ? String(res.enquiry.estimatedValue) : "");
        setSvRequired(res.enquiry.siteVisitRequired);
      })
      .catch((err) => {
        if (!alive) return;
        toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Could not load enquiry" });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [enquiryId, tick, toast]);

  const reload = () => {
    setTick((t) => t + 1);
    onChanged();
  };

  if (loading && !enquiry) {
    return (
      <Card>
        <p className="ims-faint" style={{ padding: 20 }}>
          Loading enquiry workspace…
        </p>
      </Card>
    );
  }
  if (!enquiry) {
    return (
      <EmptyState glyph="?" title="Enquiry not found" actions={<Button onClick={onBack}>Back to Enquiries</Button>}>
        This enquiry may have been deleted.
      </EmptyState>
    );
  }

  const stageInfo = STAGE_META[enquiry.stage];
  const tempInfo = TEMP_META[enquiry.temperature];
  const ackInfo = ACK_STATUS_META[enquiry.ackStatus];
  const srcInfo = SOURCE_META[enquiry.source];
  const isClosed = enquiry.stage === "quoted" || enquiry.stage === "won" || enquiry.stage === "lost" || enquiry.stage === "disqualified";
  const currentOrder = stageInfo.order;
  const primaryQuote = linkedQuotes.find((q) => q.isPrimary) ?? linkedQuotes[0] ?? null;

  const moveStage = async (target: EnquiryStage) => {
    if (target === enquiry.stage) return;
    if (target === "quoted") {
      setQuoteModalOpen(true);
      return;
    }
    if (target === "lost" || target === "disqualified") {
      setLostModalOpen(true);
      return;
    }
    if (target === "acknowledged" && (enquiry.ackStatus === "pending" || enquiry.ackStatus === "failed")) {
      setAckOpen(true);
      return;
    }
    try {
      const res = await imsEnquiries.update(enquiry.id, { stage: target });
      setEnquiry(res.enquiry);
      toast.show({ tone: "emerald", title: `Stage updated to ${STAGE_META[target].label}` });
      reload();
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Could not update stage" });
    }
  };

  const logDiscussion = async () => {
    if (!actSummary.trim()) {
      toast.show({ tone: "amber", title: "Enter a short discussion summary" });
      return;
    }
    setLoggingAct(true);
    try {
      await imsEnquiries.addActivity(enquiry.id, {
        kind: actKind,
        direction: "outbound",
        outcome: actOutcome,
        summary: actSummary.trim(),
        details: actDetails.trim() || null,
        durationMin: actDuration ? Number(actDuration) : null,
        nextFollowUpAt: actNextFu ? new Date(actNextFu).toISOString() : null,
        nextAction: actNextAction.trim() || null,
      });
      setActSummary("");
      setActDetails("");
      setActDuration("");
      setActNextFu("");
      setActNextAction("");
      toast.show({ tone: "emerald", title: "Follow-up discussion logged" });
      reload();
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Could not log discussion" });
    } finally {
      setLoggingAct(false);
    }
  };

  const saveAnalysis = async () => {
    setSavingAnalysis(true);
    try {
      const res = await imsEnquiries.update(enquiry.id, {
        analysisNotes,
        bant,
        estimatedValue: Number(estValue) || 0,
        siteVisitRequired: svRequired,
        stage: enquiry.stage === "acknowledged" || enquiry.stage === "new" ? "analyzing" : undefined,
      });
      setEnquiry(res.enquiry);
      toast.show({ tone: "emerald", title: "Requirement & BANT analysis saved" });
      reload();
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Could not save analysis" });
    } finally {
      setSavingAnalysis(false);
    }
  };

  const handleNbaClick = () => {
    const cta = enquiry.nextBestAction.cta;
    if (cta === "acknowledge") setAckOpen(true);
    else if (cta === "log_followup") setTab("timeline");
    else if (cta === "schedule_visit") setVisitModal({ open: true, visit: null });
    else if (cta === "complete_visit") {
      const openVisit = siteVisits.find((v) => v.status === "scheduled" || v.status === "in_progress" || v.status === "rescheduled") ?? null;
      setVisitModal({ open: true, visit: openVisit });
    } else if (cta === "create_quote") setQuoteModalOpen(true);
    else if (cta === "open_quote" && enquiry.primaryQuotationId) navigate("quotations", `open:${enquiry.primaryQuotationId}`);
  };

  const handleReopen = async () => {
    try {
      const res = await imsEnquiries.reopen(enquiry.id);
      setEnquiry(res.enquiry);
      toast.show({ tone: "blue", title: `Reopened ${enquiry.enquiryNo} to Follow-up` });
      reload();
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Failed to reopen" });
    }
  };

  const handleConvertParty = async () => {
    if (!enquiry || convertingParty) return;
    setConvertingParty(true);
    try {
      const res = await imsEnquiries.convertToParty(enquiry.id);
      setEnquiry(res.enquiry);
      toast.show({
        tone: "emerald",
        title: res.created ? `Created customer "${res.partyName}"` : `Linked customer "${res.partyName}"`,
        description: "Now linked in IMS Suppliers & Customers",
      });
      reload();
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Could not convert to customer" });
    } finally {
      setConvertingParty(false);
    }
  };

  const handleMarkWon = async () => {
    if (!enquiry || markingWon) return;
    setMarkingWon(true);
    try {
      const res = await imsEnquiries.markWon(enquiry.id, { createSalesOrder: wonCreateSo });
      setEnquiry(res.enquiry);
      setWonDialogOpen(false);
      toast.show({
        tone: "emerald",
        title: `Won deal — ${res.opportunityNo}`,
        description: res.salesOrderId
          ? "Opportunity + draft sales order created."
          : "Opportunity created. Opening deal workspace.",
      });
      reload();
      if (res.salesOrderId) navigate("salesOrders", `open:${res.salesOrderId}`);
      else navigate("opportunities", `open:${res.opportunityId}`);
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Could not mark won" });
    } finally {
      setMarkingWon(false);
    }
  };

  const primaryLinkedQuote = linkedQuotes.find((q) => q.isPrimary) ?? linkedQuotes[0] ?? null;
  const erpFlowLinks: DocumentFlowLink[] = enquiry
    ? DOCUMENT_FLOW_NODES.map((n) => {
        if (n.key === "enquiry") {
          return { node: n.key, id: enquiry.id, label: enquiry.enquiryNo, module: "enquiries", open: `open:${enquiry.id}`, active: true };
        }
        if (n.key === "site_visit") {
          const has = siteVisits.length > 0;
          return { node: n.key, id: has ? enquiry.id : null, label: has ? `${siteVisits.length} visit(s)` : n.label, module: "enquiries", open: has ? `open:${enquiry.id}` : undefined, active: has };
        }
        if (n.key === "quotation" && enquiry.primaryQuotationId) {
          return { node: n.key, id: enquiry.primaryQuotationId, label: enquiry.primaryQuoteNo || n.label, module: "quotations", open: `open:${enquiry.primaryQuotationId}`, active: true };
        }
        if (n.key === "opportunity" && enquiry.opportunityId) {
          return { node: n.key, id: enquiry.opportunityId, label: enquiry.opportunityNo || n.label, module: "opportunities", open: `open:${enquiry.opportunityId}`, active: true };
        }
        if (n.key === "bom" && primaryLinkedQuote?.conversions.bomId) {
          return {
            node: n.key,
            id: primaryLinkedQuote.conversions.bomId,
            label: primaryLinkedQuote.conversions.bomDocNo || n.label,
            module: "bom",
            open: primaryLinkedQuote.conversions.bomId,
            active: true,
          };
        }
        if (n.key === "sales_order" && primaryLinkedQuote?.conversions.salesOrderId) {
          return {
            node: n.key,
            id: primaryLinkedQuote.conversions.salesOrderId,
            label: primaryLinkedQuote.conversions.salesOrderNo || n.label,
            module: "salesOrders",
            open: `open:${primaryLinkedQuote.conversions.salesOrderId}`,
            active: true,
          };
        }
        if (n.key === "invoice" && primaryLinkedQuote?.conversions.invoiceId) {
          return {
            node: n.key,
            id: primaryLinkedQuote.conversions.invoiceId,
            label: primaryLinkedQuote.conversions.invoiceNo || n.label,
            module: "sales",
            open: `open:${primaryLinkedQuote.conversions.invoiceId}`,
            active: true,
          };
        }
        return { node: n.key, id: null, label: n.label, active: false };
      })
    : [];

  const enableSiteVisits = meta?.enquirySettings.enableSiteVisits ?? true;
  const visiblePathStages = enableSiteVisits
    ? PIPELINE_STAGES
    : PIPELINE_STAGES.filter((st) => st !== "site_visit_scheduled" && st !== "site_visit_done");

  const scoreColor =
    enquiry.temperature === "hot"
      ? "var(--bos-coral, #ef4444)"
      : enquiry.temperature === "warm"
        ? "var(--bos-amber, #f59e0b)"
        : "var(--bos-blue, #3b82f6)";

  return (
    <div className="bos-stack" style={{ gap: 14 }}>
      {/* Top Action Bar */}
      <div className="ims-between" style={{ flexWrap: "wrap", gap: 10 }}>
        <div className="ims-row" style={{ gap: 10, flexWrap: "wrap" }}>
          <Button size="sm" variant="ghost" onClick={onBack}>
            ← All Enquiries
          </Button>
          <span className="ims-mono ims-strong" style={{ fontSize: 15 }}>
            {enquiry.enquiryNo}
          </span>
          <Badge tone={stageInfo.tone}>{stageInfo.label}</Badge>
          <Badge tone={ackInfo.tone}>{ackInfo.label}</Badge>
          <Badge tone={tempInfo.tone}>
            {tempInfo.emoji} {tempInfo.label} ({enquiry.leadScore})
          </Badge>
          <Badge tone={PRIORITY_META[enquiry.priority].tone}>{PRIORITY_META[enquiry.priority].label} Priority</Badge>
        </div>

        <div className="ims-row" style={{ gap: 6, flexWrap: "wrap" }}>
          {(enquiry.ackStatus === "pending" || enquiry.ackStatus === "failed") && !isClosed ? (
            <Button size="sm" variant="primary" onClick={() => setAckOpen(true)}>
              ✅ Acknowledge Now
            </Button>
          ) : null}
          {!isClosed ? (
            <>
              {(meta?.enquirySettings.enableSiteVisits ?? true) ? (
                <Button size="sm" variant="secondary" onClick={() => setVisitModal({ open: true, visit: null })}>
                  🧭 Site Visit
                </Button>
              ) : null}
              <Button size="sm" variant="primary" onClick={() => setQuoteModalOpen(true)}>
                📑 Raise / Link Quotation
              </Button>
              <Button size="sm" variant="success" disabled={markingWon} onClick={() => setWonDialogOpen(true)}>
                {markingWon ? "Winning…" : "🏆 Mark Won"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setLostModalOpen(true)}>
                Close Lost
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => void handleReopen()}>
              ↺ Reopen Enquiry
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => onEdit(enquiry)}>
            Edit
          </Button>
          {enquiry.partyId ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => navigate("customer360", `open:${enquiry.partyId}`)}>
                ◉ Customer 360
              </Button>
              <Button size="sm" variant="ghost" onClick={() => navigate("parties", `open:${enquiry.partyId}`)}>
                👤 Party ↗
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" disabled={convertingParty} onClick={() => void handleConvertParty()}>
              {convertingParty ? "Saving…" : "👤 Convert to Customer"}
            </Button>
          )}
        </div>
      </div>

      {/* Headline & Subject */}
      <div>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{enquiry.subject}</h2>
        <div className="ims-faint" style={{ fontSize: 13, marginTop: 2 }}>
          {enquiry.customer.company ? `${enquiry.customer.company} · ` : ""}
          {enquiry.customer.name} · {srcInfo.icon} {srcInfo.label}
          {enquiry.subSource ? ` (${enquiry.subSource})` : ""}
          {enquiry.ownerName ? ` · Owner: ${enquiry.ownerName}` : " · Unassigned"}
        </div>
      </div>

      {/* Salesforce-inspired Lifecycle Path Chevron */}
      <div className="ims-enq-path" role="navigation" aria-label="Enquiry lifecycle stages">
        {visiblePathStages.map((st) => {
          const info = STAGE_META[st];
          const isActive = enquiry.stage === st;
          const isDone = !isClosed && info.order < currentOrder;
          return (
            <button
              key={st}
              type="button"
              className={`ims-enq-step${isActive ? " is-active" : ""}${isDone ? " is-done" : ""}${st === "quoted" || st === "won" ? " is-quoted" : ""}`}
              onClick={() => (st === "won" ? setWonDialogOpen(true) : void moveStage(st))}
              title={`Move to ${info.label}`}
            >
              <span>{isDone ? "✓" : isActive ? "●" : "○"}</span>
              <span>{info.short}</span>
            </button>
          );
        })}
      </div>

      <DocumentFlow links={erpFlowLinks} current={enquiry.opportunityId ? "opportunity" : enquiry.primaryQuotationId ? "quotation" : "enquiry"} />

      {/* Next Best Action Advisor Banner */}
      <Alert tone={enquiry.nextBestAction.tone} title={enquiry.nextBestAction.title}>
        <div className="ims-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <span>{enquiry.nextBestAction.detail}</span>
          {enquiry.nextBestAction.cta !== "none" ? (
            <Button size="sm" variant="primary" onClick={handleNbaClick}>
              {enquiry.nextBestAction.ctaLabel}
            </Button>
          ) : null}
        </div>
      </Alert>

      {/* SAP-style End-to-End Document Flow Chain */}
      <div className="ims-enq-flow" aria-label="End-to-end document flow">
        <span className="ims-faint" style={{ fontWeight: 600, marginRight: 4 }}>
          Document Flow:
        </span>
        <span className="ims-enq-flow-node">📩 {enquiry.enquiryNo}</span>
        <span className="ims-enq-flow-arrow">→</span>
        <span className="ims-enq-flow-node">
          {enquiry.ackStatus === "sent" || enquiry.ackStatus === "skipped_by_parent" ? "✅ Acknowledged" : "⏳ Pending Ack"}
        </span>
        {siteVisits.length > 0 ? (
          <>
            <span className="ims-enq-flow-arrow">→</span>
            <button type="button" className="ims-enq-flow-node is-link" onClick={() => setTab("visits")}>
              🧭 {siteVisits.length} Site Visit{siteVisits.length === 1 ? "" : "s"}
            </button>
          </>
        ) : null}
        {primaryQuote ? (
          <>
            <span className="ims-enq-flow-arrow">→</span>
            <button
              type="button"
              className="ims-enq-flow-node is-link"
              onClick={() => navigate("quotations", `open:${primaryQuote.quotationId}`)}
            >
              📑 {primaryQuote.quoteNo} ({primaryQuote.status})
            </button>
            {primaryQuote.conversions.salesOrderId ? (
              <>
                <span className="ims-enq-flow-arrow">→</span>
                <button
                  type="button"
                  className="ims-enq-flow-node is-link"
                  onClick={() => navigate("salesOrders", `open:${primaryQuote.conversions.salesOrderId}`)}
                >
                  📝 {primaryQuote.conversions.salesOrderNo || "Sales Order"}
                </button>
              </>
            ) : null}
            {primaryQuote.conversions.invoiceId ? (
              <>
                <span className="ims-enq-flow-arrow">→</span>
                <button
                  type="button"
                  className="ims-enq-flow-node is-link"
                  onClick={() => navigate("sales", `open:${primaryQuote.conversions.invoiceId}`)}
                >
                  🧾 {primaryQuote.conversions.invoiceNo || "Invoice"}
                </button>
              </>
            ) : null}
            {primaryQuote.conversions.bomId ? (
              <>
                <span className="ims-enq-flow-arrow">→</span>
                <button
                  type="button"
                  className="ims-enq-flow-node is-link"
                  onClick={() => navigate("bom", primaryQuote.conversions.bomId!)}
                >
                  ☰ {primaryQuote.conversions.bomDocNo || "Bill of Materials"}
                </button>
              </>
            ) : null}
          </>
        ) : (
          <>
            <span className="ims-enq-flow-arrow">→</span>
            <button type="button" className="ims-enq-flow-node is-link" onClick={() => setQuoteModalOpen(true)}>
              + Raise / Link Quotation
            </button>
          </>
        )}
      </div>

      {/* Main 360° Two-Column Workspace */}
      <div className="ims-enq-detail-grid">
        {/* Left/Center Main Column */}
        <div className="bos-stack" style={{ gap: 14 }}>
          <SubTabs
            label="Enquiry workspace sections"
            value={tab}
            onChange={setTab}
            options={[
              { value: "timeline", label: `Discussions & Timeline (${activities.length})` },
              ...(enableSiteVisits ? [{ value: "visits" as const, label: `Site Visits (${siteVisits.length})` }] : []),
              { value: "analysis", label: "Analysis & BANT" },
              { value: "quotations", label: `Quotations (${linkedQuotes.length})` },
              { value: "attachments", label: "Attachments" },
            ]}
          />

          {/* TAB 1: Timeline & Quick Follow-up Logger */}
          {tab === "timeline" ? (
            <div className="bos-stack" style={{ gap: 14 }}>
              <WidgetCard title="Log Follow-up Discussion / Call / WhatsApp">
                <div className="bos-stack" style={{ gap: 10 }}>
                  <div className="ims-enq-quick-actions">
                    {(
                      [
                        ["call", "📞 Call"],
                        ["whatsapp", "💬 WhatsApp"],
                        ["email", "✉️ Email"],
                        ["meeting", "🤝 Meeting"],
                        ["analysis", "🔍 Analysis"],
                        ["note", "📝 Note"],
                      ] as const
                    ).map(([k, label]) => (
                      <Button key={k} size="sm" variant={actKind === k ? "primary" : "secondary"} onClick={() => setActKind(k)}>
                        {label}
                      </Button>
                    ))}
                  </div>
                  <FormGrid>
                    <Field label="Outcome">
                      {({ id }) => (
                        <Select id={id} value={actOutcome} onChange={(e) => setActOutcome(e.target.value as EnquiryActivityOutcome)}>
                          {(Object.keys(OUTCOME_LABELS) as EnquiryActivityOutcome[]).map((o) => (
                            <option key={o} value={o}>
                              {OUTCOME_LABELS[o]}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label="Duration (mins, optional)">
                      {({ id }) => <Input id={id} type="number" min={0} value={actDuration} onChange={(e) => setActDuration(e.target.value)} placeholder="e.g. 12" />}
                    </Field>
                  </FormGrid>
                  <Field label="Discussion Summary *">
                    {({ id }) => (
                      <Input
                        id={id}
                        value={actSummary}
                        onChange={(e) => setActSummary(e.target.value)}
                        placeholder="e.g. Discussed 25kW rooftop solar sizing; customer agreed to site visit on Thursday"
                      />
                    )}
                  </Field>
                  <Field label="Detailed Notes (optional)">
                    {({ id }) => <Textarea id={id} rows={2} value={actDetails} onChange={(e) => setActDetails(e.target.value)} placeholder="Key points, pricing objections, technical specs shared…" />}
                  </Field>
                  <FormGrid>
                    <Field label="Schedule Next Follow-up">
                      {({ id }) => <Input id={id} type="datetime-local" value={actNextFu} onChange={(e) => setActNextFu(e.target.value)} />}
                    </Field>
                    <Field label="Next Action">
                      {({ id }) => <Input id={id} value={actNextAction} onChange={(e) => setActNextAction(e.target.value)} placeholder="e.g. Send revised proposal / confirm visit time" />}
                    </Field>
                  </FormGrid>
                  <div className="ims-row" style={{ justifyContent: "flex-end" }}>
                    <Button size="sm" variant="primary" disabled={loggingAct} onClick={() => void logDiscussion()}>
                      {loggingAct ? "Logging…" : "Save Discussion"}
                    </Button>
                  </div>
                </div>
              </WidgetCard>

              <WidgetCard title="Chronological Activity Stream" note={`${activities.length} entries`}>
                {activities.length ? (
                  <div className="ims-enq-timeline">
                    {activities.map((a) => {
                      const kMeta = ACTIVITY_KIND_META[a.kind] ?? { label: a.kind, icon: "📝" };
                      return (
                        <div key={a.id} className="ims-enq-tl-item">
                          <div className="ims-enq-tl-icon" aria-hidden="true">
                            {kMeta.icon}
                          </div>
                          <div className="bos-stack" style={{ gap: 4 }}>
                            <div className="ims-between" style={{ gap: 8, flexWrap: "wrap" }}>
                              <span className="ims-strong" style={{ fontSize: 13.5 }}>
                                {a.summary}
                              </span>
                              <span className="ims-faint" style={{ fontSize: 11.5 }}>
                                {a.createdAt ? timeAgo(a.createdAt) : ""}
                              </span>
                            </div>
                            <div className="ims-row" style={{ gap: 6, flexWrap: "wrap", fontSize: 11.5 }}>
                              <Badge tone="neutral">{kMeta.label}</Badge>
                              {a.outcome ? <Badge tone="blue">{OUTCOME_LABELS[a.outcome] ?? a.outcome}</Badge> : null}
                              {a.durationMin ? <span className="ims-faint">{a.durationMin}m</span> : null}
                              {a.actorName ? <span className="ims-faint">by {a.actorName}</span> : null}
                            </div>
                            {a.details ? (
                              <p style={{ margin: "4px 0 0", fontSize: 13, whiteSpace: "pre-wrap" }}>{a.details}</p>
                            ) : null}
                            {a.nextFollowUpAt ? (
                              <div className="ims-faint" style={{ fontSize: 12 }}>
                                ⏰ Next follow-up: {new Date(a.nextFollowUpAt).toLocaleString()}
                                {a.nextAction ? ` — ${a.nextAction}` : ""}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="ims-faint">No discussions logged yet.</p>
                )}
              </WidgetCard>
            </div>
          ) : null}

          {/* TAB 2: Site Visits */}
          {tab === "visits" ? (
            <WidgetCard
              title="Site Visits & Technical Surveys"
              note={
                <Button size="sm" variant="primary" onClick={() => setVisitModal({ open: true, visit: null })}>
                  + Schedule / Record Visit
                </Button>
              }
            >
              {siteVisits.length ? (
                <div className="bos-stack" style={{ gap: 12 }}>
                  {siteVisits.map((v) => {
                    const fMeta = FEASIBILITY_META[v.feasibility] ?? FEASIBILITY_META.pending;
                    return (
                      <div key={v.id} className="ims-enq-desk-card">
                        <div className="ims-between" style={{ flexWrap: "wrap", gap: 8 }}>
                          <div className="ims-row" style={{ gap: 8, flexWrap: "wrap" }}>
                            <Badge tone={v.status === "completed" ? "emerald" : v.status === "cancelled" ? "coral" : "amber"}>
                              {v.status.replace(/_/g, " ")}
                            </Badge>
                            {v.status === "completed" ? <Badge tone={fMeta.tone}>Feasibility: {fMeta.label}</Badge> : null}
                            {v.fieldTaskId ? (
                              <Button size="sm" variant="ghost" onClick={() => navigate("field")}>
                                🧭 Linked in Onsite Track
                              </Button>
                            ) : null}
                          </div>
                          <Button size="sm" variant="secondary" onClick={() => setVisitModal({ open: true, visit: v })}>
                            {v.status === "completed" ? "Edit Findings" : "Complete / Update Visit"}
                          </Button>
                        </div>

                        <div style={{ fontSize: 13 }}>
                          <strong>{v.siteAddress || "Site address not set"}</strong>
                          {v.city ? ` · ${v.city}` : ""}
                          {v.lat != null && v.lng != null ? (
                            <span className="ims-faint">
                              {" "}
                              · GPS ({v.lat.toFixed(5)}, {v.lng.toFixed(5)})
                            </span>
                          ) : null}
                        </div>

                        <div className="ims-faint" style={{ fontSize: 12 }}>
                          Engineer: {v.assignedUserName || "Unassigned"}
                          {v.scheduledAt ? ` · Scheduled: ${new Date(v.scheduledAt).toLocaleString()}` : ""}
                          {v.visitedAt ? ` · Visited: ${new Date(v.visitedAt).toLocaleString()}` : ""}
                        </div>

                        {v.findings ? (
                          <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
                            <strong>Findings:</strong> {v.findings}
                          </div>
                        ) : null}

                        {v.recommendedScope ? (
                          <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
                            <strong>Recommended Scope:</strong> {v.recommendedScope}
                          </div>
                        ) : null}

                        {v.measurements.length > 0 ? (
                          <div className="ims-row" style={{ gap: 6, flexWrap: "wrap" }}>
                            {v.measurements.map((m, idx) => (
                              <Badge key={idx} tone="neutral">
                                {m.label}: {m.value}
                              </Badge>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  glyph="🧭"
                  title="No site visits recorded"
                  actions={
                    <Button variant="primary" onClick={() => setVisitModal({ open: true, visit: null })}>
                      Schedule or Record Site Visit
                    </Button>
                  }
                >
                  Schedule an onsite survey (with optional Onsite Track sync) or record completed technical visit findings.
                </EmptyState>
              )}
            </WidgetCard>
          ) : null}

          {/* TAB 3: Requirement Analysis & BANT Qualification */}
          {tab === "analysis" ? (
            <WidgetCard title="Requirement Analysis & BANT Qualification (SAP / Salesforce Framework)">
              <div className="bos-stack" style={{ gap: 12 }}>
                {enquiry.requirements ? (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background: "var(--bos-surface-2, rgba(148,163,184,0.08))",
                      fontSize: 13,
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    <div className="ims-faint" style={{ fontSize: 11.5, marginBottom: 4 }}>
                      Original Customer Requirement
                    </div>
                    {enquiry.requirements}
                  </div>
                ) : null}

                <FormGrid>
                  <Field label="Budget Status (B)">
                    {({ id }) => (
                      <Select id={id} value={bant.budgetStatus ?? "unknown"} onChange={(e) => setBant((b) => ({ ...b, budgetStatus: e.target.value as EnquiryBant["budgetStatus"] }))}>
                        <option value="unknown">Unknown</option>
                        <option value="confirmed">Confirmed / Approved</option>
                        <option value="estimated">Estimated / Flexible</option>
                        <option value="tight">Tight / Price Sensitive</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Decision Authority (A)">
                    {({ id }) => (
                      <Select id={id} value={bant.authority ?? "unknown"} onChange={(e) => setBant((b) => ({ ...b, authority: e.target.value as EnquiryBant["authority"] }))}>
                        <option value="unknown">Unknown</option>
                        <option value="decision_maker">Direct Decision Maker</option>
                        <option value="influencer">Technical Influencer</option>
                        <option value="procurement">Procurement / Purchase Dept</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Need Clarity (N)">
                    {({ id }) => (
                      <Select id={id} value={bant.needClarity ?? "exploring"} onChange={(e) => setBant((b) => ({ ...b, needClarity: e.target.value as EnquiryBant["needClarity"] }))}>
                        <option value="clear">Clear & Spec'd</option>
                        <option value="exploring">Exploring Options</option>
                        <option value="vague">Vague / Early Stage</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Buying Timeline (T)">
                    {({ id }) => (
                      <Select id={id} value={bant.timeline ?? "unknown"} onChange={(e) => setBant((b) => ({ ...b, timeline: e.target.value as EnquiryBant["timeline"] }))}>
                        <option value="unknown">Unknown</option>
                        <option value="immediate">Immediate (0–15 days)</option>
                        <option value="this_month">This Month</option>
                        <option value="this_quarter">This Quarter</option>
                        <option value="later">Later (3+ months)</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Estimated Deal Value (₹)">
                    {({ id }) => <Input id={id} type="number" min={0} value={estValue} onChange={(e) => setEstValue(e.target.value)} />}
                  </Field>
                  <Field label="Competitor (if any)">
                    {({ id }) => <Input id={id} value={bant.competitor ?? ""} onChange={(e) => setBant((b) => ({ ...b, competitor: e.target.value }))} placeholder="e.g. Local EPC / Brand X" />}
                  </Field>
                </FormGrid>

                <Field label="Technical Specs / Load / Sizing Notes">
                  {({ id }) => (
                    <Textarea
                      id={id}
                      rows={3}
                      value={bant.technicalSpecs ?? ""}
                      onChange={(e) => setBant((b) => ({ ...b, technicalSpecs: e.target.value }))}
                      placeholder="System capacity, backup hours, grid tie vs hybrid, panel brand preference, warranty expectations…"
                    />
                  )}
                </Field>

                <Field label="Internal Analysis & Strategy Notes">
                  {({ id }) => (
                    <Textarea
                      id={id}
                      rows={4}
                      value={analysisNotes}
                      onChange={(e) => setAnalysisNotes(e.target.value)}
                      placeholder="Qualification findings, margin guidance, key decision drivers, risk notes…"
                    />
                  )}
                </Field>

                <div className="ims-between" style={{ flexWrap: "wrap", gap: 10 }}>
                  <label className="ims-row" style={{ gap: 8, fontSize: 13 }}>
                    <input type="checkbox" checked={svRequired} onChange={(e) => setSvRequired(e.target.checked)} />
                    Site visit required before quotation
                  </label>
                  <Button variant="primary" disabled={savingAnalysis} onClick={() => void saveAnalysis()}>
                    {savingAnalysis ? "Saving…" : "Save Analysis & Recalculate Score"}
                  </Button>
                </div>
              </div>
            </WidgetCard>
          ) : null}

          {/* TAB 4: Quotations & Closure */}
          {tab === "quotations" ? (
            <WidgetCard
              title="Linked Quotations & Closure"
              note={
                <Button size="sm" variant="primary" onClick={() => setQuoteModalOpen(true)}>
                  + Raise / Link Quotation
                </Button>
              }
            >
              {linkedQuotes.length ? (
                <div className="bos-stack" style={{ gap: 10 }}>
                  {linkedQuotes.map((q) => (
                    <div key={q.id} className="ims-enq-desk-card">
                      <div className="ims-between" style={{ flexWrap: "wrap", gap: 8 }}>
                        <div className="ims-row" style={{ gap: 8 }}>
                          <span className="ims-mono ims-strong">{q.quoteNo}</span>
                          {q.isPrimary ? <Badge tone="emerald">Primary Closing Quote</Badge> : null}
                          <Badge tone="blue">{q.status}</Badge>
                        </div>
                        <div className="ims-row" style={{ gap: 8 }}>
                          <span className="ims-strong">{inr(q.grandTotal)}</span>
                          <Button size="sm" variant="secondary" onClick={() => navigate("quotations", `open:${q.quotationId}`)}>
                            Open in Quotations ↗
                          </Button>
                        </div>
                      </div>
                      <div className="ims-faint" style={{ fontSize: 12 }}>
                        Date: {q.date || "—"}
                        {q.validTill ? ` · Valid till: ${q.validTill}` : ""}
                        {q.linkedBy ? ` · Linked by ${q.linkedBy}` : ""}
                      </div>
                      {q.conversions.salesOrderId || q.conversions.invoiceId || q.conversions.bomId ? (
                        <div className="ims-row" style={{ gap: 6, flexWrap: "wrap" }}>
                          {q.conversions.salesOrderId ? (
                            <Button size="sm" variant="ghost" onClick={() => navigate("salesOrders", `open:${q.conversions.salesOrderId}`)}>
                              SO: {q.conversions.salesOrderNo}
                            </Button>
                          ) : null}
                          {q.conversions.invoiceId ? (
                            <Button size="sm" variant="ghost" onClick={() => navigate("sales", `open:${q.conversions.invoiceId}`)}>
                              Invoice: {q.conversions.invoiceNo}
                            </Button>
                          ) : null}
                          {q.conversions.bomId ? (
                            <Button size="sm" variant="ghost" onClick={() => navigate("bom", q.conversions.bomId!)}>
                              BOM: {q.conversions.bomDocNo}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  glyph="📑"
                  title="No quotation raised yet"
                  actions={
                    <Button variant="primary" onClick={() => setQuoteModalOpen(true)}>
                      Raise or Link Quotation to Close
                    </Button>
                  }
                >
                  Close this enquiry by generating a pre-filled IMS Quotation or linking an existing quotation.
                </EmptyState>
              )}
            </WidgetCard>
          ) : null}

          {/* TAB 5: Attachments */}
          {tab === "attachments" ? (
            <EntityAttachments
              entityType="enquiry"
              entityId={enquiry.id}
              entityLabel={enquiry.enquiryNo}
              category="other"
              canWrite={can("enquiries") || can("quotations") || can("sales")}
              emptyHint="Upload site photos, electricity bills, floor plans, RFPs or WhatsApp screenshots."
            />
          ) : null}
        </div>

        {/* Right Intelligence Rail */}
        <div className="bos-stack" style={{ gap: 14 }}>
          {/* AI Lead Score Card */}
          <WidgetCard title="AI Lead Score & Readiness">
            <div className="ims-enq-score-wrap">
              <div
                className="ims-enq-score-ring"
                style={{
                  background: `conic-gradient(${scoreColor} ${enquiry.leadScore * 3.6}deg, var(--bos-surface-2, rgba(148,163,184,0.22)) 0deg)`,
                }}
              >
                <div className="ims-enq-score-ring-inner">
                  <span className="ims-enq-score-num">{enquiry.leadScore}</span>
                  <span className="ims-enq-score-sub">/ 100</span>
                </div>
              </div>
              <div className="bos-stack" style={{ gap: 2 }}>
                <div className="ims-row" style={{ gap: 6 }}>
                  <Badge tone={tempInfo.tone}>
                    {tempInfo.emoji} {tempInfo.label} Lead
                  </Badge>
                </div>
                <span className="ims-strong" style={{ fontSize: 15 }}>
                  {enquiry.estimatedValue > 0 ? inr(enquiry.estimatedValue) : "Value TBD"}
                </span>
                <span className="ims-faint" style={{ fontSize: 11.5 }}>
                  {enquiry.expectedCloseDate ? `Target close: ${enquiry.expectedCloseDate}` : "Set target close date"}
                </span>
              </div>
            </div>
            <div className="ims-enq-factors">
              {enquiry.scoreFactors.map((f) => (
                <div key={f.key} className="ims-enq-factor-row">
                  <span className="ims-faint">{f.label}</span>
                  <span className="ims-mono" style={{ fontWeight: 600 }}>
                    {f.points}/{f.max}
                  </span>
                  <div className="ims-enq-factor-bar">
                    <div className="ims-enq-factor-fill" style={{ width: `${Math.round((f.points / Math.max(1, f.max)) * 100)}%`, background: scoreColor }} />
                  </div>
                </div>
              ))}
            </div>
          </WidgetCard>

          {/* Acknowledgement & SLA Card */}
          <WidgetCard title="Acknowledgement & SLA">
            <div className="bos-stack" style={{ gap: 8, fontSize: 13 }}>
              <div className="ims-between">
                <span className="ims-faint">Status</span>
                <Badge tone={ackInfo.tone}>{ackInfo.label}</Badge>
              </div>
              {enquiry.parentSystem ? (
                <div className="ims-between">
                  <span className="ims-faint">Parent System</span>
                  <span>{enquiry.parentSystem}</span>
                </div>
              ) : null}
              {enquiry.ackChannel ? (
                <div className="ims-between">
                  <span className="ims-faint">Ack Channel</span>
                  <span>{enquiry.ackChannel.replace(/_/g, " ")}</span>
                </div>
              ) : null}
              {enquiry.sla.ackResponseMinutes != null ? (
                <div className="ims-between">
                  <span className="ims-faint">Response Time</span>
                  <span className="ims-strong">{enquiry.sla.ackResponseMinutes} min</span>
                </div>
              ) : enquiry.sla.ackMinutesRemaining != null ? (
                <div className="ims-between">
                  <span className="ims-faint">SLA Countdown</span>
                  <Badge tone={enquiry.sla.ackSlaState === "breached" ? "coral" : enquiry.sla.ackSlaState === "due_soon" ? "amber" : "blue"}>
                    {enquiry.sla.ackMinutesRemaining < 0
                      ? `${Math.abs(enquiry.sla.ackMinutesRemaining)}m overdue`
                      : `${enquiry.sla.ackMinutesRemaining}m left`}
                  </Badge>
                </div>
              ) : null}
              {enquiry.ackNote ? <p className="ims-faint" style={{ margin: 0, fontSize: 12 }}>{enquiry.ackNote}</p> : null}
              {enquiry.ackStatus === "pending" || enquiry.ackStatus === "failed" ? (
                <Button size="sm" variant="primary" onClick={() => setAckOpen(true)}>
                  ✅ Send Acknowledgement
                </Button>
              ) : null}
            </div>
          </WidgetCard>

          {/* Customer & Click-to-Contact Card */}
          <WidgetCard title="Customer & Instant Contact">
            <div className="bos-stack" style={{ gap: 8, fontSize: 13 }}>
              <div>
                <div className="ims-strong">{enquiry.customer.name}</div>
                {enquiry.customer.company ? <div className="ims-faint">{enquiry.customer.company}</div> : null}
              </div>
              {enquiry.customer.phone ? <div>📞 {enquiry.customer.phone}</div> : null}
              {enquiry.customer.email ? <div>✉️ {enquiry.customer.email}</div> : null}
              {enquiry.customer.address || enquiry.customer.city ? (
                <div className="ims-faint">
                  📍 {[enquiry.customer.address, enquiry.customer.city, enquiry.customer.state].filter(Boolean).join(", ")}
                </div>
              ) : null}
              {enquiry.customer.gstin ? <div className="ims-mono ims-faint">GSTIN: {enquiry.customer.gstin}</div> : null}

              <div className="ims-enq-quick-actions" style={{ marginTop: 4 }}>
                {enquiry.customer.phone ? (
                  <>
                    <a className="bos-btn bos-btn-secondary bos-btn-sm" href={`tel:${enquiry.customer.phone}`}>
                      📞 Call
                    </a>
                    <a
                      className="bos-btn bos-btn-secondary bos-btn-sm"
                      href={waHref(enquiry.customer.phone, `Hello ${enquiry.customer.name}, following up on your enquiry ${enquiry.enquiryNo} (${enquiry.subject}).`)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      💬 WhatsApp
                    </a>
                  </>
                ) : null}
                {enquiry.customer.email ? (
                  <a
                    className="bos-btn bos-btn-secondary bos-btn-sm"
                    href={`mailto:${enquiry.customer.email}?subject=${encodeURIComponent(`Regarding Enquiry ${enquiry.enquiryNo} — ${enquiry.subject}`)}`}
                  >
                    ✉️ Email
                  </a>
                ) : null}
                {enquiry.partyId ? (
                  <Button size="sm" variant="ghost" onClick={() => navigate("parties", `open:${enquiry.partyId}`)}>
                    View Party ↗
                  </Button>
                ) : null}
              </div>
            </div>
          </WidgetCard>

          {/* Source & Campaign Attribution */}
          <WidgetCard title="Source & Campaign Attribution">
            <div className="bos-stack" style={{ gap: 6, fontSize: 12.5 }}>
              <div className="ims-between">
                <span className="ims-faint">Channel</span>
                <span>
                  {srcInfo.icon} {srcInfo.label}
                </span>
              </div>
              {enquiry.subSource ? (
                <div className="ims-between">
                  <span className="ims-faint">Sub-source</span>
                  <span>{enquiry.subSource}</span>
                </div>
              ) : null}
              {enquiry.campaignName ? (
                <div className="ims-between">
                  <span className="ims-faint">Campaign</span>
                  <span>{enquiry.campaignName}</span>
                </div>
              ) : null}
              {enquiry.utmSource || enquiry.utmMedium || enquiry.utmCampaign ? (
                <div className="ims-faint" style={{ fontSize: 11.5 }}>
                  UTM: {[enquiry.utmSource, enquiry.utmMedium, enquiry.utmCampaign].filter(Boolean).join(" / ")}
                </div>
              ) : null}
              {enquiry.externalRefId ? (
                <div className="ims-between">
                  <span className="ims-faint">External Ref</span>
                  <span className="ims-mono">{enquiry.externalRefId}</span>
                </div>
              ) : null}
              <div className="ims-between">
                <span className="ims-faint">Created</span>
                <span>{enquiry.createdAt ? new Date(enquiry.createdAt).toLocaleString() : "—"}</span>
              </div>
            </div>
          </WidgetCard>

          {/* Duplicate Notice */}
          {duplicates.length > 0 ? (
            <WidgetCard title={`Related / Duplicate Enquiries (${duplicates.length})`}>
              <div className="bos-stack" style={{ gap: 6 }}>
                {duplicates.map((d) => (
                  <button key={d.id} type="button" className="ims-pick-row" onClick={() => onOpenOther(d.id)}>
                    <span className="ims-cell-stack" style={{ textAlign: "left" }}>
                      <span className="ims-strong">{d.enquiryNo}</span>
                      <small>{d.subject}</small>
                    </span>
                    <Badge tone="neutral">{d.stage}</Badge>
                  </button>
                ))}
              </div>
            </WidgetCard>
          ) : null}
        </div>
      </div>

      {/* Workflow Modals */}
      <AcknowledgeModal
        open={ackOpen}
        onClose={() => setAckOpen(false)}
        enquiry={enquiry}
        meta={meta}
        onDone={(updated, delivery) => {
          setEnquiry(updated);
          toast.show({
            tone: "emerald",
            title: `Enquiry ${updated.enquiryNo} acknowledged`,
            description: delivery.hint || `Via ${delivery.via}`,
          });
          reload();
        }}
      />

      <SiteVisitModal
        open={visitModal.open}
        onClose={() => setVisitModal({ open: false, visit: null })}
        enquiry={enquiry}
        visit={visitModal.visit}
        team={meta?.team ?? []}
        defaultSyncToFieldTrack={meta?.enquirySettings.autoSyncSiteVisitToFieldTrack ?? true}
        onSaved={(updated) => {
          setEnquiry(updated);
          toast.show({ tone: "emerald", title: "Site visit saved" });
          reload();
        }}
      />

      <LinkQuotationModal
        open={quoteModalOpen}
        onClose={() => setQuoteModalOpen(false)}
        enquiry={enquiry}
        defaultCloseEnquiry={meta?.enquirySettings.autoCloseOnQuotation ?? true}
        onCreated={(res) => {
          setEnquiry(res.enquiry);
          toast.show({
            tone: "emerald",
            title: `Created quotation ${res.quoteNo}`,
            description: "Opening in Quotation Composer…",
          });
          onChanged();
          navigate("quotations", `open:${res.quotationId}`);
        }}
        onLinked={(res) => {
          setEnquiry(res.enquiry);
          toast.show({ tone: "emerald", title: `Linked quotation ${res.quoteNo} & closed enquiry` });
          reload();
        }}
      />

      <CloseLostModal
        open={lostModalOpen}
        onClose={() => setLostModalOpen(false)}
        enquiry={enquiry}
        lostReasons={meta?.enquirySettings.lostReasons ?? ["Price / budget mismatch", "Went with competitor", "Other"]}
        onClosed={(updated) => {
          setEnquiry(updated);
          toast.show({ tone: "amber", title: `Closed ${updated.enquiryNo} as ${updated.stage}` });
          reload();
        }}
      />

      <Dialog
        open={wonDialogOpen}
        onClose={() => setWonDialogOpen(false)}
        title="Mark enquiry as Won Deal"
        description="Creates a Customer Relationship Management Opportunity (and optionally a draft Sales Order) so cash conversion continues in ERP."
        actions={
          <>
            <Button variant="ghost" onClick={() => setWonDialogOpen(false)} disabled={markingWon}>
              Cancel
            </Button>
            <Button variant="primary" disabled={markingWon} onClick={() => void handleMarkWon()}>
              {markingWon ? "Winning…" : wonCreateSo ? "Win + draft SO" : "Win deal"}
            </Button>
          </>
        }
      >
        <label className="ims-row" style={{ gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" checked={wonCreateSo} onChange={(e) => setWonCreateSo(e.target.checked)} />
          <span>
            <strong>Create draft Sales Order</strong>
            <div className="ims-faint" style={{ fontSize: 12.5 }}>
              One service line for the estimated deal value — edit lines in Sales Orders before confirming.
            </div>
          </span>
        </label>
        {enquiry && (enquiry.estimatedValue ?? 0) >= HIGH_VALUE_WON_CONTACT_INR ? (
          <Alert tone="amber" title="High-value deal">
            Deals ≥ ₹{HIGH_VALUE_WON_CONTACT_INR.toLocaleString("en-IN")} need a Customer Relationship Management contact on the account (or opportunity)
            before Mark Won. Add one under Contacts / Customer 360 if this fails.
          </Alert>
        ) : null}
      </Dialog>
    </div>
  );
}
