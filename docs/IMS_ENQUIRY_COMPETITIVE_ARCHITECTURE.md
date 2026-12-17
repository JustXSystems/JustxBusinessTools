# IMS Enquiry Management — Competitive Study & System Architecture

## 1. Executive Summary

Inventory Management System now includes a full-lifecycle **Enquiry Management Module** designed to capture omnichannel leads (Website, Phone, WhatsApp, Social Media, Campaigns, Email, Walk-in, Referral, Partner, Other), guarantee **zero missed acknowledgements and zero double acknowledgements**, drive structured requirement analysis, follow-up discussions, and GPS-backed site visits, and enforce clean closure by **raising or linking an IMS Quotation** (or recording a structured Loss/Disqualification reason).

Before designing the module, we conducted a competitive feature study across six leading CRM and lead-management platforms and distilled the highest-leverage capabilities into IMS's native architecture.

---

## 2. Competitive Feature Study (6 Platforms Benchmarked)

| Competitor | Signature Strengths Studied | How Adopted & Elevated in IMS Enquiries |
|---|---|---|
| **SAP Sales Cloud (C4C)** | End-to-end **Document Flow** traceability (`Lead → Opportunity → Quote → Sales Order → Invoice`), BANT qualification, formal stage transition guardrails, ERP-native Party/Customer master linkage. | **Visual Document Flow chain** inside Enquiry 360 (`Enquiry → Site Visits → Quotation → SO / Invoice / BOM`) plus clickable bidirectional links from Quotations back to the originating Enquiry. Stage transition rules block closing as `Quoted` without a linked Quotation, and block `Lost`/`Disqualified` without a reason. |
| **Zoho CRM** | Omnichannel Web-to-Lead & campaign UTM attribution, configurable **Blueprint** lifecycle stages, transparent scoring rules, email/WhatsApp templates with merge fields, and quick-create duplicate detection. | **Omnichannel Capture Hub** with per-tenant rate-limited public webhook (`/api/public/ims-enquiry/:token`), flexible JSON field aliasing, UTM/campaign tracking, real-time phone/email duplicate detection, and customizable `{{placeholder}}` acknowledgement templates in IMS Settings. |
| **LeadSquared** | **Lead Capture Velocity**, automated **Round-Robin** distribution, SLA timers & breach alerts, **Lead Temperature (`Hot/Warm/Cold`)** with transparent scorecards, and field-force check-in / site-visit tracking. | **Explainable 0–100 AI Lead Score** across 6 weighted factors (Contact Completeness, Deal Size, Urgency, Budget/Authority BANT, Engagement Velocity, Site Visit Feasibility), **Ack SLA countdown & breach notifications**, automatic **Round-Robin** owner routing, and **GPS Site Visit logging** with optional 1-click sync to **IMS Onsite Track (`ims_field_tasks`)**. |
| **TeleCRM & Xale CRM** | WhatsApp-first & phone-first India SMB calling workflow: **1-click Call & WhatsApp**, structured call outcome dispositions, fast daily **Follow-up / Action Desk** buckets (Overdue, Today, Pending Ack), zero-friction activity logging. | **Daily Action Desk** tab partitioning work into *Ack SLA Breached*, *Pending Acknowledgement*, *Overdue Follow-ups*, *Today's Follow-ups*, and *Scheduled Site Visits*; **1-click `tel:` & pre-filled `wa.me` links**; structured discussion outcomes (`Interested`, `Site Visit Requested`, `Quote Requested`, `Callback Requested`, `No Answer`, etc.). |
| **Meritto (formerly NoPaperForms)** | Multi-source campaign intake with **source de-duplication & idempotency (`externalRefId`)**, **Parent-System Acknowledgement awareness** (avoiding duplicate auto-replies when an upstream form/portal already sent one), funnel conversion analytics, and counselor/owner accountability matrix. | **Smart Acknowledgement Engine** (`parentAcknowledged` flag → automatically sets `ack_status = 'parent_acknowledged'` and skips IMS auto-ack, while unacknowledged enquiries enter the Ack SLA queue or trigger IMS auto-ack via Email / WhatsApp Cloud). Built-in **Source ROI & Owner Accountability Analytics** dashboard. |
| **Salesforce Sales Cloud** | **Sales Path** chevron bar across the top of the record, **Einstein Next Best Action** contextual guidance banner, **360° Activity Timeline**, multi-quote association with a **Primary Quote** designation, and global Command/AI integration. | **Interactive Lifecycle Path** chevron bar, deterministic **Next-Best-Action** coach card (contextual CTA for Ack, Follow-up, Site Visit, or Raise Quote), unified **360° Timeline**, multi-quotation link table (`ims_enquiry_quotations` with `is_primary`), Global IMS Search (`Ctrl+K`), and **IMS Ask AI** integration. |

