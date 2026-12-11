"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Checkbox, Dialog, Field, FormGrid, Input, Select, Textarea } from "@/components/bos";
import type { ImsEnquirySettings } from "@/lib/ims/api";
import {
  DEFAULT_IMS_ENQUIRY_SETTINGS,
  imsEnquiries,
  PRIORITY_META,
  SOURCE_META,
  type EnquiryPriority,
  type EnquirySource,
  type ImsEnquiry,
  type ImsEnquiryDuplicate,
  type ImsEnquiryTeamMember,
} from "@/lib/ims/enquiries";
import { GST_STATES } from "@/lib/ims/settings";
import {
  coerceQuoteType,
  enabledQuoteCategories,
  engagementsForCategory,
  normalizeQuoteCategory,
  normalizeQuoteEngagement,
  resolveQuoteTaxonomy,
  taxonomyEngMeta,
} from "@/lib/ims/quote-taxonomy";
import { useIms } from "../core";

type Props = {
  open: boolean;
  onClose: () => void;
  editing?: ImsEnquiry | null;
  team: ImsEnquiryTeamMember[];
  settings?: ImsEnquirySettings;
  onSaved: (enquiry: ImsEnquiry, isNew: boolean) => void;
  onOpenExisting?: (id: string) => void;
};

export function EnquiryFormDialog({ open, onClose, editing, team, settings, onSaved, onOpenExisting }: Props) {
  const { session } = useIms();
  const taxonomy = resolveQuoteTaxonomy(session.settings.quoteSettings);
  const categoryOptions = enabledQuoteCategories(taxonomy);
  const es = settings ?? DEFAULT_IMS_ENQUIRY_SETTINGS;
  const availableSources: EnquirySource[] =
    es.enabledSources && es.enabledSources.length > 0
      ? es.enabledSources
      : (Object.keys(SOURCE_META) as EnquirySource[]);
  const [customerName, setCustomerName] = useState("");
  const [customerCompany, setCustomerCompany] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerCity, setCustomerCity] = useState("");
  const [customerState, setCustomerState] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerGstin, setCustomerGstin] = useState("");

  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<string>("solar");
  const [engagement, setEngagement] = useState<string>("sale");
  const [requirements, setRequirements] = useState("");
  const [source, setSource] = useState<EnquirySource>("website");
  const [subSource, setSubSource] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [parentSystem, setParentSystem] = useState("");
  const [parentAcknowledged, setParentAcknowledged] = useState(false);
  const [priority, setPriority] = useState<EnquiryPriority>("medium");
  const [estimatedValue, setEstimatedValue] = useState("");
  const [expectedCloseDate, setExpectedCloseDate] = useState("");
  const [siteVisitRequired, setSiteVisitRequired] = useState(false);
  const [ownerUserId, setOwnerUserId] = useState<string>("");
  const [nextFollowUpAt, setNextFollowUpAt] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");

  const [duplicates, setDuplicates] = useState<ImsEnquiryDuplicate[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDuplicates([]);
    if (editing) {
      setCustomerName(editing.customer.name);
      setCustomerCompany(editing.customer.company);
      setCustomerPhone(editing.customer.phone);
      setCustomerEmail(editing.customer.email);
      setCustomerCity(editing.customer.city);
      setCustomerState(editing.customer.state);
      setCustomerAddress(editing.customer.address);
      setCustomerGstin(editing.customer.gstin);
      setSubject(editing.subject);
      setCategory(editing.category);
      setEngagement(editing.engagement);
      setRequirements(editing.requirements);
      setSource(editing.source);
      setSubSource(editing.subSource);
      setCampaignName(editing.campaignName);
      setParentSystem(editing.parentSystem);
      setParentAcknowledged(editing.parentAcknowledged);
      setPriority(editing.priority);
      setEstimatedValue(editing.estimatedValue > 0 ? String(editing.estimatedValue) : "");
      setExpectedCloseDate(editing.expectedCloseDate);
      setSiteVisitRequired(editing.siteVisitRequired);
      setOwnerUserId(editing.ownerUserId ? String(editing.ownerUserId) : "");
      setNextFollowUpAt(editing.nextFollowUpAt ? editing.nextFollowUpAt.slice(0, 16) : "");
      setNextAction(editing.nextAction);
      setTags(editing.tags ?? []);
      setTagInput("");
    } else {
      setCustomerName("");
      setCustomerCompany("");
      setCustomerPhone("");
      setCustomerEmail("");
      setCustomerCity("");
      setCustomerState("");
      setCustomerAddress("");
      setCustomerGstin("");
      setSubject("");
      {
        const coerced = coerceQuoteType(
          taxonomy,
          es.defaultCategory || "solar",
          es.defaultEngagement || "epc",
        );
        setCategory(coerced.category);
        setEngagement(coerced.engagement);
      }
      setRequirements("");
      const defSrc = es.defaultSource || availableSources[0] || "website";
      setSource(defSrc);
      setSubSource("");
      setCampaignName("");
      setParentSystem("");
      setParentAcknowledged((es.parentAckedSources ?? []).includes(defSrc));
      setPriority(es.defaultPriority || "medium");
      setEstimatedValue("");
      setExpectedCloseDate("");
      setSiteVisitRequired(false);
      setOwnerUserId(es.defaultOwnerUserId ? String(es.defaultOwnerUserId) : "");
      setNextFollowUpAt("");
      setNextAction("");
      setTags([]);
      setTagInput("");
    }
    // taxonomy is derived from session settings; re-seed when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, es]);

  // Live duplicate check on phone / email
  useEffect(() => {
    if (!open) return;
    const phone = customerPhone.replace(/\D/g, "");
    const email = customerEmail.trim();
    if (phone.length < 10 && !email.includes("@")) {
      setDuplicates([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      imsEnquiries
        .checkDuplicate({ phone: phone.length >= 10 ? customerPhone : undefined, email: email.includes("@") ? email : undefined, excludeId: editing?.id })
        .then((r) => alive && setDuplicates(r.duplicates))
        .catch(() => undefined);
    }, 320);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open, customerPhone, customerEmail, editing?.id]);

  const submit = async () => {
    if (!customerName.trim()) {
      setError("Customer / contact name is required");
      return;
    }
    if (!subject.trim()) {
      setError("Enquiry subject / requirement summary is required");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const ownerId = ownerUserId ? Number(ownerUserId) : null;
      const ownerName = ownerId ? team.find((m) => m.userId === ownerId)?.name ?? null : null;
      const payload: Record<string, unknown> = {
        customerName: customerName.trim(),
        customerCompany: customerCompany.trim() || null,
        customerPhone: customerPhone.trim() || null,
        customerEmail: customerEmail.trim() || null,
        customerCity: customerCity.trim() || null,
        customerState: customerState.trim() || null,
        customerAddress: customerAddress.trim() || null,
        customerGstin: customerGstin.trim().toUpperCase() || null,
        subject: subject.trim(),
        category,
        engagement,
        requirements: requirements.trim() || null,
        source,
        subSource: subSource.trim() || null,
        campaignName: campaignName.trim() || null,
        parentSystem: parentSystem.trim() || null,
        parentAcknowledged,
        priority,
        estimatedValue: Number(estimatedValue) || 0,
        expectedCloseDate: expectedCloseDate || null,
        siteVisitRequired: es.enableSiteVisits ? siteVisitRequired : false,
        tags,
        ownerUserId: ownerId,
        ownerName,
        nextFollowUpAt: nextFollowUpAt ? new Date(nextFollowUpAt).toISOString() : null,
        nextAction: nextAction.trim() || null,
      };
      if (editing) {
        const res = await imsEnquiries.update(editing.id, payload);
        onSaved(res.enquiry, false);
      } else {
        const res = await imsEnquiries.create(payload);
        onSaved(res.enquiry, true);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save enquiry");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={editing ? `Edit Enquiry ${editing.enquiryNo}` : "New Enquiry"}
      description="Capture inbound enquiries from Website, Phone, WhatsApp, Social Media, Campaigns or Walk-ins."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={saving}>
            {saving ? "Saving…" : editing ? "Save Changes" : "Create Enquiry"}
          </Button>
        </>
      }
    >
      <div className="bos-stack" style={{ gap: 14 }}>
        {error ? <Alert tone="coral" title={error} /> : null}

        {duplicates.length > 0 ? (
          <Alert tone="amber" title={`Possible duplicate${duplicates.length === 1 ? "" : "s"} detected (${duplicates.length})`}>
            <div className="bos-stack" style={{ gap: 6, marginTop: 4 }}>
              {duplicates.map((d) => (
                <div key={d.id} className="ims-between" style={{ gap: 8, fontSize: 12.5 }}>
                  <span>
                    <strong>{d.enquiryNo}</strong> · {d.customerName} — {d.subject} <Badge tone="neutral">{d.stage}</Badge>
                  </span>
                  {onOpenExisting ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        onClose();
                        onOpenExisting(d.id);
                      }}
                    >
                      Open existing
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          </Alert>
        ) : null}

        <FormGrid>
          <Field label="Contact / Customer Name *">
            {({ id }) => <Input id={id} value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="e.g. Rajesh Kumar" />}
          </Field>
          <Field label="Company / Organization">
            {({ id }) => <Input id={id} value={customerCompany} onChange={(e) => setCustomerCompany(e.target.value)} placeholder="e.g. Apex Industries Pvt Ltd" />}
          </Field>
          <Field label="Phone / WhatsApp">
            {({ id }) => <Input id={id} value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="+91 98765 43210" />}
          </Field>
          <Field label="Email">
            {({ id }) => <Input id={id} type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder="rajesh@company.com" />}
          </Field>
        </FormGrid>

        <FormGrid>
          <Field label="Enquiry Subject / Requirement *">
            {({ id }) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. 25kW Rooftop Solar Plant + Net Metering" />}
          </Field>
          <Field label="Source Channel">
            {({ id }) => (
              <Select
                id={id}
                value={source}
                onChange={(e) => {
                  const nextSrc = e.target.value as EnquirySource;
                  setSource(nextSrc);
                  if (!editing) {
                    setParentAcknowledged((es.parentAckedSources ?? []).includes(nextSrc));
                  }
                }}
              >
                {(editing && !availableSources.includes(source) ? [source, ...availableSources] : availableSources).map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_META[s].icon} {SOURCE_META[s].label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Sub-source / Portal" hint="e.g. Contact Page, Instagram Ad, IndiaMART">
            {({ id }) => <Input id={id} value={subSource} onChange={(e) => setSubSource(e.target.value)} placeholder="e.g. Instagram Lead Form" />}
          </Field>
          <Field label="Campaign Name">
            {({ id }) => <Input id={id} value={campaignName} onChange={(e) => setCampaignName(e.target.value)} placeholder="e.g. Solar Diwali 2026" />}
          </Field>
        </FormGrid>

        {!editing ? (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid var(--bos-border, rgba(148,163,184,0.28))",
              background: "var(--bos-surface-2, rgba(148,163,184,0.06))",
              display: "grid",
              gap: 10,
            }}
          >
            <label className="ims-row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
              <Checkbox
                checked={parentAcknowledged}
                onChange={(checked) => setParentAcknowledged(checked)}
                aria-label="Already acknowledged by parent system"
              />
              <span>Already acknowledged by parent system (skip IMS acknowledgement alert)</span>
            </label>
            <FormGrid>
              <Field label="Parent System (optional)" hint="Website / WhatsApp Bot / Meta Lead Ads / IVR">
                {({ id }) => <Input id={id} value={parentSystem} onChange={(e) => setParentSystem(e.target.value)} placeholder="e.g. Company Website" />}
              </Field>
              <Field label="Assigned Owner" hint="Blank = round-robin (if enabled) or you">
                {({ id }) => (
                  <Select id={id} value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
                    <option value="">Auto-assign</option>
                    {team.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </FormGrid>
          </div>
        ) : null}

        <FormGrid>
          <Field label="Product / Category">
            {({ id }) => (
              <Select
                id={id}
                value={normalizeQuoteCategory(category)}
                onChange={(e) => {
                  const coerced = coerceQuoteType(taxonomy, e.target.value, engagement);
                  setCategory(coerced.category);
                  setEngagement(coerced.engagement);
                }}
              >
                {categoryOptions.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="For (Engagement)">
            {({ id }) => (
              <Select id={id} value={normalizeQuoteEngagement(engagement)} onChange={(e) => setEngagement(e.target.value)}>
                {engagementsForCategory(taxonomy, category).map((en) => (
                  <option key={en} value={en}>
                    {taxonomyEngMeta(taxonomy, category, en).label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Priority">
            {({ id }) => (
              <Select id={id} value={priority} onChange={(e) => setPriority(e.target.value as EnquiryPriority)}>
                {(Object.keys(PRIORITY_META) as EnquiryPriority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_META[p].label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Estimated Deal Value (₹)">
            {({ id }) => <Input id={id} type="number" min={0} value={estimatedValue} onChange={(e) => setEstimatedValue(e.target.value)} placeholder="e.g. 250000" />}
          </Field>
          <Field label="Expected Close Date">
            {({ id }) => <Input id={id} type="date" value={expectedCloseDate} onChange={(e) => setExpectedCloseDate(e.target.value)} />}
          </Field>
          <Field label="Next Follow-up Date & Time">
            {({ id }) => <Input id={id} type="datetime-local" value={nextFollowUpAt} onChange={(e) => setNextFollowUpAt(e.target.value)} />}
          </Field>
        </FormGrid>

        <FormGrid>
          <Field label="City">
            {({ id }) => <Input id={id} value={customerCity} onChange={(e) => setCustomerCity(e.target.value)} placeholder="Bengaluru" />}
          </Field>
          <Field label="State">
            {({ id }) => (
              <Select id={id} value={customerState} onChange={(e) => setCustomerState(e.target.value)}>
                <option value="">Select state…</option>
                {GST_STATES.map((s) => (
                  <option key={s.code} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="GSTIN (optional)">
            {({ id }) => <Input id={id} value={customerGstin} maxLength={15} onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())} placeholder="29ABCDE1234F1Z5" />}
          </Field>
          <Field label="Next Action">
            {({ id }) => <Input id={id} value={nextAction} onChange={(e) => setNextAction(e.target.value)} placeholder="Discovery call / site survey" />}
          </Field>
        </FormGrid>

        <Field label="Site / Customer Address">
          {({ id }) => <Input id={id} value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} placeholder="Full address for site visit & quotation" />}
        </Field>

        <Field label="Detailed Requirements / Customer Message">
          {({ id }) => (
            <Textarea
              id={id}
              rows={3}
              value={requirements}
              onChange={(e) => setRequirements(e.target.value)}
              placeholder="Paste website message, WhatsApp enquiry, call notes or technical requirements…"
            />
          )}
        </Field>

        <Field label="Tags" hint="Click quick-pick tags or press Enter to add a custom tag">
          {({ id }) => {
            const suggested = [...new Set([...(es.customTags ?? []), ...tags])];
            const toggleTag = (t: string) =>
              setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t].slice(0, 20)));
            const addTag = () => {
              const clean = tagInput.trim().slice(0, 40);
              if (!clean) return;
              if (!tags.includes(clean)) setTags((prev) => [...prev, clean].slice(0, 20));
              setTagInput("");
            };
            return (
              <div style={{ display: "grid", gap: 8 }}>
                {suggested.length ? (
                  <div className="ims-row" style={{ flexWrap: "wrap", gap: 6 }}>
                    {suggested.map((t) => {
                      const active = tags.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => toggleTag(t)}
                          style={{
                            border: `1px solid ${active ? "var(--bos-blue)" : "var(--bos-border, rgba(148,163,184,0.35))"}`,
                            background: active ? "color-mix(in srgb, var(--bos-blue) 14%, transparent)" : "transparent",
                            color: "inherit",
                            borderRadius: 999,
                            padding: "3px 10px",
                            fontSize: 12,
                            fontWeight: active ? 600 : 400,
                            cursor: "pointer",
                          }}
                        >
                          {active ? "✓ " : "+ "}
                          {t}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                <div className="ims-row" style={{ gap: 6 }}>
                  <Input
                    id={id}
                    size="sm"
                    value={tagInput}
                    placeholder="Add custom tag…"
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                  />
                  <Button size="sm" variant="secondary" onClick={addTag} disabled={!tagInput.trim()}>
                    Add
                  </Button>
                </div>
              </div>
            );
          }}
        </Field>

        {es.enableSiteVisits ? (
          <label className="ims-row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
            <Checkbox
              checked={siteVisitRequired}
              onChange={(checked) => setSiteVisitRequired(checked)}
              aria-label="Site visit required"
            />
            <span>Site visit / technical survey required before raising quotation</span>
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
