"use client";

import { useMemo } from "react";
import { Alert, Badge, Button, Checkbox, Field, FormGrid, Input, Select, Textarea } from "@/components/bos";
import type { ImsEnquirySettings, ImsMember } from "@/lib/ims/api";
import { DEFAULT_IMS_ENQUIRY_SETTINGS, SOURCE_META, type EnquirySource } from "@/lib/ims/enquiries";
import { docNoSample, settingsApi } from "@/lib/ims/settings";
import { useIms, useImsData } from "../core";
import { ChipList, SectionCard, ToggleRow, type TabProps } from "./parts";

const ALL_SOURCES = Object.keys(SOURCE_META) as EnquirySource[];

const CATEGORIES: ReadonlyArray<{ value: ImsEnquirySettings["defaultCategory"]; label: string }> = [
  { value: "solar", label: "Solar" },
  { value: "ups", label: "UPS" },
  { value: "battery", label: "Battery" },
  { value: "inverter", label: "Inverter" },
  { value: "other", label: "Other / General" },
];

const ENGAGEMENTS: ReadonlyArray<{ value: ImsEnquirySettings["defaultEngagement"]; label: string }> = [
  { value: "epc", label: "EPC / Turnkey" },
  { value: "sale", label: "Product Sale" },
  { value: "amc", label: "AMC" },
  { value: "srv", label: "Service" },
  { value: "setup", label: "Setup / Installation" },
  { value: "pm", label: "Preventive Maintenance" },
  { value: "stin", label: "Supply & Install" },
  { value: "gsr", label: "General Service Request" },
  { value: "misc", label: "Miscellaneous" },
];

function hydrateEnquirySettings(raw?: Partial<ImsEnquirySettings> | null): ImsEnquirySettings {
  return {
    ...DEFAULT_IMS_ENQUIRY_SETTINGS,
    ...(raw ?? {}),
    roundRobinUserIds: [...(raw?.roundRobinUserIds ?? DEFAULT_IMS_ENQUIRY_SETTINGS.roundRobinUserIds)],
    enabledSources:
      raw?.enabledSources && raw.enabledSources.length > 0
        ? [...raw.enabledSources]
        : [...DEFAULT_IMS_ENQUIRY_SETTINGS.enabledSources],
    parentAckedSources: [...(raw?.parentAckedSources ?? DEFAULT_IMS_ENQUIRY_SETTINGS.parentAckedSources)],
    lostReasons:
      raw?.lostReasons && raw.lostReasons.length > 0
        ? [...raw.lostReasons]
        : [...DEFAULT_IMS_ENQUIRY_SETTINGS.lostReasons],
    customTags: raw?.customTags ? [...raw.customTags] : [...DEFAULT_IMS_ENQUIRY_SETTINGS.customTags],
  };
}

