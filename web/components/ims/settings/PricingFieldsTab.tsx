"use client";

import { useMemo, useState } from "react";
import { Alert, Badge, Button, Card, EmptyState, Field, FormGrid, Input, Select, Switch, Textarea } from "@/components/bos";
import { customFieldsApi, type CustomFieldDef, type CustomFieldEntity, type CustomFieldType } from "@/lib/ims/custom-fields";
import type { ImsItem } from "@/lib/ims/api";
import { priceLists, type PriceList, type PriceListLine } from "@/lib/ims/price-lists";
import { ErrorBlock, LoadingBlock, Stack, useImsAction, useImsData } from "../core";
import { ItemPickerDialog } from "../shared/pickers";
import { SectionCard } from "./parts";

type ListView = { mode: "browse" } | { mode: "edit"; id: string | null };

export function PricingFieldsTab({ readOnly }: { readOnly?: boolean }) {
  return (
    <Stack gap={20}>
      <PriceListsPanel readOnly={readOnly} />
      <CustomFieldsPanel readOnly={readOnly} />
    </Stack>
  );
}

function PriceListsPanel({ readOnly }: { readOnly?: boolean }) {
  const [view, setView] = useState<ListView>({ mode: "browse" });
  if (view.mode === "edit") {
    return <PriceListEditor id={view.id} readOnly={readOnly} onBack={() => setView({ mode: "browse" })} />;
  }
  return <PriceListBrowse readOnly={readOnly} onNew={() => setView({ mode: "edit", id: null })} onOpen={(id) => setView({ mode: "edit", id })} />;
}

