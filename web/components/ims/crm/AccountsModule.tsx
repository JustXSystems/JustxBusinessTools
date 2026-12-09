"use client";

import "./crm.css";
import { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  FormGrid,
  Input,
  SearchInput,
  Select,
  type BosColumn,
} from "@/components/bos";
import {
  ACCOUNT_TIER_META,
  LIFECYCLE_META,
  imsCrm,
  type AccountLifecycle,
  type AccountTier,
  type CrmAccount,
  type CrmAccountInput,
} from "@/lib/ims/crm";
import { inr } from "@/lib/ims/format";
import { Loaded, PageHeader, RequirePerm, Stack, useIms, useImsAction, useImsData, useOpenIntent } from "../core";
import { ContactQuickLinks } from "./shared";

const TIERS: AccountTier[] = ["A", "B", "C"];
const LIFECYCLES: AccountLifecycle[] = ["prospect", "active", "at_risk", "churned"];

function AccountDialog({
  open,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean;
  initial: CrmAccount | null;
  onClose: () => void;
  onSaved: (a: CrmAccount) => void;
}) {
  const { run, busy } = useImsAction();
  const [form, setForm] = useState<CrmAccountInput>(() =>
    initial
      ? {
          name: initial.name,
          contactPerson: initial.contactPerson,
          mobile: initial.mobile,
          email: initial.email,
          gstin: initial.gstin,
          city: initial.city,
          state: initial.state,
          industry: initial.industry,
          website: initial.website,
          accountTier: initial.accountTier,
          lifecycleStage: initial.lifecycleStage,
          notes: initial.notes,
        }
      : { name: "", lifecycleStage: "prospect", kind: "customer" },
  );

  const set = <K extends keyof CrmAccountInput>(k: K, v: CrmAccountInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={initial ? "Edit account" : "New account"}
      description="CRM enrichment on the customer party registry."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy === "save"}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy === "save" || !String(form.name || "").trim()}
            onClick={() =>
              void run(
                "save",
                async () => {
                  const res = initial
                    ? await imsCrm.accounts.update(initial.partyId, form)
                    : await imsCrm.accounts.create(form);
                  onSaved(res.account);
                  onClose();
                  return res;
                },
                { success: initial ? "Account updated" : "Account created" },
              )
            }
          >
            {busy === "save" ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Company name *">
          {({ id }) => <Input id={id} value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus />}
        </Field>
        <Field label="Contact person">
          {({ id }) => <Input id={id} value={form.contactPerson ?? ""} onChange={(e) => set("contactPerson", e.target.value)} />}
        </Field>
        <Field label="Mobile">
          {({ id }) => <Input id={id} value={form.mobile ?? ""} onChange={(e) => set("mobile", e.target.value)} />}
        </Field>
        <Field label="Email">
          {({ id }) => <Input id={id} value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} />}
        </Field>
        <Field label="GSTIN">
          {({ id }) => <Input id={id} value={form.gstin ?? ""} onChange={(e) => set("gstin", e.target.value)} />}
        </Field>
        <Field label="Industry">
          {({ id }) => <Input id={id} value={form.industry ?? ""} onChange={(e) => set("industry", e.target.value)} />}
        </Field>
        <Field label="Website">
          {({ id }) => <Input id={id} value={form.website ?? ""} onChange={(e) => set("website", e.target.value)} />}
        </Field>
        <Field label="City">
          {({ id }) => <Input id={id} value={form.city ?? ""} onChange={(e) => set("city", e.target.value)} />}
        </Field>
        <Field label="Tier">
          {({ id }) => (
            <Select id={id} value={form.accountTier ?? ""} onChange={(e) => set("accountTier", (e.target.value || null) as AccountTier | null)}>
              <option value="">—</option>
              {TIERS.map((t) => (
                <option key={t} value={t}>
                  {ACCOUNT_TIER_META[t].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Lifecycle">
          {({ id }) => (
            <Select id={id} value={form.lifecycleStage ?? "prospect"} onChange={(e) => set("lifecycleStage", e.target.value as AccountLifecycle)}>
              {LIFECYCLES.map((l) => (
                <option key={l} value={l}>
                  {LIFECYCLE_META[l].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Notes" full>
          {({ id }) => <Input id={id} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />}
        </Field>
      </FormGrid>
    </Dialog>
  );
}

export function AccountsModule() {
  const { navigate } = useIms();
  const openIntent = useOpenIntent("accounts");
  const [q, setQ] = useState("");
  const [tier, setTier] = useState("");
  const [lifecycle, setLifecycle] = useState("");
  const [editing, setEditing] = useState<CrmAccount | null | "new">(openIntent === "new" ? "new" : null);
  const state = useImsData(
    () => imsCrm.accounts.list({ q: q.trim() || undefined, tier: tier || undefined, lifecycle: lifecycle || undefined }),
    [q, tier, lifecycle],
  );

  const columns: BosColumn<CrmAccount>[] = useMemo(
    () => [
      {
        key: "name",
        header: "Account",
        cell: (a) => (
          <span className="ims-crm-list-row">
            <span className="ims-strong">{a.name}</span>
            <small className="ims-faint">{[a.city, a.industry].filter(Boolean).join(" · ") || a.contactPerson || "—"}</small>
          </span>
        ),
      },
      {
        key: "tier",
        header: "Tier",
        cell: (a) =>
          a.accountTier ? <Badge tone={ACCOUNT_TIER_META[a.accountTier].tone}>{ACCOUNT_TIER_META[a.accountTier].label}</Badge> : <span className="ims-faint">—</span>,
      },
      {
        key: "life",
        header: "Lifecycle",
        cell: (a) => <Badge tone={LIFECYCLE_META[a.lifecycleStage].tone}>{LIFECYCLE_META[a.lifecycleStage].label}</Badge>,
      },
      { key: "owner", header: "Owner", cell: (a) => <span className="ims-muted">{a.accountManagerName || "—"}</span> },
      {
        key: "pipe",
        header: "Pipeline",
        align: "right",
        cell: (a) => <span className="ims-num">{a.openPipelineValue > 0 ? inr(a.openPipelineValue) : "—"}</span>,
      },
      {
        key: "ar",
        header: "AR due",
        align: "right",
        cell: (a) => (
          <span className="ims-num" style={{ color: a.receivableDue > 0 ? "var(--bos-amber-600)" : undefined }}>
            {a.receivableDue > 0 ? inr(a.receivableDue) : "—"}
          </span>
        ),
      },
      {
        key: "reach",
        header: "",
        cell: (a) => (
          <span className="ims-row" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
            <ContactQuickLinks phone={a.mobile} name={a.contactPerson || a.name} />
            <Button size="sm" variant="ghost" onClick={() => setEditing(a)}>
              Edit
            </Button>
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <RequirePerm perm="crmAccounts" what="CRM accounts">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Accounts"
          sub="Customer companies — relationship lens over the party registry. Open 360 for the full document chain."
          actions={
            <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
              New account
            </Button>
          }
        />
        <div className="ims-toolbar">
          <SearchInput
            wrapperClassName="ims-grow"
            placeholder="Search account, GSTIN, city…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search accounts"
          />
          <Select value={tier} onChange={(e) => setTier(e.target.value)} aria-label="Tier">
            <option value="">All tiers</option>
            {TIERS.map((t) => (
              <option key={t} value={t}>
                {ACCOUNT_TIER_META[t].label}
              </option>
            ))}
          </Select>
          <Select value={lifecycle} onChange={(e) => setLifecycle(e.target.value)} aria-label="Lifecycle">
            <option value="">All lifecycles</option>
            {LIFECYCLES.map((l) => (
              <option key={l} value={l}>
                {LIFECYCLE_META[l].label}
              </option>
            ))}
          </Select>
        </div>
        <Loaded state={state}>
          {(d) =>
            d.accounts.length ? (
              <DataTable
                columns={columns}
                rows={d.accounts}
                rowKey={(a) => a.partyId}
                onRowClick={(a) => navigate("customer360", `open:${a.partyId}`)}
                chevron
                caption="CRM accounts"
              />
            ) : (
              <EmptyState
                glyph="🏢"
                title="No accounts yet"
                actions={
                  <Button size="sm" variant="primary" onClick={() => setEditing("new")}>
                    New account
                  </Button>
                }
              >
                Create a customer account or convert an enquiry to start the CRM book.
              </EmptyState>
            )
          }
        </Loaded>
        <DuplicateHints />
        {editing ? (
          <AccountDialog
            key={editing === "new" ? "new" : editing.partyId}
            open
            initial={editing === "new" ? null : editing}
            onClose={() => setEditing(null)}
            onSaved={() => state.reload()}
          />
        ) : null}
      </Stack>
    </RequirePerm>
  );
}

function DuplicateMergeRow({
  suggestion,
  onMerged,
}: {
  suggestion: { a: { id: string; name: string }; b: { id: string; name: string }; score: number; reasons: string[] };
  onMerged: () => void;
}) {
  const { navigate } = useIms();
  const { run, busy } = useImsAction();
  const s = suggestion;
  return (
    <div className="ims-crm-desk-row">
      <div className="ims-between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div className="ims-strong" style={{ fontSize: 13 }}>
            {s.a.name} ↔ {s.b.name}
          </div>
          <div className="ims-faint" style={{ fontSize: 12 }}>
            Score {s.score} · {s.reasons.join(", ")}
          </div>
        </div>
        <span className="ims-row" style={{ gap: 6, flexWrap: "wrap" }}>
          <Button size="sm" variant="ghost" onClick={() => navigate("customer360", `open:${s.a.id}`)}>
            Open A
          </Button>
          <Button size="sm" variant="ghost" onClick={() => navigate("customer360", `open:${s.b.id}`)}>
            Open B
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy === `merge-a-${s.a.id}`}
            onClick={() =>
              void run(
                `merge-a-${s.a.id}`,
                () => imsCrm.mergeAccounts({ keepPartyId: s.a.id, mergePartyId: s.b.id }),
                { success: `Merged into ${s.a.name}` },
              ).then(onMerged)
            }
          >
            Keep A
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy === `merge-b-${s.b.id}`}
            onClick={() =>
              void run(
                `merge-b-${s.b.id}`,
                () => imsCrm.mergeAccounts({ keepPartyId: s.b.id, mergePartyId: s.a.id }),
                { success: `Merged into ${s.b.name}` },
              ).then(onMerged)
            }
          >
            Keep B
          </Button>
        </span>
      </div>
    </div>
  );
}

function DuplicateHints() {
  const dups = useImsData(() => imsCrm.accountDuplicates(), []);
  return (
    <Loaded state={dups}>
      {(d) =>
        d.suggestions.length ? (
          <Card interactive={false}>
            <Stack gap={10}>
              <div>
                <div className="ims-strong">Possible duplicates</div>
                <div className="ims-faint" style={{ fontSize: 12.5 }}>
                  Soft suggestions from GSTIN / mobile / email / name — confirm Keep A/B to set parent hierarchy (no hard delete).
                </div>
              </div>
              <Stack gap={8}>
                {d.suggestions.slice(0, 8).map((s) => (
                  <DuplicateMergeRow key={`${s.a.id}-${s.b.id}`} suggestion={s} onMerged={() => dups.reload()} />
                ))}
              </Stack>
            </Stack>
          </Card>
        ) : null
      }
    </Loaded>
  );
}

export default AccountsModule;
