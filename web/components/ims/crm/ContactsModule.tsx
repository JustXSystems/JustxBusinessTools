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
  Switch,
  type BosColumn,
} from "@/components/bos";
import {
  DECISION_ROLE_META,
  imsCrm,
  type CrmContact,
  type CrmContactInput,
  type DecisionRole,
} from "@/lib/ims/crm";
import { customFieldsApi } from "@/lib/ims/custom-fields";
import { Loaded, PageHeader, RequirePerm, Stack, useIms, useImsAction, useImsData, useOpenIntent } from "../core";
import { CustomFieldsEditor } from "../shared/CustomFieldsEditor";
import { PartySelect } from "../shared/pickers";
import { ContactQuickLinks } from "./shared";

const ROLES: DecisionRole[] = ["champion", "economic", "technical", "user"];

function ContactDialog({
  open,
  initial,
  defaultPartyId,
  onClose,
  onSaved,
}: {
  open: boolean;
  initial: CrmContact | null;
  defaultPartyId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { run, busy } = useImsAction();
  const { session } = useIms();
  const customFieldsOn = session.settings?.moduleConfigs?.crm?.customFieldsEnabled !== false;
  const fieldDefs = useImsData(
    () => (customFieldsOn ? customFieldsApi.list("contact").then((r) => r.fields.filter((d) => d.active)) : Promise.resolve([])),
    [customFieldsOn],
  );
  const [form, setForm] = useState<CrmContactInput>(() =>
    initial
      ? {
          partyId: initial.partyId,
          name: initial.name,
          phone: initial.phone,
          email: initial.email,
          title: initial.title,
          decisionRole: initial.decisionRole,
          isPrimary: initial.isPrimary,
          whatsappOptIn: initial.whatsappOptIn,
          notes: initial.notes,
          customFields: { ...(initial.customFields ?? {}) },
        }
      : {
          partyId: defaultPartyId ?? "",
          name: "",
          isPrimary: false,
          whatsappOptIn: true,
          customFields: {},
        },
  );
  const [partyName, setPartyName] = useState(initial?.partyName ?? "");
  const set = <K extends keyof CrmContactInput>(k: K, v: CrmContactInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={initial ? "Edit contact" : "New contact"}
      description="Buying-committee person linked to a customer account."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy === "save" || !form.name.trim() || !form.partyId.trim()}
            onClick={() =>
              void run(
                "save",
                async () => {
                  if (initial) await imsCrm.contacts.update(initial.id, form);
                  else await imsCrm.contacts.create(form);
                  onSaved();
                  onClose();
                },
                { success: initial ? "Contact updated" : "Contact created" },
              )
            }
          >
            {busy === "save" ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Account *" hint="Search customer accounts from the party book">
          {({ id }) =>
            initial ? (
              <Input id={id} value={initial.partyName || initial.partyId} disabled />
            ) : (
              <PartySelect
                id={id}
                kind="customer"
                allowFreeText={false}
                value={{ id: form.partyId || null, name: partyName }}
                onChange={(v) => {
                  setPartyName(v.name);
                  set("partyId", v.id ?? "");
                }}
              />
            )
          }
        </Field>
        <Field label="Name *">
          {({ id }) => <Input id={id} value={form.name} onChange={(e) => set("name", e.target.value)} autoFocus />}
        </Field>
        <Field label="Phone / WhatsApp">
          {({ id }) => <Input id={id} value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />}
        </Field>
        <Field label="Email">
          {({ id }) => <Input id={id} value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} />}
        </Field>
        <Field label="Title / role">
          {({ id }) => <Input id={id} value={form.title ?? ""} onChange={(e) => set("title", e.target.value)} />}
        </Field>
        <Field label="Decision role">
          {({ id }) => (
            <Select
              id={id}
              value={form.decisionRole ?? ""}
              onChange={(e) => set("decisionRole", (e.target.value || null) as DecisionRole | null)}
            >
              <option value="">—</option>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {DECISION_ROLE_META[r].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Primary contact">
          {() => (
            <span className="ims-row" style={{ gap: 8 }}>
              <Switch checked={Boolean(form.isPrimary)} onChange={(v) => set("isPrimary", v)} aria-label="Primary contact" />
              Mark as primary
            </span>
          )}
        </Field>
        <Field label="WhatsApp opt-in">
          {() => (
            <span className="ims-row" style={{ gap: 8 }}>
              <Switch checked={Boolean(form.whatsappOptIn)} onChange={(v) => set("whatsappOptIn", v)} aria-label="WhatsApp opt-in" />
              Prefer WhatsApp
            </span>
          )}
        </Field>
      </FormGrid>
      {fieldDefs.data?.length ? (
        <Stack gap={8}>
          <div className="ims-strong" style={{ marginTop: 12 }}>
            Custom fields
          </div>
          <CustomFieldsEditor
            defs={fieldDefs.data}
            values={form.customFields ?? {}}
            onChange={(customFields) => set("customFields", customFields)}
          />
        </Stack>
      ) : null}
    </Dialog>
  );
}

export function ContactsModule() {
  const { navigate } = useIms();
  const openIntent = useOpenIntent("contacts");
  const partyFromIntent = openIntent?.startsWith("party:") ? openIntent.slice(6) : "";
  const [q, setQ] = useState("");
  const [partyId, setPartyId] = useState(partyFromIntent);
  const [editing, setEditing] = useState<CrmContact | null | "new">(openIntent === "new" ? "new" : null);
  const { run, busy } = useImsAction();
  const state = useImsData(
    () => imsCrm.contacts.list({ q: q.trim() || undefined, partyId: partyId.trim() || undefined }),
    [q, partyId],
  );

  const columns: BosColumn<CrmContact>[] = useMemo(
    () => [
      {
        key: "name",
        header: "Contact",
        cell: (c) => (
          <span className="ims-crm-list-row">
            <span className="ims-strong">
              {c.name}
              {c.isPrimary ? " · " : ""}
              {c.isPrimary ? <Badge tone="emerald">Primary</Badge> : null}
            </span>
            <small className="ims-faint">{c.title || "—"}</small>
          </span>
        ),
      },
      {
        key: "account",
        header: "Account",
        cell: (c) => (
          <button type="button" className="ims-link" style={{ all: "unset", cursor: "pointer", color: "var(--bos-blue)" }} onClick={(e) => { e.stopPropagation(); navigate("customer360", `open:${c.partyId}`); }}>
            {c.partyName || c.partyId}
          </button>
        ),
      },
      {
        key: "role",
        header: "Decision role",
        cell: (c) =>
          c.decisionRole ? <Badge tone={DECISION_ROLE_META[c.decisionRole].tone}>{DECISION_ROLE_META[c.decisionRole].label}</Badge> : <span className="ims-faint">—</span>,
      },
      { key: "email", header: "Email", cell: (c) => <span className="ims-muted">{c.email || "—"}</span> },
      {
        key: "reach",
        header: "",
        cell: (c) => (
          <span className="ims-row" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
            <ContactQuickLinks phone={c.phone} name={c.name} />
            <Button size="sm" variant="ghost" onClick={() => setEditing(c)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy === `del-${c.id}`}
              onClick={() =>
                void run("del-" + c.id, () => imsCrm.contacts.remove(c.id), { success: "Contact removed", refresh: true }).then(() => state.reload())
              }
            >
              Delete
            </Button>
          </span>
        ),
      },
    ],
    [busy, navigate, run, state],
  );

  return (
    <RequirePerm perm="crmAccounts" what="CRM contacts">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Contacts"
          sub="People on the buying committee — Call and WhatsApp in one tap."
          actions={
            <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
              New contact
            </Button>
          }
        />
        <div className="ims-toolbar">
          <SearchInput
            wrapperClassName="ims-grow"
            placeholder="Search name, phone, email…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search contacts"
          />
          <Input
            placeholder="Filter by party id"
            value={partyId}
            onChange={(e) => setPartyId(e.target.value)}
            aria-label="Party id filter"
            style={{ maxWidth: 220 }}
          />
        </div>
        <Loaded state={state}>
          {(d) =>
            d.contacts.length ? (
              <DataTable
                columns={columns}
                rows={d.contacts}
                rowKey={(c) => c.id}
                onRowClick={(c) => navigate("customer360", `open:${c.partyId}`)}
                chevron
                caption="CRM contacts"
              />
            ) : (
              <EmptyState
                glyph="👤"
                title="No contacts yet"
                actions={
                  <Button size="sm" variant="primary" onClick={() => setEditing("new")}>
                    New contact
                  </Button>
                }
              >
                Add champions and economic buyers against customer accounts.
              </EmptyState>
            )
          }
        </Loaded>
        {editing ? (
          <ContactDialog
            key={editing === "new" ? "new" : editing.id}
            open
            initial={editing === "new" ? null : editing}
            defaultPartyId={partyId || undefined}
            onClose={() => setEditing(null)}
            onSaved={() => state.reload()}
          />
        ) : null}
      </Stack>
    </RequirePerm>
  );
}

export default ContactsModule;