function PriceListBrowse({ readOnly, onNew, onOpen }: { readOnly?: boolean; onNew: () => void; onOpen: (id: string) => void }) {
  const state = useImsData(() => priceLists.list(), []);
  const cards = state.data?.priceLists ?? [];
  if (!state.data && !state.error) return <LoadingBlock />;
  if (state.error) return <ErrorBlock error={state.error} onRetry={state.reload} />;
  return (
    <SectionCard
      title="Customer price lists"
      desc="Assign a list on a customer to override catalogue selling prices when adding invoice lines. BOM rate cards stay separate."
      actions={
        readOnly ? null : (
          <Button size="sm" onClick={onNew}>
            New price list
          </Button>
        )
      }
    >
      {!cards.length ? (
        <EmptyState title="No price lists yet" actions={readOnly ? undefined : <Button onClick={onNew}>Create first list</Button>} />
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {cards.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpen(c.id)}
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 12,
                alignItems: "center",
                textAlign: "left",
                padding: "12px 14px",
                border: "1px solid var(--bos-border, #e2e8f0)",
                background: "var(--bos-surface, #fff)",
                borderRadius: 8,
                cursor: "pointer",
              }}
            >
              <span>
                <strong>{c.name}</strong>
                <span style={{ opacity: 0.65, marginLeft: 8 }}>{c.code || "—"}</span>
                <div style={{ fontSize: 12, opacity: 0.7, marginTop: 4 }}>
                  {c.lineCount ?? 0} lines · {c.currency || "INR"}
                </div>
              </span>
              <Badge tone={c.active ? "emerald" : "amber"}>{c.active ? "Active" : "Inactive"}</Badge>
            </button>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

function PriceListEditor({ id, onBack, readOnly }: { id: string | null; onBack: () => void; readOnly?: boolean }) {
  const state = useImsData(() => (id ? priceLists.get(id) : Promise.resolve({ priceList: null as PriceList | null })), [id]);
  if (id && !state.data && !state.error) return <LoadingBlock />;
  if (id && state.error) return <ErrorBlock error={state.error} onRetry={state.reload} />;
  return <PriceListForm key={id ?? "new"} initial={state.data?.priceList ?? null} onBack={onBack} readOnly={readOnly} />;
}

type EditorLine = PriceListLine & { key: string };

function PriceListForm({ initial, onBack, readOnly }: { initial: PriceList | null; onBack: () => void; readOnly?: boolean }) {
  const { run, busy } = useImsAction();
  const [name, setName] = useState(initial?.name ?? "");
  const [code, setCode] = useState(initial?.code ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [active, setActive] = useState(initial?.active ?? true);
  const [pick, setPick] = useState(false);
  const [lines, setLines] = useState<EditorLine[]>(
    () =>
      initial?.lines?.map((l) => ({
        key: l.id ?? Math.random().toString(36).slice(2),
        id: l.id,
        itemId: l.itemId,
        sku: l.sku ?? "",
        rate: l.rate,
        active: l.active !== false,
        itemName: l.itemName ?? null,
      })) ?? [],
  );

  const save = async () => {
    if (!name.trim()) return;
    const body = {
      name: name.trim(),
      code: code.trim() || null,
      notes: notes.trim() || null,
      active,
      lines: lines
        .filter((l) => l.itemId)
        .map((l) => ({ itemId: l.itemId, sku: l.sku || null, rate: Number(l.rate) || 0, active: l.active !== false })),
    };
    const out = await run(
      "price-list-save",
      () => (initial ? priceLists.update(initial.id, body) : priceLists.create(body)),
      { success: initial ? "Price list saved" : "Price list created" },
    );
    if (out) onBack();
  };

  const remove = async () => {
    if (!initial || !window.confirm(`Delete price list “${initial.name}”? Customers using it will fall back to catalogue prices.`)) return;
    const ok = await run("price-list-del", () => priceLists.remove(initial.id).then(() => true), { success: "Price list deleted" });
    if (ok) onBack();
  };

  const addItem = (item: ImsItem) => {
    if (lines.some((l) => l.itemId === item.id)) return;
    setLines((prev) => [
      ...prev,
      {
        key: Math.random().toString(36).slice(2),
        itemId: item.id,
        sku: item.sku,
        rate: item.sellingPrice,
        active: true,
        itemName: item.name,
      },
    ]);
  };

  return (
    <SectionCard
      title={initial ? `Edit · ${initial.name}` : "New price list"}
      desc="Item rates on this list win over catalogue selling price for assigned customers."
      actions={
        <div className="ims-row">
          <Button size="sm" variant="ghost" onClick={onBack}>
            Back
          </Button>
          {!readOnly && initial ? (
            <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void remove()}>
              Delete
            </Button>
          ) : null}
          {!readOnly ? (
            <Button size="sm" variant="primary" disabled={Boolean(busy) || !name.trim()} onClick={() => void save()}>
              {busy ? "Saving…" : "Save"}
            </Button>
          ) : null}
        </div>
      }
    >
      <fieldset disabled={readOnly} style={{ border: 0, margin: 0, padding: 0 }}>
        <FormGrid>
          <Field label="Name *">
            {({ id }) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />}
          </Field>
          <Field label="Code">
            {({ id }) => <Input id={id} value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} placeholder="RETAIL" />}
          </Field>
          <Field label="Notes" full>
            {({ id }) => <Textarea id={id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />}
          </Field>
          <Field label="Active">
            {() => <Switch checked={active} onChange={setActive} aria-label="Price list active" />}
          </Field>
        </FormGrid>
        <div className="ims-row" style={{ margin: "12px 0" }}>
          <strong style={{ flex: 1 }}>Lines · {lines.length}</strong>
          {!readOnly ? (
            <Button size="sm" onClick={() => setPick(true)}>
              Add item
            </Button>
          ) : null}
        </div>
        {!lines.length ? (
          <p className="ims-muted">No items yet — add catalogue items and set the customer rate.</p>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {lines.map((l) => (
              <div key={l.key} className="ims-row" style={{ gap: 8, alignItems: "center" }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong>{l.itemName || l.sku || l.itemId.slice(0, 8)}</strong>
                  {l.sku ? <span className="ims-muted"> · {l.sku}</span> : null}
                </span>
                <Input
                  style={{ width: 110 }}
                  inputMode="decimal"
                  value={String(l.rate)}
                  disabled={readOnly}
                  onChange={(e) => setLines((prev) => prev.map((x) => (x.key === l.key ? { ...x, rate: Number(e.target.value) || 0 } : x)))}
                />
                {!readOnly ? (
                  <Button size="sm" variant="ghost" onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}>
                    Remove
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </fieldset>
      <ItemPickerDialog open={pick} onClose={() => setPick(false)} onPick={addItem} price="selling" />
    </SectionCard>
  );
}

function CustomFieldsPanel({ readOnly }: { readOnly?: boolean }) {
  const state = useImsData(() => customFieldsApi.list(), []);
  const { run, busy } = useImsAction();
  const [entity, setEntity] = useState<CustomFieldEntity>("party");
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [type, setType] = useState<CustomFieldType>("text");
  const [required, setRequired] = useState(false);
  const [showOnDoc, setShowOnDoc] = useState(false);

  const fields = useMemo(() => state.data?.fields ?? [], [state.data]);
  const grouped = useMemo(() => {
    const g: Record<string, CustomFieldDef[]> = { party: [], invoice: [], quotation: [] };
    for (const f of fields) (g[f.entity] ??= []).push(f);
    return g;
  }, [fields]);

  if (!state.data && !state.error) return <LoadingBlock />;
  if (state.error) return <ErrorBlock error={state.error} onRetry={state.reload} />;

  const create = async () => {
    if (!key.trim() || !label.trim()) return;
    const out = await run(
      "cf-create",
      () =>
        customFieldsApi.create({
          entity,
          key: key.trim().toLowerCase(),
          label: label.trim(),
          type,
          required,
          showOnDoc,
        }),
      { success: "Custom field added" },
    );
    if (out) {
      setKey("");
      setLabel("");
      setRequired(false);
      setShowOnDoc(false);
      state.reload();
    }
  };

  return (
    <SectionCard
      title="Custom field definitions"
      desc="Typed keys for parties, invoices and quotations. Values store as JSON on each record; document paper rendering of show-on-doc fields can follow later."
    >
      <Alert tone="blue" title="Foundation">
        Define fields here, then set values via API or upcoming editor widgets. Unknown keys are stripped on save.
      </Alert>
      {!readOnly ? (
        <Card style={{ marginTop: 12, padding: 12 }}>
          <FormGrid>
            <Field label="Entity">
              {({ id }) => (
                <Select id={id} value={entity} onChange={(e) => setEntity(e.target.value as CustomFieldEntity)}>
                  <option value="party">Party</option>
                  <option value="invoice">Invoice</option>
                  <option value="quotation">Quotation</option>
                </Select>
              )}
            </Field>
            <Field label="Key" hint="snake_case">
              {({ id }) => <Input id={id} value={key} onChange={(e) => setKey(e.target.value)} placeholder="site_code" maxLength={64} />}
            </Field>
            <Field label="Label">
              {({ id }) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} />}
            </Field>
            <Field label="Type">
              {({ id }) => (
                <Select id={id} value={type} onChange={(e) => setType(e.target.value as CustomFieldType)}>
                  <option value="text">Text</option>
                  <option value="number">Number</option>
                  <option value="date">Date</option>
                  <option value="bool">Yes / No</option>
                </Select>
              )}
            </Field>
            <Field label="Required">{() => <Switch checked={required} onChange={setRequired} aria-label="Required" />}</Field>
            <Field label="Show on doc">{() => <Switch checked={showOnDoc} onChange={setShowOnDoc} aria-label="Show on document" />}</Field>
          </FormGrid>
          <div className="ims-row" style={{ marginTop: 10 }}>
            <Button size="sm" variant="primary" disabled={Boolean(busy) || !key.trim() || !label.trim()} onClick={() => void create()}>
              {busy === "cf-create" ? "Adding…" : "Add field"}
            </Button>
          </div>
        </Card>
      ) : null}
      {(["party", "invoice", "quotation"] as CustomFieldEntity[]).map((ent) => (
        <div key={ent} style={{ marginTop: 16 }}>
          <h4 style={{ margin: "0 0 8px", textTransform: "capitalize" }}>{ent}</h4>
          {!grouped[ent]?.length ? (
            <p className="ims-muted" style={{ margin: 0 }}>
              None yet
            </p>
          ) : (
            <div style={{ display: "grid", gap: 6 }}>
              {grouped[ent].map((f) => (
                <div key={f.id} className="ims-row" style={{ gap: 8, alignItems: "center", fontSize: 13 }}>
                  <strong>{f.label}</strong>
                  <code style={{ opacity: 0.7 }}>{f.key}</code>
                  <Badge tone="blue">{f.type}</Badge>
                  {f.required ? <Badge tone="amber">Required</Badge> : null}
                  {f.showOnDoc ? <Badge tone="emerald">On doc</Badge> : null}
                  {!f.active ? <Badge tone="amber">Inactive</Badge> : null}
                  <span style={{ flex: 1 }} />
                  {!readOnly ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void run("cf-del", () => customFieldsApi.remove(f.id).then(() => true), { success: "Field removed" }).then((ok) => {
                          if (ok) state.reload();
                        })
                      }
                    >
                      Delete
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </SectionCard>
  );
}