---

## 3. Enquiry Lifecycle & State Machine

```text
[Omnichannel Capture: Website / Phone / WhatsApp / Social / Campaign / Webhook]
         │
         ├── parentAcknowledged = true ──► [acknowledged] (ack_status = parent_acknowledged, no double ack)
         │
         └── parentAcknowledged = false ─► [new] (ack_status = pending, ack_sla_due_at timer armed)
                                               │  (Auto-ack if enabled OR manual 1-click Ack via Email/WA/Phone)
                                               ▼
                                         [acknowledged]
                                               │
                                               ▼
                                          [analyzing] ◄──► [followup] (Structured calls, WA, emails, BANT)
                                               │
                                               ▼ (Optional when site survey needed)
                                    [site_visit_scheduled] ──► [site_visit_done] (GPS, measurements, feasibility)
                                               │
                     ┌─────────────────────────┴──────────────────────────┐
                     ▼                                                    ▼
              [quoted] (CLOSED)                                [lost / disqualified] (CLOSED)
         Requires >= 1 linked IMS Quotation                     Requires structured lostReason
         (1-click Raise New OR Link Existing)                   (Can be Reopened anytime)
```

---

## 4. Architecture & Data Model

### Database Schema (`mysql/migrations/068_ims_enquiries.sql`)
- **`ims_enquiries`**: Core tenant-scoped enquiry record with sequential numbering (`ENQ/26-27/0001`), omnichannel source & UTM metadata, `parent_system` + `external_ref_id` (unique per tenant for webhook idempotency), smart acknowledgement state (`parent_acknowledged`, `ack_status`, `ack_channel`, `ack_at`, `ack_sla_due_at`), normalized phone (`customer_phone_norm`) for fast deduplication, BANT qualification, AI `lead_score` + `temperature`, ownership, follow-up schedule, and closure links (`primary_quotation_id`, `primary_quote_no`, `lost_reason`).
- **`ims_enquiry_activities`**: Full chronological audit & communication log (acknowledgements, calls, WhatsApp, emails, meetings, requirement analysis, site visits, quote links, stage changes).
- **`ims_enquiry_site_visits`**: Scheduled and completed technical site visits with GPS coordinates, feasibility rating (`feasible` / `conditional` / `not_feasible`), structured key-value measurements (`measurements_json`), recommended scope, and optional `field_task_id` link into `ims_field_tasks`.
- **`ims_enquiry_quotations`**: Many-to-many junction table linking enquiries to one or more IMS Quotations (including quotation revisions) with an `is_primary` marker.
- **`ims_quotations` alterations**: Added `enquiry_id` and `enquiry_no` for O(1) reverse lookup and bidirectional navigation.
- **`ims_settings` alteration**: Added `enquiry_settings_json` for per-tenant prefix, Ack SLA minutes, Follow-up SLA hours, Auto-Ack toggle & channel, Round-Robin toggle & team list, webhook `captureToken`, and customizable Email/WhatsApp templates.

