"use client";

import "./crm.css";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  FilterChip,
  FormGrid,
  Input,
  SearchInput,
  Select,
  Switch,
  Textarea,
  type BosColumn,
} from "@/components/bos";
import {
  SERVICE_CHANNEL_META,
  SERVICE_PRIORITY_META,
  SERVICE_STATUS_META,
  imsCrm,
  serviceUpsellHint,
  type CrmServiceTicket,
  type CrmServiceTicketInput,
  type ServiceChannel,
  type ServiceTicketPriority,
  type ServiceTicketStatus,
} from "@/lib/ims/crm";
import { timeAgo } from "@/lib/ims/format";
import { hydrateModuleConfigs } from "@/lib/ims/module-configs";
import {
  enabledQuoteCategories,
  engagementsForCategory,
  normalizeQuoteCategory,
  normalizeQuoteEngagement,
  resolveQuoteTaxonomy,
  taxonomyTypeLabel,
} from "@/lib/ims/quote-taxonomy";
import type { CategoryKey, EngagementKey } from "@/lib/quotation-v1/types";
import { ErrorBlock, Loaded, LoadingBlock, PageHeader, RequirePerm, Stack, useIms, useImsAction, useImsData } from "../core";
import { PartySelect } from "../shared/pickers";
import { ContactQuickLinks } from "./shared";

const STATUSES: ServiceTicketStatus[] = ["open", "in_progress", "waiting", "resolved", "closed"];
const PRIORITIES: ServiceTicketPriority[] = ["low", "normal", "high", "urgent"];
const CHANNELS: ServiceChannel[] = ["whatsapp", "phone", "email", "portal", "walk_in"];

function slaLabel(ticket: CrmServiceTicket): string {
  if (!ticket.slaDueAt) return "No SLA";
  if (ticket.slaBreached) return `Breached · ${timeAgo(ticket.slaDueAt)}`;
  return `Due ${timeAgo(ticket.slaDueAt)}`;
}

