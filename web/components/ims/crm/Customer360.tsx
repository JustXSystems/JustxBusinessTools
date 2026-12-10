"use client";

import "./crm.css";
import { useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  WidgetCard,
} from "@/components/bos";
import {
  ACCOUNT_TIER_META,
  DECISION_ROLE_META,
  LIFECYCLE_META,
  OPP_STAGE_META,
  SERVICE_STATUS_META,
  imsCrm,
  waReminderText,
  type Customer360,
} from "@/lib/ims/crm";
import { inr, timeAgo } from "@/lib/ims/format";
import { ErrorBlock, LoadingBlock, PageHeader, RequirePerm, Stack, useIms, useImsData } from "../core";
import { PartySelect } from "../shared/pickers";
import { DocumentFlow } from "./DocumentFlow";
import { ContactQuickLinks } from "./shared";

function PanelList({ empty, children }: { empty: string; children: ReactNode }) {
  const items = Array.isArray(children) ? children : children ? [children] : [];
  if (!items.length) return <div className="ims-faint" style={{ fontSize: 13 }}>{empty}</div>;
  return <Stack gap={8}>{children}</Stack>;
}

function Customer360Body({ data, onSwitch }: { data: Customer360; onSwitch: (partyId: string) => void }) {
  const { navigate } = useIms();
  const [switchParty, setSwitchParty] = useState<{ id: string | null; name: string }>({
    id: data.account.partyId,
    name: data.account.name,
  });
  const a = data.account;

  return (
    <Stack gap={16}>
      <div className="ims-crm-360-hero">
        <div>
          <h2>{a.name}</h2>
          <div className="ims-row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            {a.accountTier ? <Badge tone={ACCOUNT_TIER_META[a.accountTier].tone}>{ACCOUNT_TIER_META[a.accountTier].label}</Badge> : null}
            <Badge tone={LIFECYCLE_META[a.lifecycleStage].tone}>{LIFECYCLE_META[a.lifecycleStage].label}</Badge>
            {a.gstin ? <Badge tone="neutral">{a.gstin}</Badge> : null}
            <span className="ims-faint">{[a.city, a.state].filter(Boolean).join(", ")}</span>
          </div>
          <div className="ims-faint" style={{ marginTop: 8, fontSize: 13 }}>
            Owner: {a.accountManagerName || "—"}
            {a.industry ? ` · ${a.industry}` : ""}
            {a.website ? ` · ${a.website}` : ""}
          </div>
        </div>
        <div className="ims-crm-desk-actions" style={{ justifyContent: "flex-end" }}>
          <ContactQuickLinks phone={a.mobile} name={a.contactPerson || a.name} />
          <Button size="sm" variant="secondary" onClick={() => navigate("contacts", `party:${a.partyId}`)}>
            Contacts
          </Button>
          <Button size="sm" variant="secondary" onClick={() => navigate("opportunities", "new")}>
            New opp
          </Button>
          <Button size="sm" variant="secondary" onClick={() => navigate("crmService", `party:${a.partyId}`)}>
            Service
          </Button>
        </div>
      </div>

      <Card interactive={false}>
        <Stack gap={8}>
          <div className="ims-strong">Document flow</div>
          <DocumentFlow links={data.documentFlow} />
        </Stack>
      </Card>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
        <WidgetCard title="Pipeline" note={inr(a.openPipelineValue)}>
          <div className="ims-faint">
            {a.openOpportunityCount} open opps · {a.openEnquiryCount} enquiries
          </div>
        </WidgetCard>
        <WidgetCard title="Receivable" note={inr(data.receivables.outstanding)}>
          <div className="ims-faint" style={{ color: data.receivables.overdue > 0 ? "var(--bos-coral)" : undefined }}>
            Overdue {inr(data.receivables.overdue)}
          </div>
        </WidgetCard>
        <WidgetCard title="Promises" note={String(data.receivables.promises.length)}>
          <div className="ims-faint">Open payment promises</div>
        </WidgetCard>
      </div>

      <div className="ims-crm-360-grid">
        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">AR promises</div>
          <PanelList empty="No open promises">
            {data.receivables.promises.map((p) => (
              <div key={p.id} className="ims-crm-desk-row">
                <div className="ims-between">
                  <span className="ims-strong">{inr(p.amount)}</span>
                  <span className="ims-faint" style={{ fontSize: 12 }}>
                    {p.promiseDate}
                  </span>
                </div>
                {p.note ? <div className="ims-faint" style={{ fontSize: 12.5 }}>{p.note}</div> : null}
                <ContactQuickLinks
                  phone={a.mobile}
                  name={a.contactPerson || a.name}
                  waText={waReminderText("collections", {
                    partyName: a.name,
                    title: `promise ${inr(p.amount)}`,
                    meta: `due ${p.promiseDate}`,
                  })}
                />
              </div>
            ))}
          </PanelList>
          {data.receivables.outstanding > 0 ? (
            <Button size="sm" variant="secondary" onClick={() => navigate("receivables")}>
              Open receivables
            </Button>
          ) : null}
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Contacts</div>
          <PanelList empty="No contacts">
            {data.contacts.map((c) => (
              <div key={c.id} className="ims-crm-desk-row">
                <div className="ims-between">
                  <span className="ims-strong">
                    {c.name}
                    {c.isPrimary ? " · Primary" : ""}
                  </span>
                  {c.decisionRole ? <Badge tone={DECISION_ROLE_META[c.decisionRole].tone}>{DECISION_ROLE_META[c.decisionRole].label}</Badge> : null}
                </div>
                <ContactQuickLinks phone={c.phone} name={c.name} />
              </div>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Enquiries</div>
          <PanelList empty="No enquiries">
            {data.enquiries.map((e) => (
              <button
                key={e.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("enquiries", `open:${e.id}`)}
              >
                <div className="ims-mono" style={{ fontSize: 11 }}>
                  {e.enquiryNo}
                </div>
                <div className="ims-strong" style={{ fontSize: 13 }}>
                  {e.subject}
                </div>
                <div className="ims-faint">
                  {e.stage} · {e.estimatedValue > 0 ? inr(e.estimatedValue) : "—"}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Opportunities</div>
          <PanelList empty="No opportunities">
            {data.opportunities.map((o) => (
              <button
                key={o.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("opportunities", `open:${o.id}`)}
              >
                <div className="ims-between">
                  <span className="ims-strong">{o.name}</span>
                  <Badge tone={OPP_STAGE_META[o.stage].tone}>{OPP_STAGE_META[o.stage].short}</Badge>
                </div>
                <div className="ims-faint">
                  {o.oppNo} · {o.amount > 0 ? inr(o.amount) : "—"}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Quotations</div>
          <PanelList empty="No quotations">
            {data.quotations.map((q) => (
              <button
                key={q.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("quotations", `open:${q.id}`)}
              >
                <div className="ims-strong">{q.quoteNo}</div>
                <div className="ims-faint">
                  {q.status} · {inr(q.grandTotal)}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Sales orders</div>
          <PanelList empty="No sales orders">
            {data.salesOrders.map((s) => (
              <button
                key={s.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("salesOrders", `open:${s.id}`)}
              >
                <div className="ims-strong">{s.soNo}</div>
                <div className="ims-faint">
                  {s.status} · {inr(s.grandTotal)}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">BOMs</div>
          <PanelList empty="No BOM docs">
            {(data.boms ?? []).map((b) => (
              <button
                key={b.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("bom", `open:${b.id}`)}
              >
                <div className="ims-strong">{b.docNo}</div>
                <div className="ims-faint">
                  {b.status} · {b.title || "—"} · {inr(b.grandTotal)}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">BOM DCs</div>
          <PanelList empty="No BOM delivery challans">
            {(data.bomDcs ?? []).map((d) => (
              <button
                key={d.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("bomDc", `open:${d.id}`)}
              >
                <div className="ims-strong">{d.docNo}</div>
                <div className="ims-faint">
                  {d.status} · BOM {d.bomDocNo}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Invoices</div>
          <PanelList empty="No invoices">
            {data.invoices.map((inv) => (
              <button
                key={inv.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("sales", `open:${inv.id}`)}
              >
                <div className="ims-strong">{inv.invoiceNo}</div>
                <div className="ims-faint">
                  {inv.status} · {inr(inv.grandTotal)} · paid {inr(inv.amountPaid)}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Field</div>
          <PanelList empty="No field visits">
            {data.field.map((f) => (
              <button
                key={f.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("field", `open:${f.id}`)}
              >
                <div className="ims-strong">{f.title}</div>
                <div className="ims-faint">
                  {f.status} · {f.assigneeName || "—"}
                </div>
              </button>
            ))}
          </PanelList>
        </Card>

        <Card interactive={false} className="ims-crm-360-panel">
          <div className="ims-strong">Service</div>
          <PanelList empty="No tickets">
            {data.tickets.map((t) => (
              <button
                key={t.id}
                type="button"
                className="ims-crm-desk-row"
                style={{ textAlign: "left", width: "100%", cursor: "pointer", font: "inherit" }}
                onClick={() => navigate("crmService", `open:${t.id}`)}
              >
                <div className="ims-between">
                  <span className="ims-strong">{t.ticketNo}</span>
                  <Badge tone={SERVICE_STATUS_META[t.status].tone}>{SERVICE_STATUS_META[t.status].label}</Badge>
                </div>
                <div className="ims-faint">{t.subject}</div>
              </button>
            ))}
          </PanelList>
        </Card>
      </div>

      <Card interactive={false}>
        <Stack gap={10}>
          <div className="ims-strong">Timeline</div>
          <PanelList empty="No timeline events yet">
            {data.timeline.map((ev) => (
              <div key={ev.id} className="ims-crm-desk-row">
                <div className="ims-between">
                  <span className="ims-strong">{ev.title}</span>
                  <span className="ims-faint" style={{ fontSize: 11.5 }}>
                    {timeAgo(ev.at)}
                  </span>
                </div>
                <div className="ims-faint" style={{ fontSize: 12.5 }}>
                  {ev.detail}
                </div>
                {ev.module && ev.open ? (
                  <Button size="sm" variant="ghost" onClick={() => navigate(ev.module!, ev.open)}>
                    Open
                  </Button>
                ) : null}
              </div>
            ))}
          </PanelList>
        </Stack>
      </Card>

      <div className="ims-toolbar">
        <div style={{ flex: 1, minWidth: 220, maxWidth: 360 }}>
          <PartySelect
            kind="customer"
            allowFreeText={false}
            value={switchParty}
            onChange={(v) => setSwitchParty({ id: v.id, name: v.name })}
            placeholder="Switch customer…"
          />
        </div>
        <Button
          variant="secondary"
          disabled={!switchParty.id || switchParty.id === a.partyId}
          onClick={() => switchParty.id && onSwitch(switchParty.id)}
        >
          Switch
        </Button>
      </div>
    </Stack>
  );
}

function Customer360Loader({ partyId, onSwitch }: { partyId: string; onSwitch: (id: string) => void }) {
  const state = useImsData(() => imsCrm.customer360(partyId), [partyId]);
  if (state.data) return <Customer360Body data={state.data} onSwitch={onSwitch} />;
  if (state.error) return <ErrorBlock error={state.error} onRetry={state.reload} />;
  return <LoadingBlock />;
}

export function Customer360Module() {
  const { navigate, takeIntent } = useIms();
  // Prefer takeIntent so `open:<partyId>` deep links open the workspace (useOpenIntent strips the prefix).
  const [rawIntent] = useState(() => takeIntent("customer360"));
  const initialId = rawIntent?.startsWith("open:") ? rawIntent.slice(5) : rawIntent && rawIntent !== "new" ? rawIntent : "";
  const [partyId, setPartyId] = useState(initialId);
  const [picker, setPicker] = useState<{ id: string | null; name: string }>({ id: initialId || null, name: "" });

  return (
    <RequirePerm perm="crmAccounts" what="Customer 360">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Customer 360"
          sub="Unified party workspace — profile, pipeline, documents, AR, field and service."
          actions={
            partyId ? (
              <Button variant="secondary" onClick={() => navigate("accounts", `open:${partyId}`)}>
                Accounts
              </Button>
            ) : null
          }
        />

        {!partyId ? (
          <Card interactive={false}>
            <Stack gap={12}>
              <EmptyState glyph="◉" title="Open a customer">
                Search an account, or open from Accounts / Contacts / Opportunities / Action Desk.
              </EmptyState>
              <div className="ims-toolbar" style={{ marginBottom: 0 }}>
                <div className="ims-grow" style={{ minWidth: 240 }}>
                  <PartySelect
                    kind="customer"
                    allowFreeText={false}
                    value={picker}
                    onChange={(v) => setPicker({ id: v.id, name: v.name })}
                    placeholder="Search customer account…"
                  />
                </div>
                <Button variant="primary" disabled={!picker.id} onClick={() => picker.id && setPartyId(picker.id)}>
                  Open 360
                </Button>
              </div>
            </Stack>
          </Card>
        ) : (
          <Customer360Loader partyId={partyId} onSwitch={setPartyId} />
        )}
      </Stack>
    </RequirePerm>
  );
}

export default Customer360Module;
