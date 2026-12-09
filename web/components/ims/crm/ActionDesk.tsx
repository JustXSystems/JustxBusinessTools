"use client";

import "./crm.css";
import { useMemo, useState } from "react";
import { Badge, Card, EmptyState, FilterChip, KpiCard } from "@/components/bos";
import {
  ACTION_DESK_BUCKET_META,
  imsCrm,
  waReminderText,
  type ActionDeskBucket,
  type ActionDeskItem,
} from "@/lib/ims/crm";
import { inr, timeAgo } from "@/lib/ims/format";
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

function DeskRow({
  item,
  onOpen,
  onCloudSend,
  cloudBusy,
}: {
  item: ActionDeskItem;
  onOpen: () => void;
  onCloudSend: () => void;
  cloudBusy: boolean;
}) {
  const kind = deskWaKind(item.bucket);
  const waText = waReminderText(kind, {
    partyName: item.partyName,
    title: item.title,
    meta: item.meta,
  });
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
  const { navigate } = useIms();
  const { run, busy } = useImsAction();
  const [bucket, setBucket] = useState<ActionDeskBucket | "all">("all");
  const [sendingId, setSendingId] = useState<string | null>(null);
  const state = useImsData(
    () => imsCrm.actionDesk(bucket === "all" ? undefined : { bucket }),
    [bucket],
  );
  const analytics = useImsData(() => imsCrm.analytics(), []);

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
          entityId: item.id,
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

  return (
    <Stack>
      <PageHeader
        title="Action Desk"
        sub="WhatsApp-first daily queue — acknowledgements, follow-ups, close dates, hot deals, service, field and collections."
      />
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
    </Stack>
  );
}

export default ActionDeskModule;
