# IMS Invoice Management — Competitive Delta

Research date: 2026-11-22 (pass 4 / Wave 5)  
Benchmarks: **Zoho Books**, **SAP Business One (India / FP2608)**, **TallyPrime**, **QuickBooks**, **FreshBooks**.

Living backlog for corporate-standard IMS invoicing. Score = competitive gap × India dealer value × architecture fit.

## IMS baseline (shipped through Wave 5a/b)

| Capability | Status |
|---|---|
| GST tax invoices (CGST/SGST · IGST) | ✅ |
| Draft → Issue → Cancel; duplicate | ✅ |
| Ship-to ≠ Bill-to · Customer PO | ✅ |
| Proforma · Credit note · Debit note · Retainer | ✅ |
| CN applies to AR; convert proforma → tax draft | ✅ |
| Shipping charges + GST | ✅ |
| Payment retention % (withheld from balance) | ✅ |
| Salesperson override | ✅ |
| Recurring profiles + run / tick | ✅ |
| Invoice approval queue (threshold + Approvals tab) | ✅ |
| Retainer / advance apply to tax invoice | ✅ |
| Email share (mailto) + WhatsApp | ✅ |
| Invoice attachments (PDF / image / office) | ✅ |
| MSME / UDYAM on invoice paper | ✅ |
| Progress % + milestone label on invoice | ✅ |
| UPI payment QR on paper | ✅ |
| e-Invoice IRN associate / mark cancelled; GSP push (sandbox + live, optional auto-push on issue) via Integrations → GSP / e-Invoice | ✅ |
| Partial payments, AR aging, reminders, promises | ✅ |
| POS · Quotation/BOM → invoice · DC-linked stock | ✅ |
| Tally XML + CN/DN import | ✅ |

## Competitive feature matrix

Legend: ❌ missing · 🟡 partial · ✅ present