export function EnquiriesTab({ draft, set, errors, readOnly }: TabProps) {
  const { navigate } = useIms();
  const teamState = useImsData(() => settingsApi.team(), []);
  const activeMembers: ImsMember[] = useMemo(
    () => (teamState.data?.members ?? []).filter((m) => m.active),
    [teamState.data],
  );

  const es = hydrateEnquirySettings(draft.enquirySettings);
  const patch = (next: Partial<ImsEnquirySettings>) => set("enquirySettings", { ...es, ...next });

  const toggleSourceEnabled = (src: EnquirySource, on: boolean) => {
    const next = on ? [...new Set([...es.enabledSources, src])] : es.enabledSources.filter((s) => s !== src);
    if (!next.length) return; // keep at least 1 active source
    const nextDefault = next.includes(es.defaultSource) ? es.defaultSource : next[0];
    patch({ enabledSources: next, defaultSource: nextDefault });
  };

  const toggleSourceParentAck = (src: EnquirySource, on: boolean) => {
    const next = on ? [...new Set([...es.parentAckedSources, src])] : es.parentAckedSources.filter((s) => s !== src);
    patch({ parentAckedSources: next });
  };

  const toggleRoundRobinMember = (userId: number, on: boolean) => {
    const next = on ? [...new Set([...es.roundRobinUserIds, userId])] : es.roundRobinUserIds.filter((id) => id !== userId);
    patch({ roundRobinUserIds: next });
  };

  const sampleNo = docNoSample(es.enquiryPrefix || "ENQ", new Date().toISOString().slice(0, 10), draft.businessName || "JBT");
  const sampleBiz = draft.businessName || "Your Company";
  const previewSubj = es.ackEmailSubject
    .replace(/\{\{\s*enquiryNo\s*\}\}/g, sampleNo)
    .replace(/\{\{\s*businessName\s*\}\}/g, sampleBiz)
    .replace(/\{\{\s*customerName\s*\}\}/g, "Aarav Sharma")
    .replace(/\{\{\s*subject\s*\}\}/g, "10kW Rooftop Solar");

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      {/* 1. Numbering, Defaults & Lifecycle Governance */}
      <SectionCard
        title="Numbering, defaults & lifecycle governance"
        desc="Control enquiry document numbers, default field values, site visit workflow, quotation closure rules, duplicate detection window, and public webhook capture."
        actions={
          <Button size="sm" variant="secondary" onClick={() => navigate("enquiries")}>
            Open Enquiries ↗
          </Button>
        }
      >
        <FormGrid>
          <Field label="Enquiry prefix" error={errors.enquiryPrefix} hint={errors.enquiryPrefix ? undefined : `Preview: ${sampleNo}`}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                className="ims-mono"
                value={es.enquiryPrefix}
                maxLength={8}
                placeholder="ENQ"
                onChange={(e) => patch({ enquiryPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
              />
            )}
          </Field>
          <Field label="Default source" hint="Pre-selected when creating a new enquiry">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={es.defaultSource}
                onChange={(e) => patch({ defaultSource: e.target.value as EnquirySource })}
              >
                {es.enabledSources.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_META[s].icon} {SOURCE_META[s].label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Default priority">
            {({ id }) => (
              <Select
                id={id}
                value={es.defaultPriority}
                onChange={(e) => patch({ defaultPriority: e.target.value as ImsEnquirySettings["defaultPriority"] })}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            )}
          </Field>
          <Field label="Default product category">
            {({ id }) => (
              <Select
                id={id}
                value={es.defaultCategory}
                onChange={(e) => patch({ defaultCategory: e.target.value as ImsEnquirySettings["defaultCategory"] })}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Default engagement type">
            {({ id }) => (
              <Select
                id={id}
                value={es.defaultEngagement}
                onChange={(e) => patch({ defaultEngagement: e.target.value as ImsEnquirySettings["defaultEngagement"] })}
              >
                {ENGAGEMENTS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Duplicate check lookback (days)" hint="0 = check all historical enquiries for matching phone/email">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={0}
                max={365}
                value={es.dedupeWindowDays}
                onChange={(e) => patch({ dedupeWindowDays: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })}
              />
            )}
          </Field>
        </FormGrid>

        <div style={{ marginTop: 14, display: "grid", gap: 8 }}>
          <ToggleRow
            label="Require linked IMS Quotation to close as Quoted"
            desc="Prevents moving an enquiry into 'Closed — Quoted' unless a quotation is created or linked to it."
            checked={es.requireQuotationToClose}
            disabled={readOnly}
            onChange={(checked) => patch({ requireQuotationToClose: checked })}
          />
          <ToggleRow
            label="Require structured reason when closing as Lost / Disqualified"
            desc="Ensures clean win/loss analytics by requiring a reason from your Lost Reasons list."
            checked={es.requireLostReason}
            disabled={readOnly}
            onChange={(checked) => patch({ requireLostReason: checked })}
          />
          <ToggleRow
            label="Auto-close enquiry when raising or linking a quotation"
            desc="Pre-checks 'Close enquiry as Quoted' in the Raise / Link Quotation dialog."
            checked={es.autoCloseOnQuotation}
            disabled={readOnly}
            onChange={(checked) => patch({ autoCloseOnQuotation: checked })}
          />
          <ToggleRow
            label="Enable Site Visit & Technical Survey workflow"
            desc="Show site visit stages, GPS survey logging, and feasibility tracking. Turn off for purely remote/product sales."
            checked={es.enableSiteVisits}
            disabled={readOnly}
            onChange={(checked) => patch({ enableSiteVisits: checked })}
          />
          {es.enableSiteVisits ? (
            <ToggleRow
              label="Auto-sync scheduled site visits to IMS Onsite Track"
              desc="Pre-checks creating a mobile field task in Onsite Track whenever a new site visit is scheduled."
              checked={es.autoSyncSiteVisitToFieldTrack}
              disabled={readOnly}
              onChange={(checked) => patch({ autoSyncSiteVisitToFieldTrack: checked })}
            />
          ) : null}
          <ToggleRow
            label="Accept leads on Public Omnichannel Capture Webhook"
            desc="Master switch for POST /api/public/ims-enquiry/:token. Turn off to temporarily pause external website/ad ingestion without rotating your secret token."
            checked={es.allowPublicWebhook}
            disabled={readOnly}
            onChange={(checked) => patch({ allowPublicWebhook: checked })}
          />
        </div>
      </SectionCard>

      {/* 2. Smart Acknowledgement & SLA Engine */}
      <SectionCard
        title="Smart acknowledgement & SLA engine"
        desc="Guarantee every customer receives an acknowledgement unless the parent system already sent one, with SLA timers and customizable Email / WhatsApp templates."
        actions={
          !readOnly ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                patch({
                  ackEmailSubject: DEFAULT_IMS_ENQUIRY_SETTINGS.ackEmailSubject,
                  ackEmailBody: DEFAULT_IMS_ENQUIRY_SETTINGS.ackEmailBody,
                  ackWhatsappBody: DEFAULT_IMS_ENQUIRY_SETTINGS.ackWhatsappBody,
                })
              }
            >
              Reset templates
            </Button>
          ) : null
        }
      >
        <FormGrid>
          <Field label="Acknowledgement SLA (minutes)" hint="Alerts trigger in the Notification Bell & Action Desk once exceeded">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={5}
                max={10080}
                value={es.ackSlaMinutes}
                onChange={(e) => patch({ ackSlaMinutes: Math.max(5, Math.min(10080, Number(e.target.value) || 30)) })}
              />
            )}
          </Field>
          <Field label="First follow-up SLA (hours)" hint="Default follow-up due window after enquiry creation">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={1}
                max={720}
                value={es.followupSlaHours}
                onChange={(e) => patch({ followupSlaHours: Math.max(1, Math.min(720, Number(e.target.value) || 24)) })}
              />
            )}
          </Field>
          <Field label="Auto-acknowledgement channel" hint="Used when IMS sends automatic acknowledgements">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={es.autoAckChannel}
                onChange={(e) => patch({ autoAckChannel: e.target.value as ImsEnquirySettings["autoAckChannel"] })}
              >
                <option value="both">Email + WhatsApp Cloud (when available)</option>
                <option value="email">Email only</option>
                <option value="whatsapp">WhatsApp Cloud only</option>
              </Select>
            )}
          </Field>
        </FormGrid>

        <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
          <ToggleRow
            label="Auto-acknowledge incoming webhook enquiries"
            desc="Sends acknowledgement automatically when a website, campaign, or social webhook arrives with parentAcknowledged = false. Always skipped when the parent system already acknowledged it."
            checked={es.autoAckOnIngest}
            disabled={readOnly}
            onChange={(checked) => patch({ autoAckOnIngest: checked })}
          />
          <ToggleRow
            label="Auto-acknowledge manually created enquiries"
            desc="Also triggers automatic Email/WhatsApp acknowledgement when staff logs a new enquiry inside IMS (unless marked as already acknowledged by parent system)."
            checked={es.autoAckOnManualCreate}
            disabled={readOnly}
            onChange={(checked) => patch({ autoAckOnManualCreate: checked })}
          />
        </div>

        <div style={{ marginTop: 14, display: "grid", gap: 12 }}>
          <Alert tone="blue" title="Available template placeholders">
            Use <code>{"{{enquiryNo}}"}</code>, <code>{"{{customerName}}"}</code>, <code>{"{{subject}}"}</code>,{" "}
            <code>{"{{businessName}}"}</code>, <code>{"{{ownerName}}"}</code>, <code>{"{{ownerPhone}}"}</code>, and{" "}
            <code>{"{{ownerLine}}"}</code>. Live subject preview: <strong>{previewSubj}</strong>
          </Alert>
          <FormGrid>
            <Field label="Acknowledgement Email Subject">
              {({ id }) => (
                <Input
                  id={id}
                  value={es.ackEmailSubject}
                  maxLength={240}
                  onChange={(e) => patch({ ackEmailSubject: e.target.value })}
                />
              )}
            </Field>
            <Field label="Acknowledgement Email Body">
              {({ id }) => (
                <Textarea
                  id={id}
                  rows={4}
                  value={es.ackEmailBody}
                  onChange={(e) => patch({ ackEmailBody: e.target.value })}
                />
              )}
            </Field>
            <Field label="Acknowledgement WhatsApp Template">
              {({ id }) => (
                <Textarea
                  id={id}
                  rows={4}
                  value={es.ackWhatsappBody}
                  onChange={(e) => patch({ ackWhatsappBody: e.target.value })}
                />
              )}
            </Field>
          </FormGrid>
        </div>
      </SectionCard>

      {/* 3. Omnichannel Sources & Parent-System Ack Rules */}
      <SectionCard
        title="Omnichannel sources & parent-system acknowledgement rules"
        desc="Choose which enquiry channels appear in IMS and mark channels whose upstream portal/bot already sends an acknowledgement (preventing double messages)."
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
            gap: 10,
          }}
        >
          {ALL_SOURCES.map((src) => {
            const meta = SOURCE_META[src];
            const enabled = es.enabledSources.includes(src);
            const parentAcked = es.parentAckedSources.includes(src);
            return (
              <div
                key={src}
                style={{
                  border: "1px solid var(--bos-border, rgba(148,163,184,0.28))",
                  borderRadius: 10,
                  padding: "10px 12px",
                  display: "grid",
                  gap: 8,
                  opacity: enabled ? 1 : 0.55,
                  background: "var(--bos-surface-2, rgba(148,163,184,0.05))",
                }}
              >
                <div className="ims-between" style={{ gap: 8 }}>
                  <label className="ims-row" style={{ gap: 8, cursor: readOnly ? "default" : "pointer", fontWeight: 600, fontSize: 13 }}>
                    <Checkbox
                      checked={enabled}
                      disabled={readOnly || (enabled && es.enabledSources.length <= 1)}
                      aria-label={`Enable ${meta.label}`}
                      onChange={(c) => toggleSourceEnabled(src, c)}
                    />
                    <span>
                      {meta.icon} {meta.label}
                    </span>
                  </label>
                  {es.defaultSource === src ? <Badge tone="blue">Default</Badge> : null}
                </div>
                <label className="ims-row" style={{ gap: 8, cursor: readOnly || !enabled ? "default" : "pointer", fontSize: 12, color: "var(--bos-muted)" }}>
                  <Checkbox
                    checked={parentAcked}
                    disabled={readOnly || !enabled}
                    aria-label={`${meta.label} acknowledged by parent system`}
                    onChange={(c) => toggleSourceParentAck(src, c)}
                  />
                  <span>Parent system acknowledges by default</span>
                </label>
              </div>
            );
          })}
        </div>
      </SectionCard>

      {/* 4. Lead Routing & Round-Robin Assignment */}
      <SectionCard
        title="Lead routing & round-robin ownership"
        desc="Automatically distribute unassigned incoming enquiries across selected sales reps, or route them to a default fallback owner."
      >
        <div style={{ display: "grid", gap: 12 }}>
          <ToggleRow
            label="Enable round-robin assignment"
            desc="Rotates unassigned enquiries evenly across the selected team members below."
            checked={es.roundRobinEnabled}
            disabled={readOnly}
            onChange={(checked) => patch({ roundRobinEnabled: checked })}
          />

          <FormGrid>
            <Field label="Default fallback owner" hint="Used when round-robin is off (or no reps are checked) and no owner is explicitly chosen">
              {({ id, describedBy }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  value={es.defaultOwnerUserId ? String(es.defaultOwnerUserId) : ""}
                  onChange={(e) => patch({ defaultOwnerUserId: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">Creator / Unassigned</option>
                  {activeMembers.map((m) => (
                    <option key={m.userId} value={String(m.userId)}>
                      {m.name || m.email || `User #${m.userId}`} ({m.imsRole})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </FormGrid>

          <div>
            <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
              Round-robin pool ({es.roundRobinUserIds.length} selected)
            </div>
            {activeMembers.length ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
                {activeMembers.map((m) => {
                  const idx = es.roundRobinUserIds.indexOf(m.userId);
                  const picked = idx >= 0;
                  return (
                    <label
                      key={m.userId}
                      className="ims-between"
                      style={{
                        border: `1px solid ${picked ? "var(--bos-blue)" : "var(--bos-border, rgba(148,163,184,0.28))"}`,
                        borderRadius: 10,
                        padding: "8px 10px",
                        cursor: readOnly ? "default" : "pointer",
                        background: picked ? "color-mix(in srgb, var(--bos-blue) 8%, transparent)" : undefined,
                      }}
                    >
                      <span className="ims-row" style={{ gap: 8, fontSize: 13 }}>
                        <Checkbox
                          checked={picked}
                          disabled={readOnly}
                          aria-label={`Include ${m.name || m.email} in round-robin`}
                          onChange={(c) => toggleRoundRobinMember(m.userId, c)}
                        />
                        <span>
                          <strong>{m.name || m.email || `User #${m.userId}`}</strong>
                          <small className="ims-faint" style={{ display: "block" }}>
                            {m.imsRole}
                          </small>
                        </span>
                      </span>
                      {picked ? <Badge tone="blue">#{idx + 1}</Badge> : null}
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="ims-faint" style={{ margin: 0 }}>
                Add active team members under “Team &amp; access” to configure round-robin routing.
              </p>
            )}
          </div>
        </div>
      </SectionCard>

      {/* 5. AI Lead Scoring Thresholds */}
      <SectionCard
        title="AI lead scoring & temperature thresholds"
        desc="Tune how IMS classifies enquiries as Hot, Warm, or Cold and what deal sizes earn full commercial score points."
      >
        <FormGrid>
          <Field label="Hot lead score threshold (40–95)" hint="Leads scoring at or above this are flagged Hot 🔥">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={40}
                max={95}
                value={es.hotScoreThreshold}
                onChange={(e) => {
                  const hot = Math.max(40, Math.min(95, Number(e.target.value) || 68));
                  patch({ hotScoreThreshold: hot, warmScoreThreshold: Math.min(es.warmScoreThreshold, hot - 5) });
                }}
              />
            )}
          </Field>
          <Field label="Warm lead score threshold (10–80)" hint="Leads scoring between Warm and Hot are Warm ☀️; below is Cold ❄️">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={10}
                max={Math.max(10, es.hotScoreThreshold - 5)}
                value={es.warmScoreThreshold}
                onChange={(e) => {
                  const warm = Math.max(10, Math.min(es.hotScoreThreshold - 5, Number(e.target.value) || 40));
                  patch({ warmScoreThreshold: warm });
                }}
              />
            )}
          </Field>
          <Field label="High-value deal threshold (₹)" hint="Estimated value earning full 20/20 commercial score">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={1000}
                step={10000}
                value={es.highValueThreshold}
                onChange={(e) => {
                  const high = Math.max(1000, Number(e.target.value) || 500000);
                  patch({ highValueThreshold: high, midValueThreshold: Math.min(es.midValueThreshold, high) });
                }}
              />
            )}
          </Field>
          <Field label="Mid-value deal threshold (₹)" hint="Estimated value earning 16/20 commercial score">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                min={500}
                step={10000}
                value={es.midValueThreshold}
                onChange={(e) => {
                  const mid = Math.max(500, Math.min(es.highValueThreshold, Number(e.target.value) || 200000));
                  patch({ midValueThreshold: mid });
                }}
              />
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      {/* 6. Custom Lists (Lost Reasons & Quick-Pick Tags) */}
      <SectionCard
        title="Loss / disqualification reasons"
        desc="Shown in the Close Lost modal and tracked in Loss Reason Intelligence analytics."
      >
        <ChipList
          label="Loss reasons"
          values={es.lostReasons}
          onChange={(next) => patch({ lostReasons: next.length ? next : [...DEFAULT_IMS_ENQUIRY_SETTINGS.lostReasons] })}
          placeholder="Add a loss reason (e.g. Financing declined)…"
          readOnly={readOnly}
          max={40}
        />
      </SectionCard>

      <SectionCard
        title="Quick-pick enquiry tags"
        desc="Suggested tags shown when creating or categorizing enquiries (e.g. VIP, Commercial, Subsidy, Tender)."
      >
        <ChipList
          label="Enquiry tags"
          values={es.customTags}
          onChange={(next) => patch({ customTags: next })}
          placeholder="Add a tag (e.g. Rooftop, AMC, Priority)…"
          readOnly={readOnly}
          max={40}
        />
      </SectionCard>
    </fieldset>
  );
}
