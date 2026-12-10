"use client";

import "./crm.css";
import { useState, type ReactNode } from "react";
import { Badge, Button, Card, EmptyState, Field, FormGrid, Input, KpiCard, ProgressBar } from "@/components/bos";
import {
  imsCrm,
  type CommandCenterResponse,
  type CrmQuota,
  type ForecastResponse,
  type LostReasonsResponse,
  type RadarResponse,
  type SourcesResponse,
} from "@/lib/ims/crm";
import { inr, inrCompact, timeAgo } from "@/lib/ims/format";
import { hydrateModuleConfigs } from "@/lib/ims/module-configs";
import { Loaded, PageHeader, RequirePerm, Stack, useIms, useImsAction, useImsData, type ImsData } from "../core";

const RADAR_LIMIT = 6;

function Panel<T>({
  title,
  note,
  state,
  action,
  children,
}: {
  title: string;
  note?: string;
  state: ImsData<T>;
  action?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  return (
    <Card interactive={false} className="ims-crm-rc-panel">
      <div className="ims-between" style={{ gap: 8 }}>
        <div>
          <div className="ims-strong">{title}</div>
          {note ? (
            <div className="ims-faint" style={{ fontSize: 12 }}>
              {note}
            </div>
          ) : null}
        </div>
        {action}
      </div>
      <Loaded state={state} rows={3}>
        {children}
      </Loaded>
    </Card>
  );
}

function Disabled({ children }: { children: ReactNode }) {
  return <div className="ims-faint" style={{ fontSize: 13 }}>{children}</div>;
}

function quotaTone(q: CrmQuota): "emerald" | "amber" | "coral" {
  if (q.onTrack) return "emerald";
  return Math.max(q.amountPct, q.dealsPct) >= 40 ? "amber" : "coral";
}

const currentYm = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

function QuotaForm({ defaultPeriodYm, onCreated }: { defaultPeriodYm?: string; onCreated: () => void }) {
  const { run, busy } = useImsAction();
  const [ownerUserId, setOwnerUserId] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [targetDeals, setTargetDeals] = useState("");
  const [periodYm, setPeriodYm] = useState(defaultPeriodYm || currentYm());

  const ownerId = Number(ownerUserId);
  const amount = Number(targetAmount);
  const deals = targetDeals === "" ? 0 : Number(targetDeals);
  const valid =
    Number.isInteger(ownerId) &&
    ownerId > 0 &&
    Number.isFinite(amount) &&
    amount >= 0 &&
    targetAmount !== "" &&
    Number.isInteger(deals) &&
    deals >= 0 &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(periodYm);

  return (
    <div className="ims-crm-desk-row" style={{ display: "grid", gap: 8 }}>
      <div className="ims-strong" style={{ fontSize: 13 }}>
        Set owner target
      </div>
      <FormGrid>
        <Field label="Owner user ID *">
          {({ id }) => (
            <Input id={id} type="number" min={1} step={1} value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)} />
          )}
        </Field>
        <Field label="Owner name">
          {({ id }) => <Input id={id} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Shown on the leaderboard" />}
        </Field>
        <Field label="Target amount (₹) *">
          {({ id }) => <Input id={id} type="number" min={0} value={targetAmount} onChange={(e) => setTargetAmount(e.target.value)} />}
        </Field>
        <Field label="Target deals">
          {({ id }) => <Input id={id} type="number" min={0} step={1} value={targetDeals} onChange={(e) => setTargetDeals(e.target.value)} />}
        </Field>
        <Field label="Period (YYYY-MM) *">
          {({ id }) => <Input id={id} type="month" value={periodYm} onChange={(e) => setPeriodYm(e.target.value)} />}
        </Field>
      </FormGrid>
      <div className="ims-toolbar" style={{ marginBottom: 0 }}>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy === "quota" || !valid}
          onClick={() =>
            void run(
              "quota",
              () =>
                imsCrm.quotas.create({
                  ownerUserId: ownerId,
                  ownerName: ownerName.trim() || null,
                  periodYm,
                  targetAmount: amount,
                  targetDeals: deals,
                }),
              { success: "Quota saved" },
            ).then((res) => {
              if (!res) return;
              setOwnerUserId("");
              setOwnerName("");
              setTargetAmount("");
              setTargetDeals("");
              onCreated();
            })
          }
        >
          {busy === "quota" ? "Saving…" : "Save quota"}
        </Button>
      </div>
    </div>
  );
}

