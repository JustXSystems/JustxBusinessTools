"use client";

import { useState } from "react";
import {
  Alert,
  Badge,
  BarChart,
  Button,
  ChartCard,
  DonutChart,
  EmptyState,
  Kanban,
  KpiCard,
  WidgetCard,
  useToast,
  type BosKanbanColumn,
} from "@/components/bos";
import { apiUrl } from "@/lib/api-base";
import {
  ACK_STATUS_META,
  imsEnquiries,
  PIPELINE_STAGES,
  SOURCE_META,
  STAGE_META,
  TEMP_META,
  waHref,
  type EnquirySource,
  type EnquiryStage,
  type ImsEnquiry,
  type ImsEnquiryAnalytics,
  type ImsEnquiryMeta,
} from "@/lib/ims/enquiries";
import { inr, timeAgo } from "@/lib/ims/format";

/* ---------- 1. Pipeline Kanban View ---------- */

export function EnquiryPipelineBoard({
  enquiries,
  enableSiteVisits = true,
  onOpen,
  onMoveStage,
}: {
  enquiries: ImsEnquiry[];
  enableSiteVisits?: boolean;
  onOpen: (enq: ImsEnquiry) => void;
  onMoveStage: (enq: ImsEnquiry, toStage: EnquiryStage) => void;
}) {
  const byId = new Map(enquiries.map((e) => [e.id, e]));
  const visibleStages = enableSiteVisits
    ? PIPELINE_STAGES
    : PIPELINE_STAGES.filter((st) => st !== "site_visit_scheduled" && st !== "site_visit_done");

  const columns: BosKanbanColumn[] = visibleStages.map((st) => {
    const info = STAGE_META[st];
    const list = enquiries.filter((e) => e.stage === st);
    return {
      id: st,
      title: info.short,
      dot: info.dot,
      cards: list.map((e) => {
        const src = SOURCE_META[e.source];
        const temp = TEMP_META[e.temperature];
        return {
          id: e.id,
          title: (
            <button
              type="button"
              onClick={() => onOpen(e)}
              style={{
                all: "unset",
                cursor: "pointer",
                display: "grid",
                gap: 3,
                width: "100%",
              }}
            >
              <span className="ims-between" style={{ gap: 6 }}>
                <span className="ims-mono" style={{ fontSize: 11, color: "var(--bos-text-muted)" }}>
                  {e.enquiryNo}
                </span>
                <span style={{ fontSize: 11, fontWeight: 700 }}>
                  {temp.emoji} {e.leadScore}
                </span>
              </span>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{e.customer.company || e.customer.name}</span>
              <span style={{ fontSize: 12, color: "var(--bos-text-muted)" }}>{e.subject}</span>
            </button>
          ),
          tag: (
            <Badge
              tone={
                e.ackStatus === "pending" || e.ackStatus === "failed"
                  ? e.sla.ackSlaState === "breached"
                    ? "coral"
                    : "amber"
                  : e.primaryQuoteNo
                    ? "emerald"
                    : "neutral"
              }
            >
              {e.ackStatus === "pending" || e.ackStatus === "failed"
                ? e.sla.ackSlaState === "breached"
                  ? "Ack SLA Breached"
                  : "Needs Ack"
                : e.primaryQuoteNo
                  ? `📑 ${e.primaryQuoteNo}`
                  : `${src.icon} ${src.label}`}
            </Badge>
          ),
          people: <span className="ims-faint" style={{ fontSize: 11.5 }}>{e.ownerName || "Unassigned"}</span>,
          due: e.estimatedValue > 0 ? inr(e.estimatedValue) : e.createdAt ? timeAgo(e.createdAt) : undefined,
        };
      }),
    };
  });

  return (
    <Kanban
      columns={columns}
      aria-label="Enquiry pipeline board"
      onMove={(cardId, _from, toCol) => {
        const enq = byId.get(cardId);
        if (enq) onMoveStage(enq, toCol as EnquiryStage);
      }}
    />
  );
}

/* ---------- 2. TeleCRM-Style Ack & Follow-up Calling Desk ---------- */