function TicketDialog({
  open,
  defaultPartyId,
  onClose,
  onSaved,
}: {
  open: boolean;
  defaultPartyId?: string;
  onClose: () => void;
  onSaved: (t: CrmServiceTicket) => void;
}) {
  const { session } = useIms();
  const taxonomy = resolveQuoteTaxonomy(session.settings.quoteSettings);
  const cats = enabledQuoteCategories(taxonomy);
  const defaultCat = (cats[0]?.key ?? "other") as CategoryKey;
  const defaultEng = (engagementsForCategory(taxonomy, defaultCat)[0] ?? "gsr") as EngagementKey;
  const { run, busy } = useImsAction();
  const [form, setForm] = useState<CrmServiceTicketInput>({
    subject: "",
    description: "",
    priority: "normal",
    channel: "whatsapp",
    category: defaultCat,
    engagement: defaultEng,
    partyId: defaultPartyId ?? null,
  });
  const [partyName, setPartyName] = useState("");
  const set = <K extends keyof CrmServiceTicketInput>(k: K, v: CrmServiceTicketInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const category = normalizeQuoteCategory(form.category ?? defaultCat);
  const engOptions = engagementsForCategory(taxonomy, category);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="New service ticket"
      description="Customer ticket with SLA — Category + For match Quotations. Help Desk stays for internal / FAQ."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy === "save" || !form.subject.trim()}
            onClick={() =>
              void run(
                "save",
                async () => {
                  const res = await imsCrm.serviceTickets.create(form);
                  onSaved(res.ticket);
                  onClose();
                  return res;
                },
                { success: "Ticket created" },
              )
            }
          >
            {busy === "save" ? "Saving…" : "Create"}
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Subject *" full>
          {({ id }) => <Input id={id} value={form.subject} onChange={(e) => set("subject", e.target.value)} autoFocus />}
        </Field>
        <Field label="Customer account">
          {({ id }) => (
            <PartySelect
              id={id}
              kind="customer"
              allowFreeText={false}
              value={{ id: form.partyId ?? null, name: partyName }}
              onChange={(v) => {
                setPartyName(v.name);
                set("partyId", v.id);
              }}
            />
          )}
        </Field>
        <Field label="Category">
          {({ id }) => (
            <Select
              id={id}
              value={category}
              onChange={(e) => {
                const cat = e.target.value as CategoryKey;
                const engs = engagementsForCategory(taxonomy, cat);
                set("category", cat);
                set("engagement", engs.includes(normalizeQuoteEngagement(form.engagement ?? "")) ? form.engagement : engs[0]);
              }}
            >
              {cats.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="For (Engagement)">
          {({ id }) => (
            <Select
              id={id}
              value={normalizeQuoteEngagement(form.engagement ?? engOptions[0] ?? "gsr")}
              onChange={(e) => set("engagement", e.target.value)}
            >
              {engOptions.map((eng) => (
                <option key={eng} value={eng}>
                  {taxonomy.engagements.find((e) => e.key === eng)?.label ?? eng}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Channel">
          {({ id }) => (
            <Select id={id} value={form.channel ?? "whatsapp"} onChange={(e) => set("channel", e.target.value as ServiceChannel)}>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {SERVICE_CHANNEL_META[c].icon} {SERVICE_CHANNEL_META[c].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Priority">
          {({ id }) => (
            <Select id={id} value={form.priority ?? "normal"} onChange={(e) => set("priority", e.target.value as ServiceTicketPriority)}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {SERVICE_PRIORITY_META[p].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Description" full>
          {({ id }) => (
            <Textarea id={id} rows={4} value={form.description ?? ""} onChange={(e) => set("description", e.target.value)} />
          )}
        </Field>
      </FormGrid>
    </Dialog>
  );
}

function ResolveUpsellDialog({
  ticket,
  busy,
  onClose,
  onConfirm,
}: {
  ticket: CrmServiceTicket;
  busy: string | null;
  onClose: () => void;
  onConfirm: (opts: { createOpp: boolean; name: string; amount: number; nextAction: string }) => void;
}) {
  const hint = serviceUpsellHint(ticket);
  const canUpsell = Boolean(ticket.partyId);
  const [createOpp, setCreateOpp] = useState(canUpsell && Boolean(hint.name));
  const [name, setName] = useState(hint.name);
  const [amount, setAmount] = useState(hint.amount);
  const [nextAction, setNextAction] = useState(hint.nextAction);

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title="Resolve ticket"
      description="Close the SLA clock. Optionally spin a commercial Opportunity from this after-sales intent."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy === "resolve" || (createOpp && (!ticket.partyId || !name.trim()))}
            onClick={() => onConfirm({ createOpp: createOpp && Boolean(ticket.partyId), name: name.trim(), amount, nextAction: nextAction.trim() })}
          >
            {busy === "resolve" ? "Saving…" : createOpp ? "Resolve + create opportunity" : "Resolve"}
          </Button>
        </>
      }
    >
      <Stack gap={12}>
        <div className="ims-crm-list-row">
          <span className="ims-strong">{ticket.ticketNo}</span>
          <small className="ims-faint">{ticket.subject}</small>
        </div>
        {canUpsell ? (
          <>
            <div className="ims-row" style={{ gap: 10, alignItems: "center" }}>
              <Switch checked={createOpp} onChange={setCreateOpp} aria-label="Create follow-up opportunity" />
              <span className="ims-strong">Create follow-up opportunity</span>
            </div>
            {createOpp ? (
              <FormGrid>
                <Field label="Deal name *" full>
                  {({ id }) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
                </Field>
                <Field label="Amount (₹)">
                  {({ id }) => (
                    <Input id={id} type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value) || 0)} />
                  )}
                </Field>
                <Field label="Next action" full>
                  {({ id }) => <Input id={id} value={nextAction} onChange={(e) => setNextAction(e.target.value)} />}
                </Field>
              </FormGrid>
            ) : null}
          </>
        ) : (
          <div className="ims-faint">No linked customer — resolve only. Link a party to create an Opportunity from Service.</div>
        )}
      </Stack>
    </Dialog>
  );
}

function TicketDetailDialog({
  ticketId,
  listTicket,
  busy,
  onClose,
  onInProgress,
  onResolveClick,
  onOpen360,
  canDispatch,
  fieldTaskId,
  onDispatch,
  onOpenFieldTask,
}: {
  ticketId: string;
  listTicket?: CrmServiceTicket;
  busy: string | null;
  onClose: () => void;
  onInProgress: () => void;
  onResolveClick: () => void;
  onOpen360: (partyId: string) => void;
  /** Ticket → field dispatch is enabled in CRM settings and the caller may use it. */
  canDispatch: boolean;
  /** Field task linked from this session's dispatch, if any. */
  fieldTaskId: string | null;
  onDispatch: () => void;
  onOpenFieldTask: (taskId: string) => void;
}) {
  const { session, navigate } = useIms();
  const { run } = useImsAction();
  const taxonomy = resolveQuoteTaxonomy(session.settings.quoteSettings);
  const partsEnabled = session.settings?.moduleConfigs?.crm?.partsToStockHintEnabled !== false;
  const detail = useImsData(() => imsCrm.serviceTickets.get(ticketId), [ticketId]);
  const ticket = detail.data?.ticket ?? listTicket ?? null;
  const partyId = ticket?.partyId || null;
  const openStatuses: ServiceTicketStatus[] = ["open", "in_progress", "waiting"];
  const canResolve = ticket ? openStatuses.includes(ticket.status) : false;
  const [partName, setPartName] = useState("");
  const [partQty, setPartQty] = useState("1");
  const [partSku, setPartSku] = useState("");
  const [partsHint, setPartsHint] = useState<string | null>(null);
  const [partsHints, setPartsHints] = useState<Awaited<ReturnType<typeof imsCrm.partsUsed>>["hints"]>([]);
  const typeLbl =
    ticket?.category || ticket?.engagement
      ? taxonomyTypeLabel(taxonomy, ticket.category ?? "other", ticket.engagement ?? "gsr")
      : "";

  return (
    <Dialog
      open
      onClose={onClose}
      title={ticket ? `${ticket.ticketNo} · ${ticket.subject}` : "Service ticket"}
      wide
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {partyId ? (
            <Button variant="secondary" onClick={() => onOpen360(partyId)}>
              Customer 360
            </Button>
          ) : null}
          {canDispatch && canResolve ? (
            fieldTaskId ? (
              <Button variant="secondary" onClick={() => onOpenFieldTask(fieldTaskId)}>
                Open field task
              </Button>
            ) : (
              <Button
                variant="secondary"
                disabled={busy === "dispatch" || !partyId}
                title={partyId ? "Create a linked field task for this ticket" : "Link a customer account before dispatching field"}
                onClick={onDispatch}
              >
                {busy === "dispatch" ? "Dispatching…" : "Dispatch field"}
              </Button>
            )
          ) : null}
          <Button variant="secondary" disabled={busy === "prog" || !ticket || ticket.status === "in_progress"} onClick={onInProgress}>
            In progress
          </Button>
          <Button variant="primary" disabled={busy === "resolve" || !canResolve} onClick={onResolveClick}>
            Resolve
          </Button>
        </>
      }
    >
      {!ticket && detail.error ? <ErrorBlock error={detail.error} onRetry={detail.reload} /> : null}
      {!ticket && !detail.error ? <LoadingBlock rows={1} /> : null}
      {ticket ? (
        <Stack gap={10}>
          {partsEnabled && canResolve ? (
            <div className="ims-crm-desk-row" style={{ display: "grid", gap: 8 }}>
              <div className="ims-strong" style={{ fontSize: 13 }}>
                Parts used → stock hint
              </div>
              <FormGrid>
                <Field label="Part name">
                  {({ id }) => <Input id={id} value={partName} onChange={(e) => setPartName(e.target.value)} placeholder="Battery cable / fan / PCB…" />}
                </Field>
                <Field label="Qty">
                  {({ id }) => <Input id={id} type="number" min={0.01} step={1} value={partQty} onChange={(e) => setPartQty(e.target.value)} />}
                </Field>
                <Field label="SKU (optional)">
                  {({ id }) => <Input id={id} value={partSku} onChange={(e) => setPartSku(e.target.value)} placeholder="Match catalogue SKU" />}
                </Field>
              </FormGrid>
              <div className="ims-toolbar" style={{ marginBottom: 0 }}>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy === "parts" || !partName.trim() || !(Number(partQty) > 0)}
                  onClick={() =>
                    void run(
                      "parts",
                      () =>
                        imsCrm.partsUsed(ticketId, {
                          parts: [{ name: partName.trim(), qty: Number(partQty) || 1, sku: partSku.trim() || undefined }],
                        }),
                      { success: "Parts logged — open Stock Out or BOM DC" },
                    ).then((res) => {
                      if (!res) return;
                      const line = res.hints
                        .map((h) => `${h.name}×${h.qty}${h.onHand != null ? ` (on hand ${h.onHand})` : ""}`)
                        .join(" · ");
                      setPartsHint(line);
                      setPartsHints(res.hints);
                      setPartName("");
                      setPartQty("1");
                      setPartSku("");
                    })
                  }
                >
                  {busy === "parts" ? "Logging…" : "Log parts"}
                </Button>
                {partsHint ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!partsHints.length}
                      onClick={() => navigate("stockout", `parts:${encodeURIComponent(JSON.stringify(partsHints))}`)}
                    >
                      Draft Stock Out
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => navigate("stockout")}>
                      Stock Out ↗
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => navigate("bomDc")}>
                      BOM DC ↗
                    </Button>
                  </>
                ) : null}
              </div>
              {partsHint ? <div className="ims-faint" style={{ fontSize: 12 }}>{partsHint}</div> : null}
            </div>
          ) : null}
          <div className="ims-crm-list-row">
            <span className="ims-strong">{ticket.subject}</span>
            <small className="ims-faint">
              {partyId ? (
                <button
                  type="button"
                  className="ims-link"
                  style={{ all: "unset", cursor: "pointer", color: "var(--bos-blue)" }}
                  onClick={() => onOpen360(partyId)}
                >
                  {ticket.partyName || "Open Customer 360"}
                </button>
              ) : (
                "No linked customer"
              )}
              {ticket.channel ? ` · ${SERVICE_CHANNEL_META[ticket.channel]?.label ?? ticket.channel}` : ""}
              {ticket.assignedToName ? ` · ${ticket.assignedToName}` : ""}
            </small>
          </div>
          <div className="ims-row" style={{ gap: 6, flexWrap: "wrap" }}>
            <Badge tone={SERVICE_STATUS_META[ticket.status].tone}>{SERVICE_STATUS_META[ticket.status].label}</Badge>
            <Badge tone={SERVICE_PRIORITY_META[ticket.priority].tone}>{SERVICE_PRIORITY_META[ticket.priority].label}</Badge>
            {typeLbl ? <Badge tone="neutral">{typeLbl}</Badge> : null}
            {ticket.slaBreached ? <Badge tone="coral">SLA breached</Badge> : null}
            <Badge tone={ticket.slaBreached ? "coral" : "neutral"}>{slaLabel(ticket)}</Badge>
          </div>
          {ticket.description ? <div className="ims-faint" style={{ whiteSpace: "pre-wrap" }}>{ticket.description}</div> : null}
          <ContactQuickLinks phone={ticket.contactPhone} name={ticket.contactName || ticket.partyName} />
          {!partyId ? (
            <div className="ims-faint">Link a customer account on this ticket to open Customer 360 or create an Opportunity.</div>
          ) : null}
        </Stack>
      ) : null}
    </Dialog>
  );
}

export function ServiceModule() {
  const { navigate, takeIntent, can, session } = useIms();
  const taxonomy = resolveQuoteTaxonomy(session.settings.quoteSettings);
  const [rawIntent] = useState(() => takeIntent("crmService"));
  const partyFromIntent = rawIntent?.startsWith("party:")
    ? rawIntent.slice(6)
    : rawIntent?.startsWith("new:")
      ? rawIntent.slice(4)
      : "";
  const [status, setStatus] = useState("");
  const [slaOnly, setSlaOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [q, setQ] = useState("");
  const [partyId] = useState(partyFromIntent);
  const [creating, setCreating] = useState(rawIntent === "new" || Boolean(rawIntent?.startsWith("new:")));
  const [openId, setOpenId] = useState<string | null>(rawIntent?.startsWith("open:") ? rawIntent.slice(5) : null);
  const [resolving, setResolving] = useState<CrmServiceTicket | null>(null);
  const [fieldTasks, setFieldTasks] = useState<Record<string, string>>({});
  const { run, busy } = useImsAction();
  const canDispatch =
    hydrateModuleConfigs(session.settings.moduleConfigs).crm.ticketToFieldEnabled && (can("crmService") || can("field"));
  const state = useImsData(
    () =>
      imsCrm.serviceTickets.list({
        status: status || undefined,
        q: q.trim() || undefined,
        partyId: partyId || undefined,
      }),
    [status, q, partyId],
  );

  const open360 = (id: string) => navigate("customer360", `open:${id}`);

  const columns: BosColumn<CrmServiceTicket>[] = useMemo(
    () => [
      {
        key: "no",
        header: "Ticket",
        mono: true,
        cell: (t) => t.ticketNo,
      },
      {
        key: "subject",
        header: "Subject",
        cell: (t) => (
          <span className="ims-crm-list-row">
            <span className="ims-strong">{t.subject}</span>
            <small className="ims-faint">
              {t.partyId ? (
                <button
                  type="button"
                  className="ims-link"
                  style={{ all: "unset", cursor: "pointer", color: "var(--bos-blue)" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate("customer360", `open:${t.partyId}`);
                  }}
                >
                  {t.partyName || "Customer 360"}
                </button>
              ) : (
                t.partyName || "—"
              )}
              {t.category || t.engagement
                ? ` · ${taxonomyTypeLabel(taxonomy, t.category ?? "other", t.engagement ?? "gsr")}`
                : ""}
            </small>
          </span>
        ),
      },
      {
        key: "channel",
        header: "Channel",
        cell: (t) => (
          <Badge tone="neutral">
            {SERVICE_CHANNEL_META[t.channel]?.icon} {SERVICE_CHANNEL_META[t.channel]?.label ?? t.channel}
          </Badge>
        ),
      },
      {
        key: "priority",
        header: "Priority",
        cell: (t) => <Badge tone={SERVICE_PRIORITY_META[t.priority].tone}>{SERVICE_PRIORITY_META[t.priority].label}</Badge>,
      },
      {
        key: "status",
        header: "Status",
        cell: (t) => (
          <span className="ims-row" style={{ gap: 6 }}>
            <Badge tone={SERVICE_STATUS_META[t.status].tone}>{SERVICE_STATUS_META[t.status].label}</Badge>
            {t.slaBreached ? <Badge tone="coral">SLA</Badge> : null}
          </span>
        ),
      },
      {
        key: "sla",
        header: "SLA",
        cell: (t) => <span className={t.slaBreached ? "ims-strong" : "ims-muted"}>{slaLabel(t)}</span>,
      },
      {
        key: "updated",
        header: "Updated",
        cell: (t) => <span className="ims-muted">{timeAgo(t.updatedAt)}</span>,
      },
      {
        key: "reach",
        header: "",
        cell: (t) => (
          <span onClick={(e) => e.stopPropagation()}>
            <ContactQuickLinks phone={t.contactPhone} name={t.contactName || t.partyName} />
          </span>
        ),
      },
    ],
    [navigate, taxonomy],
  );

  const counts = state.data?.counts ?? {};
  const totalCount = STATUSES.reduce((n, s) => n + (counts[s] ?? 0), 0);
  const breachedCount = (state.data?.tickets ?? []).filter((t) => t.slaBreached).length;

  return (
    <RequirePerm perm="crmService" what="CRM service tickets">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Service"
          sub="Customer tickets with SLA — WhatsApp/phone first; Help Desk stays for internal / FAQ."
          actions={
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              New ticket
            </Button>
          }
        />
        <div className="ims-toolbar" style={{ flexWrap: "wrap", gap: 8 }}>
          <FilterChip
            active={!status && !slaOnly}
            onClick={() => {
              setStatus("");
              setSlaOnly(false);
            }}
          >
            All{totalCount ? ` · ${totalCount}` : ""}
          </FilterChip>
          {STATUSES.map((s) => (
            <FilterChip
              key={s}
              active={status === s && !slaOnly}
              onClick={() => {
                setStatus(s);
                setSlaOnly(false);
              }}
            >
              {SERVICE_STATUS_META[s].label}
              {typeof counts[s] === "number" ? ` · ${counts[s]}` : ""}
            </FilterChip>
          ))}
          <FilterChip
            active={slaOnly}
            onClick={() => {
              setSlaOnly(true);
              setStatus("");
            }}
          >
            SLA breached{breachedCount ? ` · ${breachedCount}` : ""}
          </FilterChip>
        </div>
        <div className="ims-toolbar">
          <SearchInput
            wrapperClassName="ims-grow"
            placeholder="Search ticket, subject, party…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search tickets"
          />
          <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {enabledQuoteCategories(taxonomy).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <Loaded state={state}>
          {(d) => {
            let rows = d.tickets;
            if (slaOnly) rows = rows.filter((t) => t.slaBreached);
            if (categoryFilter) rows = rows.filter((t) => normalizeQuoteCategory(t.category ?? "") === categoryFilter);
            return rows.length ? (
              <DataTable
                columns={columns}
                rows={rows}
                rowKey={(t) => t.id}
                onRowClick={(t) => setOpenId(t.id)}
                chevron
                caption="Customer service tickets"
              />
            ) : (
              <EmptyState
                glyph="🛠"
                title={slaOnly ? "No SLA breaches in this view" : "No customer tickets"}
                actions={
                  <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                    New ticket
                  </Button>
                }
              >
                {slaOnly
                  ? "Open tickets past SLA appear here and on Action Desk → Service SLA."
                  : "Raise a ticket from Customer 360 or Action Desk when a customer needs support."}
              </EmptyState>
            );
          }}
        </Loaded>

        {creating ? (
          <TicketDialog
            open
            defaultPartyId={partyId || undefined}
            onClose={() => setCreating(false)}
            onSaved={() => state.reload()}
          />
        ) : null}

        {openId && !resolving ? (
          <TicketDetailDialog
            ticketId={openId}
            listTicket={state.data?.tickets.find((t) => t.id === openId)}
            busy={busy}
            onClose={() => setOpenId(null)}
            onInProgress={() =>
              void run(
                "prog",
                () => imsCrm.serviceTickets.update(openId, { status: "in_progress" }),
                { success: "Marked in progress" },
              ).then(() => state.reload())
            }
            onResolveClick={() => {
              const t = state.data?.tickets.find((x) => x.id === openId);
              if (t) setResolving(t);
              else {
                void imsCrm.serviceTickets.get(openId).then((r) => setResolving(r.ticket));
              }
            }}
            onOpen360={open360}
            canDispatch={canDispatch}
            fieldTaskId={fieldTasks[openId] ?? null}
            onDispatch={() =>
              void run("dispatch", () => imsCrm.dispatchField(openId), { success: "Field task linked to ticket" }).then((res) => {
                if (res) setFieldTasks((m) => ({ ...m, [openId]: res.fieldTaskId }));
              })
            }
            onOpenFieldTask={(taskId) => navigate("field", `open:${taskId}`)}
          />
        ) : null}

        {resolving ? (
          <ResolveUpsellDialog
            ticket={resolving}
            busy={busy}
            onClose={() => setResolving(null)}
            onConfirm={({ createOpp, name, amount, nextAction }) =>
              void run(
                "resolve",
                async () => {
                  const ticketId = resolving.id;
                  let oppId: string | null = null;
                  if (createOpp && resolving.partyId && can("crmOpportunities")) {
                    const close = new Date();
                    close.setDate(close.getDate() + 14);
                    const opp = await imsCrm.opportunities.create({
                      name,
                      partyId: resolving.partyId,
                      primaryContactId: resolving.contactId,
                      stage: "qualify",
                      amount,
                      probability: 35,
                      expectedClose: close.toISOString().slice(0, 10),
                      nextAction: nextAction || `Follow up from service ${resolving.ticketNo}`,
                      nextFollowUpAt: close.toISOString().slice(0, 10),
                    });
                    oppId = opp.opportunity.id;
                    await imsCrm.opportunities.addActivity(oppId, {
                      kind: "note",
                      summary: `Opened from service ticket ${resolving.ticketNo}`,
                      details: resolving.subject,
                    });
                  } else if (createOpp && resolving.partyId && !can("crmOpportunities")) {
                    // Resolve anyway; caller lacks opportunities perm.
                  }
                  await imsCrm.serviceTickets.update(ticketId, { status: "resolved" });
                  return { oppId };
                },
                {
                  success: createOpp && can("crmOpportunities") ? "Resolved · opportunity created" : "Resolved",
                },
              ).then((res) => {
                state.reload();
                setResolving(null);
                setOpenId(null);
                if (res?.oppId) navigate("opportunities", `open:${res.oppId}`);
              })
            }
          />
        ) : null}
      </Stack>
    </RequirePerm>
  );
}

export default ServiceModule;
