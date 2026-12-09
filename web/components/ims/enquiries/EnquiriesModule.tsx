"use client";

import "./enquiries.css";
import "../crm/crm.css";
import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterChip,
  Input,
  KpiCard,
  Select,
  useToast,
  type BosColumn,
} from "@/components/bos";
import {
  ACK_STATUS_META,
  buildEnquiriesCsv,
  imsEnquiries,
  PRIORITY_META,
  SOURCE_META,
  STAGE_META,
  TEMP_META,
  type EnquirySource,
  type EnquiryStage,
  type ImsEnquiry,
  type ImsEnquiryAnalytics,
  type ImsEnquiryKpis,
  type ImsEnquiryMeta,
} from "@/lib/ims/enquiries";
import { inr, timeAgo } from "@/lib/ims/format";
import { LoadingBlock, PageHeader, RequirePerm, Stack, SubTabs, useIms, useOpenIntent } from "../core";
import { EnquiryDetailWorkspace } from "./EnquiryDetailWorkspace";
import { EnquiryFormDialog } from "./EnquiryFormDialog";
import { AcknowledgeModal, CloseLostModal, LinkQuotationModal } from "./EnquiryModals";
import { EnquiryActionDesk, EnquiryAnalyticsView, EnquiryCaptureHub, EnquiryPipelineBoard } from "./EnquiryViews";

type Tab = "pipeline" | "list" | "desk" | "analytics" | "capture";
type Bucket = "all" | "needs_ack" | "overdue" | "today" | "site_visit" | "hot" | "open" | "quoted" | "lost";

