"use client";

import "./crm.css";
import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Kanban,
  SearchInput,
  type BosColumn,
  type BosKanbanColumn,
} from "@/components/bos";
import {
  DEAL_HEALTH_META,
  HIGH_VALUE_WON_CONTACT_INR,
  OPEN_OPP_STAGES,
  OPP_STAGE_META,
  imsCrm,
  requiresPrimaryContactForWon,
  type CrmContact,
  type CrmOpportunity,
  type CrmOpportunityInput,
  type OpportunityStage,
  type PlaybookStage,
} from "@/lib/ims/crm";
import { customFieldsApi, type CustomFieldDef } from "@/lib/ims/custom-fields";
import { hydrateModuleConfigs } from "@/lib/ims/module-configs";

function decisionRoleNudge(amount: number, contact?: CrmContact | null): string | null {
  if (amount < HIGH_VALUE_WON_CONTACT_INR) return null;
  const role = String(contact?.decisionRole ?? "").toLowerCase();
  if (!role) return "Prefer linking a champion or economic buyer on high-value deals.";
  if (role === "champion" || role === "economic") return null;
  return `Contact role is “${role}” — prefer champion or economic buyer for deals ≥ ₹${HIGH_VALUE_WON_CONTACT_INR.toLocaleString("en-IN")}.`;
}
import { inr } from "@/lib/ims/format";
import { imsQuotations } from "@/lib/ims/quotations";
import { Loaded, PageHeader, RequirePerm, Stack, SubTabs, useIms, useImsAction, useImsData } from "../core";
import { CustomFieldsEditor, type CustomFieldValues } from "../shared/CustomFieldsEditor";
import { PartySelect } from "../shared/pickers";
import { ContactQuickLinks } from "./shared";
import { DocumentFlow } from "./DocumentFlow";

type Tab = "board" | "list";

function OppFormDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (o: CrmOpportunity) => void;
}) {
  const { run, busy } = useImsAction();
  const [form, setForm] = useState<CrmOpportunityInput>({
    name: "",
    partyId: "",
    stage: "qualify",
    amount: 0,
    probability: 20,
  });
  const [partyName, setPartyName] = useState("");
  const set = <K extends keyof CrmOpportunityInput>(k: K, v: CrmOpportunityInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title="New opportunity"
      description="Commercial deal linked to a customer account — convert to SO/Invoice from ERP document flow."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy === "save" || !form.name.trim() || !form.partyId.trim()}
            onClick={() =>
              void run(
                "save",
                async () => {
                  const res = await imsCrm.opportunities.create(form);
                  onSaved(res.opportunity);
                  onClose();
                  return res;
                },
                { success: "Opportunity created" },
              )
            }
          >
            {busy === "save" ? "Saving…" : "Create"}
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Deal name *">
          {({ id }) => <Input id={id} value={form.name} onChange={(e) => set("name", e.target.value)} autoFocus />}
        </Field>
        <Field label="Customer account *">
          {({ id }) => (
            <PartySelect
              id={id}
              kind="customer"
              allowFreeText={false}
              value={{ id: form.partyId || null, name: partyName }}
              onChange={(v) => {
                setPartyName(v.name);
                set("partyId", v.id ?? "");
              }}
            />
          )}
        </Field>
        <Field label="Amount (₹)">
          {({ id }) => (
            <Input
              id={id}
              type="number"
              value={form.amount ?? 0}
              onChange={(e) => set("amount", Number(e.target.value) || 0)}
            />
          )}
        </Field>
        <Field label="Expected close">
          {({ id }) => (
            <Input id={id} type="date" value={form.expectedClose ?? ""} onChange={(e) => set("expectedClose", e.target.value || null)} />
          )}
        </Field>
      </FormGrid>
    </Dialog>
  );
}

