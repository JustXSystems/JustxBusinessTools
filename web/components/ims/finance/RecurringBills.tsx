"use client";

import { useMemo, useState } from "react";
import { Alert, Badge, Button, Card, DataTable, EmptyState, Field, FormGrid, Input, Select, Switch, Textarea, type BosColumn } from "@/components/bos";
import { finance, type RecurringBillProfile, type RecurringBillInput } from "@/lib/ims/finance";
import { addDaysISO, dateLabel } from "@/lib/ims/format";
import { ErrorBlock, LoadingBlock, PageHeader, Stack, useIms, useImsAction, useImsData } from "../core";
import { blankLine, lineKey, LineEditor, toLineInputs, type EditableLine } from "../shared/LineEditor";
import { PartySelect } from "../shared/pickers";
import { BackLink } from "./shared";

type View = { kind: "list" } | { kind: "edit"; id: string | null };

const FREQ: Array<{ value: RecurringBillInput["frequency"]; label: string }> = [
  { value: "days", label: "Day(s)" },
  { value: "weeks", label: "Week(s)" },
  { value: "months", label: "Month(s)" },
  { value: "years", label: "Year(s)" },
];

export function RecurringBillsPanel({ onOpenBill }: { onOpenBill: (id: string) => void }) {
  const [view, setView] = useState<View>({ kind: "list" });
  if (view.kind === "edit") {
    return <RecurringBillEditor id={view.id} onClose={() => setView({ kind: "list" })} onOpenBill={onOpenBill} />;
  }
  return <RecurringBillList onNew={() => setView({ kind: "edit", id: null })} onEdit={(id) => setView({ kind: "edit", id })} onOpenBill={onOpenBill} />;
}

function RecurringBillList({ onNew, onEdit, onOpenBill }: { onNew: () => void; onEdit: (id: string) => void; onOpenBill: (id: string) => void }) {
  const { can } = useIms();
  const { run, busy } = useImsAction();
  const state = useImsData(() => finance.recurringBillProfiles(), []);
  const columns: BosColumn<RecurringBillProfile>[] = [
    {
      key: "name",
      header: "Profile",
      cell: (p) => (
        <span className="ims-cell-stack">
          <span className="ims-strong">{p.profileName}</span>
          <small>
            Every {p.repeatEvery} {p.frequency}
            {p.autoApprove ? " · auto-approve" : " · pending approval"}
          </small>
        </span>
      ),
    },
    {
      key: "supplier",
      header: "Supplier",
      cell: (p) => p.supplierName,
    },
    {
      key: "next",
      header: "Next run",
      cell: (p) => dateLabel(p.nextRunOn),
    },
    {
      key: "last",
      header: "Last bill",
      cell: (p) =>
        p.lastBillId && p.lastBillNo ? (
          <button type="button" className="ims-doc-ref" onClick={() => onOpenBill(p.lastBillId!)}>
            {p.lastBillNo}
          </button>
        ) : (
          <span className="ims-faint">—</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      cell: (p) => <Badge tag={p.status === "active" ? "mint" : p.status === "paused" ? "lavender" : "blue"}>{p.status}</Badge>,
    },
    {
      key: "actions",
      header: "",
      cell: (p) => (
        <div className="ims-row">
          {can("payables") && p.status === "active" ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy === `run-${p.id}`}
              onClick={() =>
                void run(`run-${p.id}`, () => finance.runRecurringBill(p.id), { success: "Bill generated from schedule" }).then((out) => {
                  if (out?.bill?.bill.id) onOpenBill(out.bill.bill.id);
                  state.reload();
                })
              }
            >
              Run now
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => onEdit(p.id)}>
            Edit
          </Button>
        </div>
      ),
    },
  ];

  return (
    <Stack gap={16}>
      <PageHeader
        title="Recurring bills"
        sub="Profiles that mint supplier bills on a schedule — rent, AMC, and recurring purchases."
        actions={
          can("payables") ? (
            <div className="ims-row">
              <Button
                size="sm"
                variant="ghost"
                disabled={busy === "tick"}
                onClick={() => void run("tick", () => finance.tickRecurringBills(), { success: "Due profiles processed" }).then(() => state.reload())}
              >
                Process due
              </Button>
              <Button variant="primary" icon="plus" onClick={onNew}>
                New profile
              </Button>
            </div>
          ) : null
        }
      />
      <LoadedList state={state} columns={columns} onNew={onNew} />
    </Stack>
  );
}