export function EnquiryActionDesk({
  enquiries,
  onOpen,
  onQuickAck,
  onQuickQuote,
}: {
  enquiries: ImsEnquiry[];
  onOpen: (enq: ImsEnquiry) => void;
  onQuickAck: (enq: ImsEnquiry) => void;
  onQuickQuote: (enq: ImsEnquiry) => void;
}) {
  const openOnly = enquiries.filter((e) => !["quoted", "won", "lost", "disqualified"].includes(e.stage));
  const needsAck = openOnly
    .filter((e) => e.ackStatus === "pending" || e.ackStatus === "failed")
    .sort((a, b) => (a.sla.ackMinutesRemaining ?? 9999) - (b.sla.ackMinutesRemaining ?? 9999));
  const overdueFu = openOnly.filter((e) => e.sla.followupOverdue);
  const readyOrToday = openOnly.filter(
    (e) => !e.sla.followupOverdue && (e.sla.followupDueToday || e.stage === "site_visit_done" || e.stage === "site_visit_scheduled"),
  );

  const renderCard = (e: ImsEnquiry, mode: "ack" | "overdue" | "today") => {
    const src = SOURCE_META[e.source];
    return (
      <div key={e.id} className="ims-enq-desk-card">
        <div className="ims-between" style={{ gap: 6 }}>
          <button type="button" onClick={() => onOpen(e)} style={{ all: "unset", cursor: "pointer" }}>
            <span className="ims-mono ims-strong" style={{ fontSize: 12 }}>
              {e.enquiryNo}
            </span>{" "}
            <span className="ims-strong" style={{ fontSize: 13.5 }}>
              · {e.customer.company || e.customer.name}
            </span>
          </button>
          <Badge tone={TEMP_META[e.temperature].tone}>
            {TEMP_META[e.temperature].emoji} {e.leadScore}
          </Badge>
        </div>

        <div style={{ fontSize: 12.5 }}>{e.subject}</div>

        <div className="ims-row" style={{ gap: 6, flexWrap: "wrap", fontSize: 11.5 }}>
          <Badge tone="neutral">
            {src.icon} {src.label}
          </Badge>
          <Badge tone={STAGE_META[e.stage].tone}>{STAGE_META[e.stage].short}</Badge>
          {mode === "ack" && e.sla.ackMinutesRemaining != null ? (
            <Badge tone={e.sla.ackSlaState === "breached" ? "coral" : "amber"}>
              {e.sla.ackMinutesRemaining < 0 ? `${Math.abs(e.sla.ackMinutesRemaining)}m overdue` : `${e.sla.ackMinutesRemaining}m left`}
            </Badge>
          ) : null}
          {e.estimatedValue > 0 ? <span className="ims-faint">{inr(e.estimatedValue)}</span> : null}
        </div>

        {e.nextAction ? <div className="ims-faint" style={{ fontSize: 12 }}>Next: {e.nextAction}</div> : null}

        <div className="ims-enq-quick-actions">
          {mode === "ack" ? (
            <Button size="sm" variant="primary" onClick={() => onQuickAck(e)}>
              ✅ Acknowledge
            </Button>
          ) : e.stage === "site_visit_done" ? (
            <Button size="sm" variant="primary" onClick={() => onQuickQuote(e)}>
              📑 Raise Quote
            </Button>
          ) : (
            <Button size="sm" variant="primary" onClick={() => onOpen(e)}>
              Open & Log Call
            </Button>
          )}
          {e.customer.phone ? (
            <>
              <a className="bos-btn bos-btn-secondary bos-btn-sm" href={`tel:${e.customer.phone}`}>
                📞 Call
              </a>
              <a
                className="bos-btn bos-btn-secondary bos-btn-sm"
                href={waHref(e.customer.phone, `Hello ${e.customer.name}, following up on your enquiry ${e.enquiryNo}.`)}
                target="_blank"
                rel="noreferrer"
              >
                💬 WA
              </a>
            </>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="ims-enq-desk-grid">
      <WidgetCard title="1. Needs Acknowledgement (SLA)" note={`${needsAck.length}`}>
        {needsAck.length ? (
          <div className="bos-stack" style={{ gap: 10 }}>
            {needsAck.map((e) => renderCard(e, "ack"))}
          </div>
        ) : (
          <EmptyState glyph="✓" title="Zero pending acknowledgements">
            Every enquiry has been acknowledged by IMS or its parent system.
          </EmptyState>
        )}
      </WidgetCard>

      <WidgetCard title="2. Overdue Follow-ups" note={`${overdueFu.length}`}>
        {overdueFu.length ? (
          <div className="bos-stack" style={{ gap: 10 }}>
            {overdueFu.map((e) => renderCard(e, "overdue"))}
          </div>
        ) : (
          <EmptyState glyph="✓" title="No overdue callbacks">
            You're completely on top of customer follow-ups.
          </EmptyState>
        )}
      </WidgetCard>

      <WidgetCard title="3. Today's Calls, Visits & Ready to Quote" note={`${readyOrToday.length}`}>
        {readyOrToday.length ? (
          <div className="bos-stack" style={{ gap: 10 }}>
            {readyOrToday.map((e) => renderCard(e, "today"))}
          </div>
        ) : (
          <EmptyState glyph="📅" title="Nothing scheduled for today">
            Pick an open enquiry from the Pipeline or Register to schedule your next touchpoint.
          </EmptyState>
        )}
      </WidgetCard>
    </div>
  );
}

/* ---------- 3. Analytics & Source Attribution View ---------- */

export function EnquiryAnalyticsView({ analytics }: { analytics: ImsEnquiryAnalytics | null }) {
  if (!analytics) {
    return (
      <WidgetCard title="Enquiry Analytics">
        <p className="ims-faint">Loading conversion funnel & source attribution…</p>
      </WidgetCard>
    );
  }
  const s = analytics.summary;
  const maxFunnel = Math.max(1, analytics.funnel[0]?.count ?? 1);

  return (
    <div className="bos-stack" style={{ gap: 16 }}>
      <div className="ims-enq-kpis">
        <KpiCard label="Total Enquiries" value={String(s.total)} delta={`${s.open} open`} deltaTone="info" valueTone="blue" />
        <KpiCard label="Acknowledgement Rate" value={`${s.ackRate}%`} delta={s.parentAcked ? `${s.parentAcked} by parent` : `${s.acked} ack'd`} deltaTone="up" valueTone="emerald" />
        <KpiCard label="Quote Conversion" value={`${s.conversionRate}%`} delta={`${s.quoted} quoted`} deltaTone="up" valueTone="emerald" />
        <KpiCard label="Avg Ack Response" value={s.avgAckMinutes != null ? `${s.avgAckMinutes} min` : "—"} delta="IMS-sent acks" deltaTone="info" valueTone="blue" />
        <KpiCard label="Avg Days to Quote" value={s.avgDaysToQuote != null ? `${s.avgDaysToQuote} d` : "—"} delta={`${s.visited} site visits`} deltaTone="warn" valueTone="amber" />
        <KpiCard label="Quoted Value" value={inr(s.quotedValue)} delta={`Open: ${inr(s.openPipelineValue)}`} deltaTone="up" valueTone="emerald" />
      </div>

      <div className="ims-enq-detail-grid">
        <ChartCard title="Enquiry Lifecycle Conversion Funnel" delta="Captured → Acknowledged → Analyzed → Site Visit → Closed (Quoted)" deltaTone="muted">
          <div className="ims-enq-funnel">
            {analytics.funnel.map((step) => {
              const pct = Math.round((step.count / maxFunnel) * 100);
              return (
                <div key={step.key} className="ims-enq-funnel-row">
                  <span style={{ fontWeight: 600 }}>{step.label}</span>
                  <div className="ims-enq-funnel-track">
                    <div className="ims-enq-funnel-fill" style={{ width: `${Math.max(step.count > 0 ? 4 : 0, pct)}%` }} />
                  </div>
                  <span className="ims-mono" style={{ textAlign: "right", fontWeight: 600 }}>
                    {step.count} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </ChartCard>

        <ChartCard title="Stage Distribution" center delta={`${s.total} total enquiries`} deltaTone="muted">
          {analytics.byStage.some((x) => x.count > 0) ? (
            <DonutChart
              ariaLabel="Stage distribution"
              centerValue={s.total}
              centerLabel="Enquiries"
              rounded
              segments={analytics.byStage
                .filter((x) => x.count > 0)
                .map((x) => ({
                  label: STAGE_META[x.stage as EnquiryStage]?.short ?? x.stage,
                  value: x.count,
                  tone: STAGE_META[x.stage as EnquiryStage]?.tone === "emerald" ? "emerald" : STAGE_META[x.stage as EnquiryStage]?.tone === "coral" ? "coral" : STAGE_META[x.stage as EnquiryStage]?.tone === "amber" ? "amber" : "blue",
                }))}
            />
          ) : (
            <p className="ims-faint">No enquiries yet.</p>
          )}
        </ChartCard>
      </div>

      <WidgetCard title="Source Attribution & ROI (Meritto / LeadSquared style)">
        {analytics.bySource.length ? (
          <div style={{ overflowX: "auto" }}>
            <table className="ims-q-line-table">
              <thead>
                <tr>
                  <th>Source Channel</th>
                  <th>Enquiries</th>
                  <th>Ack'd</th>
                  <th>Site Visits</th>
                  <th>Quoted</th>
                  <th>Conv %</th>
                  <th>Lost</th>
                  <th>Total Value</th>
                  <th>Quoted Value</th>
                </tr>
              </thead>
              <tbody>
                {analytics.bySource.map((row) => {
                  const sm = SOURCE_META[row.source as EnquirySource] ?? { icon: "📌", label: row.source };
                  const conv = row.total ? Math.round((row.quoted / row.total) * 100) : 0;
                  return (
                    <tr key={row.source}>
                      <td className="ims-strong">
                        {sm.icon} {sm.label}
                      </td>
                      <td>{row.total}</td>
                      <td>{row.acked}</td>
                      <td>{row.visited}</td>
                      <td>
                        <Badge tone="emerald">{row.quoted}</Badge>
                      </td>
                      <td className="ims-strong">{conv}%</td>
                      <td>{row.lost}</td>
                      <td>{inr(row.value)}</td>
                      <td className="ims-strong">{inr(row.quotedValue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="ims-faint">Capture enquiries across channels to compare conversion ROI.</p>
        )}
      </WidgetCard>

      <div className="ims-enq-detail-grid">
        <WidgetCard title="Team Leaderboard">
          {analytics.byOwner.length ? (
            <div style={{ overflowX: "auto" }}>
              <table className="ims-q-line-table">
                <thead>
                  <tr>
                    <th>Owner</th>
                    <th>Total</th>
                    <th>Open</th>
                    <th>Pending Ack</th>
                    <th>Quoted</th>
                    <th>Pipeline Value</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.byOwner.map((o) => (
                    <tr key={o.ownerName}>
                      <td className="ims-strong">{o.ownerName}</td>
                      <td>{o.total}</td>
                      <td>{o.open}</td>
                      <td>{o.pendingAck > 0 ? <Badge tone="amber">{o.pendingAck}</Badge> : "0"}</td>
                      <td>
                        <Badge tone="emerald">{o.quoted}</Badge>
                      </td>
                      <td>{inr(o.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="ims-faint">No assigned enquiries yet.</p>
          )}
        </WidgetCard>

        <ChartCard title="Loss Reason Intelligence" delta="Why enquiries did not convert" deltaTone="muted">
          {analytics.lostReasons.length ? (
            <BarChart
              ariaLabel="Loss reasons"
              tone="blue"
              data={analytics.lostReasons.slice(0, 6).map((r) => ({
                label: r.reason.slice(0, 14),
                value: r.count,
              }))}
            />
          ) : (
            <p className="ims-faint">No lost enquiries recorded yet.</p>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

/* ---------- 4. Omnichannel Capture & Webhooks Hub ---------- */

export function EnquiryCaptureHub({
  meta,
  onRotated,
  onTestCaptured,
  onOpenSettings,
}: {
  meta: ImsEnquiryMeta | null;
  onRotated: () => void;
  onTestCaptured: (id: string) => void;
  onOpenSettings?: () => void;
}) {
  const toast = useToast();
  const [rotating, setRotating] = useState(false);
  const [testing, setTesting] = useState(false);
  const [simParentAck, setSimParentAck] = useState(false);

  const token = meta?.enquirySettings.captureToken || "";
  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-domain.com";
  const endpoint = token ? `${origin}${apiUrl(`/api/public/ims-enquiry/${token}`)}` : "";

  const sampleJson = JSON.stringify(
    {
      customerName: "Ananya Sharma",
      customerCompany: "GreenGrid Textiles",
      customerPhone: "+91 98450 11223",
      customerEmail: "ananya@greengrid.in",
      customerCity: "Bengaluru",
      customerState: "Karnataka",
      subject: "50kW Rooftop Solar Plant Enquiry",
      category: "solar",
      engagement: "epc",
      source: "website",
      subSource: "Contact Us Form",
      campaignName: "Q4 Industrial Solar",
      parentSystem: "Company Website",
      parentAcknowledged: simParentAck,
      externalRefId: `WEB-${Date.now().toString(36).toUpperCase()}`,
      estimatedValue: 1850000,
      requirements: "Looking for turnkey 50kW grid-tie rooftop solar installation with net metering.",
    },
    null,
    2,
  );

  const curlSnippet = `curl -X POST "${endpoint}" \\\n  -H "Content-Type: application/json" \\\n  -d '${sampleJson.replace(/\n/g, " ")}'`;

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast.show({ tone: "emerald", title: `${label} copied to clipboard` });
    } catch {
      toast.show({ tone: "amber", title: "Copy failed — select and copy manually" });
    }
  };

  const rotateToken = async () => {
    if (!window.confirm("Rotate capture token? Existing website forms & webhooks using the old URL will need the new URL.")) return;
    setRotating(true);
    try {
      await imsEnquiries.rotateCaptureToken();
      toast.show({ tone: "emerald", title: "Capture webhook token rotated" });
      onRotated();
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Failed to rotate token" });
    } finally {
      setRotating(false);
    }
  };

  const runLiveTest = async () => {
    if (!endpoint) return;
    setTesting(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: sampleJson,
      });
      const data = (await res.json()) as { id?: string; enquiryNo?: string; ackStatus?: string; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      toast.show({
        tone: "emerald",
        title: `Live test captured ${data.enquiryNo}`,
        description: `Ack status: ${ACK_STATUS_META[(data.ackStatus as keyof typeof ACK_STATUS_META) || "pending"]?.label ?? data.ackStatus}`,
      });
      if (data.id) onTestCaptured(data.id);
    } catch (err) {
      toast.show({ tone: "coral", title: err instanceof Error ? err.message : "Test capture failed" });
    } finally {
      setTesting(false);
    }
  };

  const webhookEnabled = meta?.enquirySettings.allowPublicWebhook ?? true;

  const htmlFormSnippet = `<form id="ims-enquiry-form">
  <input name="customerName" placeholder="Your Name" required />
  <input name="phone" placeholder="Phone / WhatsApp" required />
  <input name="email" type="email" placeholder="Email" />
  <input name="subject" placeholder="Requirement" required />
  <textarea name="requirements" placeholder="Tell us more..."></textarea>
  <button type="submit">Submit Enquiry</button>
</form>
<script>
document.getElementById("ims-enquiry-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  const res = await fetch("${endpoint || "https://your-domain/api/public/ims-enquiry/YOUR_TOKEN"}", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...fd, source: "website", parentSystem: "Company Website", parentAcknowledged: false })
  });
  const data = await res.json();
  alert(res.ok ? "Thank you! Ref: " + data.enquiryNo : (data.error || "Could not submit"));
  if (res.ok) e.target.reset();
});
</script>`;

  return (
    <div className="bos-stack" style={{ gap: 16 }}>
      {!webhookEnabled ? (
        <Alert tone="amber" title="Public Capture Webhook is Currently Paused">
          <div className="ims-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <span>External leads posted to this URL will receive 403 until re-enabled in IMS Settings → Enquiries.</span>
            {onOpenSettings ? (
              <Button size="sm" variant="secondary" onClick={onOpenSettings}>
                Open Enquiry Settings
              </Button>
            ) : null}
          </div>
        </Alert>
      ) : null}

      <Alert tone="blue" title="Omnichannel Intake — Zero Missed Enquiries, Zero Double Acknowledgements">
        Point your Company Website form, WhatsApp Business webhook, Meta / Google Lead Ads (via Zapier, Make, or n8n), IVR call system, or IndiaMART/JustDial connector to this endpoint. Pass <code>"parentAcknowledged": true</code> when the parent system already replied, or <code>false</code> so IMS automatically acknowledges (or flags it in your SLA queue).
      </Alert>

      <WidgetCard
        title="Public Enquiry Capture Webhook Endpoint"
        note={
          <div className="ims-row" style={{ gap: 6 }}>
            <Button size="sm" variant="secondary" onClick={() => void copyText(endpoint, "Webhook URL")} disabled={!endpoint}>
              Copy URL
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void rotateToken()} disabled={rotating}>
              {rotating ? "Rotating…" : "Rotate Token"}
            </Button>
          </div>
        }
      >
        <div className="bos-stack" style={{ gap: 10 }}>
          <div className="ims-enq-code">{endpoint || "Provisioning capture token…"}</div>
          <div className="ims-between" style={{ flexWrap: "wrap", gap: 10 }}>
            <label className="ims-row" style={{ gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={simParentAck} onChange={(e) => setSimParentAck(e.target.checked)} />
              Simulate <code>parentAcknowledged: true</code> (already acknowledged by website)
            </label>
            <Button size="sm" variant="primary" disabled={testing || !endpoint} onClick={() => void runLiveTest()}>
              {testing ? "Sending Test Enquiry…" : "⚡ Send Live Test Enquiry"}
            </Button>
          </div>
        </div>
      </WidgetCard>

      <div className="ims-enq-detail-grid">
        <WidgetCard
          title="JSON Payload Schema (Flexible Field Aliases Supported)"
          note={
            <Button size="sm" variant="ghost" onClick={() => void copyText(sampleJson, "Sample JSON")}>
              Copy JSON
            </Button>
          }
        >
          <div className="ims-enq-code">{sampleJson}</div>
        </WidgetCard>

        <WidgetCard
          title="cURL / Webhook Quick Test"
          note={
            <Button size="sm" variant="ghost" onClick={() => void copyText(curlSnippet, "cURL command")}>
              Copy cURL
            </Button>
          }
        >
          <div className="ims-enq-code">{curlSnippet}</div>
          <div className="ims-faint" style={{ fontSize: 12, marginTop: 10 }}>
            <strong>Idempotency:</strong> Pass <code>externalRefId</code> (e.g. website submission ID or Meta Lead ID) so webhook retries never create duplicates.
            <br />
            <strong>Field aliases accepted:</strong> <code>name</code>/<code>customerName</code>, <code>phone</code>/<code>mobile</code>/<code>whatsapp</code>, <code>email</code>, <code>company</code>, <code>message</code>/<code>requirements</code>, <code>source</code>, <code>utm_source</code>, <code>utm_medium</code>, <code>utm_campaign</code>.
          </div>
        </WidgetCard>
      </div>

      <WidgetCard
        title="Drop-in Website HTML Form Snippet"
        note={
          <Button size="sm" variant="ghost" onClick={() => void copyText(htmlFormSnippet, "HTML form snippet")}>
            Copy HTML
          </Button>
        }
      >
        <div className="ims-enq-code">{htmlFormSnippet}</div>
      </WidgetCard>
    </div>
  );
}
