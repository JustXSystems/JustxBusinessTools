"use client";

import { Field, FormGrid, Input, Select, Textarea } from "@/components/bos";
import type { ImsEnquirySettings } from "@/lib/ims/api";
import { DEFAULT_IMS_ENQUIRY_SETTINGS } from "@/lib/ims/enquiries";
import { SectionCard, ToggleRow, type TabProps } from "./parts";

export function EnquirySettingsCard({ draft, set, readOnly }: TabProps) {
  const es: ImsEnquirySettings = {
    ...DEFAULT_IMS_ENQUIRY_SETTINGS,
    ...(draft.enquirySettings ?? {}),
    roundRobinUserIds: [...(draft.enquirySettings?.roundRobinUserIds ?? [])],
  };

  const patch = (next: Partial<ImsEnquirySettings>) => set("enquirySettings", { ...es, ...next });

  return (
    <SectionCard
      title="Enquiry Management & Smart Acknowledgement"
      desc="Configure numbering, acknowledgement SLA, automatic acknowledgements for webhook enquiries that aren't already acknowledged by a parent system, and round-robin lead routing."
    >
      <FormGrid>
        <Field label="Enquiry prefix" hint="Used for sequential enquiry numbers (e.g. ENQ/26-27/0001)">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              value={es.enquiryPrefix}
              maxLength={8}
              placeholder="ENQ"
              disabled={readOnly}
              onChange={(e) => patch({ enquiryPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") || "ENQ" })}
            />
          )}
        </Field>
        <Field label="Acknowledgement SLA (minutes)" hint="Overdue alerts fire when an unacknowledged enquiry exceeds this window">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="number"
              min={5}
              max={10080}
              disabled={readOnly}
              value={es.ackSlaMinutes}
              onChange={(e) => patch({ ackSlaMinutes: Math.max(5, Math.min(10080, Number(e.target.value) || 30)) })}
            />
          )}
        </Field>
        <Field label="Follow-up SLA (hours)" hint="Default window for first follow-up discussion after acknowledgement">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="number"
              min={1}
              max={720}
              disabled={readOnly}
              value={es.followupSlaHours}
              onChange={(e) => patch({ followupSlaHours: Math.max(1, Math.min(720, Number(e.target.value) || 24)) })}
            />
          )}
        </Field>
        <Field label="Default auto-ack channel" hint="Channel used when IMS sends automatic acknowledgements on webhook capture">
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              disabled={readOnly}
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
          desc="Automatically sends acknowledgement via Email/WhatsApp when a website/campaign/social enquiry arrives with parentAcknowledged = false. Skips automatically when the parent system already acknowledged it."
          checked={es.autoAckOnIngest}
          disabled={readOnly}
          onChange={(checked) => patch({ autoAckOnIngest: checked })}
        />
        <ToggleRow
          label="Round-robin owner assignment"
          desc="Automatically distributes unassigned incoming enquiries evenly across active team members."
          checked={es.roundRobinEnabled}
          disabled={readOnly}
          onChange={(checked) => patch({ roundRobinEnabled: checked })}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <FormGrid>
        <Field label="Acknowledgement Email Subject" hint="Supports {{enquiryNo}}, {{customerName}}, {{subject}}, {{businessName}}, {{ownerName}}">
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              disabled={readOnly}
              value={es.ackEmailSubject}
              onChange={(e) => patch({ ackEmailSubject: e.target.value })}
            />
          )}
        </Field>
        <Field label="Acknowledgement Email Body">
          {({ id }) => (
            <Textarea
              id={id}
              rows={4}
              disabled={readOnly}
              value={es.ackEmailBody}
              onChange={(e) => patch({ ackEmailBody: e.target.value })}
            />
          )}
        </Field>
        <Field label="Acknowledgement WhatsApp Template" hint="Used for WhatsApp Cloud dispatch and click-to-WhatsApp handoff">
          {({ id, describedBy }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              rows={4}
              disabled={readOnly}
              value={es.ackWhatsappBody}
              onChange={(e) => patch({ ackWhatsappBody: e.target.value })}
            />
          )}
        </Field>
        </FormGrid>
      </div>
    </SectionCard>
  );
}
