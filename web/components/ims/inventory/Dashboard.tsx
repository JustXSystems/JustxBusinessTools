"use client";

import "./inventory-a.css";
import "../home/home.css";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { DonutChart, Grid, WidgetCard, WidgetRow, type BosKpi } from "@/components/bos";
import type { ImsModuleKey, ImsPermission, MovementType, Period } from "@/lib/ims/api";
import { MOVEMENT_LABEL, movementTypeLabel, dateLabel, dateRange, dayMonth, greetingFor, inr, inrCompact, pct, qtyText, signedQty, timeAgo } from "@/lib/ims/format";
import { hasConnectedTools } from "@/lib/ims/connected";
import { invA, type ImsDashboardPlus } from "@/lib/ims/inventory-a";
import { useStoredList } from "@/lib/ims/recent";
import { Loaded, PeriodPicker, Stack, useIms, useImsData } from "../core";
import { visibleModules } from "../modules";
import { HomeCustomize } from "../home/HomeCustomize";
import { HomeLaunchpad } from "../home/HomeLaunchpad";
import {
  HOME_HIDDEN_KEY,
  HOME_QUICK_KEY,
  availableQuickActions,
  buildFocusCards,
  healthScore,
  isSectionVisible,
  selectQuickActions,
  type FocusCard,
  type HomeSectionId,
} from "../home/home-layout";
import { KpiLink, movementDelta } from "./ItemDetail";

type Nav = (module: ImsModuleKey, intent?: string) => void;

/* ---------- 14-day flow chart (two series; the kit charts are sized for ≤6 bars) ---------- */