| # | Feature | Zoho | SAP B1 | Tally | QB/FB | IMS | Pri | Wave |
|---|---|---|---|---|---|---|---|---|
| 1 | Ship-to ≠ Bill-to | ✅ | ✅ | ✅ | ✅ | ✅ | P0 | 1 |
| 2 | Customer PO / order ref | ✅ | ✅ | ✅ | ✅ | ✅ | P0 | 1 |
| 3 | UPI / payment QR | ✅ | 🟡 | ✅ | ✅ | ✅ | P0 | 1 |
| 4 | Native Credit Notes | ✅ | ✅ | ✅ | ✅ | ✅ | P0 | 1 |
| 5 | Native Debit Notes | ✅ | ✅ | ✅ | ✅ | ✅ | P1 | 3 |
| 6 | Doc kinds Tax/PF/CN/DN/RA | ✅ | ✅ | ✅ | ✅ | ✅ | P0 | 1–4 |
| 7 | E-Invoice IRN + signed QR | ✅ | ✅ | ✅ | — | ✅ GSP push + signed QR on paper/PDF | P0 | 2–6 |
| 8 | E-Way Bill | ✅ | ✅ | ✅ | — | ✅ native GSP generate/cancel + DC fields | P0 | 2 |
| 9 | Recurring invoices | ✅ | 🟡 | 🟡 | ✅ | ✅ | P1 | 3 |
| 10 | Retainer / advance invoices | ✅ | ✅ A/R DP | 🟡 | ✅ | ✅ | P1 | 4 |
| 11 | Progress / milestone invoicing | ✅ | ✅ | ❌ | 🟡 | ✅ quote milestones → SO amount/pct progress bills | P1 | 5 |
| 12 | Payment retention | ✅ | ✅ | ❌ | 🟡 | ✅ | P1 | 3 |
| 13 | Sales Orders → DC → Invoice | ✅ | ✅ | ✅ | 🟡 | ✅ SO module + wizard | P1 | 5–6 |
| 14 | Partial invoice from order/DC | ✅ | ✅ | ✅ | 🟡 | ✅ SO/BOM DC links | P1 | 5–6 |
| 15 | Invoice approval workflow | ✅ | ✅ | ❌ | 🟡 | ✅ | P1 | 4 |
| 16 | Shipping charges + GST | ✅ | ✅ | ✅ | ✅ | ✅ | P1 | 2 |
| 17 | Price lists / customer levels | ✅ | ✅ | ✅ | ✅ | ✅ sales lists + party assign + BOM link rates | P1 | 5 |
| 18 | Multi-currency + forex | ✅ | ✅ | ✅ | ✅ | ✅ doc currency + locked FX rate | P2 | 6 |
| 19 | Email invoice + payment link | ✅ | ✅ | 🟡 | ✅ | ✅ Email Outbox + portal pay link | P1 | 4 |
| 20 | Customer portal | ✅ | 🟡 | ❌ | ✅ | ✅ magic link + UPI QR (no card) | P2 | 6 |
| 21 | Invoice templates / branding | ✅ | 🟡 | ✅ | ✅ | ✅ Classic + accent + density | P2 | 5 |
| 22 | Attachments on invoice | ✅ | ✅ | ❌ | ✅ | ✅ | P2 | 5 |
| 23 | Salesperson override | ✅ | ✅ | ✅ | ✅ | ✅ | P2 | 3 |
| 24 | Actual vs billed qty / free qty | ❌ | 🟡 | ✅ | ❌ | ✅ freeQty on lines (tax on billed; stock = billed+free) | P2 | 5 |
| 25 | Bulk send / bulk IRP push | ✅ | ✅ Doc Gen Wizard | ✅ | 🟡 | ✅ batch IRP + batch Email Outbox | P1 | 5 |
| 26 | Apply CN to open invoices | ✅ | ✅ | ✅ | ✅ | ✅ | P0 | 1 |
| 27 | Journal / GL preview | ✅ | ✅ | ✅ | ✅ | ✅ books + invoice GL preview | P2 | 5 |
| 28 | Multi-GSTIN / branch series | ✅ | ✅ | ✅ | — | ✅ seller GSTIN/series stamp + print + IRN | P1 | 6 |
| 29 | Scheduled send | ✅ | ❌ | ❌ | ✅ | ✅ Email Outbox send_after + worker flush | P2 | 6 |
| 30 | Custom fields | ✅ | ✅ UDF | 🟡 | ✅ | ✅ defs + JSON + showOnDoc on paper | P2 | 6 |
| 31 | **Dunning wizard / letters** | 🟡 reminders | ✅ | 🟡 | 🟡 | ✅ L1–L3 letter sequence + run history | P1 | 5–6 |
| 32 | **Down-payment / deposit invoice** | ✅ retainer | ✅ A/R DP | 🟡 | ✅ | ✅ retainer | P1 | 4 |
| 33 | **Installment payment plans** | 🟡 | ✅ | ❌ | 🟡 | ✅ schedule on invoice | P2 | 6 |
| 34 | **Document generation wizard** (batch invoice from deliveries) | 🟡 | ✅ | 🟡 | ❌ | ✅ SO + BOM DC → invoice batch | P1 | 5 |
| 35 | **Packing slip from SO** | 🟡 | ✅ | 🟡 | ❌ | ✅ SO DC print / packing slip | P2 | 5 |
| 36 | **Reserve invoice** | ❌ | ✅ | ❌ | ❌ | ✅ bill before delivery + deliver-stock | P2 | 6 |
| 37 | **Batch print / PDF pack** | ✅ | ✅ | ✅ | ✅ | ✅ print pack (page breaks) | P2 | 5 |
| 38 | **Invoice from timesheet / project** | ✅ | 🟡 | ❌ | ✅ | ✅ time entries → tax invoice | P2 | 6 |
| 39 | **Split payment on create** | ✅ | ✅ | ✅ | ✅ | ✅ POS + invoice issue/record splits | P2 | 5 |
| 40 | **MSME UDYAM on invoice** | 🟡 | ❌ | ✅ | — | ✅ | P2 | 5 |
| 41 | **Godown / warehouse on line** | 🟡 | ✅ | ✅ | ❌ | ✅ line godown from taxonomy.locations | P2 | 5 |
| 42 | **Auto-charge cards on recurring** | ✅ | ❌ | ❌ | ✅ | ⏭ skipped by design (no card capture) | P2 | 6 |
| 43 | **Progress from quote % / amount** | ✅ | 🟡 | ❌ | 🟡 | ✅ amount + % milestones | P1 | 5 |
| 44 | **Open amount columns in lists** | ✅ | ✅ | ✅ | ✅ | ✅ balance | P2 | — |
| 45 | **Convert estimate → SO → invoice** | ✅ | ✅ | ✅ | ✅ | ✅ quote→confirmed SO→invoice | P1 | 5 |

## Architecture notes (OOTB)

```
ims_invoices.doc_kind ∈ { tax_invoice | proforma | credit_note | debit_note | retainer }
ims_invoices.status ∈ { draft | pending_approval | issued | cancelled }
invoice_approval_limit → Save & issue queues Approvals when ≥ limit
advance_applied on tax invoice; retainer credit_applied tracks consumed advance
ims_recurring_invoices → generates tax invoices (source_tool=recurring)
retention_pct / retention_amount → withheld from invoiceBalance
shipping_* + withShippingTotals()
einv_* / eway_* → IRP-ready stubs + manual associate
```

Shared UI: `DocumentPaper`, `LineEditor`, `InvoicePaper`, Sales SubTabs (`Invoices` · `Recurring` · `POS`), Approvals `Invoices` queue.

## Next waves

