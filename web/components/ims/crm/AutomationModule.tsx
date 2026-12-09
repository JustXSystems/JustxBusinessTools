"use client";

import "./crm.css";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Switch,
  type BosColumn,
} from "@/components/bos";
import {
  AUTOMATION_TRIGGER_META,
  imsCrm,
  type CrmAutomationRule,
  type CrmAutomationRun,
} from "@/lib/ims/crm";
import { timeAgo } from "@/lib/ims/format";
import { Loaded, PageHeader, RequirePerm, Stack, SubTabs, useImsAction, useImsData } from "../core";

type Tab = "rules" | "runs";

export function AutomationModule() {
  const [tab, setTab] = useState<Tab>("rules");
  const { run, busy } = useImsAction();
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
          ]}
        />

        {tab === "rules" ? (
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
      </Stack>
    </RequirePerm>
  );
}

export default AutomationModule;
