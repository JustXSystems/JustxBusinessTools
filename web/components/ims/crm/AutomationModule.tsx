"use client";

import "./crm.css";
import { useState } from "react";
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
  Select,
  Switch,
  type BosColumn,
} from "@/components/bos";
import {
  AUTOMATION_TRIGGER_META,
  imsCrm,
  type CadenceChannel,
  type CadenceStep,
  type CrmAutomationRule,
  type CrmAutomationRun,
  type CrmCadence,
} from "@/lib/ims/crm";
import { timeAgo } from "@/lib/ims/format";
import { hydrateModuleConfigs } from "@/lib/ims/module-configs";
import { Loaded, PageHeader, RequirePerm, Stack, SubTabs, useIms, useImsAction, useImsData } from "../core";

type Tab = "rules" | "runs" | "cadences";

const CADENCE_CHANNELS: ReadonlyArray<{ value: CadenceChannel; label: string }> = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "call", label: "Call" },
  { value: "email", label: "Email" },
  { value: "task", label: "Task" },
];

type StepRow = { dayOffset: string; channel: CadenceChannel; template: string };
const blankStep = (dayOffset = "0"): StepRow => ({ dayOffset, channel: "whatsapp", template: "" });

function CadenceDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { run, busy } = useImsAction();
  const [name, setName] = useState("");
  const [targetKind, setTargetKind] = useState<"opportunity" | "enquiry">("opportunity");
  const [steps, setSteps] = useState<StepRow[]>([blankStep("0")]);

  const setStep = (i: number, patch: Partial<StepRow>) =>
    setSteps((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const parsed: CadenceStep[] = steps.map((s) => ({
    dayOffset: Math.trunc(Number(s.dayOffset)),
    channel: s.channel,
    template: s.template.trim(),
  }));
  const valid =
    name.trim().length >= 2 &&
    parsed.length > 0 &&
    parsed.every((s) => Number.isFinite(s.dayOffset) && s.dayOffset >= 0 && s.template.length > 0);

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title="New cadence"
      description="A timed sequence of follow-up touches for an opportunity or enquiry."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy === "cadence"}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy === "cadence" || !valid}
            onClick={() =>
              void run(
                "cadence",
                async () => {
                  const res = await imsCrm.cadences.create({ name: name.trim(), targetKind, steps: parsed });
                  onSaved();
                  onClose();
                  return res;
                },
                { success: "Cadence created" },
              )
            }
          >
            {busy === "cadence" ? "Saving…" : "Create cadence"}
          </Button>
        </>
      }
    >
      <Stack gap={12}>
        <FormGrid>
          <Field label="Name *">
            {({ id }) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="7-day quote chase" />}
          </Field>
          <Field label="Applies to">
            {({ id }) => (
              <Select id={id} value={targetKind} onChange={(e) => setTargetKind(e.target.value as "opportunity" | "enquiry")}>
                <option value="opportunity">Opportunity</option>
                <option value="enquiry">Enquiry</option>
              </Select>
            )}
          </Field>
        </FormGrid>
        <div className="ims-strong">Steps</div>
        {steps.map((s, i) => (
          <div key={i} className="ims-toolbar" style={{ marginBottom: 0, alignItems: "flex-end" }}>
            <Input
              type="number"
              min={0}
              step={1}
              value={s.dayOffset}
              onChange={(e) => setStep(i, { dayOffset: e.target.value })}
              aria-label={`Step ${i + 1} day offset`}
              placeholder="Day"
              style={{ maxWidth: 90 }}
            />
            <Select
              value={s.channel}
              onChange={(e) => setStep(i, { channel: e.target.value as CadenceChannel })}
              aria-label={`Step ${i + 1} channel`}
              style={{ maxWidth: 140 }}
            >
              {CADENCE_CHANNELS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Input
              value={s.template}
              onChange={(e) => setStep(i, { template: e.target.value })}
              aria-label={`Step ${i + 1} template`}
              placeholder="Template / message / task text"
              className="ims-grow"
            />
            <Button
              size="sm"
              variant="ghost"
              disabled={steps.length <= 1}
              onClick={() => setSteps((rows) => rows.filter((_, j) => j !== i))}
              aria-label={`Remove step ${i + 1}`}
            >
              Remove
            </Button>
          </div>
        ))}
        <div>
          <Button
            size="sm"
            variant="secondary"
            icon="plus"
            disabled={steps.length >= 20}
            onClick={() =>
              setSteps((rows) => [...rows, blankStep(String((Number(rows[rows.length - 1]?.dayOffset) || 0) + 2))])
            }
          >
            Add step
          </Button>
        </div>
      </Stack>
    </Dialog>
  );
}