function LoadedList({
  state,
  columns,
  onNew,
}: {
  state: ReturnType<typeof useImsData<{ profiles: RecurringBillProfile[] }>>;
  columns: BosColumn<RecurringBillProfile>[];
  onNew: () => void;
}) {
  if (state.error) return <ErrorBlock error={state.error} onRetry={state.reload} />;
  if (!state.data) return <LoadingBlock rows={2} />;
  const profiles = state.data.profiles;
  if (!profiles.length) {
    return (
      <EmptyState
        title="No recurring bill profiles yet"
        actions={
          <Button variant="primary" icon="plus" onClick={onNew}>
            New profile
          </Button>
        }
      >
        Set up rent, utilities or monthly supply bills once — IMS generates the rest.
      </EmptyState>
    );
  }
  return <DataTable columns={columns} rows={profiles} rowKey={(p) => p.id} />;
}

function RecurringBillEditor({ id, onClose, onOpenBill }: { id: string | null; onClose: () => void; onOpenBill: (id: string) => void }) {
  const state = useImsData(() => (id ? finance.recurringBillProfile(id).then((r) => r.profile) : Promise.resolve(null)), [id]);
  if (id && state.data === null) {
    return state.error ? <ErrorBlock error={state.error} onRetry={state.reload} /> : <LoadingBlock rows={2} />;
  }
  return <RecurringBillForm key={id ?? "new"} profile={state.data} onClose={onClose} onOpenBill={onOpenBill} />;
}