function OppDetail({
  id,
  onClose,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { navigate, session } = useIms();
  const { run, busy } = useImsAction();
  const [lostReason, setLostReason] = useState("");
  const [createSo, setCreateSo] = useState(() => session.settings?.moduleConfigs?.crm?.defaultCreateSoOnWon !== false);
  const [nextAction, setNextAction] = useState("");
  const [nextFu, setNextFu] = useState("");
  const [note, setNote] = useState("");
  const [linkingQuote, setLinkingQuote] = useState(false);
  const [pickedQuoteId, setPickedQuoteId] = useState("");
  const [pickedContactId, setPickedContactId] = useState("");
  const crmCfg = hydrateModuleConfigs(session.settings?.moduleConfigs).crm;
  const state = useImsData(() => imsCrm.opportunities.get(id), [id]);
  const healthState = useImsData(
    () => (crmCfg.dealIntelligenceEnabled ? imsCrm.opportunityHealth(id) : Promise.resolve({ enabled: false as const, score: null })),
    [id, crmCfg.dealIntelligenceEnabled],
  );
  const quotesState = useImsData(
    () => (linkingQuote ? imsQuotations.list() : Promise.resolve({ quotations: [] })),
    [linkingQuote, id],
  );
  const [cfValues, setCfValues] = useState<CustomFieldValues>({});
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const fieldDefs = useImsData<CustomFieldDef[]>(
    () =>
      crmCfg.customFieldsEnabled
        ? customFieldsApi.list("opportunity").then((r) => r.fields.filter((d) => d.active))
        : Promise.resolve([]),
    [crmCfg.customFieldsEnabled],
  );
  const oppStage = state.data?.opportunity.stage;
  const playbookStage: PlaybookStage | null =
    oppStage && OPEN_OPP_STAGES.includes(oppStage) ? (oppStage as PlaybookStage) : null;
  const playbookState = useImsData(
    () =>
      crmCfg.playbooksEnabled && playbookStage
        ? imsCrm.playbooks.list({ stage: playbookStage })
        : Promise.resolve(null),
    [crmCfg.playbooksEnabled, playbookStage],
  );
  const checklist = playbookState.data?.enabled ? (playbookState.data.playbooks[0]?.checklist ?? []) : [];
  const enforceChecklist = playbookState.data?.enforceChecklist ?? crmCfg.playbookEnforceChecklist;
  const checklistIncomplete = checklist.some((c) => !doneIds.includes(c.id));
  const checklistBlocked = Boolean(enforceChecklist) && checklistIncomplete;
  const partyId = state.data?.opportunity.partyId;
  const contactsState = useImsData(
    () => (partyId ? imsCrm.contacts.list({ partyId }) : Promise.resolve({ contacts: [] })),
    [partyId],
  );

  useEffect(() => {
    if (!state.data) return;
    setNextAction(state.data.opportunity.nextAction || "");
    setNextFu((state.data.opportunity.nextFollowUpAt || "").slice(0, 10));
    setPickedContactId(state.data.opportunity.primaryContactId || "");
    setCfValues({ ...(state.data.opportunity.customFields ?? {}) });
    setDoneIds(state.data.opportunity.playbookDoneIds ?? []);
  }, [state.data?.opportunity.id, state.data?.opportunity.updatedAt]);

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={state.data?.opportunity.oppNo ?? "Opportunity"}
      description={state.data?.opportunity.name}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {state.data?.opportunity.partyId ? (
            <Button variant="secondary" onClick={() => navigate("customer360", `open:${state.data!.opportunity.partyId}`)}>
              Customer 360
            </Button>
          ) : null}
        </>
      }
    >
      <Loaded state={state}>
        {(d) => {
          const o = d.opportunity;
          return (
            <Stack gap={14}>
              <DocumentFlow links={d.documentFlow} current="opportunity" />
              <div className="ims-between" style={{ flexWrap: "wrap", gap: 8 }}>
                <Badge tone={OPP_STAGE_META[o.stage].tone}>{OPP_STAGE_META[o.stage].label}</Badge>
                <span className="ims-num ims-strong">{o.amount > 0 ? inr(o.amount) : "—"}</span>
                <span className="ims-faint">{o.probability}% · {o.ownerName || "Unassigned"}</span>
              </div>
              {healthState.data?.enabled && healthState.data.score != null ? (
                <div className="ims-crm-desk-row ims-crm-health" style={{ display: "grid", gap: 8 }}>
                  <div className="ims-between" style={{ flexWrap: "wrap", gap: 8 }}>
                    <div className="ims-strong" style={{ fontSize: 13 }}>
                      Deal health {healthState.data.score}/100
                    </div>
                    <Badge tone={DEAL_HEALTH_META[healthState.data.band].tone}>
                      {DEAL_HEALTH_META[healthState.data.band].label}
                    </Badge>
                  </div>
                  <div className="ims-faint" style={{ fontSize: 12 }}>
                    {healthState.data.rationale}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 6 }}>
                    {healthState.data.factors.map((f) => (
                      <div key={f.key} className="ims-faint" style={{ fontSize: 11 }}>
                        <span className="ims-strong">{f.label}</span> {f.score} · {f.note}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              {o.nextAction ? (
                <div className="ims-crm-desk-row ims-crm-nba">
                  <div className="ims-strong" style={{ fontSize: 13 }}>
                    Next: {o.nextAction}
                  </div>
                  {o.nextFollowUpAt ? (
                    <div className="ims-faint" style={{ fontSize: 12 }}>
                      Follow-up {o.nextFollowUpAt.slice(0, 10)}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {o.partyId ? (
                <Stack gap={8}>
                  <div className="ims-strong">Primary contact</div>
                  <div className="ims-toolbar" style={{ marginBottom: 0, flexWrap: "wrap" }}>
                    <select
                      value={pickedContactId}
                      onChange={(e) => setPickedContactId(e.target.value)}
                      aria-label="Primary contact"
                      style={{ maxWidth: 320, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--bos-border)" }}
                    >
                      <option value="">Select buying-committee contact…</option>
                      {(contactsState.data?.contacts ?? []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.decisionRole ? ` · ${c.decisionRole}` : ""}
                          {c.isPrimary ? " · primary" : ""}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy === "contact" || !pickedContactId || pickedContactId === (o.primaryContactId || "")}
                      onClick={() =>
                        void run(
                          "contact",
                          () => imsCrm.opportunities.update(o.id, { primaryContactId: pickedContactId }),
                          { success: "Primary contact set" },
                        ).then(() => {
                          onChanged();
                          state.reload();
                        })
                      }
                    >
                      Save contact
                    </Button>
                    {(() => {
                      const c = (contactsState.data?.contacts ?? []).find((x) => x.id === (pickedContactId || o.primaryContactId));
                      const nudge = decisionRoleNudge(o.amount, c);
                      return (
                        <>
                          {c ? <ContactQuickLinks phone={c.phone} name={c.name} /> : null}
                          {nudge ? (
                            <span className="ims-faint" style={{ fontSize: 12, flexBasis: "100%" }}>
                              {nudge}
                            </span>
                          ) : null}
                        </>
                      );
                    })()}
                  </div>
                </Stack>
              ) : null}

              {OPEN_OPP_STAGES.includes(o.stage) ? (
                <FormGrid>
                  <Field label="Next action">
                    {({ id: fid }) => (
                      <Input id={fid} value={nextAction} onChange={(e) => setNextAction(e.target.value)} placeholder="Call buyer / send revised quote…" />
                    )}
                  </Field>
                  <Field label="Follow-up date">
                    {({ id: fid }) => <Input id={fid} type="date" value={nextFu} onChange={(e) => setNextFu(e.target.value)} />}
                  </Field>
                  <div style={{ gridColumn: "1 / -1" }}>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy === "followup"}
                      onClick={() =>
                        void run(
                          "followup",
                          () =>
                            imsCrm.opportunities.update(o.id, {
                              nextAction: nextAction.trim() || undefined,
                              nextFollowUpAt: nextFu || null,
                            }),
                          { success: "Follow-up saved" },
                        ).then(() => {
                          onChanged();
                          state.reload();
                        })
                      }
                    >
                      {busy === "followup" ? "Saving…" : "Save next action"}
                    </Button>
                  </div>
                </FormGrid>
              ) : null}

              {OPEN_OPP_STAGES.includes(o.stage) && checklist.length ? (
                <Stack gap={8}>
                  <div className="ims-between" style={{ gap: 8, flexWrap: "wrap" }}>
                    <div className="ims-strong">{OPP_STAGE_META[o.stage].label} playbook</div>
                    <span className="ims-faint" style={{ fontSize: 12 }}>
                      {checklist.filter((c) => doneIds.includes(c.id)).length}/{checklist.length} done
                    </span>
                  </div>
                  {checklist.map((c) => (
                    <label key={c.id} className="ims-row" style={{ gap: 8, fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={doneIds.includes(c.id)}
                        disabled={busy === "playbook"}
                        onChange={(e) => {
                          const prev = doneIds;
                          const next = e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id);
                          setDoneIds(next);
                          void run("playbook", () => imsCrm.opportunityPlaybookProgress(o.id, next)).then((res) => {
                            if (!res) setDoneIds(prev);
                          });
                        }}
                      />
                      <span>
                        {c.label}
                        {c.required ? <span className="ims-faint"> · required</span> : null}
                      </span>
                    </label>
                  ))}
                </Stack>
              ) : null}

              {fieldDefs.data?.length ? (
                <Stack gap={8}>
                  <div className="ims-strong">Custom fields</div>
                  <CustomFieldsEditor defs={fieldDefs.data} values={cfValues} onChange={setCfValues} />
                  <div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy === "cfields"}
                      onClick={() =>
                        void run("cfields", () => imsCrm.opportunities.update(o.id, { customFields: cfValues }), {
                          success: "Custom fields saved",
                        }).then((res) => {
                          if (!res) return;
                          onChanged();
                          state.reload();
                        })
                      }
                    >
                      {busy === "cfields" ? "Saving…" : "Save custom fields"}
                    </Button>
                  </div>
                </Stack>
              ) : null}

              <div className="ims-crm-desk-actions">
                {o.enquiryId ? (
                  <Button size="sm" variant="ghost" onClick={() => navigate("enquiries", `open:${o.enquiryId}`)}>
                    Enquiry
                  </Button>
                ) : null}
                {o.quotationId ? (
                  <Button size="sm" variant="ghost" onClick={() => navigate("quotations", `open:${o.quotationId}`)}>
                    Quotation {o.quoteNo || ""}
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setLinkingQuote((v) => !v)}>
                    {linkingQuote ? "Cancel link" : "Link quotation"}
                  </Button>
                )}
                {o.salesOrderId ? (
                  <Button size="sm" variant="secondary" onClick={() => navigate("salesOrders", `open:${o.salesOrderId}`)}>
                    Sales order
                  </Button>
                ) : null}
                {o.partyId ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      onClose();
                      navigate("crmService", `new:${o.partyId}`);
                    }}
                  >
                    Service ticket
                  </Button>
                ) : null}
                {OPEN_OPP_STAGES.includes(o.stage) ? (
                  <>
                    <label className="ims-row" style={{ gap: 6, fontSize: 13 }}>
                      <input type="checkbox" checked={createSo} onChange={(e) => setCreateSo(e.target.checked)} />
                      Draft SO on win
                    </label>
                    {requiresPrimaryContactForWon(o.amount, pickedContactId || o.primaryContactId) ? (
                      <span className="ims-faint" style={{ fontSize: 12 }}>
                        Deals ≥ ₹{HIGH_VALUE_WON_CONTACT_INR.toLocaleString("en-IN")} need a primary contact before Mark Won.
                      </span>
                    ) : null}
                    {(() => {
                      const next = OPEN_OPP_STAGES[OPEN_OPP_STAGES.indexOf(o.stage) + 1];
                      if (!next) return null;
                      return (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy === "advance" || checklistBlocked}
                          title={checklistBlocked ? "Complete the stage playbook checklist first" : undefined}
                          onClick={() =>
                            void run("advance", () => imsCrm.opportunities.update(o.id, { stage: next }), {
                              success: `Moved to ${OPP_STAGE_META[next].label}`,
                            }).then((res) => {
                              if (!res) return;
                              onChanged();
                              state.reload();
                            })
                          }
                        >
                          Advance to {OPP_STAGE_META[next].short}
                        </Button>
                      );
                    })()}
                    {checklistBlocked ? (
                      <span className="ims-faint" style={{ fontSize: 12 }}>
                        Finish the {OPP_STAGE_META[o.stage].label} checklist to advance or mark won.
                      </span>
                    ) : null}
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={
                        busy === "won" ||
                        checklistBlocked ||
                        requiresPrimaryContactForWon(o.amount, pickedContactId || o.primaryContactId)
                      }
                      title={checklistBlocked ? "Complete the stage playbook checklist first" : undefined}
                      onClick={() =>
                        void run(
                          "won",
                          async () => {
                            const contactId = pickedContactId || o.primaryContactId;
                            if (contactId && contactId !== (o.primaryContactId || "")) {
                              await imsCrm.opportunities.update(o.id, { primaryContactId: contactId });
                            }
                            return imsCrm.opportunities.markWon(o.id, { createSalesOrder: createSo });
                          },
                          { success: createSo ? "Won · draft SO created" : "Marked won" },
                        ).then((res) => {
                          onChanged();
                          state.reload();
                          if (res?.salesOrderId) navigate("salesOrders", `open:${res.salesOrderId}`);
                        })
                      }
                    >
                      Mark won
                    </Button>
                    <Input
                      placeholder="Lost reason"
                      value={lostReason}
                      onChange={(e) => setLostReason(e.target.value)}
                      style={{ maxWidth: 200 }}
                    />
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy === "lost" || !lostReason.trim()}
                      onClick={() =>
                        void run("lost", () => imsCrm.opportunities.markLost(o.id, { lostReason }), { success: "Marked lost" }).then(() => {
                          onChanged();
                          state.reload();
                        })
                      }
                    >
                      Mark lost
                    </Button>
                  </>
                ) : null}
              </div>

              {linkingQuote && !o.quotationId ? (
                <Stack gap={8}>
                  <div className="ims-strong">Link quotation</div>
                  <div className="ims-faint" style={{ fontSize: 12.5 }}>
                    Pick a quote for this account — qualify advances to propose.
                  </div>
                  <select
                    value={pickedQuoteId}
                    onChange={(e) => setPickedQuoteId(e.target.value)}
                    aria-label="Quotation"
                    style={{ maxWidth: 420, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--bos-border)" }}
                  >
                    <option value="">Select quotation…</option>
                    {(quotesState.data?.quotations ?? [])
                      .filter((q) => !o.partyId || !q.partyId || q.partyId === o.partyId)
                      .slice(0, 80)
                      .map((q) => (
                        <option key={q.id} value={q.id}>
                          {q.quoteNo} · {q.status} · {typeof q._grandTotal === "number" ? inr(q._grandTotal) : ""}
                        </option>
                      ))}
                  </select>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy === "linkq" || !pickedQuoteId}
                    onClick={() =>
                      void run(
                        "linkq",
                        () => imsCrm.linkQuotation(o.id, pickedQuoteId),
                        { success: "Quotation linked" },
                      ).then(() => {
                        setLinkingQuote(false);
                        setPickedQuoteId("");
                        onChanged();
                        state.reload();
                      })
                    }
                  >
                    {busy === "linkq" ? "Linking…" : "Link to opportunity"}
                  </Button>
                </Stack>
              ) : null}

              <Stack gap={8}>
                <div className="ims-strong">Log activity</div>
                <div className="ims-toolbar" style={{ marginBottom: 0 }}>
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Call summary or note…"
                    aria-label="Activity note"
                    className="ims-grow"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy === "call" || !note.trim()}
                    onClick={() =>
                      void run(
                        "call",
                        () => imsCrm.opportunities.addActivity(o.id, { kind: "call", summary: note.trim() }),
                        { success: "Call logged" },
                      ).then(() => {
                        setNote("");
                        onChanged();
                        state.reload();
                      })
                    }
                  >
                    Log call
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === "note" || !note.trim()}
                    onClick={() =>
                      void run(
                        "note",
                        () => imsCrm.opportunities.addActivity(o.id, { kind: "note", summary: note.trim() }),
                        { success: "Note logged" },
                      ).then(() => {
                        setNote("");
                        onChanged();
                        state.reload();
                      })
                    }
                  >
                    Note
                  </Button>
                </div>
                {d.activities.length ? (
                  d.activities.map((a) => (
                    <div key={a.id} className="ims-crm-desk-row">
                      <div className="ims-strong" style={{ fontSize: 13 }}>
                        {a.kind !== "note" && a.kind !== "stage_change" ? `${a.kind} · ` : ""}
                        {a.summary}
                      </div>
                      <div className="ims-faint" style={{ fontSize: 12 }}>
                        {a.actorName} · {a.createdAt}
                      </div>
                    </div>
                  ))
                ) : (
                  <EmptyState glyph="📝" title="No activity yet">
                    Log a call or note — overdue follow-ups feed the Action Desk.
                  </EmptyState>
                )}
              </Stack>
            </Stack>
          );
        }}
      </Loaded>
    </Dialog>
  );
}

