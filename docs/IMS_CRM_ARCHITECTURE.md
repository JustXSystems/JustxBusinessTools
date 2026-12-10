# IMS CRM — Product Architecture & Implementation Blueprint

**Status:** Shipped (W0–W13) · Competitive wave W14–W18 in progress (#262) · CRM Settings (#260/#261)  
**Product stance:** CRM-enabled Dealer ERP — **not** a Salesforce clone; built to beat SF/HubSpot/Zoho/SAP on WhatsApp + ERP cash/stock for India dealers.  
**Differentiators:** WhatsApp-first Action Desk · GPS field · ERP document flow (Enquiry → Quote → BOM/SO → Invoice → Stock/AR) · Explainable Deal Intelligence · Revenue Command Center · Cadences · AMC/installed-base · India dealer language.

---

## 1. Verdict & positioning

| Claim | Guidance |
|---|---|
| IMS is a CRM application | **No** — IMS remains Dealer ERP. |
| IMS has a CRM suite | **Yes** — left-nav **CRM** group with Accounts, Contacts, Enquiries, Opportunities, Quotations, Customer 360, Service, Automation, Action Desk. |
| Market wedge | Convert leads to cash inside the same system that owns stock, GST and collections. |

---

## 2. Information architecture (CRM group)

```
CRM
├── Action Desk          Daily WhatsApp/call/SLA/collections queue (enquiries + opps + service + field + AR)
├── Accounts             Customer companies (CRM lens over jbt_parties)
├── Contacts             Buying-committee people linked to Accounts
├── Enquiries            Omnichannel leads (existing, deepened → Won Deal)
├── Opportunities        Commercial deals (from enquiry or direct)
├── Quotations           Proposals (moved under CRM; still convert to SO/Invoice/BOM)
├── Customer 360         Unified party workspace (quote/BOM/DC/SO/invoice/AR/field/tickets)
├── Service              Customer tickets with SLA (evolved from helpdesk + party link)
└── Automation           Rules: assign, remind, WhatsApp, stage moves, SLA breach

Sales & Finance (post-win cash)
├── Sales Orders · Invoices · AR · AP · Ledger · Closing

Operations
├── BOM · BOM DC — stock path deep-linked from CRM Document Flow & Customer 360
└── Onsite Track (field) — deep-linked from CRM Action Desk & Customer 360
```

Purchasing **Suppliers & Customers** stays the operational party book for suppliers + customers. CRM **Accounts** is the customer-focused relationship surface on the same registry.

---

## 3. Domain model

### 3.1 Accounts
- Backed by `jbt_parties` where `kind IN ('customer','both')`.
- CRM enrichment on party / side table: `industry`, `website`, `account_tier` (A/B/C), `parent_party_id` (hierarchy), `lifecycle_stage` (prospect / active / at_risk / churned).
- Owner = existing `account_manager_*`.

### 3.2 Contacts
- New `ims_crm_contacts`: name, phone, email, role/title, is_primary, decision_role (champion / economic / technical / user), party_id, WhatsApp prefer flag.
- Dedup on normalized phone/email per tenant.

### 3.3 Enquiries → Won Deal (deepened)
- Existing enquiry lifecycle kept.
- New closed stage: **`won`** (in addition to `quoted` / `lost` / `disqualified`).
- `quoted` = commercial proposal out; **`won`** = customer committed (linked Opportunity and/or SO/Invoice).
- Actions: **Mark Won** → ensure party + create/link Opportunity + optional create SO intent.

### 3.4 Opportunities
- New `ims_crm_opportunities`: opp_no, name, party_id, primary_contact_id, enquiry_id, stage, amount, probability, expected_close, owner, lost_reason, won_at.
- Stages (dealer-native, not SF jargon): `qualify` → `propose` → `negotiate` → `verbal_commit` → `won` / `lost`.
- Links: quotations, sales orders, invoices (junction or FK columns).
- Quote → BOM lightly advances early stages (`qualify`→`propose`, `propose`→`negotiate`) and logs an activity.
- Deal workspace: next action + follow-up date + log call/note; **primary contact** picker + WA; **Link quotation** picker; **Mark Won → optional draft SO** (parity with Enquiry).

### 3.5 Customer 360
- Workspace keyed by `party_id`.
- Panels: Profile · Contacts · Open Enquiries · Opportunities · Quotations · BOMs · BOM DCs · Sales Orders · Invoices · AR aging/**promises (WA collect)** · Field visits/tasks · Service tickets · Timeline · Document Flow strip.
- Primary entry: Accounts row / **PartySelect** / global search / deep link `?m=customer360&open=<partyId>`.

### 3.6 Service
- Extend `ims_tickets` with: `party_id`, `contact_id`, `channel` (whatsapp/phone/email/portal/walk_in), `sla_due_at`, `ticket_kind` (`internal` \| `customer`), **`engagement`** (For).
- Customer tickets use the same **Category + For (Engagement)** taxonomy as Quotations / Enquiries (`solar|ups|battery|inverter|other` × `amc|srv|pm|…`), managed in **Business Profile** and **IMS Settings → Quotations** (shared `quote_taxonomy`).
- CRM **Service** module lists customer tickets; System Help Desk keeps internal/FAQ categories.

### 3.7 Automation
- `ims_crm_automation_rules`: name, trigger, conditions_json, actions_json, active, priority.
- Triggers: enquiry.created, ack.sla_breach, followup.overdue, opportunity.stage_changed, service.sla_breach, invoice.overdue (light).
- Actions: assign_owner (round-robin), set_stage, notify_inapp, send_whatsapp_template, send_email_template, create_task / field_task, create_service_ticket.
- `ims_crm_automation_runs` audit log.
- Deterministic, explainable rules — not a black-box AI workflow.
- Runtime: `assign_owner` (explicit / round-robin pool), `set_stage`, `create_service_ticket`, `create_field_task` (when party known); `invoice.overdue` seed + run-now sweep; **`notify_inapp` → host inbox** with CRM deep links.
- Account lifecycle: Customer 360 lightly sets **`at_risk`** when AR overdue ≥ 30 days (never overrides `churned`; clears to `active` when overdue clears).

### 3.8 Action Desk
- Unified daily queue across CRM objects with WhatsApp/`tel:` one-clicks and ERP deep links.
- Buckets: Ack breached · Needs ack · Overdue follow-ups · Today · **Close date due** · Hot deals · Service SLA · Field visits due · **Collections** (overdue invoices + AR promises).

---

## 4. ERP document flow (signature UX)

Every CRM record shows a horizontal **Document Flow**:

`Enquiry → Site Visit → Quotation → Opportunity → BOM → BOM DC → Sales Order → SO Delivery → Invoice → Payment`

Nodes light when linked; click navigates. Both commercial paths stay visible:
- **Order path:** Quote → SO → SO Delivery → Invoice
- **Stock path:** Quote → BOM → BOM DC → Invoice

This is the anti-Salesforce differentiator: CRM and cash/stock are one chain.

---

## 5. UI / UX principles

- Reuse BOS/IMS design tokens (`ims-app.css`, Bos patterns). No purple-glow generic SaaS clone.
- CRM section tone: follows active IMS/BOS theme skin (`--bos-blue`), Sales & Finance stays cyan (money).
- Dense but calm: Action Desk first for field/phone users; analytics secondary.
- Futuristic cues: lifecycle chevrons, Next-Best-Action cards, soft motion on stage change — already proven on Enquiries.
- Mobile-friendly list → detail; 1-click Call / WhatsApp everywhere.

---

## 6. Permissions

New permission keys (additive to matrix defaults):

| Key | Covers |
|---|---|
| `crmAccounts` | Accounts, Contacts, Customer 360 |
| `crmOpportunities` | Opportunities |
| `crmService` | Customer service tickets |
| `crmAutomation` | Automation rules (owners/managers) |

Existing `enquiries` / `quotations` / `field` / `receivables` / `sales` / `bom` / `bomDc` remain. Module ceiling keys added for new nav modules.

---

## 7. Delivery waves

| Wave | Scope | Exit criteria |
|---|---|---|
| **W0** | Architecture doc + GitHub epic/issues | Issues published |
| **W1** | CRM nav group · Accounts · Contacts · Enquiry `won` · Opportunities skeleton | Nav live, CRUD + links |
| **W2** | Customer 360 · Document Flow component · deep links | 360 loads all panels |
| **W3** | Service CRM · Automation engine + settings UI | Rules fire in tests |
| **W4** | Action Desk unification · WhatsApp/field polish · analytics · tests | Advisory checklist green |
| **W5** | Party pickers · global search CRM · Mark Won→draft SO · live automation triggers · funnel analytics · Document Flow on Enquiry | Hardening complete |
| **W6** | Document Flow BOM + BOM DC · Customer 360 BOM/DC panels · Quote→BOM opportunity sync | Stock path lit in CRM |
| **W7** | Collections Action Desk · Opp Mark Won→SO · deal follow-up/activity · 360 PartySelect+promises · SO Delivery node | Cash loop closed |
| **W8** | In-opp link quotation · automation assign/field/invoice.overdue · close_due desk · deep scenario tests · open: deep links | Flow hardened |
| **W9** | Real notify_inapp · opp contact picker · AR→at_risk · owner drill-down · WA helpers + deeper tests | Relationship polish |
| **W10** | Cloud WA reminders API · automation send_whatsapp + phone sweeps · ownerPool seed · high-value Mark Won contact gate | WhatsApp + ownership realism |
| **W11** | Action Desk AR promise + WA confirm · quote approved→opp stage · WA send audit · decision-role nudge · promises from invoices | Collections + commercial sync |
| **W12** | Owner digest · soft duplicate account suggestions · automation send_email via host SMTP | Owner ops + data hygiene |
| **W13** | Hard buying-committee Mark Won gate (settings) · confirmed account merge · owner digest push | Governance + hygiene |

---

## 8. Advisory completion checklist

- [x] CRM group in left nav / launchpad / More Actions
- [x] Accounts (customer CRM lens)
- [x] Contacts (multi-person per account)
- [x] Opportunities + Enquiry → Won Deal
- [x] Customer 360 (party + quote + SO + invoice + AR + field + tickets)
- [x] Service (customer tickets + SLA)
- [x] Automation (explainable rules)
- [x] WhatsApp + field + ERP document flow as lead UX
- [x] Interlinks: Enquiry↔Opp↔Quote↔SO↔Invoice↔360↔Service↔Field
- [x] Tests + build + push
- [x] W5: PartySelect (no raw UUID paste), CRM search, Mark Won→SO, automation seeds/triggers, Action Desk funnel
- [x] W6: Document Flow BOM / BOM DC · Customer 360 BOM + DC panels · Quote→BOM opportunity stage sync
- [x] W7: Collections desk · Opp Won→draft SO · deal next-action/activity · 360 PartySelect + AR promises · SO Delivery flow
- [x] W8: Link quotation · assign_owner/field_task/invoice.overdue · close_due desk · deep CRM scenario tests
- [x] W9: notify_inapp inbox · primary contact on opp · AR at_risk · owner analytics drill-down
- [x] W10: Cloud/link WA reminders · automation WA + ownerPool · high-value Won contact gate
- [x] W11 (partial): Action Desk AR promise + WA · quote approved→opp stage · WA audit · decision-role nudge · invoice-backed promises
- [x] W12: Owner digest · soft duplicate suggestions · automation email via host.sendEmail
- [x] W13: Hard role gate (settings) · confirmed account merge · digest push notify

**GitHub:** Epic #245 · W1–W12 #246–#257 · W13 #258 · W14 #259

---

## 9. Non-goals (intentionally)

- Marketing automation suites / journey builders
- Einstein-style opaque scoring replacement (keep explainable scores)
- Separate CRM cloud product SKU (this ships inside IMS)
- Full CTI dialer / email sync inbox (phase later)
- Rewriting BOM/DC/Invoice converters (CRM only lights links + light stage sync)

---

## 10. CRM Settings (IMS Settings → CRM)

Entire CRM suite is configurable via `moduleConfigs.crm` (Settings → **CRM** tab) — skin-aware **control plane** UX (hero status, module mosaic tiles, Mark Won gate strip, threshold presets; accents follow active IMS/BOS `--bos-blue`):

- Master enable + per-screen visibility (Action Desk, Accounts, Contacts, Enquiries, Opportunities, Quotations, Customer 360, Service, Automation)
- Mark Won gates (primary contact / buying-committee + ₹ threshold)
- Hot-deal amount & probability, default Draft SO on win
- AR `at_risk` overdue days, CRM service ticket SLA hours, digest push
- Quick presets: All on · Dealer essentials · All off; ₹ / % / days / hours chips

Nav modules honor these flags via `when` predicates. Runtime Mark Won, Action Desk hot deals, Customer 360 lifecycle, and service SLA read the same config.

**Shared Category + For:** Canonical store is `business_profiles.quote_taxonomy` (mirrored into IMS `quoteSettings.taxonomy`). Catalog manager (add / update / hide / show / remove categories & For types, plus link For under each Category) lives in **Business Profile → Quotations** and **IMS Settings → Sales & Billing** (top card). Built-in seeds plus tenant custom slug keys. Consumed by Quotation V1, IMS Quotations, Enquiries, and CRM Service.

---

## 11. Competitive wave (W14–W18) — vs SF / HubSpot / Zoho / SAP

**Epic #262** · Issues #259 · #263 · #264 · #265 · #266

| Wave | Scope | Status |
|---|---|---|
| **W14** | Digest cron job · merge re-home docs + audit · lost-reason analytics | Shipped |
| **W15** | Explainable Deal Health Score · Forecast Pulse · WA Cadences (quiet hours) | Shipped |
| **W16** | Ticket → field dispatch · AMC/installed-base contracts · parts→stock hint flag | Shipped |
| **W17** | Custom fields (opp/contact) · Playbooks · Owner quotas · Source analytics | Shipped |
| **W18** | At-risk radar · Revenue Command Center · discount/credit approval gates · portal lite tokens | Shipped |

All knobs live under **IMS Settings → CRM** (`moduleConfigs.crm`). Runtime is explainable (weighted scores + rationale) — no opaque Einstein clone.

**W20 (#268):** Cadences/Playbooks/Quotas UI · portal HTML + mint · Quote discount approval gate · parts→Stock Out draft prefill · custom fields on Opp/Contact · server playbook enforce.

Still later: auto-post stock from service parts, marketing journey builders, CTI dialer stack.