1. **5** — Sales Order module; progress from quote; batch IRP + print pack; dunning letters; attachments; sales price lists  
2. **6** — shipped: customer portal, multi-currency, installments, multi-level dunning, custom fields on paper, Multi-GSTIN seller identity, Email Outbox (single + bulk), Hybrid open-doc drafts, document generation wizard from deliveries. Auto-charge is intentionally skipped (no card capture in IMS).
3. **7** — shipped: installment plan recut after CN/advance; AR aging/KPIs in base currency; vendor credit on bills; payment-run remittance; bill↔PO link; AP TDS withhold foundation (#224 / #225–#230). Leftovers: recurring bills, supplier advances.

## Migrations

- `053_ims_invoice_corporate.sql` — doc kinds, ship-to, UPI settings, e-Invoice stubs  
- `054_ims_invoice_shipping.sql` — shipping GST  
- `055_ims_recurring_invoices.sql` — recurring profiles + retention + recurring_id  
- `056_ims_invoice_approval_retainer.sql` — invoice approval limit, advance_applied, retainer prefix, approval audit columns  
- `057_ims_msme_udyam.sql` — MSME flag + UDYAM number on settings  
- `058_ims_invoice_progress.sql` — progress_pct + progress_label  
- `059_ims_wave6_corporate.sql` — base currency + document FX, invoice portal token, installment plans/schedule, dunning runs/sequences (also carries the Sales Order columns)  

## Acceptance (Wave 4)

- [x] Invoice approval limit in Settings  
- [x] Save & issue → pending_approval when over limit; Approvals Invoices tab Approve/Reject  
- [x] Retainer doc kind + apply-advance onto tax invoice  
- [x] Email mailto share from invoice view  
- [x] E2E Sales tabs include Recurring; Approvals tabs include Invoices  
- [x] Unit tests: pending_approval display, advance balance, invoiceNeedsApproval  

## Acceptance (Wave 5a)

- [x] Attachments panel on invoice view (reuse `ims_documents`, sales can upload)  
- [x] MSME registered + UDYAM on Settings → printed on tax invoice paper  

## Acceptance (Wave 5b)

- [x] Progress % + milestone label on editor, map, and invoice paper  

## Acceptance (Wave 5c)

- [x] AR customer **Letter** → printable dunning / payment reminder with overdue lines + bank/UPI  

## Acceptance (Wave 5d)

- [x] Sales invoice list multi-select → **Print pack** (up to 25 papers)  
- [x] Sales multi-select → **Push IRP** batch (`POST /invoices/e-invoice/push-batch`, capped by printPackMax; UI filters pushable B2B)  
- [x] Sales **price lists** + party assignment + rate resolve on invoice / quote lines  
- [x] **Custom field defs** + value editors on party / invoice / quotation + showOnDoc on paper  

- [x] Quote **billing milestones** authoring → SO progress invoices with re-bill guards  


## Acceptance (Wave 6)

- [x] **Multi-currency** — Settings → Business **Base currency** (3-letter ISO, default INR). Invoices and bills carry `currencyCode`, a locked `fxRate` and `fxBaseTotal = round2(grandTotal × fxRate)`; base currency forces rate 1. Editor has a Currency select (INR/USD/EUR/AED/GBP/other) and an FX field; foreign amounts print as `USD 1,234.50`; paper meta shows currency, rate and base total. Credit/debit notes, duplicates and proforma conversions inherit the source currency + rate.  
- [x] **Customer portal** — issued tax invoice → **Customer portal** card (enable / copy link / new link / disable). Public, no-auth view at `/ims/portal/{token}` (`GET /api/public/invoice-portal/:token`, rate limited, `no-store`, noindex) with lines, balance, payment plan, bank details and a **UPI QR** (INR invoices with a balance and a UPI ID only). **No card charge or payment capture.**  
- [x] **Installment plans** — `GET|POST|DELETE /invoices/:id/installments`; amounts must sum to the balance; only issued, unpaid/part-paid tax invoices; delete blocked once a payment is allocated. Payments fill the earliest pending installment; voiding a payment releases the latest. Invoice sidebar **Payment plan** card with an equal N-month helper.  
- [x] **Richer dunning** — Settings → Reminders **Dunning letter levels** (default L1 Friendly 1d · L2 Firm 15d · L3 Final 30d). `POST /receivables/dunning-runs` logs a run and returns the letter; `GET` lists history. AR customer **Letter** opens on L1 (or the level after the last letter sent), with level chips, tone-based subject/body, run history and a "Last letter" hint on the customer row.  
- [ ] **Auto-charge on recurring** — skipped on purpose (needs card tokenisation / PCI scope).  
- Known limits: credit notes or advances applied *after* a plan exists do not re-cut the installments; AR aging / KPI totals still add document-currency balances as-is (foreign documents are not converted there); UPI intents are INR only.  