### Backend Architecture (`server/src/ims/`)
- **`enquiry-logic.ts`**: Zero-I/O pure business logic (source normalization, phone normalization, lead scoring engine, SLA calculator, Next-Best-Action engine, template renderer, round-robin selector, stage transition validator). Fully unit-tested in `enquiry-logic.test.ts`.
- **`enquiries.ts`**: Authenticated Express router (`/api/ims/enquiries/*`) handling CRUD, duplicate check, analytics, smart acknowledgement dispatch (reusing IMS SMTP Email Outbox and Meta WhatsApp Cloud API), activity logging, site visits (+ optional `ims_field_tasks` creation), 1-click pre-filled Quotation creation, linking existing Quotations, close-lost, and reopen.
- **`routes/public-ims-enquiry.ts`**: Public rate-limited webhook (`/api/public/ims-enquiry/:token`) with flexible field aliases, `externalRefId` idempotency, automatic `parentAcknowledged` respect, optional auto-ack, round-robin owner assignment, and live IMS workspace notifications.
- **Cross-module integrations**:
  - `workspace.ts`: Pending-ack SLA & overdue follow-up alerts in notification bell + Global Search (`ims_enquiries`).
  - `quotations.ts`: Exposes `enquiryId`/`enquiryNo` and preserves linkage automatically when revising a quotation.
  - `audit.ts`: Enables `<EntityAttachments entityType="enquiry" />` for photos, site drawings, and customer files.
  - `assistant.ts`: Adds `"enquiries"` page context & deterministic Ask AI answers.

### Frontend Architecture (`web/components/ims/enquiries/`)
- **`EnquiriesModule.tsx`**: Lazy-loaded shell with KPI ribbon, search & multi-filter bar, and 5 operational views:
  1. **Enquiries Table** (with inline Quick Ack, Score badges, SLA indicators, and Linked Quote chips)
  2. **Pipeline Kanban** (visual drag-free stage board across all lifecycle stages)
  3. **Action Desk** (TeleCRM-style daily priority queue: Ack Breached, Needs Ack, Overdue Follow-ups, Today's Follow-ups, Scheduled Site Visits)
  4. **Analytics** (Conversion Funnel, Stage Donut, Source ROI & Conversion Table, Owner Accountability Table, Loss Reason Intelligence)
  5. **Omnichannel Capture Hub** (Copyable webhook URL, token rotation, JSON schema, cURL snippet, and **Live Test Enquiry Simulator** with `parentAcknowledged` toggle)
- **`EnquiryDetailWorkspace.tsx`**: 360° Record View with Interactive Lifecycle Path, Next-Best-Action banner, SAP Document Flow bar, Discussion Timeline & Quick Composer, Site Visits tab, BANT Analysis editor, Linked Quotations tab, Attachments, AI Lead Score Breakdown, Ack SLA Card, 1-Click Call/WhatsApp/Email, and Source Attribution.
- **`EnquiryFormDialog.tsx` & `EnquiryModals.tsx`**: Live-deduplicating create/edit form + Smart Acknowledge, Site Visit (with browser GPS capture + Onsite Track sync), Raise/Link Quotation, and Close-Lost modals.
- **`EnquirySettingsCard.tsx`**: Admin configuration inside IMS Settings → Documents & Numbering.

---

## 5. Public Omnichannel Webhook Specification

**Endpoint**: `POST /api/public/ims-enquiry/:captureToken`

```json
{
  "source": "website",
  "subSource": "Contact Us Form",
  "parentSystem": "Company Website",
  "externalRefId": "WEB-2026-10492",
  "parentAcknowledged": false,
  "customerName": "Aarav Sharma",
  "company": "GreenSpark Homes",
  "phone": "+91 9876543210",
  "email": "aarav@greenspark.in",
  "city": "Bengaluru",
  "subject": "10kW Rooftop Solar EPC Requirement",
  "description": "Looking for turnkey installation and site inspection this week.",
  "estimatedValue": 650000,
  "campaignName": "Solar Q3 Search",
  "utmSource": "google",
  "utmMedium": "cpc",
  "utmCampaign": "rooftop_2026"
}
```

- Set `"parentAcknowledged": true` when the upstream website/chatbot/form already sent an automated thank-you message — IMS immediately marks the enquiry as `acknowledged` (`ack_status = "parent_acknowledged"`) and suppresses duplicate acknowledgements.
- Set `"parentAcknowledged": false` (or omit) — IMS arms the Acknowledgement SLA timer and, if Auto-Ack is enabled in Settings, automatically dispatches the configured Email and/or WhatsApp Cloud acknowledgement.
- Re-sending the same `externalRefId` returns `{ duplicate: true, enquiry }` idempotently without creating duplicate records.