function RecurringBillForm({
  profile,
  onClose,
  onOpenBill,
}: {
  profile: RecurringBillProfile | null;
  onClose: () => void;
  onOpenBill: (id: string) => void;
}) {
  const { session } = useIms();
  const { run, busy } = useImsAction();
  const today = session.today;
  const [profileName, setProfileName] = useState(profile?.profileName ?? "");
  const [supplier, setSupplier] = useState({ id: profile?.supplierId ?? null, name: profile?.supplierName ?? "" });
  const [frequency, setFrequency] = useState<RecurringBillInput["frequency"]>(profile?.frequency ?? "months");
  const [repeatEvery, setRepeatEvery] = useState(String(profile?.repeatEvery ?? 1));
  const [startOn, setStartOn] = useState(profile?.startOn ?? today);
  const [endOn, setEndOn] = useState(profile?.endOn ?? "");
  const [autoApprove, setAutoApprove] = useState(profile?.autoApprove ?? false);
  const [category, setCategory] = useState(profile?.category ?? "");
  const [notes, setNotes] = useState(profile?.notes ?? "");
  const [lines, setLines] = useState<EditableLine[]>(() =>
    profile?.lines?.length
      ? profile.lines.map((l) => ({
          key: lineKey(),
          itemId: l.itemId ?? null,
          name: l.name,
          sku: l.sku ?? null,
          hsn: l.hsn ?? null,
          unit: l.unit ?? null,
          qty: l.qty,
          rate: l.rate,
          discountPct: l.discountPct,
          gstRate: l.gstRate,
        }))
      : [blankLine(session.settings.defaultGstRate)],
  );
  const [touched, setTouched] = useState(false);

  const input = useMemo((): RecurringBillInput => {
    return {
      profileName: profileName.trim(),
      frequency,
      repeatEvery: Math.max(1, Number(repeatEvery) || 1),
      startOn,
      endOn: endOn || null,
      autoApprove,
      supplierId: supplier.id,
      supplierName: supplier.name.trim(),
      category: category.trim() || null,
      lines: toLineInputs(lines),
      notes: notes.trim() || null,
    };
  }, [profileName, frequency, repeatEvery, startOn, endOn, autoApprove, supplier, category, lines, notes]);

  const invalid = !input.profileName || !input.supplierName || !input.lines.length;

  const save = async () => {
    setTouched(true);
    if (invalid) return;
    const out = await run(
      "save",
      async () => (profile ? finance.updateRecurringBill(profile.id, input) : finance.createRecurringBill(input)),
      { success: profile ? "Profile updated" : "Recurring bill profile created" },
    );
    if (out) onClose();
  };

  return (
    <Stack gap={16}>
      <BackLink onClick={onClose}>All recurring bills</BackLink>
      <PageHeader title={profile ? "Edit recurring bill" : "New recurring bill"} sub="Each run creates a supplier bill. Auto-approve skips the approval queue when the schedule fires." />
      {profile?.status === "ended" ? (
        <Alert tone="amber" title="Ended">
          This profile no longer generates bills.
        </Alert>
      ) : null}
      <Card interactive={false}>
        <FormGrid columns="1fr 1fr">
          <Field label="Profile name *" error={touched && !input.profileName ? "Required" : undefined}>
            {({ id: fid, describedBy }) => (
              <Input id={fid} aria-describedby={describedBy} value={profileName} maxLength={160} onChange={(e) => setProfileName(e.target.value)} placeholder="e.g. Office rent monthly" />
            )}
          </Field>
          <Field label="Supplier *">
            {({ id: fid }) => <PartySelect id={fid} kind="supplier" value={supplier} onChange={(v) => setSupplier({ id: v.id, name: v.name })} />}
          </Field>
          <Field label="Repeat every">
            {({ id: fid, describedBy }) => (
              <div className="ims-row">
                <Input id={fid} aria-describedby={describedBy} type="number" min={1} max={120} value={repeatEvery} onChange={(e) => setRepeatEvery(e.target.value)} style={{ maxWidth: 88 }} />
                <Select value={frequency} onChange={(e) => setFrequency(e.target.value as RecurringBillInput["frequency"])} aria-label="Frequency">
                  {FREQ.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </Field>
          <Field label="Start on">
            {({ id: fid, describedBy }) => <Input id={fid} aria-describedby={describedBy} type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} />}
          </Field>
          <Field label="End on" hint="Optional">
            {({ id: fid, describedBy }) => <Input id={fid} aria-describedby={describedBy} type="date" value={endOn} min={startOn} onChange={(e) => setEndOn(e.target.value)} />}
          </Field>
          <Field label="Category">
            {({ id: fid }) => <Input id={fid} value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)} placeholder="Rent / Utilities / AMC" />}
          </Field>
          <label className="ims-row" style={{ fontSize: 12.5, alignSelf: "end" }}>
            <Switch checked={autoApprove} onChange={setAutoApprove} aria-label="Auto-approve generated bills" />
            Auto-approve when generated
          </label>
        </FormGrid>
      </Card>
      <Card interactive={false}>
        <div className="ims-compose-section">
          <h2 className="ims-compose-section-title">Line items</h2>
          <LineEditor lines={lines} onChange={setLines} intraState price="purchase" roundToRupee />
        </div>
      </Card>
      <Card interactive={false}>
        <Field label="Notes">{({ id: fid, describedBy }) => <Textarea id={fid} aria-describedby={describedBy} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />}</Field>
      </Card>
      <div className="fin-sticky-actions">
        <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>
          Cancel
        </Button>
        {profile?.status === "active" ? (
          <Button
            disabled={Boolean(busy)}
            onClick={() =>
              void run("run", () => finance.runRecurringBill(profile.id, { approve: autoApprove }), { success: "Bill generated" }).then((out) => {
                if (out?.bill?.bill.id) onOpenBill(out.bill.bill.id);
              })
            }
          >
            Generate now
          </Button>
        ) : null}
        <Button variant="primary" onClick={() => void save()} disabled={Boolean(busy)}>
          {busy === "save" ? "Saving…" : profile ? "Save profile" : "Create profile"}
        </Button>
      </div>
      {!profile ? (
        <p className="ims-muted" style={{ fontSize: 12.5 }}>
          First run on {dateLabel(startOn)} · preview next after that ~{" "}
          {dateLabel(addDaysISO(startOn, frequency === "days" ? Number(repeatEvery) || 1 : frequency === "weeks" ? 7 * (Number(repeatEvery) || 1) : 30))}
        </p>
      ) : null}
    </Stack>
  );
}
