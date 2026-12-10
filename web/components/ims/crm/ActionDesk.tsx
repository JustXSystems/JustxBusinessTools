"use client";

import "./crm.css";
import { useMemo, useState } from "react";
import { Badge, Button, Card, Dialog, EmptyState, Field, FilterChip, Input, KpiCard } from "@/components/bos";
import {
  ACTION_DESK_BUCKET_META,
  imsCrm,
  waReminderText,
  type ActionDeskBucket,
  type ActionDeskItem,
  type ActionDeskKind,
} from "@/lib/ims/crm";
import { inr, inrCompact, timeAgo } from "@/lib/ims/format";
import { hydrateModuleConfigs } from "@/lib/ims/module-configs";
import { Loaded, PageHeader, Stack, useIms, useImsAction, useImsData } from "../core";
import { ContactQuickLinks } from "./shared";

const BUCKETS = (Object.keys(ACTION_DESK_BUCKET_META) as ActionDeskBucket[]).sort(
  (a, b) => ACTION_DESK_BUCKET_META[a].order - ACTION_DESK_BUCKET_META[b].order,
);

function deskWaKind(bucket: ActionDeskBucket): "collections" | "close_due" | "followup" | "ack" | "service" {
  if (bucket === "collections") return "collections";
  if (bucket === "close_due") return "close_due";
  if (bucket === "ack_breached" || bucket === "needs_ack") return "ack";
  if (bucket === "service_sla") return "service";
  return "followup";
}