function Tile({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  if (!onClick) return <div className="ims-crm-rc-tile">{children}</div>;
  return (
    <button type="button" className="ims-crm-rc-tile is-link" onClick={onClick}>
      {children}
    </button>
  );
}

export function RevenueCommandCenter() {
  const { navigate, session } = useIms();
  const crm = hydrateModuleConfigs(session.settings.moduleConfigs).crm;

  const command = useImsData<CommandCenterResponse>(() => imsCrm.commandCenter(), []);
  const forecast = useImsData<ForecastResponse | null>(
    () => (crm.forecastEnabled ? imsCrm.forecast() : Promise.resolve(null)),
    [crm.forecastEnabled],
  );
  const radar = useImsData<RadarResponse | null>(
    () => (crm.atRiskRadarEnabled ? imsCrm.radar() : Promise.resolve(null)),
    [crm.atRiskRadarEnabled],
  );
  const lost = useImsData<LostReasonsResponse | null>(
    () => (crm.lostReasonAnalyticsEnabled ? imsCrm.analyticsLostReasons() : Promise.resolve(null)),
    [crm.lostReasonAnalyticsEnabled],
  );
  const sources = useImsData<SourcesResponse | null>(
    () => (crm.sourceAnalyticsEnabled ? imsCrm.analyticsSources() : Promise.resolve(null)),
    [crm.sourceAnalyticsEnabled],
  );
  const quotas = useImsData<{ enabled: boolean; periodYm?: string; quotas: CrmQuota[] } | null>(
    () => (crm.quotasEnabled ? imsCrm.quotas.list() : Promise.resolve(null)),
    [crm.quotasEnabled],
  );

  const reloadAll = () => {
    command.reload();
    if (crm.forecastEnabled) forecast.reload();
    if (crm.atRiskRadarEnabled) radar.reload();
    if (crm.lostReasonAnalyticsEnabled) lost.reload();
    if (crm.sourceAnalyticsEnabled) sources.reload();
    if (crm.quotasEnabled) quotas.reload();
  };

  const anyInsight =
    crm.forecastEnabled ||
    crm.atRiskRadarEnabled ||
    crm.lostReasonAnalyticsEnabled ||
    crm.sourceAnalyticsEnabled ||
    crm.quotasEnabled;

  return (
    <RequirePerm perm={["reports", "crmOpportunities", "crmAccounts"]} what="the revenue command center">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Revenue Command"
          sub="Pipeline, forecast, collections and service risk — one view for the owner’s morning review."
          actions={
            <>
              <Button variant="secondary" icon="refresh" onClick={reloadAll}>
                Refresh
              </Button>
              <Button variant="secondary" onClick={() => navigate("crmActionDesk")}>
                Action Desk
              </Button>
            </>
          }
        />

        <Loaded state={command}>
          {(c) =>
            !c.enabled ? (
              <Card interactive={false}>
                <EmptyState glyph="◈" title="Revenue Command is switched off">
                  Turn it on in Settings → CRM → Competitive screens.
                </EmptyState>
              </Card>
            ) : (
              <Stack gap={12}>
                <div className="ims-crm-rc-kpis">
                  <Tile onClick={() => navigate("opportunities")}>
                    <KpiCard
                      interactive={false}
                      label="Open pipeline"
                      value={inrCompact(c.openPipelineValue)}
                      valueTone="blue"
                      delta={`${c.openDeals} open deals`}
                      deltaTone="muted"
                    />
                  </Tile>
                  {crm.forecastEnabled && forecast.data?.enabled ? (
                    <Tile onClick={() => navigate("opportunities")}>
                      <KpiCard
                        interactive={false}
                        label="Weighted forecast"
                        value={inrCompact(forecast.data.totalWeighted)}
                        delta={`${forecast.data.months.length}-month horizon`}
                        deltaTone="muted"
                      />
                    </Tile>
                  ) : null}
                  <Tile onClick={() => navigate("opportunities")}>
                    <KpiCard
                      interactive={false}
                      label="Won this month"
                      value={inrCompact(c.wonThisMonthValue)}
                      valueTone="emerald"
                      delta={`${c.wonThisMonth} deals`}
                      deltaTone="muted"
                    />
                  </Tile>
                  <Tile onClick={() => navigate("receivables")}>
                    <KpiCard
                      interactive={false}
                      label="Overdue collections"
                      value={inrCompact(c.overdueValue)}
                      valueTone={c.overdueInvoices > 0 ? "coral" : "emerald"}
                      delta={`${c.overdueInvoices} invoices`}
                      deltaTone={c.overdueInvoices > 0 ? "down" : "muted"}
                    />
                  </Tile>
                  <Tile onClick={() => navigate("crmService")}>
                    <KpiCard
                      interactive={false}
                      label="Service SLA breaches"
                      value={c.serviceSlaBreaches}
                      valueTone={c.serviceSlaBreaches > 0 ? "coral" : "emerald"}
                      delta={c.serviceSlaBreaches > 0 ? "Open tickets past SLA" : "All within SLA"}
                      deltaTone={c.serviceSlaBreaches > 0 ? "down" : "muted"}
                    />
                  </Tile>
                  {crm.installedBaseEnabled ? (
                    <Tile onClick={() => navigate("accounts")}>
                      <KpiCard
                        interactive={false}
                        label="Renewals due ≤ 30d"
                        value={c.renewalsDueSoon}
                        valueTone={c.renewalsDueSoon > 0 ? "amber" : undefined}
                        delta="AMC / warranty contracts"
                        deltaTone="muted"
                      />
                    </Tile>
                  ) : null}
                </div>
                <div className="ims-faint" style={{ fontSize: 11.5 }}>
                  Updated {timeAgo(c.generatedAt) || "just now"}
                </div>
              </Stack>
            )
          }
        </Loaded>

        {!anyInsight ? (
          <Card interactive={false}>
            <EmptyState glyph="◈" title="No insight panels enabled">
              Forecast, radar, quotas and analytics are switched off in Settings → CRM.
            </EmptyState>
          </Card>
        ) : (
          <div className="ims-crm-rc-grid">
            {crm.forecastEnabled ? (
              <Panel
                title="Forecast"
                note="Open deals by expected close month — weighted vs best case"
                state={forecast}
              >
                {(f) => {
                  if (!f) return null;
                  if (!f.enabled) return <Disabled>Forecast is switched off.</Disabled>;
                  const max = Math.max(1, ...f.months.map((m) => m.bestCase));
                  return (
                    <Stack gap={10}>
                      <div className="ims-crm-rc-forecast">
                        {f.months.map((m) => (
                          <div key={m.ym} className="ims-crm-rc-fc-col" title={`${m.dealCount} deals`}>
                            <div className="ims-crm-rc-fc-bars">
                              <div className="ims-crm-rc-fc-best" style={{ height: `${(m.bestCase / max) * 100}%` }}>
                                <div
                                  className="ims-crm-rc-fc-weighted"
                                  style={{ height: m.bestCase > 0 ? `${(m.weighted / m.bestCase) * 100}%` : 0 }}
                                />
                              </div>
                            </div>
                            <div className="ims-strong" style={{ fontSize: 12 }}>
                              {inrCompact(m.weighted)}
                            </div>
                            <div className="ims-faint" style={{ fontSize: 11 }}>
                              {m.label}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="ims-row" style={{ gap: 12, flexWrap: "wrap", fontSize: 12 }}>
                        <span className="ims-faint">
                          Weighted <b className="ims-strong">{inr(f.totalWeighted)}</b>
                        </span>
                        <span className="ims-faint">
                          Best case <b className="ims-strong">{inr(f.totalBestCase)}</b>
                        </span>
                        {f.undatedWeighted > 0 ? (
                          <span className="ims-faint">
                            Undated / outside horizon <b className="ims-strong">{inr(f.undatedWeighted)}</b>
                          </span>
                        ) : null}
                      </div>
                    </Stack>
                  );
                }}
              </Panel>
            ) : null}

            {crm.atRiskRadarEnabled ? (
              <Panel
                title="At-risk radar"
                note={`Stale ≥ ${crm.staleDealDays}d · silent accounts ≥ ${crm.silentAccountDays}d`}
                state={radar}
              >
                {(r) => {
                  if (!r) return null;
                  if (!r.enabled) return <Disabled>Radar is switched off.</Disabled>;
                  if (!r.deals.length && !r.accounts.length) {
                    return (
                      <EmptyState glyph="✓" title="Nothing at risk">
                        No stale deals or silent accounts right now.
                      </EmptyState>
                    );
                  }
                  return (
                    <Stack gap={8}>
                      {r.deals.slice(0, RADAR_LIMIT).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          className="ims-crm-desk-row ims-crm-rc-row"
                          onClick={() => navigate("opportunities", `open:${d.id}`)}
                        >
                          <div className="ims-between" style={{ gap: 8 }}>
                            <span className="ims-strong">{d.name || "Deal"}</span>
                            <Badge tone={d.severity === "high" ? "coral" : "amber"}>
                              {d.severity === "high" ? "High" : "Medium"}
                            </Badge>
                          </div>
                          <div className="ims-faint" style={{ fontSize: 12.5 }}>
                            {d.reason}
                            {d.amount > 0 ? ` · ${inr(d.amount)}` : ""}
                          </div>
                        </button>
                      ))}
                      {r.deals.length > RADAR_LIMIT ? (
                        <Button size="sm" variant="ghost" onClick={() => navigate("opportunities")}>
                          +{r.deals.length - RADAR_LIMIT} more at-risk deals
                        </Button>
                      ) : null}
                      {r.accounts.length ? (
                        <div className="ims-crm-rc-sub">Silent accounts · {r.accounts.length}</div>
                      ) : null}
                      {r.accounts.slice(0, RADAR_LIMIT).map((a) => (
                        <button
                          key={a.partyId}
                          type="button"
                          className="ims-crm-desk-row ims-crm-rc-row"
                          onClick={() => navigate("customer360", `open:${a.partyId}`)}
                        >
                          <span className="ims-strong">{a.name || "Account"}</span>
                          <div className="ims-faint" style={{ fontSize: 12.5 }}>
                            {a.reason}
                          </div>
                        </button>
                      ))}
                      {r.accounts.length > RADAR_LIMIT ? (
                        <Button size="sm" variant="ghost" onClick={() => navigate("accounts")}>
                          +{r.accounts.length - RADAR_LIMIT} more silent accounts
                        </Button>
                      ) : null}
                    </Stack>
                  );
                }}
              </Panel>
            ) : null}

            {crm.quotasEnabled ? (
              <Panel title="Quota attainment" note="Won vs target this period, by owner" state={quotas}>
                {(q) => {
                  if (!q) return null;
                  if (!q.enabled) return <Disabled>Quotas are switched off.</Disabled>;
                  const form = <QuotaForm defaultPeriodYm={q.periodYm} onCreated={() => quotas.reload()} />;
                  if (!q.quotas.length) {
                    return (
                      <Stack gap={10}>
                        {form}
                        <EmptyState glyph="🎯" title="No quotas set">
                          Add owner targets for {q.periodYm ?? "this month"} to track attainment here.
                        </EmptyState>
                      </Stack>
                    );
                  }
                  return (
                    <Stack gap={10}>
                      {form}
                      {q.quotas.map((o) => (
                        <div key={o.id} className="ims-crm-rc-quota">
                          <div className="ims-between" style={{ gap: 8 }}>
                            <span className="ims-strong">{o.ownerName || `Owner #${o.ownerUserId}`}</span>
                            <Badge tone={quotaTone(o)}>{o.amountPct}%</Badge>
                          </div>
                          <ProgressBar value={o.amountPct} tone={quotaTone(o)} label={`${o.ownerName} attainment`} />
                          <div className="ims-faint" style={{ fontSize: 12 }}>
                            {inr(o.wonAmount)} of {inr(o.targetAmount)}
                            {o.targetDeals > 0 ? ` · ${o.wonDeals}/${o.targetDeals} deals` : ""}
                          </div>
                        </div>
                      ))}
                    </Stack>
                  );
                }}
              </Panel>
            ) : null}

            {crm.lostReasonAnalyticsEnabled ? (
              <Panel title="Lost reasons" note="Why deals are lost — by count and value" state={lost}>
                {(l) => {
                  if (!l) return null;
                  if (!l.enabled) return <Disabled>Lost-reason analytics are switched off.</Disabled>;
                  if (!l.reasons.length) {
                    return (
                      <EmptyState glyph="✓" title="No lost deals">
                        Reasons appear here once deals are marked lost.
                      </EmptyState>
                    );
                  }
                  const top = Math.max(1, ...l.reasons.map((r) => r.count));
                  return (
                    <Stack gap={8}>
                      {l.reasons.slice(0, 6).map((r) => (
                        <div key={r.reason} className="ims-crm-rc-meter">
                          <div className="ims-between" style={{ gap: 8 }}>
                            <span className="ims-strong" style={{ textTransform: "capitalize" }}>
                              {r.reason}
                            </span>
                            <span className="ims-faint" style={{ fontSize: 12 }}>
                              {r.count} · {inr(r.amount)}
                            </span>
                          </div>
                          <ProgressBar value={(r.count / top) * 100} tone="coral" label={`${r.reason} share`} />
                        </div>
                      ))}
                    </Stack>
                  );
                }}
              </Panel>
            ) : null}

            {crm.sourceAnalyticsEnabled ? (
              <Panel
                title="Lead sources"
                note="Enquiry value by source"
                state={sources}
                action={
                  <Button size="sm" variant="ghost" onClick={() => navigate("enquiries")}>
                    Enquiries
                  </Button>
                }
              >
                {(s) => {
                  if (!s) return null;
                  if (!s.enabled) return <Disabled>Source analytics are switched off.</Disabled>;
                  if (!s.sources.length) {
                    return (
                      <EmptyState glyph="📥" title="No enquiries yet">
                        Source attribution fills in as enquiries are logged.
                      </EmptyState>
                    );
                  }
                  const top = Math.max(1, ...s.sources.map((x) => x.value));
                  return (
                    <Stack gap={8}>
                      {s.sources.slice(0, 6).map((x) => (
                        <div key={x.source} className="ims-crm-rc-meter">
                          <div className="ims-between" style={{ gap: 8 }}>
                            <span className="ims-strong" style={{ textTransform: "capitalize" }}>
                              {x.source}
                            </span>
                            <span className="ims-faint" style={{ fontSize: 12 }}>
                              {x.count} · {inr(x.value)}
                            </span>
                          </div>
                          <ProgressBar value={(x.value / top) * 100} tone="blue" label={`${x.source} value share`} />
                        </div>
                      ))}
                    </Stack>
                  );
                }}
              </Panel>
            ) : null}
          </div>
        )}
      </Stack>
    </RequirePerm>
  );
}

export default RevenueCommandCenter;
