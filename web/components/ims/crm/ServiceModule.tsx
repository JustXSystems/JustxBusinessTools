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
  FormGrid,
  Input,
  SearchInput,
  Select,
  Textarea,
  type BosColumn,
} from "@/components/bos";
import {
  SERVICE_CHANNEL_META,
  SERVICE_PRIORITY_META,
  SERVICE_STATUS_META,
  imsCrm,
  type CrmServiceTicket,
  type CrmServiceTicketInput,
  type ServiceChannel,
  type ServiceTicketPriority,
  type ServiceTicketStatus,
} from "@/lib/ims/crm";
import { timeAgo } from "@/lib/ims/format";
import { Loaded, PageHeader, RequirePerm, Stack, useIms, useImsAction, useImsData, useOpenIntent } from "../core";
import { PartySelect } from "../shared/pickers";
import { ContactQuickLinks } from "./shared";

const STATUSES: ServiceTicketStatus[] = ["open", "in_progress", "waiting", "resolved", "closed"];
const PRIORITIES: ServiceTicketPriority[] = ["low", "normal", "high", "urgent"];
const CHANNELS: ServiceChannel[] = ["whatsapp", "phone", "email", "portal", "walk_in"];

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
  const { run, busy } = useImsAction();
  const [form, setForm] = useState<CrmServiceTicketInput>({
    subject: "",
    description: "",
    priority: "normal",
    channel: "whatsapp",
    partyId: defaultPartyId ?? null,
  });
  const [partyName, setPartyName] = useState("");
  const set = <K extends keyof CrmServiceTicketInput>(k: K, v: CrmServiceTicketInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="New service ticket"
      description="Customer ticket with SLA — distinct from internal Help Desk."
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

export function ServiceModule() {
  const { navigate } = useIms();
  const openIntent = useOpenIntent("crmService");
  const partyFromIntent = openIntent?.startsWith("party:")
    ? openIntent.slice(6)
    : openIntent?.startsWith("new:")
      ? openIntent.slice(4)
      : "";
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [partyId] = useState(partyFromIntent);
  const [creating, setCreating] = useState(openIntent === "new" || Boolean(openIntent?.startsWith("new:")));
  const [openId, setOpenId] = useState<string | null>(openIntent?.startsWith("open:") ? openIntent.slice(5) : null);
  const { run, busy } = useImsAction();
  const state = useImsData(
    () =>
      imsCrm.serviceTickets.list({
        status: status || undefined,
        q: q.trim() || undefined,
        partyId: partyId || undefined,
      }),
    [status, q, partyId],
  );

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
            <small className="ims-faint">{t.partyName || "—"}</small>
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
    [],
  );

  return (
    <RequirePerm perm="crmService" what="CRM service tickets">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Service"
          sub="Customer tickets with SLA — Help Desk stays for internal / FAQ."
          actions={
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              New ticket
            </Button>
          }
        />
        <div className="ims-toolbar">
          <SearchInput
            wrapperClassName="ims-grow"
            placeholder="Search ticket, subject, party…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search tickets"
          />
          <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {SERVICE_STATUS_META[s].label}
              </option>
            ))}
          </Select>
        </div>
        <Loaded state={state}>
          {(d) =>
            d.tickets.length ? (
              <DataTable
                columns={columns}
                rows={d.tickets}
                rowKey={(t) => t.id}
                onRowClick={(t) => setOpenId(t.id)}
                chevron
                caption="Customer service tickets"
              />
            ) : (
              <EmptyState
                glyph="🛠"
                title="No customer tickets"
                actions={
                  <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                    New ticket
                  </Button>
                }
              >
                Raise a ticket from Customer 360 or Action Desk when a customer needs support.
              </EmptyState>
            )
          }
        </Loaded>

        {creating ? (
          <TicketDialog
            open
            defaultPartyId={partyId || undefined}
            onClose={() => setCreating(false)}
            onSaved={() => state.reload()}
          />
        ) : null}

        {openId ? (
          <Dialog
            open
            onClose={() => setOpenId(null)}
            title="Service ticket"
            wide
            actions={
              <>
                <Button variant="ghost" onClick={() => setOpenId(null)}>
                  Close
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy === "prog"}
                  onClick={() =>
                    void run(
                      "prog",
                      () => imsCrm.serviceTickets.update(openId, { status: "in_progress" }),
                      { success: "Marked in progress" },
                    ).then(() => state.reload())
                  }
                >
                  In progress
                </Button>
                <Button
                  variant="primary"
                  disabled={busy === "resolve"}
                  onClick={() =>
                    void run(
                      "resolve",
                      () => imsCrm.serviceTickets.update(openId, { status: "resolved" }),
                      { success: "Resolved" },
                    ).then(() => {
                      state.reload();
                      setOpenId(null);
                    })
                  }
                >
                  Resolve
                </Button>
              </>
            }
          >
            <Stack gap={10}>
              <div className="ims-faint">Ticket id: {openId}</div>
              <Button size="sm" variant="secondary" onClick={() => navigate("customer360")}>
                Open Customer 360
              </Button>
            </Stack>
          </Dialog>
        ) : null}
      </Stack>
    </RequirePerm>
  );
}

export default ServiceModule;