function deskEntityType(kind: ActionDeskKind): "enquiry" | "opportunity" | "invoice" | "service" | "field" {
  if (kind === "collections") return "invoice";
  if (kind === "opportunity") return "opportunity";
  if (kind === "service") return "service";
  if (kind === "field") return "field";
  return "enquiry";
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function DeskRow({
  item,
  onOpen,
  onCloudSend,
  onPromise,
  cloudBusy,
}: {
  item: ActionDeskItem;
  onOpen: () => void;
  onCloudSend: () => void;
  onPromise: () => void;
  cloudBusy: boolean;
}) {
  const kind = deskWaKind(item.bucket);
  const waText = waReminderText(kind, {
    partyName: item.partyName,
    title: item.title,
    meta: item.meta,
  });
  const canPromise = item.kind === "collections" && Boolean(item.refId);
  return (
    <div className="ims-crm-desk-row">
      <div className="ims-between" style={{ gap: 8 }}>
        <button type="button" onClick={onOpen} style={{ all: "unset", cursor: "pointer", minWidth: 0 }}>
          <div className="ims-strong" style={{ fontSize: 13.5 }}>
            {item.title}
          </div>
          <div className="ims-faint" style={{ fontSize: 12.5 }}>
            {item.partyName ? `${item.partyName} · ` : ""}
            {item.subtitle}
          </div>
        </button>
        <Badge tone={item.tone}>{ACTION_DESK_BUCKET_META[item.bucket].label}</Badge>
      </div>
      <div className="ims-crm-desk-actions">
        <button type="button" className="bos-btn bos-btn-primary bos-btn-sm" onClick={onOpen}>
          Open
        </button>
        <ContactQuickLinks phone={item.phone} name={item.partyName} waText={waText} />
        {item.phone?.trim() ? (
          <button
            type="button"
            className="bos-btn bos-btn-secondary bos-btn-sm"
            disabled={cloudBusy}
            onClick={onCloudSend}
            title="Send via WhatsApp Cloud when configured; otherwise opens wa.me"
          >
            {cloudBusy ? "Sending…" : "Send WA"}
          </button>
        ) : null}
        {canPromise ? (
          <button type="button" className="bos-btn bos-btn-secondary bos-btn-sm" onClick={onPromise}>
            Log promise
          </button>
        ) : null}
        {item.dueAt ? (
          <span className="ims-faint" style={{ fontSize: 11.5 }}>
            {timeAgo(item.dueAt)}
          </span>
        ) : null}
        {item.meta ? (
          <span className="ims-faint" style={{ fontSize: 11.5 }}>
            {item.meta}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function ActionDeskModule() {
  const { navigate, session } = useIms();
  const lostEnabled = hydrateModuleConfigs(session.settings.moduleConfigs).crm.lostReasonAnalyticsEnabled;
  const { run, busy } = useImsAction();
  const [bucket, setBucket] = useState<ActionDeskBucket | "all">("all");
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [promiseItem, setPromiseItem] = useState<ActionDeskItem | null>(null);
  const [promiseDate, setPromiseDate] = useState(todayISO());
  const [promiseAmount, setPromiseAmount] = useState("");
  const [promiseNote, setPromiseNote] = useState("");
  const [promiseWa, setPromiseWa] = useState(true);
  const state = useImsData(
    () => imsCrm.actionDesk(bucket === "all" ? undefined : { bucket }),
    [bucket],
  );
  const analytics = useImsData(() => imsCrm.analytics(), []);
  const digest = useImsData(() => imsCrm.digest(), []);
  // Optional strip: stays silent on 403 / disabled / no lost deals rather than blocking the desk.
  const lost = useImsData(
    () => (lostEnabled ? imsCrm.analyticsLostReasons() : Promise.resolve(null)),
    [lostEnabled],
  );
  const lostReasons = lostEnabled && lost.data?.enabled ? lost.data.reasons.slice(0, 5) : [];

  const grouped = useMemo(() => {
    const items = state.data?.items ?? [];
    const map = new Map<ActionDeskBucket, ActionDeskItem[]>();
    for (const b of BUCKETS) map.set(b, []);
    for (const item of items) {
      const list = map.get(item.bucket) ?? [];
      list.push(item);
      map.set(item.bucket, list);
    }
    return map;
  }, [state.data]);

  const sendCloud = (item: ActionDeskItem) => {
    if (!item.phone?.trim()) return;
    const kind = deskWaKind(item.bucket);
    setSendingId(item.id);
    void run(
      `wa-${item.id}`,
      async () => {
        const res = await imsCrm.sendWhatsAppReminder({
          phone: item.phone,
          kind,
          bucket: item.bucket,
          partyName: item.partyName,
          title: item.title,
          meta: item.meta,
          entityType: deskEntityType(item.kind),
          entityId: item.refId || item.id,
          refNo: item.title,
        });
        if (!res.delivered && res.link) {
          window.open(res.link, "_blank", "noopener,noreferrer");
        }
        return res;
      },
      { success: "WhatsApp reminder sent (Cloud or wa.me fallback)" },
    ).finally(() => setSendingId(null));
  };

  const openPromise = (item: ActionDeskItem) => {
    setPromiseItem(item);
    setPromiseDate(todayISO());
    setPromiseAmount(item.balance != null && item.balance > 0 ? String(Math.round(item.balance)) : "");
    setPromiseNote("");
    setPromiseWa(Boolean(item.phone?.trim()));
  };

  const savePromise = () => {
    if (!promiseItem?.refId) return;
    const amount = Number(promiseAmount);
    void run(
      "promise",
      async () => {
        const res = await imsCrm.logCollectionPromise({
          invoiceId: promiseItem.refId!,
          date: promiseDate,
          amount: Number.isFinite(amount) && amount > 0 ? amount : undefined,
          note: promiseNote.trim() || undefined,
          sendWhatsApp: promiseWa,
        });
        if (res.whatsapp && !res.whatsapp.delivered && res.whatsapp.link) {
          window.open(res.whatsapp.link, "_blank", "noopener,noreferrer");
        }
        setPromiseItem(null);
        state.reload();
        return res;
      },
      { success: "Promise to pay logged" },
    );
  };

  return (
    <Stack className="ims-crm-skin">
      <PageHeader
        title="Action Desk"
        sub="WhatsApp-first daily queue — acknowledgements, follow-ups, close dates, hot deals, service, field and collections."
      />
      <Loaded state={digest}>
        {(d) => (
          <Card interactive={false}>
            <div className="ims-between" style={{ gap: 8, flexWrap: "wrap" }}>
              <div>
                <div className="ims-strong" style={{ fontSize: 13 }}>
                  My digest
                </div>
                <div className="ims-faint" style={{ fontSize: 12.5 }}>
                  {d.summary}
                </div>
              </div>
              <div className="ims-row" style={{ gap: 6, flexWrap: "wrap" }}>
                <FilterChip active={bucket === "followup_overdue"} onClick={() => setBucket("followup_overdue")}>
                  Follow-ups ({d.counts.followupOverdue})
                </FilterChip>
                <FilterChip active={bucket === "close_due"} onClick={() => setBucket("close_due")}>
                  Close due ({d.counts.closeDue})
                </FilterChip>
                <FilterChip active={bucket === "collections"} onClick={() => setBucket("collections")}>
                  Collections ({d.counts.collections})
                </FilterChip>
                <FilterChip active={bucket === "hot_deals"} onClick={() => setBucket("hot_deals")}>
                  Hot ({d.counts.hotDeals})
                </FilterChip>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy === "digest-push"}
                  onClick={() =>
                    void run("digest-push", () => imsCrm.pushDigest({ dryRun: false }), {
                      success: "Owner digests pushed to inbox",
                    })
                  }
                >
                  {busy === "digest-push" ? "Pushing…" : "Push team digests"}
                </Button>
              </div>
            </div>
          </Card>
        )}
      </Loaded>
      {lostReasons.length ? (
        <Card interactive={false}>
          <div className="ims-between" style={{ gap: 8, flexWrap: "wrap" }}>
            <div>
              <div className="ims-strong" style={{ fontSize: 13 }}>
                Why we lose deals
              </div>
              <div className="ims-faint" style={{ fontSize: 12.5 }}>
                Top lost reasons by count — coach the next pitch on these.
              </div>
            </div>
            <div className="ims-row" style={{ gap: 6, flexWrap: "wrap" }} role="group" aria-label="Lost reasons">
              {lostReasons.map((r) => (
                <FilterChip key={r.reason} active={false} onClick={() => navigate("opportunities")}>
                  {r.reason} · {r.count}
                  {r.amount > 0 ? ` · ${inrCompact(r.amount)}` : ""}
                </FilterChip>
              ))}
            </div>
          </div>
        </Card>
      ) : null}
      <Loaded state={analytics}>
        {(a) => (
          <Stack gap={12}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
              {a.funnel.map((f) => (
                <KpiCard
                  key={f.key}
                  interactive={false}
                  label={f.value > 0 ? `${f.label} · ${inr(f.value)}` : f.label}
                  value={f.count}
                  valueTone={f.key === "won" ? "emerald" : undefined}
                />
              ))}
              <KpiCard interactive={false} label="Open pipeline" value={inr(a.openPipelineValue)} valueTone="amber" />
            </div>
            {a.owners.length ? (
              <div>
                <div className="ims-strong" style={{ marginBottom: 8, fontSize: 13 }}>
                  Owners
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
                  {a.owners.slice(0, 6).map((o) => (
                    <button
                      key={o.owner}
                      type="button"
                      className="ims-crm-desk-row"
                      style={{ textAlign: "left", cursor: "pointer", font: "inherit", width: "100%" }}
                      onClick={() => navigate("opportunities", `owner:${encodeURIComponent(o.owner)}`)}
                      title="Open opportunities for this owner"
                    >
                      <div className="ims-strong" style={{ fontSize: 13 }}>
                        {o.owner}
                      </div>
                      <div className="ims-faint" style={{ fontSize: 12 }}>
                        {o.openDeals} open · {inr(o.pipeline)} · {o.won} won
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </Stack>
        )}
      </Loaded>
      <Loaded state={state}>
        {(d) => {
          const counts = new Map(d.buckets.map((b) => [b.key, b.count]));
          const total = d.items.length;
          return (
            <Stack gap={16}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
                <KpiCard interactive={false} label="In queue" value={total} valueTone={total ? "amber" : "emerald"} />
                {BUCKETS.slice(0, 4).map((b) => (
                  <KpiCard
                    key={b}
                    interactive={false}
                    label={ACTION_DESK_BUCKET_META[b].label}
                    value={counts.get(b) ?? 0}
                    valueTone={(counts.get(b) ?? 0) > 0 ? ACTION_DESK_BUCKET_META[b].tone : undefined}
                  />
                ))}
              </div>

              <div className="ims-row" style={{ flexWrap: "wrap", gap: 6 }} role="group" aria-label="Buckets">
                <FilterChip active={bucket === "all"} onClick={() => setBucket("all")}>
                  All ({total})
                </FilterChip>
                {BUCKETS.map((b) => (
                  <FilterChip key={b} active={bucket === b} onClick={() => setBucket(b)}>
                    {ACTION_DESK_BUCKET_META[b].label} ({counts.get(b) ?? 0})
                  </FilterChip>
                ))}
              </div>

              {!d.items.length ? (
                <Card interactive={false}>
                  <EmptyState glyph="✓" title="Queue clear">
                    Nothing needs attention right now. New SLA breaches and follow-ups will land here.
                  </EmptyState>
                </Card>
              ) : (
                <div className="ims-crm-desk-grid">
                  {(bucket === "all" ? BUCKETS : [bucket]).map((b) => {
                    const rows = grouped.get(b) ?? [];
                    if (!rows.length && bucket === "all") return null;
                    return (
                      <Card key={b} interactive={false}>
                        <Stack gap={10}>
                          <div className="ims-between">
                            <div className="ims-strong">{ACTION_DESK_BUCKET_META[b].label}</div>
                            <Badge tone={ACTION_DESK_BUCKET_META[b].tone}>{rows.length}</Badge>
                          </div>
                          {rows.length ? (
                            <Stack gap={8}>
                              {rows.map((item) => (
                                <DeskRow
                                  key={`${item.kind}-${item.id}`}
                                  item={item}
                                  onOpen={() => navigate(item.module, item.open)}
                                  onCloudSend={() => sendCloud(item)}
                                  onPromise={() => openPromise(item)}
                                  cloudBusy={sendingId === item.id || busy === `wa-${item.id}`}
                                />
                              ))}
                            </Stack>
                          ) : (
                            <EmptyState glyph="—" title="Empty">
                              No items in this bucket.
                            </EmptyState>
                          )}
                        </Stack>
                      </Card>
                    );
                  })}
                </div>
              )}
            </Stack>
          );
        }}
      </Loaded>

      <Dialog
        open={Boolean(promiseItem)}
        onClose={() => setPromiseItem(null)}
        title="Log promise to pay"
        description={
          promiseItem
            ? `${promiseItem.title}${promiseItem.partyName ? ` · ${promiseItem.partyName}` : ""}`
            : undefined
        }
        actions={
          <>
            <Button variant="ghost" onClick={() => setPromiseItem(null)} disabled={busy === "promise"}>
              Cancel
            </Button>
            <Button variant="primary" onClick={savePromise} disabled={busy === "promise" || !promiseDate}>
              {busy === "promise" ? "Saving…" : promiseWa ? "Save + WhatsApp" : "Save promise"}
            </Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: 12 }}>
          <Field label="Promise date *">
            {({ id }) => <Input id={id} type="date" value={promiseDate} onChange={(e) => setPromiseDate(e.target.value)} />}
          </Field>
          <Field label="Amount (₹)">
            {({ id }) => (
              <Input
                id={id}
                type="number"
                value={promiseAmount}
                onChange={(e) => setPromiseAmount(e.target.value)}
                placeholder={promiseItem?.balance != null ? String(Math.round(promiseItem.balance)) : "Balance"}
              />
            )}
          </Field>
          <Field label="Note">
            {({ id }) => (
              <Input id={id} value={promiseNote} onChange={(e) => setPromiseNote(e.target.value)} placeholder="Customer confirmed UPI by Friday…" />
            )}
          </Field>
          <label className="ims-row" style={{ gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={promiseWa}
              disabled={!promiseItem?.phone?.trim()}
              onChange={(e) => setPromiseWa(e.target.checked)}
            />
            Confirm on WhatsApp
          </label>
        </div>
      </Dialog>
    </Stack>
  );
}

export default ActionDeskModule;
