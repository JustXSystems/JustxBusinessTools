"use client";

import "./crm.css";
import { useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Select,
  Textarea,
  WidgetCard,
} from "@/components/bos";
import {
  ACCOUNT_TIER_META,
  CONTRACT_KIND_META,
  CONTRACT_RENEWAL_META,
  DECISION_ROLE_META,
  LIFECYCLE_META,
  OPP_STAGE_META,
  SERVICE_STATUS_META,
  imsCrm,
  waReminderText,
  type ContractKind,
  type Customer360,
} from "@/lib/ims/crm";
import { inr, timeAgo } from "@/lib/ims/format";
import { hydrateModuleConfigs } from "@/lib/ims/module-configs";
import { ErrorBlock, LoadingBlock, PageHeader, RequirePerm, Stack, useIms, useImsAction, useImsData } from "../core";
import { PartySelect } from "../shared/pickers";
import { DocumentFlow } from "./DocumentFlow";
import { ContactQuickLinks } from "./shared";

function PanelList({ empty, children }: { empty: string; children: ReactNode }) {
  const items = Array.isArray(children) ? children : children ? [children] : [];
  if (!items.length) return <div className="ims-faint" style={{ fontSize: 13 }}>{empty}</div>;
  return <Stack gap={8}>{children}</Stack>;
}

const CONTRACT_KINDS = Object.keys(CONTRACT_KIND_META) as ContractKind[];

function ContractDialog({ partyId, partyName, onClose }: { partyId: string; partyName: string; onClose: () => void }) {
  const { run, busy } = useImsAction();
  const [form, setForm] = useState({
    kind: "amc" as ContractKind,
    title: "",
    productName: "",
    serialNo: "",
    startsOn: "",
    endsOn: "",
    amount: "",
    notes: "",
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const amount = Number(form.amount);
  const dateError = form.startsOn && form.endsOn && form.endsOn < form.startsOn ? "End date is before start date" : undefined;
  const valid = form.title.trim().length >= 2 && !dateError && (form.amount === "" || (Number.isFinite(amount) && amount >= 0));

  const save = () =>
    void run(
      "contract",
      async () => {
        const res = await imsCrm.contracts.create({
          partyId,
          kind: form.kind,
          title: form.title.trim(),
          productName: form.productName.trim() || null,
          serialNo: form.serialNo.trim() || null,
          startsOn: form.startsOn || null,
          endsOn: form.endsOn || null,
          amount: form.amount === "" ? 0 : amount,
          notes: form.notes.trim() || null,
        });
        onClose();
        return res;
      },
      { success: "Contract added" },
    );

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title="New contract"
      description={`AMC / warranty / installed base for ${partyName}`}
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy === "contract"}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} disabled={busy === "contract" || !valid}>
            {busy === "contract" ? "Saving…" : "Add contract"}
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Title *" full>
          {({ id }) => (
            <Input id={id} value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Comprehensive AMC — Panel room" autoFocus />
          )}
        </Field>
        <Field label="Type">
          {({ id }) => (
            <Select id={id} value={form.kind} onChange={(e) => set("kind", e.target.value as ContractKind)}>
              {CONTRACT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {CONTRACT_KIND_META[k].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Value (₹)">
          {({ id }) => <Input id={id} type="number" min={0} value={form.amount} onChange={(e) => set("amount", e.target.value)} />}
        </Field>
        <Field label="Product / asset">
          {({ id }) => <Input id={id} value={form.productName} onChange={(e) => set("productName", e.target.value)} />}
        </Field>
        <Field label="Serial no.">
          {({ id }) => <Input id={id} value={form.serialNo} onChange={(e) => set("serialNo", e.target.value)} />}
        </Field>
        <Field label="Starts on">
          {({ id }) => <Input id={id} type="date" value={form.startsOn} onChange={(e) => set("startsOn", e.target.value)} />}
        </Field>
        <Field label="Ends on" error={dateError}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              type="date"
              value={form.endsOn}
              onChange={(e) => set("endsOn", e.target.value)}
            />
          )}
        </Field>
        <Field label="Notes" full>
          {({ id }) => <Textarea id={id} rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} />}
        </Field>
      </FormGrid>
    </Dialog>
  );
}