function FlowChart({ series, today }: { series: ImsDashboardPlus["series"]; today: string }) {
  const slot = 26;
  const height = 150;
  const base = height - 20;
  const top = 12;
  const max = Math.max(1, ...series.flatMap((s) => [s.in, s.out]));
  const h = (v: number) => (v > 0 ? Math.max(3, Math.round((v / max) * (base - top))) : 0);
  const width = series.length * slot + 8;
  const totalIn = series.reduce((s, d) => s + d.in, 0);
  const totalOut = series.reduce((s, d) => s + d.out, 0);
  return (
    <svg
      className="ims-flow"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Stock in versus out, last 14 days: ${qtyText(totalIn)} in, ${qtyText(totalOut)} out`}
    >
      <line className="ims-flow-grid" x1={0} x2={width} y1={base + 0.5} y2={base + 0.5} />
      <line className="ims-flow-grid" x1={0} x2={width} y1={top} y2={top} strokeDasharray="3 4" />
      <text className="ims-flow-axis" x={width} y={top - 3} textAnchor="end">
        {qtyText(max)}
      </text>
      {series.map((d, i) => {
        const x = 4 + i * slot;
        const isToday = d.date === today;
        return (
          <g key={d.date}>
            <rect className="ims-flow-in" x={x + 3} y={base - h(d.in)} width={9} height={h(d.in)} rx={2.5}>
              <title>{`${dayMonth(d.date)} · in ${qtyText(d.in)}`}</title>
            </rect>
            <rect className="ims-flow-out" x={x + 13} y={base - h(d.out)} width={9} height={h(d.out)} rx={2.5}>
              <title>{`${dayMonth(d.date)} · out ${qtyText(d.out)}`}</title>
            </rect>
            {i % 2 === series.length % 2 || isToday ? (
              <text className={`ims-flow-axis${isToday ? " ims-flow-today" : ""}`} x={x + 12.5} y={height - 6} textAnchor="middle">
                {isToday ? "Today" : d.date.slice(8)}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/* ---------- Pieces ---------- */

function AttentionRow({ icon, tone, title, body, meta, onClick }: { icon: string; tone: string; title: ReactNode; body?: ReactNode; meta?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="ims-attn-row" onClick={onClick}>
      <span className="ims-attn-ic" style={{ background: `var(--bos-${tone}-100)` }} aria-hidden="true">
        {icon}
      </span>
      <span className="ims-cell-stack">
        <span className="ims-strong">{title}</span>
        {body ? <small>{body}</small> : null}
      </span>
      <span className="ims-faint">{meta ?? "›"}</span>
    </button>
  );
}

const NOTE_ICON: Partial<Record<ImsModuleKey, string>> = { lowstock: "⚠", approvals: "🛡", checks: "☑", receivables: "💰", payables: "📤", bomDc: "◫", bom: "☰" };

const MOVE_ICON: Record<MovementType, string> = { OPENING: "✦", IN: "⬇", OUT: "⬆", DAMAGE: "🔧", ADJUSTMENT: "⚖", RETURN_IN: "↩", RETURN_OUT: "↪", WRITE_OFF: "✕" };
const MOVE_TONE: Record<MovementType, string> = { OPENING: "blue", IN: "emerald", OUT: "blue", DAMAGE: "coral", ADJUSTMENT: "amber", RETURN_IN: "amber", RETURN_OUT: "amber", WRITE_OFF: "coral" };

function Onboarding({ can, navigate, connectable }: { can: (p: ImsPermission) => boolean; navigate: Nav; connectable: boolean }) {
  const steps = [
    can("items") ? { ic: "📦", title: "Add your first item", sub: "Name, price, GST and opening stock", go: () => navigate("items", "new") } : null,
    can("items") ? { ic: "📄", title: "Import from Excel", sub: "Bring your whole catalogue in one go", go: () => navigate("items", "import") } : null,
    // Only offered when another licensed tool (BOS / Quotations) can actually be connected.
    connectable ? { ic: "⧉", title: "Import from BOS", sub: "Reuse products from Business Operating System / Quotations", go: () => navigate("connect") } : null,
    can("suppliers") ? { ic: "🚚", title: "Add suppliers", sub: "Needed for purchase orders and restock", go: () => navigate("parties", "new") } : null,
  ].filter((s): s is NonNullable<typeof s> => s !== null);
  return (
    <section className="ims-inv-onboard" aria-labelledby="ims-onboard-title">
      <h2 id="ims-onboard-title">Let&apos;s set up your inventory</h2>
      <p>Add products to start tracking stock, value and reorders. Everything else — invoices, POs, scanning — builds on your item list.</p>
      <div className="ims-inv-steps">
        {steps.map((s) => (
          <button key={s.title} type="button" className="ims-inv-step" onClick={s.go}>
            <span className="ims-inv-step-ic" aria-hidden="true">
              {s.ic}
            </span>
            <span>
              <b>{s.title}</b>
              <span>{s.sub}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/* ---------- Module ---------- */

function useClock(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function HealthRing({ score }: { score: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const tone = score >= 80 ? "var(--bos-emerald)" : score >= 50 ? "var(--bos-amber)" : "var(--bos-coral)";
  return (
    <div className="ims-cmd-ring" role="img" aria-label={`Stock health ${score}%`}>
      <svg viewBox="0 0 84 84" aria-hidden="true">
        <circle className="ims-cmd-ring-track" cx="42" cy="42" r={r} />
        <circle
          className="ims-cmd-ring-fill"
          cx="42"
          cy="42"
          r={r}
          style={{ stroke: tone, strokeDasharray: `${(score / 100) * c} ${c}` }}
        />
      </svg>
      <span className="ims-cmd-ring-val">
        <b>{score}%</b>
        <small>healthy</small>
      </span>
    </div>
  );
}

function FocusStrip({ cards, onOpen }: { cards: FocusCard[]; onOpen: (card: FocusCard) => void }) {
  return (
    <section className="ims-focus" aria-labelledby="ims-focus-title">
      <h2 id="ims-focus-title" className="ims-home-h2">
        Today&apos;s focus
      </h2>
      <div className="ims-focus-grid">
        {cards.map((c) => (
          <button key={c.key} type="button" className="ims-focus-card" data-tone={c.tone} onClick={() => onOpen(c)}>
            <span className="ims-focus-ic" aria-hidden="true">
              {c.icon}
            </span>
            <span className="ims-cell-stack">
              <span className="ims-focus-label">{c.label}</span>
              <b className="ims-focus-val">{c.value}</b>
              <small className="ims-focus-hint">{c.hint}</small>
            </span>
            <span className="ims-focus-go" aria-hidden="true">
              →
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function DashboardModule() {
  const { session, can, navigate, notifications, openPalette } = useIms();
  const [period, setPeriod] = useState<Period>("30d");
  const state = useImsData(() => invA.dashboard({ period }), [period]);
  const d = state.data;
  const canSeeCost = can("reports") || can("items") || can("po");
  const firstName = (session.actor.name ?? "").trim().split(/\s+/)[0] ?? "";
  const businessName = session.settings.businessName || session.brand?.name || "Your business";
  const now = useClock();

  const [hidden, setHidden] = useStoredList(HOME_HIDDEN_KEY);
  const [chosenQuick, setChosenQuick] = useStoredList(HOME_QUICK_KEY);
  const [customizing, setCustomizing] = useState(false);
  const show = (id: HomeSectionId) => isSectionVisible(hidden, id);

  const modules = useMemo(() => visibleModules(session), [session]);
  const moduleKeys = useMemo(() => new Set<string>(modules.map((m) => m.key)), [modules]);
  const availableQuick = useMemo(() => availableQuickActions(can, moduleKeys), [can, moduleKeys]);
  const quick = selectQuickActions(availableQuick, chosenQuick);
  const badges = useMemo(() => {
    const out = new Map<string, number>();
    for (const n of notifications) out.set(n.module, (out.get(n.module) ?? 0) + 1);
    return out;
  }, [notifications]);

  const k = d?.kpis;
  const totalItems = Number(k?.totalItems ?? 0);
  const score = healthScore(Number(k?.goodStock ?? 0), totalItems);
  const focus = d
    ? buildFocusCards({
        can,
        lowStock: Number(k?.lowStock ?? 0),
        outOfStock: Number(k?.outOfStock ?? 0),
        pendingApprovals: Number(k?.pendingApprovals ?? 0),
        overdue: Number(k?.overdue ?? 0),
        overdueCount: Number(k?.overdueCount ?? 0),
        overdueLabel: inrCompact(Number(k?.overdue ?? 0)),
        alerts: (d.notifications ?? notifications).length,
        deadStockItems: d.insights?.deadStock.items ?? 0,
      })
    : [];

  const openFocus = (card: FocusCard) => {
    if (card.key !== "alerts") {
      navigate(card.module, card.intent);
      return;
    }
    if (!show("attention")) setHidden(hidden.filter((h) => h !== "attention"));
    window.requestAnimationFrame(() =>
      document.getElementById("ims-home-attention")?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  return (
    <Stack>
      <section className="ims-cmd" aria-label="Command center">
        <div className="ims-cmd-grid" aria-hidden="true" />
        <div className="ims-cmd-main">
          <div className="ims-cmd-greet">
            {greetingFor()}
            {firstName ? `, ${firstName}` : ""} 👋
          </div>
          <h1 className="ims-cmd-title">{businessName}</h1>
          <div className="ims-cmd-chips">
            <span className="ims-cmd-chip">
              <i className="ims-cmd-live" aria-hidden="true" />
              {dateLabel(d?.today ?? session.today)} ·{" "}
              {now.toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <span className="ims-cmd-chip">{session.access.roleLabel}</span>
            {notifications.length ? (
              <span className="ims-cmd-chip is-alert">
                {notifications.length} alert
                {notifications.length === 1 ? "" : "s"}
              </span>
            ) : (
              <span className="ims-cmd-chip">All clear ✓</span>
            )}
          </div>
          <div className="ims-cmd-bar">
            <button type="button" className="ims-cmd-search" onClick={openPalette} aria-label="Search or jump to any module or action">
              <span aria-hidden="true">⌕</span>
              <span className="ims-cmd-search-text">Search or jump to any module, action or setting…</span>
              <kbd className="bos-kbd">⌘K</kbd>
            </button>
            <button type="button" className="ims-cmd-btn" onClick={() => setCustomizing(true)} aria-label="Customize home">
              ⚙<span className="ims-cmd-btn-text"> Customize</span>
            </button>
          </div>
        </div>

        <div className="ims-cmd-side">
          <HealthRing score={d ? score : 100} />
          <div className="ims-cmd-stats">
            <div className="ims-cmd-stat">
              <b>{d ? qtyText(Number(k?.todayIn ?? 0)) : "—"}</b>
              <span>Stock in today</span>
            </div>
            <div className="ims-cmd-stat">
              <b>{d ? qtyText(Number(k?.todayOut ?? 0)) : "—"}</b>
              <span>Stock out today</span>
            </div>
            <div className="ims-cmd-stat">
              <b>{d ? Number(k?.todayEntries ?? 0) : "—"}</b>
              <span>Entries today</span>
            </div>
            {canSeeCost ? (
              <div className="ims-cmd-stat">
                <b>{d ? inrCompact(Number(k?.stockValue ?? 0)) : "—"}</b>
                <span>Stock value</span>
              </div>
            ) : (
              <div className="ims-cmd-stat">
                <b>{d ? totalItems.toLocaleString("en-IN") : "—"}</b>
                <span>Items</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {show("quick") && quick.length ? (
        <nav className="ims-quick ims-quick-nx" aria-label="Quick actions">
          {quick.map((q) => (
            <button key={q.id} type="button" className="ims-quick-btn" onClick={() => navigate(q.module, q.intent)}>
              <span className="ims-quick-ic" aria-hidden="true">
                {q.icon}
              </span>
              {q.label}
            </button>
          ))}
          <button type="button" className="ims-quick-btn is-ghost" onClick={() => setCustomizing(true)}>
            <span className="ims-quick-ic" aria-hidden="true">
              ＋
            </span>
            Edit shortcuts
          </button>
        </nav>
      ) : null}

      {show("focus") && focus.length ? <FocusStrip cards={focus} onOpen={openFocus} /> : null}

      {show("launchpad") ? <HomeLaunchpad modules={modules} badges={badges} onOpen={(key) => navigate(key)} /> : null}

      <Loaded state={state} rows={3}>
        {(data) => <DashboardBody d={data} period={period} setPeriod={setPeriod} canSeeCost={canSeeCost} show={show} />}
      </Loaded>

      {customizing ? (
        <HomeCustomize
          open
          onClose={() => setCustomizing(false)}
          hidden={hidden}
          setHidden={setHidden}
          available={availableQuick}
          chosen={chosenQuick}
          setChosen={setChosenQuick}
        />
      ) : null}
    </Stack>
  );
}

function DashboardBody({
  d,
  period,
  setPeriod,
  canSeeCost,
  show,
}: {
  d: ImsDashboardPlus;
  period: Period;
  setPeriod: (p: Period) => void;
  canSeeCost: boolean;
  show: (id: HomeSectionId) => boolean;
}) {
  const { session, can, navigate } = useIms();
  // Defensive: partial API payloads must not throw during render (that blanked the
  // whole tool via route error.tsx). Every KPI / series access is null-safe.
  const k = d.kpis ?? ({} as ImsDashboardPlus["kpis"]);
  const ins = d.insights;
  const pending = d.pending ?? { po: 0, bills: 0, checks: 0 };
  const aging = Array.isArray(d.aging) ? d.aging : [];
  const categories = Array.isArray(d.categories) ? d.categories : [];
  const topMovers = Array.isArray(d.topMovers) ? d.topMovers : [];
  const series = Array.isArray(d.series) ? d.series : [];
  const asNum = (v: unknown) => Number(v ?? 0);
  const totalItems = asNum(k.totalItems);
  const lowStock = asNum(k.lowStock);
  const outOfStock = asNum(k.outOfStock);
  const overStock = asNum(k.overStock);
  const goodStock = asNum(k.goodStock);
  const damagedUnits = asNum(k.damagedUnits);
  const overdue = asNum(k.overdue);
  const overdueCount = asNum(k.overdueCount);
  const pendingApprovals = asNum(k.pendingApprovals);
  const empty = totalItems === 0;
  const attention = lowStock + outOfStock;

  const kpis: Array<(BosKpi & { key: string; onClick?: () => void }) | null> = [
    {
      key: "items",
      label: "Total items",
      value: totalItems.toLocaleString("en-IN"),
      chip: { color: "blue", glyph: "📦" },
      delta: ins ? `${qtyText(ins.totalUnits)} units on hand` : `${goodStock} in stock`,
      deltaTone: "muted",
      onClick: () => navigate("items"),
    },
    canSeeCost
      ? {
          key: "value",
          label: "Stock value (cost)",
          value: inrCompact(asNum(k.stockValue)),
          chip: { color: "mint", glyph: "₹" },
          delta: `Retail ${inrCompact(asNum(k.retailValue))}${ins && ins.marginPct ? ` · ${pct(ins.marginPct, 1)} margin` : ""}`,
          deltaTone: "info",
          onClick: () => navigate("stock"),
        }
      : null,
    {
      key: "low",
      label: "Low / out of stock",
      value: attention,
      valueTone: outOfStock ? "coral" : attention ? "amber" : undefined,
      chip: { color: "amber", glyph: "⚠" },
      delta: attention ? `${outOfStock} out · ${lowStock} low` : "All above minimum",
      deltaTone: outOfStock ? "down" : attention ? "warn" : "up",
      onClick: () => navigate("lowstock"),
    },
    {
      key: "damaged",
      label: "Damaged units",
      value: qtyText(damagedUnits),
      chip: { color: "rose", glyph: "🔧" },
      delta: overStock ? `${overStock} items overstocked` : "Quarantined from sale",
      deltaTone: damagedUnits ? "warn" : "muted",
      onClick: can("damage") ? () => navigate("returns") : undefined,
    },
    can("sales") || can("reports")
      ? { key: "sales", label: "Sales this month", value: inrCompact(asNum(k.salesMtd)), chip: { color: "sage", glyph: "🧾" }, delta: "Issued GST invoices", deltaTone: "muted", onClick: can("sales") ? () => navigate("sales") : undefined }
      : null,
    can("receivables")
      ? {
          key: "ar",
          label: "Receivable",
          value: inrCompact(asNum(k.receivable)),
          chip: { color: "lavender", glyph: "💰" },
          delta: overdue > 0 ? `${inrCompact(overdue)} overdue · ${overdueCount} invoice${overdueCount === 1 ? "" : "s"}` : "Nothing overdue",
          deltaTone: overdue > 0 ? "down" : "up",
          onClick: () => navigate("receivables"),
        }
      : null,
    can("payables") ? { key: "ap", label: "Payable", value: inrCompact(asNum(k.payable)), chip: { color: "blue", glyph: "📤" }, delta: "Open supplier bills", deltaTone: "muted", onClick: () => navigate("payables") } : null,
    can("approvals")
      ? {
          key: "approvals",
          label: "Pending approvals",
          value: pendingApprovals,
          valueTone: pendingApprovals ? "blue" : undefined,
          chip: { color: "amber", glyph: "🛡" },
          delta: pendingApprovals
            ? `${pending.po} PO · ${pending.bills} bills · ${pending.checks} checks${pending.dcs ? ` · ${pending.dcs} DC` : ""}`
            : "You're all caught up",
          deltaTone: pendingApprovals ? "info" : "up",
          onClick: () => navigate("approvals"),
        }
      : null,
  ];

  const health = [
    { key: "GOOD", label: "In stock", value: goodStock, tone: "emerald" as const },
    { key: "LOW", label: "Low", value: lowStock, tone: "amber" as const },
    { key: "OUT_OF_STOCK", label: "Out", value: outOfStock, tone: "coral" as const },
    { key: "OVERSTOCK", label: "Overstock", value: overStock, tone: "blue" as const },
  ];
  const agingTotal = aging.reduce((s, a) => s + (canSeeCost ? a.value : a.items), 0);
  const catMax = Math.max(1, ...categories.map((c) => (canSeeCost ? c.value : c.units)), 0);
  const moverMax = Math.max(1, ...topMovers.map((m) => m.qty), 0);
  const fastest = topMovers[0];

  return (
    <Stack>
      {empty ? <Onboarding can={can} navigate={navigate} connectable={hasConnectedTools(session)} /> : null}

      {show("kpis") ? (
        <Grid cols={4} min={170}>
          {kpis
            .filter((x): x is NonNullable<typeof x> => x !== null)
            .map(({ key, ...kpi }) => (
              <KpiLink key={key} {...kpi} />
            ))}
        </Grid>
      ) : null}

      {!empty && show("flow") ? (
        <>
          <WidgetCard title="Stock flow" dot="mint" note={dateRange(d.range.from, d.range.to)}>
            <div className="ims-inv-section-head">
              <span className="ims-inv-section-sub">Movement totals for the selected period</span>
              <PeriodPicker value={period} onChange={setPeriod} />
            </div>
            <div className="ims-inv-tiles">
              <div className="ims-inv-tile">
                <small>Stock in</small>
                <b className="ims-pos">{qtyText(asNum(k.stockIn))}</b>
                <span>{canSeeCost && ins ? `Purchases ${inrCompact(ins.period.purchasedValue)}` : "Units received"}</span>
              </div>
              <div className="ims-inv-tile">
                <small>Stock out</small>
                <b>{qtyText(asNum(k.stockOut))}</b>
                <span>Sales value {inrCompact(asNum(k.salesValue))}</span>
              </div>
              <div className="ims-inv-tile">
                <small>Damaged</small>
                <b className={asNum(k.damaged) ? "ims-neg" : undefined}>{qtyText(asNum(k.damaged))}</b>
                <span>{canSeeCost && ins?.period.damagedValue ? `Loss ${inrCompact(ins.period.damagedValue)}` : "Units written down"}</span>
              </div>
              {ins ? (
                <div className="ims-inv-tile">
                  <small>Invoiced</small>
                  <b>{inrCompact(ins.period.invoiced)}</b>
                  <span>
                    {ins.period.invoices} invoice{ins.period.invoices === 1 ? "" : "s"}
                  </span>
                </div>
              ) : null}
              {ins ? (
                <div className="ims-inv-tile">
                  <small>Entries</small>
                  <b>{ins.period.entries.toLocaleString("en-IN")}</b>
                  <span>{ins.period.returnsIn ? `${qtyText(ins.period.returnsIn)} returned in` : "Stock movements"}</span>
                </div>
              ) : null}
            </div>
          </WidgetCard>

          <Grid template="minmax(0, 1.6fr) minmax(0, 1fr)">
            <WidgetCard title="Stock in vs out" dot="blue" note="Last 14 days">
              <FlowChart series={series} today={d.today} />
              <div className="ims-legend">
                <span>
                  <i style={{ background: "var(--bos-emerald)" }} />
                  In {qtyText(series.reduce((s, x) => s + x.in, 0))}
                </span>
                <span>
                  <i style={{ background: "var(--bos-blue)" }} />
                  Out {qtyText(series.reduce((s, x) => s + x.out, 0))}
                </span>
              </div>
            </WidgetCard>
            <WidgetCard title="Stock health" dot="sage" note={`${totalItems} items`}>
              <div className="ims-row" style={{ justifyContent: "center", gap: 20 }}>
                <DonutChart segments={health.map((h) => ({ label: h.label, value: h.value, tone: h.tone }))} centerValue={pct(totalItems ? (goodStock / totalItems) * 100 : 0)} centerLabel="HEALTHY" rounded ariaLabel="Stock health" />
                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 140 }}>
                  {health.map((h) => (
                    <WidgetRow
                      key={h.key}
                      label={
                        <span>
                          <span className="ims-inv-dot" style={{ background: `var(--bos-${h.tone})` }} />
                          {h.label}
                        </span>
                      }
                      value={String(h.value)}
                      onClick={() => navigate("stock", `status:${h.key}`)}
                    />
                  ))}
                </div>
              </div>
            </WidgetCard>
          </Grid>
        </>
      ) : null}

      {!empty && show("analytics") ? (
        <>
          <Grid template="minmax(0, 1fr) minmax(0, 1fr)">
            <WidgetCard title={canSeeCost ? "Value by category" : "Units by category"} dot="lavender" note={`${categories.length} categories`}>
              {categories.length ? (
                <div className="ims-bars">
                  {categories.slice(0, 7).map((c) => {
                    const v = canSeeCost ? c.value : c.units;
                    return (
                      <button
                        key={c.category}
                        type="button"
                        className="ims-bar-row"
                        style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", cursor: "pointer", textAlign: "left" }}
                        onClick={() => navigate("stock", `category:${c.category}`)}
                      >
                        <span className="ims-cell-stack">
                          <span className="ims-strong">{c.category}</span>
                          <small>
                            {c.items} item{c.items === 1 ? "" : "s"} · {qtyText(c.units)} units
                          </small>
                        </span>
                        <span className="ims-bar-track">
                          <span className="ims-bar-fill" style={{ display: "block", width: `${Math.max(2, (v / catMax) * 100)}%` }} />
                        </span>
                        <span className="ims-num ims-strong">{canSeeCost ? inrCompact(c.value) : qtyText(c.units)}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="ims-faint">No categorised stock yet.</p>
              )}
            </WidgetCard>

            <WidgetCard title="Stock aging" dot="rose" note="Days since last movement">
              <div className="ims-stackbar" role="img" aria-label={`Stock aging: ${aging.map((a) => `${a.label} ${a.items} items`).join(", ")}`}>
                {aging.map((a) => {
                  const v = canSeeCost ? a.value : a.items;
                  return agingTotal > 0 && v > 0 ? <span key={a.key} style={{ width: `${(v / agingTotal) * 100}%`, background: a.color }} title={`${a.label}: ${a.items} items`} /> : null;
                })}
              </div>
              <div style={{ marginTop: 12 }}>
                {aging.map((a) => (
                  <WidgetRow
                    key={a.key}
                    label={
                      <span>
                        <span className="ims-inv-dot" style={{ background: a.color }} />
                        {a.label}
                      </span>
                    }
                    value={`${a.items} item${a.items === 1 ? "" : "s"}${canSeeCost ? ` · ${inrCompact(a.value)}` : ""}`}
                    onClick={() => navigate("stock", `aging:${a.key}`)}
                  />
                ))}
              </div>
            </WidgetCard>
          </Grid>
        </>
      ) : null}

      {show("attention") ? (
      <div id="ims-home-attention" className="ims-home-anchor">
      <Grid template="minmax(0, 1.3fr) minmax(0, 1fr)">
        <WidgetCard title="Needs attention" dot="rose" note={(d.notifications ?? []).length ? `${d.notifications.length}` : undefined}>
          {(d.notifications ?? []).length ? (
            <div className="ims-attn">
              {(d.notifications ?? []).slice(0, 8).map((note) => (
                <AttentionRow
                  key={note.id}
                  icon={NOTE_ICON[note.module] ?? "•"}
                  tone={note.tone}
                  title={note.title}
                  body={note.body}
                  meta={note.at ? timeAgo(note.at) : undefined}
                  onClick={() => navigate(note.module, note.open ? `open:${note.open}` : undefined)}
                />
              ))}
            </div>
          ) : (
            <p className="ims-faint">Nothing needs you right now — no low stock, approvals or overdue dues. ✓</p>
          )}
          {can("approvals") && pendingApprovals ? (
            <div style={{ marginTop: 12 }}>
              <WidgetRow label="Purchase orders awaiting approval" value={String(pending.po)} valueTone={pending.po ? "blue" : "faint"} onClick={() => navigate("approvals")} />
              <WidgetRow label="Supplier bills awaiting approval" value={String(pending.bills)} valueTone={pending.bills ? "blue" : "faint"} onClick={() => navigate("approvals")} />
              <WidgetRow label="Stock checks awaiting approval" value={String(pending.checks)} valueTone={pending.checks ? "blue" : "faint"} onClick={() => navigate("checks")} />
              <WidgetRow
                label="Delivery challans awaiting approval"
                value={String(pending.dcs ?? 0)}
                valueTone={pending.dcs ? "blue" : "faint"}
                onClick={() => navigate("approvals", "dcs")}
              />
            </div>
          ) : null}
        </WidgetCard>

        <WidgetCard title="Inventory insights" dot="mint">
          <WidgetRow label={attention ? `${attention} item${attention === 1 ? " is" : "s are"} at or below minimum` : "Every item is above its minimum level"} value={attention ? "Restock ›" : "✓"} valueTone={attention ? "amber" : "emerald"} onClick={() => navigate("lowstock")} />
          {canSeeCost ? <WidgetRow label={`${inr(asNum(k.stockValue))} of stock on hand at cost`} value={ins ? `${pct(ins.marginPct, 1)} margin` : inrCompact(asNum(k.retailValue))} valueTone="emerald" onClick={() => navigate("stock")} /> : null}
          {fastest ? <WidgetRow label={`${fastest.name} is the fastest mover`} value={`${qtyText(fastest.qty)} out`} valueTone="blue" onClick={() => navigate("items", `open:${fastest.itemId}`)} /> : null}
          {ins && ins.deadStock.items ? (
            <WidgetRow label={`${ins.deadStock.items} item${ins.deadStock.items === 1 ? "" : "s"} idle for 90+ days`} value={canSeeCost ? inrCompact(ins.deadStock.value) : "View ›"} valueTone="coral" onClick={() => navigate("stock", "aging:90+")} />
          ) : null}
          {ins && ins.slowMovers.items ? (
            <WidgetRow label={`${ins.slowMovers.items} in-stock item${ins.slowMovers.items === 1 ? "" : "s"} didn't sell in 30 days`} value="Review ›" valueTone="amber" onClick={() => navigate("stock", "velocity:DEAD")} />
          ) : null}
          {ins && ins.missingHsn && can("items") ? <WidgetRow label={`${ins.missingHsn} item${ins.missingHsn === 1 ? "" : "s"} missing HSN code`} value="Fix ›" valueTone="amber" onClick={() => navigate("items")} /> : null}
          {ins && ins.missingPrice && can("items") ? <WidgetRow label={`${ins.missingPrice} item${ins.missingPrice === 1 ? "" : "s"} without a selling price`} value="Fix ›" valueTone="amber" onClick={() => navigate("items")} /> : null}
          {empty ? <WidgetRow label="Add items to unlock stock insights" value="Start ›" onClick={() => navigate("items", can("items") ? "new" : undefined)} /> : null}
        </WidgetCard>
      </Grid>
      </div>
      ) : null}

      {!empty && show("activity") ? (
        <Grid template="minmax(0, 1fr) minmax(0, 1fr)">
          <WidgetCard title="Top movers" dot="blue" note={dateRange(d.range.from, d.range.to)}>
            {topMovers.length ? (
              <div className="ims-bars">
                {topMovers.map((m) => (
                  <button
                    key={m.itemId}
                    type="button"
                    className="ims-bar-row"
                    style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", cursor: "pointer", textAlign: "left" }}
                    onClick={() => navigate("items", `open:${m.itemId}`)}
                  >
                    <span className="ims-strong" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {m.name}
                    </span>
                    <span className="ims-bar-track">
                      <span className="ims-bar-fill" style={{ display: "block", width: `${Math.max(2, (m.qty / moverMax) * 100)}%` }} />
                    </span>
                    <span className="ims-num">
                      <b>{qtyText(m.qty)}</b>
                      {m.value ? <span className="ims-faint"> · {inrCompact(m.value)}</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="ims-faint">No stock went out in this period.</p>
            )}
          </WidgetCard>

          <WidgetCard title="Recent movements" dot="sage">
            {(d.recent ?? []).length ? (
              <div className="ims-attn">
                {(d.recent ?? []).map((m) => {
                  const delta = movementDelta({ type: m.type, qty: m.qty });
                  return (
                    <AttentionRow
                      key={m.id}
                      icon={MOVE_ICON[m.type]}
                      tone={MOVE_TONE[m.type]}
                      title={m.itemName}
                      body={[movementTypeLabel(m.type, m.refType), m.partyName ?? m.refNo, m.actorName].filter(Boolean).join(" · ")}
                      meta={
                        <span className="ims-cell-stack" style={{ alignItems: "flex-end" }}>
                          <span className={delta < 0 ? "ims-neg ims-strong" : "ims-pos ims-strong"}>{m.type === "ADJUSTMENT" ? qtyText(m.qty) : signedQty(delta)}</span>
                          <small>{timeAgo(m.createdAt)}</small>
                        </span>
                      }
                      onClick={() => navigate("items", `open:${m.itemId}`)}
                    />
                  );
                })}
              </div>
            ) : (
              <p className="ims-faint">No movements yet.</p>
            )}
            <div style={{ marginTop: 10 }}>
              <WidgetRow label="All transactions & activity" chevron onClick={() => navigate("history")} />
            </div>
          </WidgetCard>
        </Grid>
      ) : null}
    </Stack>
  );
}

export default DashboardModule;
