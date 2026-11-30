"use client";

import { useMemo } from "react";
import { Field, FormGrid, Input, Select } from "@/components/bos";
import type { ImsMember } from "@/lib/ims/api";
import {
  hydrateModuleConfigs,
  type FieldTaskPriority,
  type FieldTaskType,
  type ImsClosingConfig,
  type ImsFieldConfig,
  type ImsHelpdeskConfig,
  type TicketPriority,
} from "@/lib/ims/module-configs";
import { settingsApi } from "@/lib/ims/settings";
import { useImsData } from "../core";
import { SectionCard, ToggleRow, type TabProps } from "./parts";

const FIELD_PURPOSES: ReadonlyArray<{ value: FieldTaskType; label: string }> = [
  { value: "visit", label: "Site visit" },
  { value: "delivery", label: "Delivery" },
  { value: "collection", label: "Collection" },
  { value: "installation", label: "Installation" },
  { value: "service", label: "Service" },
  { value: "audit", label: "Audit" },
  { value: "other", label: "Other" },
];

const TICKET_CATEGORIES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "general", label: "General question" },
  { value: "stock", label: "Stock & items" },
  { value: "purchase", label: "Purchasing & suppliers" },
  { value: "sales", label: "Invoices & billing" },
  { value: "finance", label: "Receivables & payables" },
  { value: "gst", label: "GST & reports" },
  { value: "integrations", label: "Tally / POS / connected tools" },
  { value: "access", label: "Login, team & permissions" },
  { value: "bug", label: "Something isn't working" },
  { value: "feature", label: "Feature request" },
];

export function OperationsSupportTab({ draft, set, errors, readOnly }: TabProps) {
  const teamState = useImsData(() => settingsApi.team(), []);
  const activeMembers: ImsMember[] = useMemo(
    () => (teamState.data?.members ?? []).filter((m) => m.active),
    [teamState.data],
  );

  const mc = hydrateModuleConfigs(draft.moduleConfigs);
  const closing = mc.closing;
  const field = mc.field;
  const helpdesk = mc.helpdesk;

  const patchClosing = (next: Partial<ImsClosingConfig>) =>
    set("moduleConfigs", { ...mc, closing: { ...closing, ...next } });
  const patchField = (next: Partial<ImsFieldConfig>) =>
    set("moduleConfigs", { ...mc, field: { ...field, ...next } });
  const patchHelpdesk = (next: Partial<ImsHelpdeskConfig>) =>
    set("moduleConfigs", { ...mc, helpdesk: { ...helpdesk, ...next } });

  return (
    <fieldset className="ims-set-fieldset" disabled={readOnly}>
      <SectionCard
        title="Daily Closing & cash register"
        desc="Thresholds governing cash-register variance explanations and manager alerts when closing the day."
      >
        <FormGrid>
          <Field
            label="Require note when variance ≥ (₹)"
            error={errors.closingVarianceNote}
            hint="If counted cash differs from expected cash by at least this amount, a note is required before closing (default ₹1)"
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                max={1000000}
                step="1"
                value={closing.varianceNoteThreshold}
                onChange={(e) => patchClosing({ varianceNoteThreshold: Number(e.target.value) })}
              />
            )}
          </Field>

          <Field
            label="Raise alert notification when variance ≥ (₹)"
            error={errors.closingVarianceAlert}
            hint="Cash excess or shortage at or above this amount triggers an alert in the Notification Bell (default ₹100)"
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={0}
                max={1000000}
                step="10"
                value={closing.varianceAlertThreshold}
                onChange={(e) => patchClosing({ varianceAlertThreshold: Number(e.target.value) })}
              />
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard
        title="Onsite Track & field operations"
        desc="GPS noise filtering for distance calculations, check-in requirements, and default task/visit values. Map tile sources live in the Field map tab."
      >
        <ToggleRow
          label="Require GPS location on site check-in"
          desc="Block field staff from checking into a site unless their device provides GPS coordinates"
          checked={field.requireGpsOnCheckin}
          disabled={readOnly}
          onChange={(v) => patchField({ requireGpsOnCheckin: v })}
        />

        <FormGrid>
          <Field
            label="GPS max accuracy filter (meters)"
            error={errors.fieldMaxAccuracyM}
            hint="Ignore GPS pings less accurate than this radius when computing travel distance (10–5000 m, default 250 m)"
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={10}
                max={5000}
                step={10}
                value={field.maxAccuracyM}
                onChange={(e) => patchField({ maxAccuracyM: Math.trunc(Number(e.target.value) || 250) })}
              />
            )}
          </Field>

          <Field
            label="GPS min movement step (meters)"
            error={errors.fieldMinStepM}
            hint="Ignore smaller movements while standing still to prevent GPS jitter (5–1000 m, default 50 m)"
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={5}
                max={1000}
                step={5}
                value={field.minStepM}
                onChange={(e) => patchField({ minStepM: Math.trunc(Number(e.target.value) || 50) })}
              />
            )}
          </Field>

          <Field
            label="GPS max speed filter (km/h)"
            error={errors.fieldMaxSpeedKmh}
            hint="Discard impossible location jumps faster than this speed (20–500 km/h, default 160 km/h)"
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={20}
                max={500}
                step={10}
                value={field.maxSpeedKmh}
                onChange={(e) => patchField({ maxSpeedKmh: Math.trunc(Number(e.target.value) || 160) })}
              />
            )}
          </Field>

          <Field label="Default visit purpose" hint="Used when a field check-in doesn’t specify a purpose">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={field.defaultVisitPurpose}
                onChange={(e) => patchField({ defaultVisitPurpose: e.target.value as FieldTaskType })}
              >
                {FIELD_PURPOSES.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label="Default task priority" hint="Pre-selected when creating new field tasks">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={field.defaultTaskPriority}
                onChange={(e) => patchField({ defaultTaskPriority: e.target.value as FieldTaskPriority })}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            )}
          </Field>
        </FormGrid>
      </SectionCard>

      <SectionCard
        title="Help Desk & support tickets"
        desc="Default category, priority, target SLA hours, and automatic assignment for newly raised support tickets."
      >
        <FormGrid>
          <Field label="Default ticket category">
            {({ id }) => (
              <Select
                id={id}
                value={helpdesk.defaultCategory}
                onChange={(e) => patchHelpdesk({ defaultCategory: e.target.value })}
              >
                {TICKET_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label="Default ticket priority">
            {({ id }) => (
              <Select
                id={id}
                value={helpdesk.defaultPriority}
                onChange={(e) => patchHelpdesk({ defaultPriority: e.target.value as TicketPriority })}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            )}
          </Field>

          <Field label="Target resolution SLA (hours)" error={errors.helpdeskSlaHours} hint="Target turnaround time for support tickets (1–720 hours, default 24 h)">
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                type="number"
                min={1}
                max={720}
                value={helpdesk.slaHours}
                onChange={(e) => patchHelpdesk({ slaHours: Math.trunc(Number(e.target.value) || 24) })}
              />
            )}
          </Field>

          <Field label="Default ticket assignee" hint="Automatically assign newly raised tickets to this team member">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                value={helpdesk.defaultAssigneeUserId ? String(helpdesk.defaultAssigneeUserId) : ""}
                onChange={(e) => patchHelpdesk({ defaultAssigneeUserId: e.target.value ? Number(e.target.value) : null })}
              >
                <option value="">Unassigned</option>
                {activeMembers.map((m) => (
                  <option key={m.userId} value={String(m.userId)}>
                    {m.name || m.email || `User #${m.userId}`} ({m.imsRole})
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </FormGrid>
      </SectionCard>
    </fieldset>
  );
}