export function OpportunitiesModule() {
  const { takeIntent } = useIms();
  const [rawIntent] = useState(() => takeIntent("opportunities"));
  const ownerFilter = rawIntent?.startsWith("owner:") ? decodeURIComponent(rawIntent.slice(6)) : "";
  const [tab, setTab] = useState<Tab>(ownerFilter ? "list" : "board");
  const [q, setQ] = useState(ownerFilter);
  const [creating, setCreating] = useState(rawIntent === "new");
  const [selectedId, setSelectedId] = useState<string | null>(rawIntent?.startsWith("open:") ? rawIntent.slice(5) : null);
  const { run } = useImsAction();
  const state = useImsData(() => imsCrm.opportunities.list({ q: q.trim() || undefined, openOnly: tab === "board" }), [q, tab]);

  const byId = useMemo(() => new Map((state.data?.opportunities ?? []).map((o) => [o.id, o])), [state.data]);

  const columns: BosColumn<CrmOpportunity>[] = [
    {
      key: "opp",
      header: "Opportunity",
      cell: (o) => (
        <span className="ims-crm-list-row">
          <span className="ims-mono" style={{ fontSize: 11 }}>
            {o.oppNo}
          </span>
          <span className="ims-strong">{o.name}</span>
        </span>
      ),
    },
    { key: "party", header: "Account", cell: (o) => o.partyName || "—" },
    {
      key: "stage",
      header: "Stage",
      cell: (o) => <Badge tone={OPP_STAGE_META[o.stage].tone}>{OPP_STAGE_META[o.stage].short}</Badge>,
    },
    { key: "amount", header: "Amount", align: "right", cell: (o) => <span className="ims-num">{o.amount > 0 ? inr(o.amount) : "—"}</span> },
    { key: "owner", header: "Owner", cell: (o) => <span className="ims-muted">{o.ownerName || "—"}</span> },
  ];

  const boardColumns: BosKanbanColumn[] = OPEN_OPP_STAGES.map((st) => {
    const info = OPP_STAGE_META[st];
    const list = (state.data?.opportunities ?? []).filter((o) => o.stage === st);
    return {
      id: st,
      title: info.short,
      dot: info.dot,
      cards: list.map((o) => ({
        id: o.id,
        title: (
          <button type="button" onClick={() => setSelectedId(o.id)} style={{ all: "unset", cursor: "pointer", display: "grid", gap: 3, width: "100%" }}>
            <span className="ims-mono" style={{ fontSize: 11, color: "var(--bos-text-muted)" }}>
              {o.oppNo}
            </span>
            <span style={{ fontWeight: 600, fontSize: 13 }}>{o.name}</span>
            <span style={{ fontSize: 12, color: "var(--bos-text-muted)" }}>{o.partyName}</span>
          </button>
        ),
        tag: <Badge tone={info.tone}>{o.probability}%</Badge>,
        people: <span className="ims-faint" style={{ fontSize: 11.5 }}>{o.ownerName || "Unassigned"}</span>,
        due: o.amount > 0 ? inr(o.amount) : undefined,
      })),
    };
  });

  return (
    <RequirePerm perm="crmOpportunities" what="CRM opportunities">
      <Stack className="ims-crm-skin">
        <PageHeader
          title="Opportunities"
          sub="Dealer deals — qualify → propose → negotiate → verbal commit → won."
          actions={
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              New opportunity
            </Button>
          }
        />
        <SubTabs
          label="Opportunities view"
          value={tab}
          onChange={setTab}
          options={[
            { value: "board", label: "Kanban" },
            { value: "list", label: "List" },
          ]}
        />
        <div className="ims-toolbar">
          <SearchInput
            wrapperClassName="ims-grow"
            placeholder="Search deal, account, opp no…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search opportunities"
          />
        </div>
        <Loaded state={state}>
          {(d) =>
            !d.opportunities.length ? (
              <EmptyState
                glyph="🎯"
                title="No opportunities"
                actions={
                  <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                    New opportunity
                  </Button>
                }
              >
                Mark an enquiry as Won Deal, or create a deal directly.
              </EmptyState>
            ) : tab === "board" ? (
              <Kanban
                columns={boardColumns}
                aria-label="Opportunity pipeline"
                onMove={(cardId, _from, toCol) => {
                  const opp = byId.get(cardId);
                  if (!opp || opp.stage === toCol) return;
                  void run(
                    "stage",
                    () => imsCrm.opportunities.update(opp.id, { stage: toCol as OpportunityStage }),
                    { success: `Moved to ${OPP_STAGE_META[toCol as OpportunityStage].label}` },
                  ).then(() => state.reload());
                }}
              />
            ) : (
              <DataTable
                columns={columns}
                rows={d.opportunities}
                rowKey={(o) => o.id}
                onRowClick={(o) => setSelectedId(o.id)}
                chevron
                caption="Opportunities"
              />
            )
          }
        </Loaded>
        {creating ? (
          <OppFormDialog
            open
            onClose={() => setCreating(false)}
            onSaved={(o) => {
              state.reload();
              setSelectedId(o.id);
            }}
          />
        ) : null}
        {selectedId ? (
          <OppDetail
            id={selectedId}
            onClose={() => setSelectedId(null)}
            onChanged={() => state.reload()}
          />
        ) : null}
      </Stack>
    </RequirePerm>
  );
}

export default OpportunitiesModule;