function EnrollDialog({ cadence, onClose, onDone }: { cadence: CrmCadence; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useImsAction();
  const [targetId, setTargetId] = useState("");
  const [partyId, setPartyId] = useState("");

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Enroll in ${cadence.name}`}
      description={`Paste the ${cadence.targetKind} id to start this cadence for.`}
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy === "enroll"}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy === "enroll" || !targetId.trim()}
            onClick={() =>
              void run(
                "enroll",
                async () => {
                  const res = await imsCrm.cadences.enroll(cadence.id, {
                    targetKind: cadence.targetKind,
                    targetId: targetId.trim(),
                    partyId: partyId.trim() || undefined,
                  });
                  onDone();
                  onClose();
                  return res;
                },
                { success: "Enrolled in cadence" },
              )
            }
          >
            {busy === "enroll" ? "Enrolling…" : "Enroll"}
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label={`${cadence.targetKind === "opportunity" ? "Opportunity" : "Enquiry"} id *`} full>
          {({ id }) => <Input id={id} value={targetId} onChange={(e) => setTargetId(e.target.value)} autoFocus />}
        </Field>
        <Field label="Account (party) id" hint="Optional — used for WhatsApp / contact lookup" full>
          {({ id }) => <Input id={id} value={partyId} onChange={(e) => setPartyId(e.target.value)} />}
        </Field>
      </FormGrid>
    </Dialog>
  );
}

export function AutomationModule() {
  const { session } = useIms();
  const crmCfg = hydrateModuleConfigs(session.settings?.moduleConfigs).crm;
  const [tab, setTab] = useState<Tab>("rules");
  const [creatingCadence, setCreatingCadence] = useState(false);
  const [enrolling, setEnrolling] = useState<CrmCadence | null>(null);
  const { run, busy } = useImsAction();
  const cadencesState = useImsData(
    () =>
      crmCfg.cadencesEnabled
        ? imsCrm.cadences.list()
        : Promise.resolve({ enabled: false, cadences: [] as CrmCadence[] }),
    [crmCfg.cadencesEnabled],
  );
  const rulesState = useImsData(() => imsCrm.automation.rules.list(), []);
  const runsState = useImsData(() => imsCrm.automation.runs({ limit: 50 }), [tab]);
  const settingsState = useImsData(() => imsCrm.settings.get(), []);

  const ruleColumns: BosColumn<CrmAutomationRule>[] = [
    {
      key: "name",
      header: "Rule",
      cell: (r) => (
        <span className="ims-crm-list-row">
          <span className="ims-strong">{r.name}</span>
          <small className="ims-faint">Priority {r.priority} · {r.runCount} runs</small>
        </span>
      ),
    },
    {
      key: "trigger",
      header: "Trigger",
      cell: (r) => <Badge tone="blue">{AUTOMATION_TRIGGER_META[r.trigger]?.label ?? r.trigger}</Badge>,
    },
    {
      key: "actions",
      header: "Actions",
      cell: (r) => <span className="ims-muted">{(r.actionsJson ?? []).map((a) => a.kind).join(", ") || "—"}</span>,
    },
    {
      key: "active",
      header: "Active",
      cell: (r) => (
        <Switch
          checked={r.active}
          aria-label={`Toggle ${r.name}`}
          onChange={(active) =>
            void run(
              `tog-${r.id}`,
              () => imsCrm.automation.rules.update(r.id, { active }),
              { success: active ? "Rule enabled" : "Rule disabled" },
            ).then(() => rulesState.reload())
          }
        />
      ),
    },
    {
      key: "last",
      header: "Last run",
      cell: (r) => <span className="ims-muted">{r.lastRunAt ? timeAgo(r.lastRunAt) : "—"}</span>,
    },
  ];

  const runColumns: BosColumn<CrmAutomationRun>[] = [
    { key: "rule", header: "Rule", cell: (r) => <span className="ims-strong">{r.ruleName}</span> },
    {
      key: "trigger",
      header: "Trigger",
      cell: (r) => <Badge tone="neutral">{AUTOMATION_TRIGGER_META[r.trigger]?.label ?? r.trigger}</Badge>,
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <Badge tone={r.status === "success" ? "emerald" : r.status === "failed" ? "coral" : "amber"}>{r.status}</Badge>
      ),
    },
    { key: "summary", header: "Summary", cell: (r) => <span className="ims-muted">{r.summary}</span> },
    { key: "at", header: "When", cell: (r) => <span className="ims-muted">{timeAgo(r.createdAt)}</span> },
  ];

  const cadenceColumns: BosColumn<CrmCadence>[] = [
    {
      key: "name",
      header: "Cadence",
      cell: (c) => (
        <span className="ims-crm-list-row">
          <span className="ims-strong">{c.name}</span>
          <small className="ims-faint">
            {c.steps.length} step{c.steps.length === 1 ? "" : "s"}
            {c.createdByName ? ` · ${c.createdByName}` : ""}
          </small>
        </span>
      ),
    },
    {
      key: "target",
      header: "Applies to",
      cell: (c) => <Badge tone="blue">{c.targetKind === "opportunity" ? "Opportunity" : "Enquiry"}</Badge>,
    },
    {
      key: "steps",
      header: "Sequence",
      cell: (c) => (
        <span className="ims-muted">
          {c.steps.map((s) => `D${s.dayOffset} ${s.channel}`).join(" → ") || "—"}
        </span>
      ),
    },
    {
      key: "active",
      header: "Status",
      cell: (c) => <Badge tone={c.active ? "emerald" : "neutral"}>{c.active ? "Active" : "Paused"}</Badge>,
    },
    {
      key: "enroll",
      header: "",
      cell: (c) => (
        <Button size="sm" variant="secondary" disabled={!c.active} onClick={() => setEnrolling(c)}>
          Enroll
        </Button>
      ),
    },
  ];

  return (
    <RequirePerm perm="crmAutomation" what="CRM automation">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Automation"
          sub="Explainable rules — assign, remind, WhatsApp, stage moves and SLA breach. Not a black-box AI workflow."
          actions={
            <>
              <Button
                variant="secondary"
                disabled={busy === "digest"}
                onClick={() =>
                  void run("digest", () => imsCrm.pushDigest({ dryRun: false }), {
                    success: "Owner digests pushed",
                  })
                }
              >
                {busy === "digest" ? "Pushing…" : "Push digests"}
              </Button>
              <Button
                variant="primary"
                disabled={busy === "run"}
                onClick={() =>
                  void run("run", () => imsCrm.automation.runNow({ dryRun: false }), { success: "Automation run requested" }).then(() => {
                    rulesState.reload();
                    runsState.reload();
                    setTab("runs");
                  })
                }
              >
                {busy === "run" ? "Running…" : "Run now"}
              </Button>
            </>
          }
        />
        <Loaded state={settingsState}>
          {(s) => (
            <Card interactive={false}>
              <Stack gap={8}>
                <div className="ims-strong">CRM settings snapshot</div>
                <div className="ims-faint" style={{ fontSize: 12.5 }}>
                  Suite {s.crm.enabled === false ? "off" : "on"}
                  {" · "}
                  high-value ₹{(s.crm.highValueWonContactInr ?? 100000).toLocaleString("en-IN")}
                  {s.crm.requireBuyingCommitteeOnHighValue ? " · buying-committee gate on" : ""}
                  {s.crm.digestPushEnabled === false ? " · digests off" : " · digests on"}
                  . Change under Settings → CRM.
                </div>
              </Stack>
            </Card>
          )}
        </Loaded>
        <SubTabs
          label="Automation"
          value={tab}
          onChange={setTab}
          options={[
            { value: "rules", label: "Rules" },
            { value: "runs", label: "Run log" },
            ...(crmCfg.cadencesEnabled ? [{ value: "cadences" as const, label: "Cadences" }] : []),
          ]}
        />

        {tab === "cadences" && crmCfg.cadencesEnabled ? (
          <Stack gap={12}>
            <div className="ims-toolbar" style={{ marginBottom: 0 }}>
              <span className="ims-faint ims-grow" style={{ fontSize: 12.5 }}>
                Timed follow-up sequences. Sends respect quiet hours {crmCfg.cadenceQuietHourStart}:00–{crmCfg.cadenceQuietHourEnd}:00.
              </span>
              <Button size="sm" variant="primary" icon="plus" onClick={() => setCreatingCadence(true)}>
                New cadence
              </Button>
            </div>
            <Loaded state={cadencesState}>
              {(d) =>
                d.cadences.length ? (
                  <DataTable columns={cadenceColumns} rows={d.cadences} rowKey={(c) => c.id} caption="Cadences" />
                ) : (
                  <Card interactive={false}>
                    <EmptyState
                      glyph="⏱"
                      title="No cadences yet"
                      actions={
                        <Button size="sm" variant="primary" onClick={() => setCreatingCadence(true)}>
                          New cadence
                        </Button>
                      }
                    >
                      Build a day-by-day sequence of WhatsApp, call, email and task touches, then enroll deals or enquiries.
                    </EmptyState>
                  </Card>
                )
              }
            </Loaded>
          </Stack>
        ) : tab === "rules" ? (
          <Loaded state={rulesState}>
            {(d) =>
              d.rules.length ? (
                <DataTable columns={ruleColumns} rows={d.rules} rowKey={(r) => r.id} caption="Automation rules" />
              ) : (
                <Card interactive={false}>
                  <EmptyState glyph="⟳" title="No rules yet">
                    Rules will appear here once the automation engine is deployed. Triggers include enquiry created, ack SLA breach, follow-up overdue, opportunity stage change, service SLA and invoice overdue.
                  </EmptyState>
                </Card>
              )
            }
          </Loaded>
        ) : (
          <Loaded state={runsState}>
            {(d) =>
              d.runs.length ? (
                <DataTable columns={runColumns} rows={d.runs} rowKey={(r) => r.id} caption="Automation runs" />
              ) : (
                <Card interactive={false}>
                  <EmptyState glyph="📋" title="No runs logged">
                    Use Run now after rules are configured, or wait for triggers to fire.
                  </EmptyState>
                </Card>
              )
            }
          </Loaded>
        )}
        {creatingCadence ? (
          <CadenceDialog onClose={() => setCreatingCadence(false)} onSaved={() => cadencesState.reload()} />
        ) : null}
        {enrolling ? (
          <EnrollDialog cadence={enrolling} onClose={() => setEnrolling(null)} onDone={() => cadencesState.reload()} />
        ) : null}
      </Stack>
    </RequirePerm>
  );
}

export default AutomationModule;
