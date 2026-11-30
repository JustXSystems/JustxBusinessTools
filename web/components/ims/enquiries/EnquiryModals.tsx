"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, Dialog, Field, FormGrid, Input, Select, Textarea } from "@/components/bos";
import {
  DEFAULT_IMS_ENQUIRY_SETTINGS,
  FEASIBILITY_META,
  imsEnquiries,
  renderAckPreview,
  type AckChannel,
  type ImsEnquiry,
  type ImsEnquiryMeta,
  type ImsEnquirySiteVisit,
  type SiteVisitFeasibility,
  type SiteVisitStatus,
} from "@/lib/ims/enquiries";
import { imsQuotations, type ImsQuotation } from "@/lib/ims/quotations";
import { inr } from "@/lib/ims/format";

/* ---------- 1. Smart Acknowledgement Modal ---------- */

export function AcknowledgeModal({
  open,
  onClose,
  enquiry,
  meta,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  enquiry: ImsEnquiry;
  meta: ImsEnquiryMeta | null;
  onDone: (updated: ImsEnquiry, delivery: { via: string; delivered: boolean; whatsappUrl?: string; hint?: string }) => void;
}) {
  const eqSettings = meta?.enquirySettings ?? DEFAULT_IMS_ENQUIRY_SETTINGS;
  const businessName = meta?.businessName || "Our Business";

  const [channel, setChannel] = useState<AckChannel>(enquiry.customer.phone ? "whatsapp" : enquiry.customer.email ? "email" : "phone");
  const [toEmail, setToEmail] = useState(enquiry.customer.email);
  const [toPhone, setToPhone] = useState(enquiry.customer.phone);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const defaultCh: AckChannel = enquiry.customer.phone ? "whatsapp" : enquiry.customer.email ? "email" : "phone";
    setChannel(defaultCh);
    setToEmail(enquiry.customer.email);
    setToPhone(enquiry.customer.phone);
    setSubject(renderAckPreview(eqSettings.ackEmailSubject, enquiry, businessName));
    setMessage(
      renderAckPreview(
        defaultCh === "email" ? eqSettings.ackEmailBody : eqSettings.ackWhatsappBody,
        enquiry,
        businessName,
      ),
    );
    setNote("");
  }, [open, enquiry, eqSettings.ackEmailSubject, eqSettings.ackEmailBody, eqSettings.ackWhatsappBody, businessName]);

  const switchChannel = (ch: AckChannel) => {
    setChannel(ch);
    if (ch === "email") {
      setSubject(renderAckPreview(eqSettings.ackEmailSubject, enquiry, businessName));
      setMessage(renderAckPreview(eqSettings.ackEmailBody, enquiry, businessName));
    } else if (ch === "whatsapp" || ch === "sms") {
      setMessage(renderAckPreview(eqSettings.ackWhatsappBody, enquiry, businessName));
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await imsEnquiries.acknowledge(enquiry.id, {
        channel,
        subject: channel === "email" ? subject : undefined,
        message: channel === "email" || channel === "whatsapp" || channel === "sms" ? message : undefined,
        note: note.trim() || undefined,
        toEmail: channel === "email" ? toEmail : undefined,
        toPhone: channel === "whatsapp" || channel === "sms" ? toPhone : undefined,
      });
      if (channel === "whatsapp" && !res.delivery.delivered && res.delivery.whatsappUrl) {
        window.open(res.delivery.whatsappUrl, "_blank", "noopener");
      }
      onDone(res.enquiry, res.delivery);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Acknowledgement failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Acknowledge ${enquiry.enquiryNo}`}
      description="Send instant acknowledgement via WhatsApp / Email, confirm a phone ack, or mark as already acknowledged by the parent system."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy}>
            {busy
              ? "Processing…"
              : channel === "parent_system"
                ? "Mark Parent Acknowledged"
                : channel === "whatsapp"
                  ? "Send WhatsApp Ack"
                  : channel === "email"
                    ? "Send Email Ack"
                    : "Confirm Acknowledgement"}
          </Button>
        </>
      }
    >
      <div className="bos-stack" style={{ gap: 12 }}>
        {error ? <Alert tone="coral" title={error} /> : null}

        <div className="ims-enq-quick-actions">
          {(
            [
              ["whatsapp", "💬 WhatsApp"],
              ["email", "✉️ Email"],
              ["phone", "📞 Phone Call"],
              ["sms", "📲 SMS"],
              ["parent_system", "🔗 Parent System Already Ack'd"],
            ] as const
          ).map(([ch, label]) => (
            <Button key={ch} size="sm" variant={channel === ch ? "primary" : "secondary"} onClick={() => switchChannel(ch)}>
              {label}
            </Button>
          ))}
        </div>

        {channel === "whatsapp" ? (
          <>
            <Field
              label="Customer WhatsApp Number"
              hint={
                meta?.channels.whatsappCloudConfigured
                  ? "WhatsApp Cloud API is active — message will send automatically."
                  : "Will record acknowledgement and open WhatsApp with your pre-filled message."
              }
            >
              {({ id }) => <Input id={id} value={toPhone} onChange={(e) => setToPhone(e.target.value)} placeholder="+91 98765 43210" />}
            </Field>
            <Field label="WhatsApp Message">
              {({ id }) => <Textarea id={id} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />}
            </Field>
          </>
        ) : null}

        {channel === "email" ? (
          <>
            <Field
              label="Customer Email"
              hint={
                meta?.channels.emailWebhookConfigured
                  ? "Email webhook is configured — delivers immediately and logs to Outbox."
                  : "Will queue in Email Outbox and mark enquiry acknowledged."
              }
            >
              {({ id }) => <Input id={id} type="email" value={toEmail} onChange={(e) => setToEmail(e.target.value)} />}
            </Field>
            <Field label="Subject">
              {({ id }) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}
            </Field>
            <Field label="Message Body">
              {({ id }) => <Textarea id={id} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />}
            </Field>
          </>
        ) : null}

        {channel === "phone" || channel === "sms" ? (
          <Field label="Confirmation Notes">
            {({ id }) => (
              <Textarea
                id={id}
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Spoke with customer, confirmed enquiry receipt and promised callback tomorrow."
              />
            )}
          </Field>
        ) : null}

        {channel === "parent_system" ? (
          <Alert tone="blue" title="Parent System Acknowledgement">
            Use this when the website form, WhatsApp bot, or ad platform already sent an auto-reply to the customer. IMS will stop SLA escalation without sending a duplicate message.
          </Alert>
        ) : null}
      </div>
    </Dialog>
  );
}

/* ---------- 2. Site Visit Schedule / Record Modal ---------- */

export function SiteVisitModal({
  open,
  onClose,
  enquiry,
  visit,
  team,
  defaultSyncToFieldTrack = true,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  enquiry: ImsEnquiry;
  visit?: ImsEnquirySiteVisit | null;
  team: { userId: number; name: string; role: string }[];
  defaultSyncToFieldTrack?: boolean;
  onSaved: (enquiry: ImsEnquiry, visit: ImsEnquirySiteVisit) => void;
}) {
  const [status, setStatus] = useState<SiteVisitStatus>("scheduled");
  const [scheduledAt, setScheduledAt] = useState("");
  const [visitedAt, setVisitedAt] = useState("");
  const [assignedUserId, setAssignedUserId] = useState("");
  const [siteAddress, setSiteAddress] = useState("");
  const [city, setCity] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [lat, setLat] = useState<string>("");
  const [lng, setLng] = useState<string>("");
  const [feasibility, setFeasibility] = useState<SiteVisitFeasibility>("pending");
  const [findings, setFindings] = useState("");
  const [recommendedScope, setRecommendedScope] = useState("");
  const [photoNote, setPhotoNote] = useState("");
  const [measurements, setMeasurements] = useState<Array<{ label: string; value: string }>>([]);
  const [syncToFieldTrack, setSyncToFieldTrack] = useState(true);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (visit) {
      setStatus(visit.status === "scheduled" ? "completed" : visit.status);
      setScheduledAt(visit.scheduledAt ? visit.scheduledAt.slice(0, 16) : "");
      setVisitedAt(visit.visitedAt ? visit.visitedAt.slice(0, 16) : new Date().toISOString().slice(0, 16));
      setAssignedUserId(visit.assignedUserId ? String(visit.assignedUserId) : "");
      setSiteAddress(visit.siteAddress || enquiry.customer.address);
      setCity(visit.city || enquiry.customer.city);
      setContactPerson(visit.contactPerson || enquiry.customer.name);
      setContactPhone(visit.contactPhone || enquiry.customer.phone);
      setLat(visit.lat != null ? String(visit.lat) : "");
      setLng(visit.lng != null ? String(visit.lng) : "");
      setFeasibility(visit.feasibility === "pending" ? "feasible" : visit.feasibility);
      setFindings(visit.findings);
      setRecommendedScope(visit.recommendedScope);
      setPhotoNote(visit.photoNote);
      setMeasurements(visit.measurements.length ? visit.measurements : [{ label: "Site Area / Capacity", value: "" }]);
      setSyncToFieldTrack(false);
    } else {
      setStatus("scheduled");
      const tomorrow = new Date(Date.now() + 86_400_000);
      tomorrow.setHours(11, 0, 0, 0);
      setScheduledAt(tomorrow.toISOString().slice(0, 16));
      setVisitedAt("");
      setAssignedUserId(enquiry.ownerUserId ? String(enquiry.ownerUserId) : "");
      setSiteAddress(enquiry.customer.address);
      setCity(enquiry.customer.city);
      setContactPerson(enquiry.customer.name);
      setContactPhone(enquiry.customer.phone);
      setLat("");
      setLng("");
      setFeasibility("pending");
      setFindings("");
      setRecommendedScope("");
      setPhotoNote("");
      setMeasurements([{ label: "Roof / Floor Area", value: "" }, { label: "Sanctioned Load / Capacity", value: "" }]);
      setSyncToFieldTrack(defaultSyncToFieldTrack);
    }
  }, [open, visit, enquiry, defaultSyncToFieldTrack]);

  const captureGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Geolocation is not supported in this browser");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      (err) => {
        setError(`Could not capture GPS: ${err.message}`);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const uid = assignedUserId ? Number(assignedUserId) : null;
      const uName = uid ? team.find((m) => m.userId === uid)?.name ?? null : null;
      const cleanMeasures = measurements.filter((m) => m.label.trim() && m.value.trim());
      const payload: Record<string, unknown> = {
        status,
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        visitedAt: status === "completed" ? (visitedAt ? new Date(visitedAt).toISOString() : new Date().toISOString()) : null,
        assignedUserId: uid,
        assignedUserName: uName,
        siteAddress: siteAddress.trim() || null,
        city: city.trim() || null,
        lat: lat.trim() ? Number(lat) : null,
        lng: lng.trim() ? Number(lng) : null,
        contactPerson: contactPerson.trim() || null,
        contactPhone: contactPhone.trim() || null,
        feasibility: status === "completed" ? feasibility : "pending",
        findings: findings.trim() || null,
        measurements: cleanMeasures,
        recommendedScope: recommendedScope.trim() || null,
        photoNote: photoNote.trim() || null,
        syncToFieldTrack: !visit && syncToFieldTrack,
      };
      const res = visit
        ? await imsEnquiries.updateSiteVisit(enquiry.id, visit.id, payload)
        : await imsEnquiries.addSiteVisit(enquiry.id, payload);
      onSaved(res.enquiry, res.siteVisit);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save site visit");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={visit ? "Update / Complete Site Visit" : "Schedule or Record Site Visit"}
      description="Plan an onsite survey (with optional IMS Onsite Track task) or record completed technical visit findings."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy}>
            {busy ? "Saving…" : status === "completed" ? "Save Completed Visit" : "Save Site Visit"}
          </Button>
        </>
      }
    >
      <div className="bos-stack" style={{ gap: 12 }}>
        {error ? <Alert tone="coral" title={error} /> : null}

        <FormGrid>
          <Field label="Visit Status">
            {({ id }) => (
              <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as SiteVisitStatus)}>
                <option value="scheduled">Scheduled</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="rescheduled">Rescheduled</option>
                <option value="cancelled">Cancelled</option>
              </Select>
            )}
          </Field>
          <Field label="Assigned Engineer / Executive">
            {({ id }) => (
              <Select id={id} value={assignedUserId} onChange={(e) => setAssignedUserId(e.target.value)}>
                <option value="">Select team member…</option>
                {team.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name} ({m.role})
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Scheduled Date & Time">
            {({ id }) => <Input id={id} type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />}
          </Field>
          {status === "completed" ? (
            <Field label="Visited Date & Time">
              {({ id }) => <Input id={id} type="datetime-local" value={visitedAt} onChange={(e) => setVisitedAt(e.target.value)} />}
            </Field>
          ) : (
            <Field label="Site City">
              {({ id }) => <Input id={id} value={city} onChange={(e) => setCity(e.target.value)} />}
            </Field>
          )}
        </FormGrid>

        <FormGrid>
          <Field label="Site Contact Person">
            {({ id }) => <Input id={id} value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} />}
          </Field>
          <Field label="Site Contact Phone">
            {({ id }) => <Input id={id} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />}
          </Field>
        </FormGrid>

        <Field label="Site Address">
          {({ id }) => <Input id={id} value={siteAddress} onChange={(e) => setSiteAddress(e.target.value)} placeholder="Complete installation / inspection address" />}
        </Field>

        <div className="ims-row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <Field label="GPS Latitude">
            {({ id }) => <Input id={id} value={lat} onChange={(e) => setLat(e.target.value)} placeholder="12.971599" style={{ width: 140 }} />}
          </Field>
          <Field label="GPS Longitude">
            {({ id }) => <Input id={id} value={lng} onChange={(e) => setLng(e.target.value)} placeholder="77.594563" style={{ width: 140 }} />}
          </Field>
          <Button size="sm" variant="secondary" onClick={captureGps} disabled={locating}>
            {locating ? "Capturing GPS…" : "📍 Capture Current GPS"}
          </Button>
        </div>

        {status === "completed" ? (
          <>
            <Field label="Technical Feasibility">
              {({ id }) => (
                <Select id={id} value={feasibility} onChange={(e) => setFeasibility(e.target.value as SiteVisitFeasibility)}>
                  {(Object.keys(FEASIBILITY_META) as SiteVisitFeasibility[]).map((f) => (
                    <option key={f} value={f}>
                      {FEASIBILITY_META[f].label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Site Observations & Technical Findings">
              {({ id }) => (
                <Textarea
                  id={id}
                  rows={3}
                  value={findings}
                  onChange={(e) => setFindings(e.target.value)}
                  placeholder="Shade analysis, earthing availability, inverter room space, cable routing, structural condition…"
                />
              )}
            </Field>
            <Field label="Recommended Scope for Quotation">
              {({ id }) => (
                <Textarea
                  id={id}
                  rows={2}
                  value={recommendedScope}
                  onChange={(e) => setRecommendedScope(e.target.value)}
                  placeholder="Auto-carried into quotation notes when you raise a quotation from this enquiry."
                />
              )}
            </Field>
            <div className="bos-stack" style={{ gap: 6 }}>
              <div className="ims-between">
                <strong style={{ fontSize: 12.5 }}>Technical Measurements & Specs</strong>
                <Button size="sm" variant="ghost" onClick={() => setMeasurements((m) => [...m, { label: "", value: "" }])}>
                  + Add spec
                </Button>
              </div>
              {measurements.map((m, idx) => (
                <div key={idx} className="ims-enq-measure-row">
                  <Input
                    value={m.label}
                    placeholder="Metric (e.g. Cable Run)"
                    onChange={(e) => setMeasurements((prev) => prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
                  />
                  <Input
                    value={m.value}
                    placeholder="Value (e.g. 45 mtrs)"
                    onChange={(e) => setMeasurements((prev) => prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)))}
                  />
                  <Button size="sm" variant="ghost" onClick={() => setMeasurements((prev) => prev.filter((_, i) => i !== idx))}>
                    ✕
                  </Button>
                </div>
              ))}
            </div>
            <Field label="Photo / Media Reference Note">
              {({ id }) => <Input id={id} value={photoNote} onChange={(e) => setPhotoNote(e.target.value)} placeholder="Upload actual photos in the Attachments tab" />}
            </Field>
          </>
        ) : null}

        {!visit ? (
          <label className="ims-row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
            <Checkbox
              checked={syncToFieldTrack}
              onChange={(checked) => setSyncToFieldTrack(checked)}
              aria-label="Create field task in IMS Onsite Track"
            />
            <span>Also create a Field Visit task in IMS Onsite Track so the technician sees it on mobile</span>
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}

/* ---------- 3. Close by Raising or Linking a Quotation Modal ---------- */

export function LinkQuotationModal({
  open,
  onClose,
  enquiry,
  defaultCloseEnquiry = true,
  onCreated,
  onLinked,
}: {
  open: boolean;
  onClose: () => void;
  enquiry: ImsEnquiry;
  defaultCloseEnquiry?: boolean;
  onCreated: (res: { quotationId: string; quoteNo: string; enquiry: ImsEnquiry }) => void;
  onLinked: (res: { quotationId: string; quoteNo: string; enquiry: ImsEnquiry }) => void;
}) {
  const [mode, setMode] = useState<"create" | "link">("create");
  const [quotes, setQuotes] = useState<ImsQuotation[]>([]);
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [closeEnquiry, setCloseEnquiry] = useState(defaultCloseEnquiry);
  const [includeSiteFindings, setIncludeSiteFindings] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setMode("create");
    setCloseEnquiry(defaultCloseEnquiry);
    setSelectedId("");
    setSearch("");
    setLoadingQuotes(true);
    imsQuotations
      .list()
      .then((r) => setQuotes(r.quotations))
      .catch(() => setQuotes([]))
      .finally(() => setLoadingQuotes(false));
  }, [open, defaultCloseEnquiry]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return quotes.slice(0, 30);
    return quotes
      .filter((x) =>
        [x.quoteNo, x.customer?.name, x.customer?.company, x.customer?.phone, x.status]
          .filter(Boolean)
          .some((s) => String(s).toLowerCase().includes(q)),
      )
      .slice(0, 30);
  }, [quotes, search]);

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await imsEnquiries.createQuotation(enquiry.id, {
        category: enquiry.category,
        engagement: enquiry.engagement,
        closeEnquiry,
        includeSiteFindingsInNotes: includeSiteFindings,
      });
      onCreated(res);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create quotation");
    } finally {
      setBusy(false);
    }
  };

  const handleLink = async () => {
    if (!selectedId) {
      setError("Select an existing quotation to refer");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await imsEnquiries.linkQuotation(enquiry.id, {
        quotationId: selectedId,
        closeEnquiry,
        setPrimary: true,
      });
      onLinked(res);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to link quotation");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={`Close ${enquiry.enquiryNo} with Quotation`}
      description="Create a brand-new pre-filled IMS Quotation or refer an existing quotation to close this enquiry."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {mode === "create" ? (
            <Button variant="primary" onClick={() => void handleCreate()} disabled={busy}>
              {busy ? "Creating Quotation…" : closeEnquiry ? "Raise Quotation & Close Enquiry" : "Raise Draft Quotation"}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void handleLink()} disabled={busy || !selectedId}>
              {busy ? "Linking…" : closeEnquiry ? "Link Quotation & Close Enquiry" : "Link Quotation"}
            </Button>
          )}
        </>
      }
    >
      <div className="bos-stack" style={{ gap: 12 }}>
        {error ? <Alert tone="coral" title={error} /> : null}

        <div className="ims-row" style={{ gap: 8 }}>
          <Button size="sm" variant={mode === "create" ? "primary" : "secondary"} onClick={() => setMode("create")}>
            ✨ Create New Quotation (Pre-filled)
          </Button>
          <Button size="sm" variant={mode === "link" ? "primary" : "secondary"} onClick={() => setMode("link")}>
            🔗 Link / Refer Existing Quotation ({quotes.length})
          </Button>
        </div>

        {mode === "create" ? (
          <div className="bos-stack" style={{ gap: 10 }}>
            <Alert tone="blue" title="Instant Quotation Handoff">
              Creates a native IMS Quotation pre-filled with <strong>{enquiry.customer.company || enquiry.customer.name}</strong>, category <strong>{enquiry.category.toUpperCase()}</strong>, engagement <strong>{enquiry.engagement.toUpperCase()}</strong>, estimated value ({inr(enquiry.estimatedValue)}), and bidirectional enquiry reference <strong>{enquiry.enquiryNo}</strong>. Opens directly in the Quotation Composer so you can fine-tune items and send!
            </Alert>
            <label className="ims-row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
              <Checkbox
                checked={includeSiteFindings}
                onChange={(checked) => setIncludeSiteFindings(checked)}
                aria-label="Carry site visit findings into quotation notes"
              />
              <span>Carry site visit findings &amp; recommended scope into quotation notes</span>
            </label>
          </div>
        ) : (
          <div className="bos-stack" style={{ gap: 8 }}>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by quote number, customer name, company or phone…" />
            <div style={{ maxHeight: 280, overflowY: "auto", display: "grid", gap: 6 }}>
              {loadingQuotes ? (
                <p className="ims-faint">Loading saved quotations…</p>
              ) : filtered.length ? (
                filtered.map((q) => {
                  const picked = selectedId === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      className="ims-pick-row"
                      style={{
                        borderColor: picked ? "var(--bos-blue)" : undefined,
                        background: picked ? "color-mix(in srgb, var(--bos-blue) 10%, transparent)" : undefined,
                      }}
                      onClick={() => setSelectedId(q.id)}
                    >
                      <span className="ims-cell-stack" style={{ textAlign: "left" }}>
                        <span className="ims-strong">
                          {q.quoteNo || "Draft"} · {q.customer?.company || q.customer?.name}
                        </span>
                        <small>
                          {q.date} · <Badge tone="neutral">{q.status}</Badge>
                          {q.enquiryNo ? ` · Already linked to ${q.enquiryNo}` : ""}
                        </small>
                      </span>
                      <span className="ims-strong">{inr(q._grandTotal ?? 0)}</span>
                    </button>
                  );
                })
              ) : (
                <p className="ims-faint">No matching quotations found. Switch to “Create New Quotation” above.</p>
              )}
            </div>
          </div>
        )}

        <label className="ims-row" style={{ gap: 8, cursor: "pointer", fontSize: 13 }}>
          <Checkbox
            checked={closeEnquiry}
            onChange={(checked) => setCloseEnquiry(checked)}
            aria-label="Close enquiry as Quoted"
          />
          <span>Close enquiry as Quoted upon completion (recommended)</span>
        </label>
      </div>
    </Dialog>
  );
}

/* ---------- 4. Close as Lost / Disqualified Modal ---------- */

export function CloseLostModal({
  open,
  onClose,
  enquiry,
  lostReasons,
  onClosed,
}: {
  open: boolean;
  onClose: () => void;
  enquiry: ImsEnquiry;
  lostReasons: string[];
  onClosed: (updated: ImsEnquiry) => void;
}) {
  const [stage, setStage] = useState<"lost" | "disqualified">("lost");
  const [reason, setReason] = useState(lostReasons[0] || "Price / budget mismatch");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStage("lost");
    setReason(lostReasons[0] || "Price / budget mismatch");
    setNotes("");
  }, [open, lostReasons]);

  const submit = async () => {
    if (!reason.trim()) {
      setError("Please select a reason");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await imsEnquiries.closeLost(enquiry.id, { stage, lostReason: reason, lostNotes: notes.trim() || undefined });
      onClosed(res.enquiry);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close enquiry");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Close ${enquiry.enquiryNo} as Lost / Disqualified`}
      description="Capture structured win/loss intelligence to improve source ROI and sales conversion."
      actions={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void submit()} disabled={busy}>
            {busy ? "Closing…" : stage === "lost" ? "Mark as Lost" : "Mark as Disqualified"}
          </Button>
        </>
      }
    >
      <div className="bos-stack" style={{ gap: 12 }}>
        {error ? <Alert tone="coral" title={error} /> : null}
        <div className="ims-row" style={{ gap: 8 }}>
          <Button size="sm" variant={stage === "lost" ? "primary" : "secondary"} onClick={() => setStage("lost")}>
            Closed — Lost
          </Button>
          <Button size="sm" variant={stage === "disqualified" ? "primary" : "secondary"} onClick={() => setStage("disqualified")}>
            Disqualified / Spam
          </Button>
        </div>
        <Field label="Primary Reason *">
          {({ id }) => (
            <Select id={id} value={reason} onChange={(e) => setReason(e.target.value)}>
              {lostReasons.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Competitor / Additional Notes">
          {({ id }) => <Textarea id={id} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional details for win/loss review…" />}
        </Field>
      </div>
    </Dialog>
  );
}