function ContractsPanel({ partyId, partyName }: { partyId: string; partyName: string }) {
  const { can } = useIms();
  const state = useImsData(() => imsCrm.contracts.list({ partyId }), [partyId]);
  const [creating, setCreating] = useState(false);
  const canCreate = can("crmAccounts");
  const contracts = state.data?.contracts ?? [];
  const dueSoon = contracts.filter((c) => c.renewal === "due_soon" || c.renewal === "expired").length;

  return (
    <Card interactive={false} className="ims-crm-360-panel">
      <div className="ims-between" style={{ gap: 8 }}>
        <div className="ims-strong">
          Contracts{contracts.length ? ` · ${contracts.length}` : ""}
          {dueSoon ? <Badge tone="amber">{dueSoon} to renew</Badge> : null}
        </div>
        {canCreate ? (
          <Button size="sm" variant="secondary" icon="plus" onClick={() => setCreating(true)}>
            Add
          </Button>
        ) : null}
      </div>
      {state.data && !state.data.enabled ? (
        <div className="ims-faint" style={{ fontSize: 13 }}>
          Installed base is switched off in Settings → CRM.
        </div>
      ) : state.data ? (
        <PanelList empty="No AMC, warranty or installed-base contracts">
          {contracts.map((c) => (
            <div key={c.id} className="ims-crm-desk-row">
              <div className="ims-between" style={{ gap: 8 }}>
                <span className="ims-strong">{c.title}</span>
                <Badge tone={CONTRACT_RENEWAL_META[c.renewal].tone}>{CONTRACT_RENEWAL_META[c.renewal].label}</Badge>
              </div>
              <div className="ims-faint" style={{ fontSize: 12.5 }}>
                {CONTRACT_KIND_META[c.kind]?.label ?? c.kind}
                {c.productName ? ` · ${c.productName}` : ""}
                {c.serialNo ? ` · S/N ${c.serialNo}` : ""}
              </div>
              <div className="ims-faint" style={{ fontSize: 12 }}>
                {c.startsOn ?? "—"} → {c.endsOn ?? "open-ended"}
                {c.amount > 0 ? ` · ${inr(c.amount)}` : ""}
                {c.status !== "active" ? ` · ${c.status}` : ""}
              </div>
            </div>
          ))}
        </PanelList>
      ) : state.error ? (
        <ErrorBlock error={state.error} onRetry={state.reload} />
      ) : (
        <LoadingBlock rows={1} />
      )}
      {creating ? <ContractDialog partyId={partyId} partyName={partyName} onClose={() => setCreating(false)} /> : null}
    </Card>
  );
}

function Customer360Body({ data, onSwitch }: { data: Customer360; onSwitch: (partyId: string) => void }) {
  const { navigate, session } = useIms();
  const crmCfg = hydrateModuleConfigs(session.settings.moduleConfigs).crm;
  const installedBase = crmCfg.installedBaseEnabled;
  const { run, busy } = useImsAction();
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [portalCopied, setPortalCopied] = useState(false);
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
            {a.code ? <Badge tone="neutral">{a.code}</Badge> : null}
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
          {crmCfg.portalLiteEnabled ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy === "portal"}
              onClick={() =>
                void run(
                  "portal",
                  () => imsCrm.createPortalToken({ partyId: a.partyId, purpose: "status" }),
                  { success: "Status portal link created" },
                ).then((res) => {
                  if (!res) return;
                  const path = res.path?.startsWith("/public/")
                    ? `/api${res.path}`
                    : `/api/public/crm-portal/${res.token}`;
                  setPortalUrl(`${window.location.origin}${path}`);
                  setPortalCopied(false);
                })
              }
            >
              {busy === "portal" ? "Creating…" : "Share status portal"}
            </Button>
          ) : null}
        </div>
      </div>

      {portalUrl ? (
        <Card interactive={false}>
          <Stack gap={8}>
            <div className="ims-strong">Customer status portal link</div>
            <div className="ims-toolbar" style={{ marginBottom: 0 }}>
              <Input
                readOnly
                value={portalUrl}
                aria-label="Status portal URL"
                className="ims-grow"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(portalUrl)
                    .then(() => setPortalCopied(true))
                    .catch(() => undefined);
                }}
              >
                {portalCopied ? "Copied" : "Copy"}
              </Button>
            </div>
            <div className="ims-faint" style={{ fontSize: 12 }}>
              Read-only status view for the customer. The link expires automatically.
            </div>
          </Stack>
        </Card>
      ) : null}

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

        {installedBase ? <ContractsPanel partyId={a.partyId} partyName={a.name} /> : null}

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