export default function EnquiriesModule() {
  const { navigate, takeIntent } = useIms();
  const openIntent = useOpenIntent("enquiries");
  const rawIntent = takeIntent("enquiries");
  const toast = useToast();

  const [tab, setTab] = useState<Tab>("pipeline");
  const [selectedId, setSelectedId] = useState<string | null>(openIntent);
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState<ImsEnquiryMeta | null>(null);
  const [enquiries, setEnquiries] = useState<ImsEnquiry[]>([]);
  const [kpis, setKpis] = useState<ImsEnquiryKpis | null>(null);
  const [analytics, setAnalytics] = useState<ImsEnquiryAnalytics | null>(null);

  // Filters
  const [bucket, setBucket] = useState<Bucket>("all");
  const [sourceFilter, setSourceFilter] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [search, setSearch] = useState("");

  // Dialogs
  const [formOpen, setFormOpen] = useState(rawIntent === "new");
  const [editing, setEditing] = useState<ImsEnquiry | null>(null);
  const [quickAckEnq, setQuickAckEnq] = useState<ImsEnquiry | null>(null);
  const [quickQuoteEnq, setQuickQuoteEnq] = useState<ImsEnquiry | null>(null);
  const [quickLostEnq, setQuickLostEnq] = useState<ImsEnquiry | null>(null);

  const loadList = useCallback(async () => {
    const [m, res] = await Promise.all([
      imsEnquiries.meta(),
      imsEnquiries.list({
        bucket: bucket === "all" ? undefined : bucket,
        source: sourceFilter || undefined,
        ownerUserId: ownerFilter || undefined,
        q: search.trim() || undefined,
      }),
    ]);
    return { m, res };
  }, [bucket, sourceFilter, ownerFilter, search]);

  const refresh = useCallback(() => {
    void loadList()
      .then(({ m, res }) => {
        setMeta(m);
        setEnquiries(res.enquiries);
        setKpis(res.kpis);
      })
      .catch((err) => {
        toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Failed to load enquiries" });
      });
  }, [loadList, toast]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void loadList()
      .then(({ m, res }) => {
        if (!alive) return;
        setMeta(m);
        setEnquiries(res.enquiries);
        setKpis(res.kpis);
      })
      .catch((err) => {
        if (!alive) return;
        toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Failed to load enquiries" });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [loadList, toast]);

  useEffect(() => {
    if (tab !== "analytics") return;
    let alive = true;
    imsEnquiries
      .analytics()
      .then((a) => alive && setAnalytics(a))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tab, enquiries.length]);

  const handleMoveStage = async (enq: ImsEnquiry, toStage: EnquiryStage) => {
    if (toStage === "quoted") {
      setQuickQuoteEnq(enq);
      return;
    }
    if (toStage === "lost" || toStage === "disqualified") {
      setQuickLostEnq(enq);
      return;
    }
    if (toStage === "acknowledged" && (enq.ackStatus === "pending" || enq.ackStatus === "failed")) {
      setQuickAckEnq(enq);
      return;
    }
    try {
      await imsEnquiries.update(enq.id, { stage: toStage });
      toast.show({ tone: "emerald", title: `${enq.enquiryNo} moved to ${STAGE_META[toStage].label}` });
      refresh();
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Could not move enquiry" });
    }
  };

  const columns: BosColumn<ImsEnquiry>[] = [
    {
      key: "enquiryNo",
      header: "Enquiry",
      cell: (e) => (
        <button type="button" onClick={() => setSelectedId(e.id)} style={{ all: "unset", cursor: "pointer", display: "grid", gap: 2 }}>
          <span className="ims-mono ims-strong">{e.enquiryNo}</span>
          <small className="ims-faint">{e.createdAt ? timeAgo(e.createdAt) : ""}</small>
        </button>
      ),
    },
    {
      key: "customer",
      header: "Customer & Subject",
      cell: (e) => (
        <button type="button" onClick={() => setSelectedId(e.id)} style={{ all: "unset", cursor: "pointer", display: "grid", gap: 2, textAlign: "left" }}>
          <span className="ims-strong">{e.customer.company || e.customer.name}</span>
          <small style={{ color: "var(--bos-text-muted)" }}>
            {e.subject}
            {e.customer.phone ? ` · ${e.customer.phone}` : ""}
          </small>
        </button>
      ),
    },
    {
      key: "source",
      header: "Source",
      cell: (e) => {
        const sm = SOURCE_META[e.source];
        return (
          <span className="ims-cell-stack">
            <span>
              {sm.icon} {sm.label}
            </span>
            {e.subSource || e.campaignName ? <small>{e.subSource || e.campaignName}</small> : null}
          </span>
        );
      },
    },
    {
      key: "ack",
      header: "Ack / SLA",
      cell: (e) => {
        const ai = ACK_STATUS_META[e.ackStatus];
        return (
          <span className="ims-cell-stack" style={{ gap: 3 }}>
            <Badge tone={ai.tone}>{ai.label}</Badge>
            {e.sla.ackSlaState === "breached" ? (
              <small style={{ color: "var(--bos-coral)", fontWeight: 600 }}>SLA breached</small>
            ) : e.sla.ackMinutesRemaining != null && e.ackStatus === "pending" ? (
              <small className="ims-faint">{e.sla.ackMinutesRemaining}m left</small>
            ) : null}
          </span>
        );
      },
    },
    {
      key: "stage",
      header: "Stage",
      cell: (e) => {
        const sm = STAGE_META[e.stage];
        return (
          <span className="ims-cell-stack" style={{ gap: 3 }}>
            <Badge tone={sm.tone}>{sm.label}</Badge>
            {e.primaryQuoteNo ? (
              <small className="ims-mono" style={{ color: "var(--bos-emerald)" }}>
                📑 {e.primaryQuoteNo}
              </small>
            ) : null}
          </span>
        );
      },
    },
    {
      key: "score",
      header: "Score",
      cell: (e) => (
        <Badge tone={TEMP_META[e.temperature].tone}>
          {TEMP_META[e.temperature].emoji} {e.leadScore}
        </Badge>
      ),
    },
    {
      key: "value",
      header: "Est. Value",
      align: "right",
      cell: (e) => (e.estimatedValue > 0 ? <span className="ims-strong">{inr(e.estimatedValue)}</span> : <span className="ims-faint">—</span>),
    },
    {
      key: "owner",
      header: "Owner",
      cell: (e) => (
        <span className="ims-cell-stack">
          <span>{e.ownerName || "Unassigned"}</span>
          <small>{PRIORITY_META[e.priority].label}</small>
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      cell: (e) => (
        <div className="ims-row" style={{ gap: 4, justifyContent: "flex-end" }}>
          {(e.ackStatus === "pending" || e.ackStatus === "failed") && !["quoted", "lost", "disqualified"].includes(e.stage) ? (
            <Button size="sm" variant="secondary" onClick={() => setQuickAckEnq(e)}>
              Ack
            </Button>
          ) : null}
          {!["quoted", "lost", "disqualified"].includes(e.stage) ? (
            <Button size="sm" variant="ghost" onClick={() => setQuickQuoteEnq(e)}>
              Quote
            </Button>
          ) : null}
          <Button size="sm" variant="primary" onClick={() => setSelectedId(e.id)}>
            Open
          </Button>
        </div>
      ),
    },
  ];

  return (
    <RequirePerm perm={["enquiries", "quotations", "sales", "field"]} what="enquiries">
      <Stack className="ims-crm-skin">
        {selectedId ? (
          <EnquiryDetailWorkspace
            enquiryId={selectedId}
            meta={meta}
            onBack={() => {
              setSelectedId(null);
              refresh();
            }}
            onEdit={(enq) => {
              setEditing(enq);
              setFormOpen(true);
            }}
            onOpenOther={(id) => setSelectedId(id)}
            onChanged={refresh}
          />
        ) : (
          <>
            <PageHeader
              title="Enquiries"
              sub="Omnichannel enquiry lifecycle — capture from Website, Phone, WhatsApp, Social & Campaigns, auto-acknowledge with SLA tracking, log follow-ups & site visits, and close by raising or linking an IMS Quotation."
              actions={
                <div className="ims-row" style={{ gap: 8 }}>
                  <Button size="sm" variant="secondary" onClick={() => setTab("capture")}>
                    🔌 Webhooks & Capture
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!enquiries.length}
                    onClick={() => {
                      const csv = buildEnquiriesCsv(enquiries);
                      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `enquiries-${new Date().toISOString().slice(0, 10)}.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                      toast.show({ tone: "emerald", title: `Exported ${enquiries.length} enquiries to CSV` });
                    }}
                  >
                    ⬇ Export CSV
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => navigate("settings", "enquiries")}>
                    ⚙ Settings
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setEditing(null);
                      setFormOpen(true);
                    }}
                  >
                    ＋ New Enquiry
                  </Button>
                </div>
              }
            />

            {/* Top KPI Ribbon */}
            {kpis ? (
              <div className="ims-enq-kpis">
                <KpiCard label="Open Enquiries" value={String(kpis.open)} delta={`${inr(kpis.pipelineValue)} pipeline`} deltaTone="info" valueTone="blue" />
                <KpiCard
                  label="Needs Ack"
                  value={String(kpis.needsAck)}
                  delta={kpis.ackBreached > 0 ? `${kpis.ackBreached} SLA breached` : "Within SLA"}
                  deltaTone={kpis.ackBreached > 0 ? "down" : kpis.needsAck > 0 ? "warn" : "up"}
                  valueTone={kpis.ackBreached > 0 ? "coral" : kpis.needsAck > 0 ? "amber" : "emerald"}
                />
                <KpiCard
                  label="Follow-ups Due"
                  value={String(kpis.followupOverdue + kpis.followupToday)}
                  delta={kpis.followupOverdue > 0 ? `${kpis.followupOverdue} overdue` : `${kpis.followupToday} today`}
                  deltaTone={kpis.followupOverdue > 0 ? "down" : "info"}
                  valueTone={kpis.followupOverdue > 0 ? "coral" : "blue"}
                />
                <KpiCard label="Site Visits Active" value={String(kpis.siteVisit)} delta={`${kpis.hot} hot leads`} deltaTone="warn" valueTone="amber" />
                <KpiCard
                  label="Closed — Quoted"
                  value={String(kpis.quoted)}
                  delta={kpis.total ? `${Math.round((kpis.quoted / kpis.total) * 100)}% conversion` : "0%"}
                  deltaTone="up"
                  valueTone="emerald"
                />
                <KpiCard label="Quoted Value" value={inr(kpis.quotedValue)} delta={`${kpis.lost} lost`} deltaTone="muted" valueTone="emerald" />
              </div>
            ) : null}

            <SubTabs
              label="Enquiry workspace views"
              value={tab}
              onChange={setTab}
              options={[
                { value: "pipeline", label: `Pipeline Board (${kpis?.open ?? enquiries.length})` },
                { value: "list", label: `Enquiry Register (${enquiries.length})` },
                {
                  value: "desk",
                  label: `Ack & Follow-up Desk${kpis && kpis.needsAck + kpis.followupOverdue > 0 ? ` (${kpis.needsAck + kpis.followupOverdue})` : ""}`,
                },
                { value: "analytics", label: "Analytics & Attribution" },
                { value: "capture", label: "Capture & Webhooks" },
              ]}
            />

            {/* Shared Filter Bar (for Pipeline, Register, Desk) */}
            {tab === "pipeline" || tab === "list" || tab === "desk" ? (
              <div className="bos-stack" style={{ gap: 8 }}>
                <div className="ims-enq-buckets">
                  {(
                    [
                      ["all", `All (${kpis?.total ?? 0})`],
                      ["open", `Open (${kpis?.open ?? 0})`],
                      ["needs_ack", `Needs Ack (${kpis?.needsAck ?? 0})`],
                      ["overdue", `Overdue (${kpis?.followupOverdue ?? 0})`],
                      ["today", `Due Today (${kpis?.followupToday ?? 0})`],
                      ["site_visit", `Site Visit (${kpis?.siteVisit ?? 0})`],
                      ["hot", `🔥 Hot (${kpis?.hot ?? 0})`],
                      ["quoted", `Quoted (${kpis?.quoted ?? 0})`],
                      ["lost", `Lost (${kpis?.lost ?? 0})`],
                    ] as const
                  ).map(([key, label]) => (
                    <FilterChip key={key} active={bucket === key} onClick={() => setBucket(key)}>
                      {label}
                    </FilterChip>
                  ))}
                </div>

                <div className="ims-enq-filters">
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search enquiry no, customer, company, phone, subject, campaign…"
                    style={{ flex: "1 1 240px" }}
                  />
                  <Select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} style={{ width: 175 }}>
                    <option value="">All Sources</option>
                    {(meta?.enquirySettings.enabledSources?.length
                      ? meta.enquirySettings.enabledSources
                      : (Object.keys(SOURCE_META) as EnquirySource[])
                    ).map((s) => (
                      <option key={s} value={s}>
                        {SOURCE_META[s].icon} {SOURCE_META[s].label}
                      </option>
                    ))}
                  </Select>
                  <Select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} style={{ width: 175 }}>
                    <option value="">All Owners</option>
                    <option value="mine">Assigned to Me</option>
                    <option value="unassigned">Unassigned</option>
                    {(meta?.team ?? []).map((m) => (
                      <option key={m.userId} value={String(m.userId)}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            ) : null}

            {loading ? (
              <LoadingBlock />
            ) : tab === "pipeline" ? (
              enquiries.length ? (
                <EnquiryPipelineBoard
                  enquiries={enquiries}
                  enableSiteVisits={meta?.enquirySettings.enableSiteVisits ?? true}
                  onOpen={(e) => setSelectedId(e.id)}
                  onMoveStage={(e, st) => void handleMoveStage(e, st)}
                />
              ) : (
                <EmptyState
                  glyph="📩"
                  title="No enquiries match this filter"
                  actions={
                    <Button
                      variant="primary"
                      onClick={() => {
                        setEditing(null);
                        setFormOpen(true);
                      }}
                    >
                      Create First Enquiry
                    </Button>
                  }
                >
                  Capture enquiries manually or connect your Website, WhatsApp & Campaigns under “Capture & Webhooks”.
                </EmptyState>
              )
            ) : tab === "list" ? (
              enquiries.length ? (
                <DataTable columns={columns} rows={enquiries} rowKey={(r) => r.id} />
              ) : (
                <EmptyState
                  glyph="📩"
                  title="No enquiries found"
                  actions={
                    <Button
                      variant="primary"
                      onClick={() => {
                        setEditing(null);
                        setFormOpen(true);
                      }}
                    >
                      New Enquiry
                    </Button>
                  }
                >
                  Try clearing your filters or create a new enquiry.
                </EmptyState>
              )
            ) : tab === "desk" ? (
              <EnquiryActionDesk
                enquiries={enquiries}
                onOpen={(e) => setSelectedId(e.id)}
                onQuickAck={(e) => setQuickAckEnq(e)}
                onQuickQuote={(e) => setQuickQuoteEnq(e)}
              />
            ) : tab === "analytics" ? (
              <EnquiryAnalyticsView analytics={analytics} />
            ) : (
              <EnquiryCaptureHub
                meta={meta}
                onRotated={refresh}
                onOpenSettings={() => navigate("settings", "enquiries")}
                onTestCaptured={(id) => {
                  refresh();
                  setSelectedId(id);
                }}
              />
            )}
          </>
        )}

        {/* Create / Edit Dialog */}
        <EnquiryFormDialog
          open={formOpen}
          onClose={() => setFormOpen(false)}
          editing={editing}
          team={meta?.team ?? []}
          settings={meta?.enquirySettings}
          onOpenExisting={(id) => setSelectedId(id)}
          onSaved={(saved, isNew) => {
            toast.show({
              tone: "emerald",
              title: isNew ? `Created enquiry ${saved.enquiryNo}` : `Updated ${saved.enquiryNo}`,
            });
            refresh();
            setSelectedId(saved.id);
          }}
        />

        {/* Quick Modals from Pipeline / Register / Desk */}
        {quickAckEnq ? (
          <AcknowledgeModal
            open
            onClose={() => setQuickAckEnq(null)}
            enquiry={quickAckEnq}
            meta={meta}
            onDone={(updated, delivery) => {
              toast.show({ tone: "emerald", title: `Acknowledged ${updated.enquiryNo}`, description: delivery.hint || `Via ${delivery.via}` });
              refresh();
            }}
          />
        ) : null}

        {quickQuoteEnq ? (
          <LinkQuotationModal
            open
            onClose={() => setQuickQuoteEnq(null)}
            enquiry={quickQuoteEnq}
            defaultCloseEnquiry={meta?.enquirySettings.autoCloseOnQuotation ?? true}
            onCreated={(res) => {
              toast.show({ tone: "emerald", title: `Created quotation ${res.quoteNo}` });
              refresh();
              navigate("quotations", `open:${res.quotationId}`);
            }}
            onLinked={(res) => {
              toast.show({ tone: "emerald", title: `Linked ${res.quoteNo} & closed ${res.enquiry.enquiryNo}` });
              refresh();
            }}
          />
        ) : null}

        {quickLostEnq ? (
          <CloseLostModal
            open
            onClose={() => setQuickLostEnq(null)}
            enquiry={quickLostEnq}
            lostReasons={meta?.enquirySettings.lostReasons ?? ["Price / budget mismatch", "Went with competitor", "Other"]}
            onClosed={(updated) => {
              toast.show({ tone: "amber", title: `Closed ${updated.enquiryNo} as ${updated.stage}` });
              refresh();
            }}
          />
        ) : null}
      </Stack>
    </RequirePerm>
  );
}
