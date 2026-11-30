/**
 * Deep 3-month seeder for all modern IMS modules on JustTestX:
 *   - Enquiry Management (all 11 sources, all 9 stages, all ack/SLA states, activities,
 *     GPS site visits synced to Onsite Track, BANT, duplicate pair, quotation closure)
 *   - Quotations (draft/sent/approved/rejected/revised R2, buyback, intra/inter GST,
 *     alerts, and 1-click conversions to SO / Invoice / BOM)
 *   - Sales Orders & SO Delivery Challans (draft/confirmed/partial/fulfilled/cancelled)
 *   - Item Serials (track_serials + in_stock/issued/returned/damaged)
 *   - Recurring Invoices (active/paused/completed)
 *   - Installment Plans & Dunning Runs (L1/L2/L3)
 *   - Corporate Invoice Varieties (proforma, credit_note, debit_note, retainer, progress)
 */
import type { PoolConnection } from "mysql2/promise";
import { computeTotals } from "../../src/ims/logic.js";
import {
  computeLeadScore,
  DEFAULT_IMS_ENQUIRY_SETTINGS,
  normalizePhoneDigits,
  type AckChannel,
  type AckStatus,
  type EnquiryBant,
  type EnquiryPriority,
  type EnquirySource,
  type EnquiryStage,
  type SiteVisitFeasibility,
} from "../../src/ims/enquiry-logic.js";
import { addDays, exec, formatDocNo, q, tid } from "./lib.js";
import { IMS_CUSTOMERS, IMS_SETTINGS, IMS_TODAY, OWNER_NAME, partyId, type FieldStaff } from "./ims-scenario.js";

type Counts = Record<string, number>;

function mysqlDt(isoDate: string, hh = 10, mm = 30): string {
  return `${isoDate} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
}

function offsetMinutesFromNow(mins: number): string {
  const d = new Date(Date.now() + mins * 60_000);
  return d.toISOString().slice(0, 19).replace("T", " ");
}

export async function seedImsModernModules(
  conn: PoolConnection,
  tenantId: number,
  ownerUserId: number,
  fieldStaff: FieldStaff[],
  counts: Counts,
): Promise<void> {
  const bump = (k: string, n = 1) => {
    counts[k] = (counts[k] ?? 0) + n;
  };
  const t = tenantId;
  const biz = IMS_SETTINGS.businessName;

  // Fetch existing seeded items, invoices, and BOM docs so we create 100% real cross-module links
  const items = await q(
    conn,
    `SELECT id, sku, name, unit, hsn, selling_price AS sell_price, purchase_price AS cost_price, gst_rate FROM ims_items WHERE tenant_id = :t AND active = 1 ORDER BY sku LIMIT 20`,
    { t },
  );
  const issuedInvoices = await q(
    conn,
    `SELECT id, invoice_no AS doc_no, customer_id, customer_name, grand_total, invoice_date AS doc_date, status FROM ims_invoices WHERE tenant_id = :t AND status = 'issued' ORDER BY invoice_date DESC LIMIT 20`,
    { t },
  );
  const bomDocs = await q(
    conn,
    `SELECT id, doc_no, customer_name, status FROM ims_bom_docs WHERE tenant_id = :t ORDER BY created_at DESC LIMIT 6`,
    { t },
  );

  const rrUsers = fieldStaff.map((s) => s.userId);

  // 1. Enrich IMS Settings with full Enquiry Settings + Quotation Settings
  const enquirySettings = {
    ...DEFAULT_IMS_ENQUIRY_SETTINGS,
    enquiryPrefix: "ENQ",
    ackSlaMinutes: 30,
    followupSlaHours: 24,
    autoAckOnIngest: true,
    autoAckOnManualCreate: false,
    autoAckChannel: "both" as const,
    allowPublicWebhook: true,
    roundRobinEnabled: true,
    roundRobinUserIds: rrUsers,
    lastAssignedUserId: rrUsers[0] ?? ownerUserId,
    defaultOwnerUserId: ownerUserId,
    captureToken: "jtx_enq_live_demo_token_2026_9f8e7d6c5b4a",
    defaultSource: "website" as const,
    defaultPriority: "medium" as const,
    defaultCategory: "solar" as const,
    defaultEngagement: "epc" as const,
    parentAckedSources: ["website"] as EnquirySource[],
    requireQuotationToClose: true,
    requireLostReason: true,
    autoCloseOnQuotation: true,
    enableSiteVisits: true,
    autoSyncSiteVisitToFieldTrack: true,
    dedupeWindowDays: 90,
    hotScoreThreshold: 68,
    warmScoreThreshold: 40,
    highValueThreshold: 500_000,
    midValueThreshold: 200_000,
  };

  const quoteSettings = {
    quotePrefix: "JUS-QT",
    numberingMode: "v1_category",
    defaultValidityDays: 15,
    tagline: "Electrical · Solar · UPS · Networking Distribution",
    place: "Bengaluru",
    landline: "080-45672100",
    website: "https://justxsystems.com",
    defaultShowGst: true,
    defaultRoundToRupee: true,
    defaultEmailTemplateId: "classic",
    termsByEngagement: {},
  };

  await exec(
    conn,
    `UPDATE ims_settings
     SET enquiry_settings_json = :enqJson,
         quote_settings_json = :qJson
     WHERE tenant_id = :t`,
    {
      t,
      enqJson: JSON.stringify(enquirySettings),
      qJson: JSON.stringify(quoteSettings),
    },
  );

  // 2. Seed Sales Orders & SO Delivery Challans (10 SOs + 7 SO DCs across last 90 days)
  const soDefs: Array<{
    key: string;
    custIdx: number;
    status: "draft" | "confirmed" | "partial" | "fulfilled" | "cancelled";
    daysAgo: number;
    linkInvIdx?: number;
    linkBomIdx?: number;
    dcStatus?: "draft" | "approved";
    portal?: boolean;
  }> = [
    { key: "so-1", custIdx: 0, status: "fulfilled", daysAgo: 78, linkInvIdx: 0, linkBomIdx: 0, dcStatus: "approved", portal: true },
    { key: "so-2", custIdx: 1, status: "fulfilled", daysAgo: 64, linkInvIdx: 1, dcStatus: "approved", portal: true },
    { key: "so-3", custIdx: 2, status: "fulfilled", daysAgo: 52, linkInvIdx: 2, linkBomIdx: 1, dcStatus: "approved" },
    { key: "so-4", custIdx: 3, status: "partial", daysAgo: 38, linkInvIdx: 3, dcStatus: "approved", portal: true },
    { key: "so-5", custIdx: 4, status: "partial", daysAgo: 26, dcStatus: "approved" },
    { key: "so-6", custIdx: 0, status: "confirmed", daysAgo: 18, dcStatus: "draft", portal: true },
    { key: "so-7", custIdx: 1, status: "confirmed", daysAgo: 11, dcStatus: "draft" },
    { key: "so-8", custIdx: 2, status: "draft", daysAgo: 6 },
    { key: "so-9", custIdx: 3, status: "draft", daysAgo: 2 },
    { key: "so-10", custIdx: 4, status: "cancelled", daysAgo: 44 },
  ];

  const seededSOs: Array<{ id: string; soNo: string; custKey: string; invoiceId: string | null }> = [];
  for (let i = 0; i < soDefs.length; i++) {
    const d = soDefs[i]!;
    const cust = IMS_CUSTOMERS[d.custIdx % IMS_CUSTOMERS.length]!;
    const soId = tid(`ims:so:${d.key}`);
    const orderDate = addDays(IMS_TODAY, -d.daysAgo);
    const deliveryDate = addDays(orderDate, 10);
    const soNo = formatDocNo(biz, "SO", orderDate, i + 1);

    const it1 = items[i % Math.max(1, items.length)];
    const it2 = items[(i + 3) % Math.max(1, items.length)];
    const lines = [
      {
        itemId: it1?.id ?? null,
        sku: it1?.sku ?? "SKU-001",
        name: it1?.name ?? "LED Industrial Highbay 100W",
        hsn: it1?.hsn ?? "9405",
        unit: it1?.unit ?? "pcs",
        qty: 12 + (i % 5) * 4,
        rate: Number(it1?.sell_price ?? 3200),
        discountPct: i % 3 === 0 ? 5 : 0,
        gstRate: Number(it1?.gst_rate ?? 18),
      },
      {
        itemId: it2?.id ?? null,
        sku: it2?.sku ?? "SKU-002",
        name: it2?.name ?? "Polycab 4C Armoured Cable (100m)",
        hsn: it2?.hsn ?? "8544",
        unit: it2?.unit ?? "roll",
        qty: 4 + (i % 4),
        rate: Number(it2?.sell_price ?? 4800),
        discountPct: 0,
        gstRate: Number(it2?.gst_rate ?? 18),
      },
    ];
    const intra = cust.stateCode === "29";
    const totals = computeTotals(lines, intra, true);
    const inv = d.linkInvIdx !== undefined ? issuedInvoices[d.linkInvIdx] : null;
    const bom = d.linkBomIdx !== undefined ? bomDocs[d.linkBomIdx] : null;

    await exec(
      conn,
      `INSERT INTO ims_sales_orders
         (id, tenant_id, so_no, status, customer_id, customer_name, customer_gstin, customer_email, customer_mobile,
          bill_to_address, ship_to_address, customer_po_ref, order_date, delivery_date, currency_code, fx_rate,
          \`lines\`, subtotal, tax_total, grand_total, notes, terms, invoice_id, portal_token, portal_enabled,
          source_bom_id, created_by, created_by_name, confirmed_at, cancelled_at, cancel_reason)
       VALUES
         (:id, :t, :soNo, :status, :custId, :custName, :gstin, :email, :mobile,
          :addr, :addr, :poRef, :orderDate, :deliveryDate, 'INR', 1.0,
          :lines, :subtotal, :taxTotal, :grandTotal, :notes, :terms, :invId, :portalToken, :portalEnabled,
          :bomId, :uid, :uname, :confirmedAt, :cancelledAt, :cancelReason)`,
      {
        id: soId,
        t,
        soNo,
        status: d.status,
        custId: partyId(cust.key),
        custName: cust.name,
        gstin: cust.gstin,
        email: cust.email,
        mobile: cust.mobile,
        addr: `${cust.city}, ${cust.state}`,
        poRef: `CPO-${orderDate.slice(0, 7).replace("-", "")}-${101 + i}`,
        orderDate,
        deliveryDate,
        lines: JSON.stringify(lines),
        subtotal: totals.taxable,
        taxTotal: totals.taxTotal,
        grandTotal: totals.grandTotal,
        notes: `Seeded 3-month Sales Order (${d.status}) for ${cust.name}`,
        terms: IMS_SETTINGS.terms,
        invId: inv?.id ?? null,
        portalToken: d.portal ? tid(`ims:so-portal:${d.key}`).replace(/-/g, "") : null,
        portalEnabled: d.portal ? 1 : 0,
        bomId: bom?.id ?? null,
        uid: ownerUserId,
        uname: OWNER_NAME,
        confirmedAt: d.status !== "draft" && d.status !== "cancelled" ? mysqlDt(orderDate, 14, 0) : null,
        cancelledAt: d.status === "cancelled" ? mysqlDt(addDays(orderDate, 2), 16, 15) : null,
        cancelReason: d.status === "cancelled" ? "Customer revised project scope" : null,
      },
    );
    bump("sales_orders");
    seededSOs.push({ id: soId, soNo, custKey: cust.key, invoiceId: inv?.id ?? null });

    if (d.dcStatus) {
      const dcId = tid(`ims:so-dc:${d.key}`);
      const dcDate = addDays(orderDate, 3);
      const dcNo = formatDocNo(biz, "SODC", dcDate, i + 1);
      await exec(
        conn,
        `INSERT INTO ims_so_dcs
           (id, tenant_id, sales_order_id, doc_no, status, doc_date, ship_to, transporter, vehicle_no, notes,
            \`lines\`, stock_posted, approved_by, approved_by_name, approved_at, created_by, created_by_name)
         VALUES
           (:id, :t, :soId, :dcNo, :status, :dcDate, :shipTo, :transporter, :veh, :notes,
            :lines, :posted, :appBy, :appName, :appAt, :uid, :uname)`,
        {
          id: dcId,
          t,
          soId,
          dcNo,
          status: d.dcStatus,
          dcDate,
          shipTo: `${cust.name}, ${cust.city}, ${cust.state}`,
          transporter: i % 2 === 0 ? "VRL Logistics" : "SafeExpress Cargo",
          veh: `KA-01-MN-${4100 + i}`,
          notes: `Dispatch challan against ${soNo}`,
          lines: JSON.stringify(lines.map((l) => ({ ...l, qty: d.status === "partial" ? Math.ceil(l.qty / 2) : l.qty }))),
          posted: d.dcStatus === "approved" ? 1 : 0,
          appBy: d.dcStatus === "approved" ? ownerUserId : null,
          appName: d.dcStatus === "approved" ? OWNER_NAME : null,
          appAt: d.dcStatus === "approved" ? mysqlDt(dcDate, 17, 0) : null,
          uid: ownerUserId,
          uname: OWNER_NAME,
        },
      );
      bump("so_dcs");

      if (d.dcStatus === "approved" && inv?.id) {
        await exec(
          conn,
          `INSERT IGNORE INTO ims_invoice_so_dc_links (tenant_id, invoice_id, so_dc_id) VALUES (:t, :invId, :dcId)`,
          { t, invId: inv.id, dcId },
        );
        bump("invoice_so_dc_links");
      }
    }
  }

  // 3. Seed IMS Quotations (18 quotations across last 90 days covering all statuses, revisions & conversions)
  const quoteDefs: Array<{
    key: string;
    custIdx: number;
    category: "solar" | "ups" | "battery" | "inverter" | "other";
    engagement: "epc" | "sale" | "amc" | "setup" | "srv" | "pm" | "stin";
    status: "draft" | "sent" | "approved" | "rejected";
    daysAgo: number;
    revision?: number;
    parentKey?: string;
    buyback?: number;
    extraCharge?: number;
    followUpOffsetDays?: number;
    convertSoIdx?: number;
    convertInvIdx?: number;
    convertBomIdx?: number;
    financeSent?: boolean;
  }> = [
    { key: "q-1", custIdx: 0, category: "solar", engagement: "epc", status: "approved", daysAgo: 82, convertSoIdx: 0, convertInvIdx: 0, convertBomIdx: 0, financeSent: true },
    { key: "q-2", custIdx: 1, category: "ups", engagement: "setup", status: "approved", daysAgo: 70, buyback: 25_000, convertSoIdx: 1, convertInvIdx: 1, financeSent: true },
    { key: "q-3", custIdx: 2, category: "inverter", engagement: "epc", status: "approved", daysAgo: 58, convertSoIdx: 2, convertInvIdx: 2, convertBomIdx: 1, financeSent: true },
    { key: "q-4", custIdx: 3, category: "battery", engagement: "sale", status: "approved", daysAgo: 46, buyback: 18_000, convertSoIdx: 3 },
    { key: "q-5", custIdx: 4, category: "solar", engagement: "amc", status: "approved", daysAgo: 35, convertSoIdx: 4 },
    { key: "q-6", custIdx: 0, category: "other", engagement: "sale", status: "sent", daysAgo: 28, followUpOffsetDays: -3 },
    { key: "q-7", custIdx: 1, category: "ups", engagement: "amc", status: "sent", daysAgo: 22, followUpOffsetDays: 0 },
    { key: "q-8", custIdx: 2, category: "solar", engagement: "epc", status: "sent", daysAgo: 18, revision: 1, extraCharge: 12_000 },
    { key: "q-8-r2", custIdx: 2, category: "solar", engagement: "epc", status: "approved", daysAgo: 14, revision: 2, parentKey: "q-8", convertSoIdx: 5, financeSent: true },
    { key: "q-9", custIdx: 3, category: "battery", engagement: "srv", status: "sent", daysAgo: 15, followUpOffsetDays: 2 },
    { key: "q-10", custIdx: 4, category: "inverter", engagement: "setup", status: "sent", daysAgo: 11, buyback: 12_000, followUpOffsetDays: 4 },
    { key: "q-11", custIdx: 0, category: "solar", engagement: "pm", status: "draft", daysAgo: 8 },
    { key: "q-12", custIdx: 1, category: "ups", engagement: "sale", status: "draft", daysAgo: 5 },
    { key: "q-13", custIdx: 2, category: "other", engagement: "stin", status: "draft", daysAgo: 2 },
    { key: "q-14", custIdx: 3, category: "solar", engagement: "epc", status: "rejected", daysAgo: 42 },
    { key: "q-15", custIdx: 4, category: "ups", engagement: "sale", status: "rejected", daysAgo: 29 },
    { key: "q-16", custIdx: 0, category: "battery", engagement: "sale", status: "approved", daysAgo: 19, convertSoIdx: 6 },
    { key: "q-17", custIdx: 1, category: "solar", engagement: "epc", status: "sent", daysAgo: 4, followUpOffsetDays: 1 },
  ];

  const seededQuotes = new Map<string, { id: string; quoteNo: string; grandTotal: number; custIdx: number; status: string }>();
  for (let i = 0; i < quoteDefs.length; i++) {
    const qd = quoteDefs[i]!;
    const cust = IMS_CUSTOMERS[qd.custIdx % IMS_CUSTOMERS.length]!;
    const qId = tid(`ims:quote:${qd.key}`);
    const qDate = addDays(IMS_TODAY, -qd.daysAgo);
    const validUntil = addDays(qDate, 15);
    const followUpDate = qd.followUpOffsetDays !== undefined ? addDays(IMS_TODAY, qd.followUpOffsetDays) : null;
    const catCode = qd.category.slice(0, 3).toUpperCase();
    const engCode = qd.engagement.slice(0, 3).toUpperCase();
    const ym = qDate.slice(0, 7).replace("-", "/");
    const baseNo = `JUS-QT-${catCode}/${engCode}-${ym}-${String(i + 1).padStart(4, "0")}`;
    const quoteNo = qd.revision && qd.revision > 1 ? `${baseNo}-R${qd.revision}` : baseNo;

    const it1 = items[(i * 2) % Math.max(1, items.length)];
    const it2 = items[(i * 2 + 1) % Math.max(1, items.length)];
    const lines = [
      {
        id: `ln-1-${i}`,
        description: it1?.name ?? "10kW On-Grid Solar Inverter & Panel Kit",
        hsn: it1?.hsn ?? "8504",
        unit: it1?.unit ?? "Set",
        qty: 2 + (i % 4),
        rate: Number(it1?.sell_price ?? 85_000) * (qd.category === "solar" ? 10 : 3),
        discountPct: i % 4 === 0 ? 5 : 0,
        gstRate: qd.category === "solar" ? 12 : 18,
      },
      {
        id: `ln-2-${i}`,
        description: it2?.name ?? "ACDB / DCDB Protection & Commissioning Package",
        hsn: it2?.hsn ?? "8537",
        unit: it2?.unit ?? "Lot",
        qty: 1 + (i % 3),
        rate: Number(it2?.sell_price ?? 18_500) * 2,
        discountPct: 0,
        gstRate: 18,
      },
    ];

    const intra = cust.stateCode === "29";
    const totals = computeTotals(
      lines.map((l) => ({ name: l.description, qty: l.qty, rate: l.rate, discountPct: l.discountPct, gstRate: l.gstRate })),
      intra,
      true,
    );
    const buyback = qd.buyback ?? 0;
    const extraCharge = qd.extraCharge ?? 0;
    const grandTotal = Math.max(0, Math.round(totals.grandTotal + extraCharge - buyback));
    const so = qd.convertSoIdx !== undefined ? seededSOs[qd.convertSoIdx] : null;
    const inv = qd.convertInvIdx !== undefined ? issuedInvoices[qd.convertInvIdx] : null;
    const bom = qd.convertBomIdx !== undefined ? bomDocs[qd.convertBomIdx] : null;
    const parentId = qd.parentKey ? seededQuotes.get(qd.parentKey)?.id ?? null : null;

    await exec(
      conn,
      `INSERT INTO ims_quotations
         (id, tenant_id, quote_no, revision, parent_quote_id, category, engagement, status,
          quote_date, valid_until, follow_up_date, party_id, customer_name, customer_company,
          customer_city, customer_state, customer_gstin, customer_phone, customer_email, customer_address,
          subtotal, discount_total, taxable, cgst, sgst, igst, total_gst, buyback_less, round_off, grand_total,
          lines_json, extra_charge_json, display_json, notes, history_json,
          prepared_by, prepared_by_phone, prepared_by_email, created_by_user_id, approval_token,
          finance_sent, approved_at, approved_by, rejected_at, rejected_by,
          converted_so_id, converted_invoice_id, converted_bom_id)
       VALUES
         (:id, :t, :quoteNo, :rev, :parentId, :cat, :eng, :status,
          :qDate, :validUntil, :followUp, :partyId, :cName, :cCompany,
          :cCity, :cState, :cGstin, :cPhone, :cEmail, :cAddr,
          :subtotal, :disc, :taxable, :cgst, :sgst, :igst, :totalGst, :buyback, :roundOff, :grandTotal,
          :linesJson, :extraJson, :dispJson, :notes, :histJson,
          :prepBy, :prepPhone, :prepEmail, :uid, :token,
          :finSent, :appAt, :appBy, :rejAt, :rejBy,
          :soId, :invId, :bomId)`,
      {
        id: qId,
        t,
        quoteNo,
        rev: qd.revision ?? 1,
        parentId,
        cat: qd.category,
        eng: qd.engagement,
        status: qd.status,
        qDate,
        validUntil,
        followUp: followUpDate,
        partyId: partyId(cust.key),
        cName: cust.contact,
        cCompany: cust.name,
        cCity: cust.city,
        cState: cust.state,
        cGstin: cust.gstin,
        cPhone: cust.mobile,
        cEmail: cust.email,
        cAddr: `${cust.city}, ${cust.state}`,
        subtotal: totals.subtotal,
        disc: totals.discountTotal,
        taxable: totals.taxable,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        totalGst: totals.taxTotal,
        buyback,
        roundOff: totals.roundOff,
        grandTotal,
        linesJson: JSON.stringify(lines),
        extraJson: extraCharge ? JSON.stringify({ label: "Site Mobilization & Crane", amount: extraCharge }) : null,
        dispJson: JSON.stringify({ showGst: true, roundToRupee: true }),
        notes: `Quotation for ${cust.name} — ${qd.category.toUpperCase()} (${qd.engagement.toUpperCase()})`,
        histJson: JSON.stringify([
          { at: mysqlDt(qDate, 10, 0), action: "create", summary: `Created ${quoteNo}`, by: OWNER_NAME },
          ...(qd.status !== "draft" ? [{ at: mysqlDt(qDate, 15, 30), action: `status:${qd.status}`, summary: `Marked ${qd.status}`, by: OWNER_NAME }] : []),
        ]),
        prepBy: OWNER_NAME,
        prepPhone: IMS_SETTINGS.phone,
        prepEmail: IMS_SETTINGS.email,
        uid: ownerUserId,
        token: tid(`ims:quote-token:${qd.key}`).replace(/-/g, ""),
        finSent: qd.financeSent ? 1 : 0,
        appAt: qd.status === "approved" ? mysqlDt(addDays(qDate, 2), 16, 0) : null,
        appBy: qd.status === "approved" ? cust.contact : null,
        rejAt: qd.status === "rejected" ? mysqlDt(addDays(qDate, 3), 12, 0) : null,
        rejBy: qd.status === "rejected" ? cust.contact : null,
        soId: so?.id ?? null,
        invId: inv?.id ?? null,
        bomId: bom?.id ?? null,
      },
    );
    bump("quotations");
    seededQuotes.set(qd.key, { id: qId, quoteNo, grandTotal, custIdx: qd.custIdx, status: qd.status });

    // Alerts for recent sent/approved/rejected quotations
    if (qd.daysAgo <= 30 && qd.status !== "draft") {
      await exec(
        conn,
        `INSERT INTO ims_quotation_alerts (id, tenant_id, quotation_id, message, is_read)
         VALUES (:id, :t, :qId, :msg, :isRead)`,
        {
          id: tid(`ims:qalert:${qd.key}`),
          t,
          qId,
          msg:
            qd.status === "approved"
              ? `Customer approved ${quoteNo} (${cust.name})`
              : qd.status === "rejected"
                ? `Customer declined ${quoteNo} — follow up for revised scope`
                : `Follow-up due for ${quoteNo} (${cust.name})`,
          isRead: qd.daysAgo > 12 ? 1 : 0,
        },
      );
      bump("quotation_alerts");
    }
  }

  // 4. Seed IMS Enquiries (30 deep enquiries across ALL 11 sources, ALL 9 stages, ALL ack/SLA states)
  type EnqDef = {
    key: string;
    daysAgo: number;
    stage: EnquiryStage;
    priority: EnquiryPriority;
    source: EnquirySource;
    subSource: string;
    campaign?: string;
    utmSource?: string;
    utmMedium?: string;
    parentSystem?: string;
    extRef?: string;
    parentAck: boolean;
    ackStatus: AckStatus;
    ackChannel: AckChannel | null;
    ackSlaOffsetMin?: number; // negative = breached, positive = due soon
    custIdx?: number; // linked IMS party
    prospect?: { name: string; company: string; phone: string; email: string; city: string; state: string };
    subject: string;
    category: "solar" | "ups" | "battery" | "inverter" | "other";
    engagement: "epc" | "sale" | "amc" | "setup" | "srv" | "pm" | "stin";
    estVal: number;
    svReq: boolean;
    bant: EnquiryBant;
    tags: string[];
    ownerIdx: number | null; // null = unassigned
    followUpOffsetDays?: number; // negative = overdue, 0 = today, positive = upcoming
    quoteKeys?: string[];
    visit?: {
      status: "scheduled" | "in_progress" | "completed" | "cancelled";
      offsetDays: number;
      feasibility: SiteVisitFeasibility;
      findings?: string;
      scope?: string;
      lat?: number;
      lng?: number;
      syncFieldTask?: boolean;
    };
    lostReason?: string;
  };

  const enquiryDefs: EnqDef[] = [
    // --- NEW / NEEDS ACK (Breached SLA, Due Soon, Failed) ---
    {
      key: "enq-01",
      daysAgo: 0,
      stage: "new",
      priority: "urgent",
      source: "whatsapp",
      subSource: "WhatsApp Business Click-to-Chat",
      campaign: "Bengaluru Solar Summer 2026",
      utmSource: "meta",
      utmMedium: "cpc",
      parentSystem: "WhatsApp Business",
      extRef: "WA-2026-88401",
      parentAck: false,
      ackStatus: "pending",
      ackChannel: null,
      ackSlaOffsetMin: -45, // SLA BREACHED!
      prospect: { name: "Rohan Deshmukh", company: "Vertex Tech Park", phone: "+91 98450 77101", email: "rohan@vertextech.example", city: "Bengaluru", state: "Karnataka" },
      subject: "50kW Commercial Rooftop Solar EPC + Net Metering",
      category: "solar",
      engagement: "epc",
      estVal: 24_50_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "immediate" },
      tags: ["VIP", "Urgent", "Commercial"],
      ownerIdx: 0,
      followUpOffsetDays: 0,
    },
    {
      key: "enq-02",
      daysAgo: 0,
      stage: "new",
      priority: "high",
      source: "campaign",
      subSource: "Google Search Ads",
      campaign: "Industrial UPS Q4",
      utmSource: "google",
      utmMedium: "cpc",
      parentSystem: "Google Lead Form",
      extRef: "GADS-99102",
      parentAck: false,
      ackStatus: "pending",
      ackChannel: null,
      ackSlaOffsetMin: -18, // SLA BREACHED!
      prospect: { name: "Kavitha Nair", company: "MedCore Diagnostics", phone: "+91 98450 77102", email: "kavitha@medcore.example", city: "Bengaluru", state: "Karnataka" },
      subject: "30kVA Online UPS + 32x100Ah SMF Battery Bank",
      category: "ups",
      engagement: "setup",
      estVal: 6_80_000,
      svReq: true,
      bant: { budgetStatus: "estimated", authority: "procurement", needClarity: "clear", timeline: "this_month" },
      tags: ["Urgent", "Commercial"],
      ownerIdx: 1,
      followUpOffsetDays: 0,
    },
    {
      key: "enq-03",
      daysAgo: 0,
      stage: "new",
      priority: "high",
      source: "social_media",
      subSource: "Instagram Lead Ad",
      campaign: "Home Solar Subsidy 2026",
      utmSource: "instagram",
      utmMedium: "paid_social",
      parentSystem: "Meta Lead Ads",
      extRef: "META-55403",
      parentAck: false,
      ackStatus: "pending",
      ackChannel: null,
      ackSlaOffsetMin: 12, // Due soon!
      prospect: { name: "Nikhil Shetty", company: "Shetty Villa Indiranagar", phone: "+91 98450 77103", email: "nikhil.shetty@example.com", city: "Bengaluru", state: "Karnataka" },
      subject: "8kW Residential Rooftop Solar + PM Surya Ghar Subsidy",
      category: "solar",
      engagement: "epc",
      estVal: 4_60_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["Residential", "Subsidy"],
      ownerIdx: 2,
      followUpOffsetDays: 1,
    },
    {
      key: "enq-04",
      daysAgo: 1,
      stage: "new",
      priority: "medium",
      source: "marketplace",
      subSource: "IndiaMART BuyLead",
      parentSystem: "IndiaMART",
      extRef: "IM-772104",
      parentAck: false,
      ackStatus: "failed",
      ackChannel: "email",
      ackSlaOffsetMin: -120,
      prospect: { name: "Suresh Babu", company: "Sri Balaji Cold Storage", phone: "+91 98450 77104", email: "invalid-bounce@balaji.example", city: "Mysuru", state: "Karnataka" },
      subject: "20kVA Servo Stabilizer + 3-Phase Inverter Backup",
      category: "inverter",
      engagement: "sale",
      estVal: 3_20_000,
      svReq: false,
      bant: { budgetStatus: "estimated", authority: "decision_maker", needClarity: "exploring", timeline: "this_quarter" },
      tags: ["Commercial"],
      ownerIdx: null, // Unassigned
    },

    // --- ACKNOWLEDGED (Parent System + IMS Sent) ---
    {
      key: "enq-05",
      daysAgo: 2,
      stage: "acknowledged",
      priority: "high",
      source: "website",
      subSource: "Contact Us Form",
      campaign: "Organic SEO",
      utmSource: "google",
      utmMedium: "organic",
      parentSystem: "Company Website",
      extRef: "WEB-2026-4405",
      parentAck: true,
      ackStatus: "skipped_by_parent",
      ackChannel: "parent_system",
      prospect: { name: "Deepa Krishnan", company: "Lumina Textiles Pvt Ltd", phone: "+91 98450 77105", email: "deepa@luminatextiles.example", city: "Coimbatore", state: "Tamil Nadu" },
      subject: "100kW Factory Solar Rooftop + Harmonic Filter",
      category: "solar",
      engagement: "epc",
      estVal: 44_00_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "influencer", needClarity: "clear", timeline: "this_quarter" },
      tags: ["VIP", "Commercial", "Tender"],
      ownerIdx: 0,
      followUpOffsetDays: 0,
    },
    {
      key: "enq-06",
      daysAgo: 3,
      stage: "acknowledged",
      priority: "medium",
      source: "phone",
      subSource: "Inbound Sales Hotline",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      prospect: { name: "Prakash Gowda", company: "Gowda Precision CNC", phone: "+91 98450 77106", email: "prakash@gowdacnc.example", city: "Peenya, Bengaluru", state: "Karnataka" },
      subject: "Annual AMC for 4x 20kVA Industrial UPS Units",
      category: "ups",
      engagement: "amc",
      estVal: 1_85_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["Commercial"],
      ownerIdx: 1,
      followUpOffsetDays: 1,
    },
    // Duplicate phone pair (matches enq-01 phone!)
    {
      key: "enq-07",
      daysAgo: 4,
      stage: "acknowledged",
      priority: "medium",
      source: "website",
      subSource: "Solar Calculator Widget",
      parentSystem: "Company Website",
      extRef: "WEB-2026-4407",
      parentAck: true,
      ackStatus: "skipped_by_parent",
      ackChannel: "parent_system",
      prospect: { name: "Rohan Deshmukh", company: "Vertex Tech Park", phone: "+91 98450 77101", email: "rohan@vertextech.example", city: "Bengaluru", state: "Karnataka" },
      subject: "EV Charging Station + Solar Carport Inquiry",
      category: "solar",
      engagement: "epc",
      estVal: 12_00_000,
      svReq: true,
      bant: { budgetStatus: "estimated", authority: "decision_maker", needClarity: "exploring", timeline: "this_quarter" },
      tags: ["VIP", "Commercial"],
      ownerIdx: 0,
      followUpOffsetDays: 2,
    },

    // --- ANALYZING ---
    {
      key: "enq-08",
      daysAgo: 6,
      stage: "analyzing",
      priority: "high",
      source: "email",
      subSource: "sales@justtestx.example",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "email",
      custIdx: 0,
      subject: "Data Center Expansion — 60kVA Redundant UPS & Li-Ion Racks",
      category: "ups",
      engagement: "epc",
      estVal: 18_50_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "procurement", needClarity: "clear", timeline: "this_month", competitor: "Eaton / Vertiv", technicalSpecs: "N+1 parallel redundant, SNMP card, 30 min full load backup" },
      tags: ["VIP", "Repeat Customer", "Commercial"],
      ownerIdx: 0,
      followUpOffsetDays: 0,
    },
    {
      key: "enq-09",
      daysAgo: 8,
      stage: "analyzing",
      priority: "medium",
      source: "partner",
      subSource: "Architect Channel Partner",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      prospect: { name: "Ananya Rao", company: "Studio Brick & Beam", phone: "+91 98450 77109", email: "ananya@brickbeam.example", city: "Bengaluru", state: "Karnataka" },
      subject: "Boutique Hotel Lighting + Backup Inverter Package",
      category: "other",
      engagement: "setup",
      estVal: 7_40_000,
      svReq: true,
      bant: { budgetStatus: "estimated", authority: "influencer", needClarity: "clear", timeline: "this_quarter" },
      tags: ["Commercial"],
      ownerIdx: 2,
      followUpOffsetDays: -2, // Overdue follow-up!
    },
    {
      key: "enq-10",
      daysAgo: 10,
      stage: "analyzing",
      priority: "low",
      source: "other",
      subSource: "Trade Expo Booth — Elecrama",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "email",
      prospect: { name: "Manoj Kulkarni", company: "Kulkarni Agro Cold Chain", phone: "+91 98450 77110", email: "manoj@kulkarniagro.example", city: "Hubballi", state: "Karnataka" },
      subject: "Hybrid Solar Pump & Cold-Room Backup Feasibility",
      category: "solar",
      engagement: "epc",
      estVal: 9_20_000,
      svReq: true,
      bant: { budgetStatus: "tight", authority: "decision_maker", needClarity: "exploring", timeline: "later" },
      tags: ["Subsidy"],
      ownerIdx: 1,
      followUpOffsetDays: 3,
    },

    // --- FOLLOW-UP (Overdue, Today, Upcoming) ---
    {
      key: "enq-11",
      daysAgo: 12,
      stage: "followup",
      priority: "urgent",
      source: "referral",
      subSource: "Referred by Cascade Fintech",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "phone",
      prospect: { name: "Vikramaditya Joshi", company: "FinEdge Payments", phone: "+91 98450 77111", email: "vikram@finedge.example", city: "Bengaluru", state: "Karnataka" },
      subject: "Office Fit-out — Structured Cabling, Distribution Boards & UPS",
      category: "ups",
      engagement: "setup",
      estVal: 11_20_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "immediate" },
      tags: ["VIP", "Urgent", "Commercial"],
      ownerIdx: 0,
      followUpOffsetDays: -3, // Overdue!
    },
    {
      key: "enq-12",
      daysAgo: 14,
      stage: "followup",
      priority: "high",
      source: "walk_in",
      subSource: "Indiranagar Experience Counter",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "in_person",
      prospect: { name: "Meenakshi Sundaram", company: "Sundaram Residency", phone: "+91 98450 77112", email: "meenakshi@example.com", city: "Bengaluru", state: "Karnataka" },
      subject: "5kW Hybrid Solar + 10kWh Lithium Battery Bank",
      category: "battery",
      engagement: "epc",
      estVal: 4_85_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["Residential", "Subsidy"],
      ownerIdx: 2,
      followUpOffsetDays: 0, // Today!
    },
    {
      key: "enq-13",
      daysAgo: 17,
      stage: "followup",
      priority: "medium",
      source: "whatsapp",
      subSource: "WhatsApp Catalog Inquiry",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      custIdx: 1,
      subject: "42x Tubular 150Ah Replacement Batteries with Buyback",
      category: "battery",
      engagement: "sale",
      estVal: 5_90_000,
      svReq: false,
      bant: { budgetStatus: "confirmed", authority: "procurement", needClarity: "clear", timeline: "this_month" },
      tags: ["Repeat Customer"],
      ownerIdx: 1,
      followUpOffsetDays: -1, // Overdue!
    },

    // --- SITE VISIT SCHEDULED (Synced to IMS Onsite Track!) ---
    {
      key: "enq-14",
      daysAgo: 9,
      stage: "site_visit_scheduled",
      priority: "high",
      source: "website",
      subSource: "Free Site Audit Form",
      parentSystem: "Company Website",
      extRef: "WEB-2026-4414",
      parentAck: true,
      ackStatus: "skipped_by_parent",
      ackChannel: "parent_system",
      prospect: { name: "Harish Malhotra", company: "Malhotra Logistics Hub", phone: "+91 98450 77114", email: "harish@malhotralog.example", city: "Hosur Road, Bengaluru", state: "Karnataka" },
      subject: "75kW Warehouse Tin-Shed Solar EPC + Highbay LED Upgrade",
      category: "solar",
      engagement: "epc",
      estVal: 32_00_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["VIP", "Commercial"],
      ownerIdx: 1,
      followUpOffsetDays: 1,
      visit: { status: "scheduled", offsetDays: 1, feasibility: "pending", lat: 12.8452, lng: 77.6602, syncFieldTask: true },
    },
    {
      key: "enq-15",
      daysAgo: 11,
      stage: "site_visit_scheduled",
      priority: "high",
      source: "phone",
      subSource: "Direct Call to Owner",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      custIdx: 3,
      subject: "Hospital ICU Wing — 40kVA Isolation Transformer + UPS Audit",
      category: "ups",
      engagement: "stin",
      estVal: 9_60_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "procurement", needClarity: "clear", timeline: "immediate" },
      tags: ["Urgent", "Repeat Customer"],
      ownerIdx: 2,
      followUpOffsetDays: 0,
      visit: { status: "in_progress", offsetDays: 0, feasibility: "pending", lat: 12.9716, lng: 77.5946, syncFieldTask: true },
    },

    // --- SITE VISIT DONE (Feasible, Conditional, Not Feasible) ---
    {
      key: "enq-16",
      daysAgo: 16,
      stage: "site_visit_done",
      priority: "urgent",
      source: "referral",
      subSource: "Architect Referral",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "email",
      prospect: { name: "Siddharth Verma", company: "Verma Foods & Bakery", phone: "+91 98450 77116", email: "siddharth@vermafoods.example", city: "Whitefield, Bengaluru", state: "Karnataka" },
      subject: "30kW Commercial Solar + 15kVA Bakery Oven Backup",
      category: "solar",
      engagement: "epc",
      estVal: 15_40_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "immediate" },
      tags: ["VIP", "Commercial"],
      ownerIdx: 0,
      followUpOffsetDays: 0,
      visit: {
        status: "completed",
        offsetDays: -2,
        feasibility: "feasible",
        lat: 12.9698,
        lng: 77.7499,
        findings: "RCC flat roof 3,400 sq.ft shadow-free, 65kW BESCOM sanctioned load, LT panel 18m from terrace.",
        scope: "30kW Bifacial TopCon modules + 30kW On-Grid inverter + Elevated GI structure + Net Metering.",
      },
    },
    {
      key: "enq-17",
      daysAgo: 21,
      stage: "site_visit_done",
      priority: "medium",
      source: "campaign",
      subSource: "LinkedIn B2B Campaign",
      campaign: "Q4 Factory Power Reliability",
      utmSource: "linkedin",
      utmMedium: "paid_social",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "email",
      prospect: { name: "Farhan Ahmed", company: "Deccan Packaging Works", phone: "+91 98450 77117", email: "farhan@deccanpack.example", city: "Electronic City, Bengaluru", state: "Karnataka" },
      subject: "25kVA Online UPS + Earthing Pit Remediation",
      category: "ups",
      engagement: "setup",
      estVal: 5_40_000,
      svReq: true,
      bant: { budgetStatus: "estimated", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["Commercial"],
      ownerIdx: 1,
      followUpOffsetDays: 1,
      visit: {
        status: "completed",
        offsetDays: -4,
        feasibility: "conditional",
        lat: 12.8399,
        lng: 77.677,
        findings: "Existing earth resistance 6.8 Ohms (too high). Requires 2 chemical earthing pits before UPS commissioning.",
        scope: "25kVA Online UPS + 2x Chemical Earthing + Input Isolation Breaker.",
      },
    },

    // --- CLOSED: QUOTED (Full SAP Document Flow: Enquiry → Site Visit → Quote → SO → Invoice → BOM!) ---
    {
      key: "enq-18",
      daysAgo: 86,
      stage: "quoted",
      priority: "urgent",
      source: "website",
      subSource: "Enterprise Quote Form",
      campaign: "Solar EPC Enterprise",
      utmSource: "google",
      utmMedium: "cpc",
      parentSystem: "Company Website",
      extRef: "WEB-2026-4118",
      parentAck: true,
      ackStatus: "skipped_by_parent",
      ackChannel: "parent_system",
      custIdx: 0,
      subject: "Cascade HQ — 40kW Solar EPC + Smart Distribution Upgrade",
      category: "solar",
      engagement: "epc",
      estVal: 19_80_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "immediate" },
      tags: ["VIP", "Repeat Customer"],
      ownerIdx: 0,
      quoteKeys: ["q-1"],
      visit: {
        status: "completed",
        offsetDays: -84,
        feasibility: "feasible",
        lat: 12.9784,
        lng: 77.6408,
        findings: "Clean RCC roof, 100kW sanctioned load, zero shading.",
        scope: "40kW Turnkey Solar EPC with BOM & Net Metering.",
      },
    },
    {
      key: "enq-19",
      daysAgo: 74,
      stage: "quoted",
      priority: "high",
      source: "phone",
      subSource: "Account Manager Inbound",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "email",
      custIdx: 1,
      subject: "Meridian Retail — 20kVA Store Backup UPS + Battery Buyback",
      category: "ups",
      engagement: "setup",
      estVal: 6_20_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "procurement", needClarity: "clear", timeline: "this_month" },
      tags: ["Commercial", "Repeat Customer"],
      ownerIdx: 1,
      quoteKeys: ["q-2"],
      visit: {
        status: "completed",
        offsetDays: -72,
        feasibility: "feasible",
        lat: 12.9352,
        lng: 77.6245,
        findings: "Dedicated server room with 3-phase input ready.",
        scope: "20kVA UPS + 20x65Ah SMF batteries with old battery buyback.",
      },
    },
    {
      key: "enq-20",
      daysAgo: 62,
      stage: "quoted",
      priority: "high",
      source: "partner",
      subSource: "EPC Integrator Referral",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      custIdx: 2,
      subject: "BluePeak Mumbai Hub — Industrial Inverter & Lighting BOM",
      category: "inverter",
      engagement: "epc",
      estVal: 14_50_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["VIP", "Commercial"],
      ownerIdx: 0,
      quoteKeys: ["q-3"],
    },
    {
      key: "enq-21",
      daysAgo: 50,
      stage: "quoted",
      priority: "medium",
      source: "whatsapp",
      subSource: "WhatsApp Direct",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      custIdx: 3,
      subject: "Northwind Hospital — Emergency Battery Bank Replacement",
      category: "battery",
      engagement: "sale",
      estVal: 4_10_000,
      svReq: false,
      bant: { budgetStatus: "confirmed", authority: "procurement", needClarity: "clear", timeline: "immediate" },
      tags: ["Urgent", "Repeat Customer"],
      ownerIdx: 2,
      quoteKeys: ["q-4"],
    },
    {
      key: "enq-22",
      daysAgo: 39,
      stage: "quoted",
      priority: "medium",
      source: "email",
      subSource: "AMC Renewal Desk",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "email",
      custIdx: 4,
      subject: "Annual Solar Cleaning & Preventive Maintenance Contract",
      category: "solar",
      engagement: "amc",
      estVal: 2_40_000,
      svReq: false,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["Repeat Customer"],
      ownerIdx: 1,
      quoteKeys: ["q-5"],
    },
    // Multi-quote revision scenario (q-8 R1 + q-8-r2 R2 primary!)
    {
      key: "enq-23",
      daysAgo: 24,
      stage: "quoted",
      priority: "urgent",
      source: "campaign",
      subSource: "Google Display Remarketing",
      campaign: "Enterprise Solar Q4",
      utmSource: "google",
      utmMedium: "display",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "email",
      custIdx: 2,
      subject: "BluePeak Warehouse Phase 2 — 60kW Solar EPC (Revised Scope)",
      category: "solar",
      engagement: "epc",
      estVal: 28_50_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["VIP", "Tender", "Commercial"],
      ownerIdx: 0,
      quoteKeys: ["q-8-r2", "q-8"],
      visit: {
        status: "completed",
        offsetDays: -20,
        feasibility: "feasible",
        lat: 19.076,
        lng: 72.8777,
        findings: "Purlin spacing verified for non-penetrating standing seam clamps.",
        scope: "60kW Solar EPC with Revision R2 optimized inverter configuration.",
      },
    },
    {
      key: "enq-24",
      daysAgo: 22,
      stage: "quoted",
      priority: "high",
      source: "referral",
      subSource: "Existing Client Word-of-Mouth",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      custIdx: 0,
      subject: "Cascade Branch Office — Lithium Battery Rack Supply",
      category: "battery",
      engagement: "sale",
      estVal: 5_20_000,
      svReq: false,
      bant: { budgetStatus: "confirmed", authority: "procurement", needClarity: "clear", timeline: "this_month" },
      tags: ["Repeat Customer"],
      ownerIdx: 2,
      quoteKeys: ["q-16"],
    },
    {
      key: "enq-25",
      daysAgo: 7,
      stage: "quoted",
      priority: "high",
      source: "website",
      subSource: "Solar Landing Page",
      parentSystem: "Company Website",
      extRef: "WEB-2026-4425",
      parentAck: true,
      ackStatus: "skipped_by_parent",
      ackChannel: "parent_system",
      custIdx: 1,
      subject: "Meridian Warehouse — 15kW Rooftop Solar Proposal",
      category: "solar",
      engagement: "epc",
      estVal: 7_80_000,
      svReq: true,
      bant: { budgetStatus: "confirmed", authority: "decision_maker", needClarity: "clear", timeline: "this_month" },
      tags: ["Commercial"],
      ownerIdx: 1,
      quoteKeys: ["q-17"],
    },

    // --- CLOSED: LOST & DISQUALIFIED (Loss Reason Intelligence!) ---
    {
      key: "enq-26",
      daysAgo: 68,
      stage: "lost",
      priority: "high",
      source: "campaign",
      subSource: "Meta Lead Ads",
      campaign: "Solar Summer Promo",
      utmSource: "facebook",
      utmMedium: "cpc",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      prospect: { name: "Raghavendra Rao", company: "Rao Plastics", phone: "+91 98450 77126", email: "raghav@raoplastics.example", city: "Peenya", state: "Karnataka" },
      subject: "25kW Factory Solar Rooftop",
      category: "solar",
      engagement: "epc",
      estVal: 11_50_000,
      svReq: true,
      bant: { budgetStatus: "tight", authority: "decision_maker", needClarity: "clear", timeline: "this_quarter", competitor: "Local Unbranded EPC" },
      tags: ["Commercial"],
      ownerIdx: 1,
      lostReason: "Price / budget mismatch",
    },
    {
      key: "enq-27",
      daysAgo: 55,
      stage: "lost",
      priority: "medium",
      source: "marketplace",
      subSource: "JustDial Verified Lead",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "phone",
      prospect: { name: "Arvind Kumar", company: "AK Printers", phone: "+91 98450 77127", email: "arvind@akprinters.example", city: "Bengaluru", state: "Karnataka" },
      subject: "15kVA 3-Phase UPS Supply",
      category: "ups",
      engagement: "sale",
      estVal: 2_90_000,
      svReq: false,
      bant: { budgetStatus: "estimated", authority: "decision_maker", needClarity: "clear", timeline: "this_month", competitor: "Competitor X" },
      tags: ["Commercial"],
      ownerIdx: 2,
      lostReason: "Went with competitor",
    },
    {
      key: "enq-28",
      daysAgo: 41,
      stage: "lost",
      priority: "medium",
      source: "social_media",
      subSource: "Facebook Messenger",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "whatsapp",
      prospect: { name: "Sunita Hegde", company: "Hegde Apartments", phone: "+91 98450 77128", email: "sunita@hegde.example", city: "Mangaluru", state: "Karnataka" },
      subject: "20kW Apartment Common-Area Solar",
      category: "solar",
      engagement: "epc",
      estVal: 9_80_000,
      svReq: true,
      bant: { budgetStatus: "estimated", authority: "influencer", needClarity: "clear", timeline: "later" },
      tags: ["Residential"],
      ownerIdx: 0,
      lostReason: "Site not technically feasible",
      visit: {
        status: "completed",
        offsetDays: -43,
        feasibility: "not_feasible",
        lat: 12.9141,
        lng: 74.856,
        findings: "Adjacent 14-storey tower casts 70% shade from 10 AM to 4 PM; generation yield < 45%.",
        scope: "Not recommended for solar PV; advised grid-tied UPS instead.",
      },
    },
    {
      key: "enq-29",
      daysAgo: 31,
      stage: "lost",
      priority: "low",
      source: "walk_in",
      subSource: "Showroom Visit",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "in_person",
      prospect: { name: "Karthik Nair", company: "Nair Cafe", phone: "+91 98450 77129", email: "karthik@naircafe.example", city: "Bengaluru", state: "Karnataka" },
      subject: "5kVA Backup Inverter for Cafe",
      category: "inverter",
      engagement: "sale",
      estVal: 95_000,
      svReq: false,
      bant: { budgetStatus: "tight", authority: "decision_maker", needClarity: "exploring", timeline: "later" },
      tags: ["Commercial"],
      ownerIdx: 2,
      lostReason: "Project postponed / on hold",
    },
    {
      key: "enq-30",
      daysAgo: 19,
      stage: "disqualified",
      priority: "low",
      source: "marketplace",
      subSource: "Unverified Portal Inquiry",
      parentAck: false,
      ackStatus: "sent",
      ackChannel: "phone",
      prospect: { name: "Test Bot Inquiry", company: "Unknown", phone: "+91 90000 00099", email: "spam@invalid.example", city: "Bengaluru", state: "Karnataka" },
      subject: "Bulk Solar Panels Free Sample Request",
      category: "solar",
      engagement: "sale",
      estVal: 0,
      svReq: false,
      bant: { budgetStatus: "unknown", authority: "unknown", needClarity: "vague", timeline: "unknown" },
      tags: [],
      ownerIdx: 1,
      lostReason: "Spam / invalid contact",
    },
  ];

  for (let i = 0; i < enquiryDefs.length; i++) {
    const ed = enquiryDefs[i]!;
    const enqId = tid(`ims:enq:${ed.key}`);
    const createdDate = addDays(IMS_TODAY, -ed.daysAgo);
    const enqNo = formatDocNo(biz, "ENQ", createdDate, i + 1);
    const custParty = ed.custIdx !== undefined ? IMS_CUSTOMERS[ed.custIdx % IMS_CUSTOMERS.length]! : null;
    const cName = custParty ? custParty.contact : ed.prospect!.name;
    const cCompany = custParty ? custParty.name : ed.prospect!.company;
    const cPhone = custParty ? custParty.mobile : ed.prospect!.phone;
    const cEmail = custParty ? custParty.email : ed.prospect!.email;
    const cCity = custParty ? custParty.city : ed.prospect!.city;
    const cState = custParty ? custParty.state : ed.prospect!.state;
    const cGstin = custParty ? custParty.gstin : null;

    const owner = ed.ownerIdx !== null ? fieldStaff[ed.ownerIdx % fieldStaff.length]! : null;
    const primaryQuoteKey = ed.quoteKeys?.[0];
    const primaryQuote = primaryQuoteKey ? seededQuotes.get(primaryQuoteKey) ?? null : null;

    const scoreInfo = computeLeadScore(
      {
        customerPhone: cPhone,
        customerEmail: cEmail,
        customerCompany: cCompany,
        customerCity: cCity,
        estimatedValue: ed.estVal,
        priority: ed.priority,
        source: ed.source,
        ackStatus: ed.ackStatus,
        stage: ed.stage,
        bant: ed.bant,
        analysisNotes: ed.stage !== "new" ? "Initial technical and commercial requirement reviewed with customer." : null,
        activityCount: ed.stage === "new" ? 1 : 4,
        siteVisitCount: ed.visit ? 1 : 0,
        latestVisitFeasibility: ed.visit?.feasibility ?? null,
        hasQuotation: Boolean(primaryQuote),
      },
      enquirySettings,
    );

    const ackSlaDueAt =
      ed.ackSlaOffsetMin !== undefined
        ? offsetMinutesFromNow(ed.ackSlaOffsetMin)
        : mysqlDt(createdDate, 11, 0);
    const ackAt = ed.ackStatus === "sent" || ed.ackStatus === "skipped_by_parent" ? mysqlDt(createdDate, 10, 42) : null;
    const nextFollowUpAt =
      ed.followUpOffsetDays !== undefined && ed.stage !== "quoted" && ed.stage !== "lost" && ed.stage !== "disqualified"
        ? mysqlDt(addDays(IMS_TODAY, ed.followUpOffsetDays), 11, 30)
        : null;
    const isClosed = ed.stage === "quoted" || ed.stage === "lost" || ed.stage === "disqualified";

    await exec(
      conn,
      `INSERT INTO ims_enquiries
         (id, tenant_id, enquiry_no, stage, priority, temperature, lead_score,
          source, sub_source, campaign_name, utm_source, utm_medium, parent_system, external_ref_id,
          parent_acknowledged, ack_status, ack_channel, ack_at, ack_by, ack_note, ack_sla_due_at,
          party_id, customer_name, customer_company, customer_phone, customer_phone_norm, customer_email,
          customer_city, customer_state, customer_address, customer_gstin,
          subject, category, engagement, requirements, analysis_notes, estimated_value, expected_close_date,
          site_visit_required, bant_json, tags_json,
          owner_user_id, owner_name, next_follow_up_at, next_action, last_contacted_at,
          activity_count, site_visit_count,
          primary_quotation_id, primary_quote_no, closed_at, closed_by, lost_reason, lost_notes,
          created_by_user_id, created_by_name, created_at)
       VALUES
         (:id, :t, :enqNo, :stage, :prio, :temp, :score,
          :source, :subSource, :campaign, :utmSource, :utmMedium, :parentSystem, :extRef,
          :parentAck, :ackStatus, :ackChannel, :ackAt, :ackBy, :ackNote, :ackSlaDueAt,
          :partyId, :cName, :cCompany, :cPhone, :cPhoneNorm, :cEmail,
          :cCity, :cState, :cAddr, :cGstin,
          :subject, :cat, :eng, :req, :analysis, :estVal, :expClose,
          :svReq, :bantJson, :tagsJson,
          :ownerId, :ownerName, :nextFu, :nextAct, :lastContact,
          :actCount, :svCount,
          :pqId, :pqNo, :closedAt, :closedBy, :lostReason, :lostNotes,
          :uid, :uname, :createdAt)`,
      {
        id: enqId,
        t,
        enqNo,
        stage: ed.stage,
        prio: ed.priority,
        temp: scoreInfo.temperature,
        score: scoreInfo.score,
        source: ed.source,
        subSource: ed.subSource,
        campaign: ed.campaign ?? null,
        utmSource: ed.utmSource ?? null,
        utmMedium: ed.utmMedium ?? null,
        parentSystem: ed.parentSystem ?? null,
        extRef: ed.extRef ?? null,
        parentAck: ed.parentAck ? 1 : 0,
        ackStatus: ed.ackStatus,
        ackChannel: ed.ackChannel,
        ackAt,
        ackBy: ackAt ? (ed.parentAck ? ed.parentSystem ?? "Parent System" : owner?.name ?? OWNER_NAME) : null,
        ackNote: ed.parentAck
          ? `Already acknowledged by ${ed.parentSystem ?? "Parent System"}`
          : ed.ackStatus === "sent"
            ? `Instant acknowledgement dispatched via ${ed.ackChannel}`
            : ed.ackStatus === "failed"
              ? "SMTP delivery bounced — please retry via WhatsApp or Phone"
              : null,
        ackSlaDueAt,
        partyId: custParty ? partyId(custParty.key) : null,
        cName,
        cCompany,
        cPhone,
        cPhoneNorm: normalizePhoneDigits(cPhone),
        cEmail,
        cCity,
        cState,
        cAddr: `${cCity}, ${cState}`,
        cGstin,
        subject: ed.subject,
        cat: ed.category,
        eng: ed.engagement,
        req: `Customer enquired via ${ed.source} (${ed.subSource}) for ${ed.subject}. Expected timeline: ${ed.bant.timeline ?? "this_month"}.`,
        analysis: ed.stage !== "new" ? `Reviewed electrical load, commercial budget (${ed.bant.budgetStatus ?? "estimated"}), and execution feasibility.` : null,
        estVal: ed.estVal,
        expClose: addDays(createdDate, 21),
        svReq: ed.svReq ? 1 : 0,
        bantJson: JSON.stringify(ed.bant),
        tagsJson: JSON.stringify(ed.tags),
        ownerId: owner?.userId ?? null,
        ownerName: owner?.name ?? null,
        nextFu: nextFollowUpAt,
        nextAct: nextFollowUpAt ? "Follow-up call & finalize commercial proposal" : null,
        lastContact: ackAt ?? (ed.daysAgo > 0 ? mysqlDt(createdDate, 11, 15) : null),
        actCount: ed.stage === "new" ? 1 : ed.visit ? 4 : 3,
        svCount: ed.visit ? 1 : 0,
        pqId: primaryQuote?.id ?? null,
        pqNo: primaryQuote?.quoteNo ?? null,
        closedAt: isClosed ? mysqlDt(addDays(createdDate, Math.min(ed.daysAgo, 4)), 16, 30) : null,
        closedBy: isClosed ? owner?.name ?? OWNER_NAME : null,
        lostReason: ed.lostReason ?? null,
        lostNotes: ed.lostReason ? `Recorded during closure review: ${ed.lostReason}` : null,
        uid: ownerUserId,
        uname: OWNER_NAME,
        createdAt: mysqlDt(createdDate, 10, 15),
      },
    );
    bump("enquiries");

    // Seed Activities timeline for each enquiry
    const actBase = [
      {
        suffix: "a1",
        kind: "note",
        dir: "inbound",
        outcome: "connected",
        summary: `Enquiry captured from ${ed.source} (${ed.subSource})`,
        details: ed.parentAck ? `Parent system (${ed.parentSystem}) already sent thank-you acknowledgement.` : "Queued for acknowledgement SLA.",
        dt: mysqlDt(createdDate, 10, 15),
      },
    ];
    if (ed.ackStatus === "sent" || ed.ackStatus === "skipped_by_parent") {
      actBase.push({
        suffix: "a2",
        kind: "acknowledgement",
        dir: "outbound",
        outcome: "sent",
        summary: ed.parentAck ? `Marked acknowledged by parent system (${ed.parentSystem})` : `Sent acknowledgement via ${ed.ackChannel}`,
        details: `Reference ${enqNo} shared with ${cName}.`,
        dt: mysqlDt(createdDate, 10, 42),
      });
    }
    if (ed.stage !== "new" && ed.stage !== "acknowledged") {
      actBase.push({
        suffix: "a3",
        kind: i % 2 === 0 ? "call" : "whatsapp",
        dir: "outbound",
        outcome: ed.svReq ? "site_visit_agreed" : "interested",
        summary: `Discovery discussion with ${cName} (${cCompany})`,
        details: `Confirmed requirement: ${ed.subject}. Budget status: ${ed.bant.budgetStatus ?? "estimated"}.`,
        dt: mysqlDt(addDays(createdDate, Math.min(ed.daysAgo, 1)), 15, 20),
      });
    }
    if (primaryQuote) {
      actBase.push({
        suffix: "a4",
        kind: "quote_link",
        dir: "outbound",
        outcome: "completed",
        summary: `Raised & linked closing quotation ${primaryQuote.quoteNo}`,
        details: `Enquiry closed as Quoted with primary quotation ${primaryQuote.quoteNo}.`,
        dt: mysqlDt(addDays(createdDate, Math.min(ed.daysAgo, 3)), 16, 30),
      });
    }

    for (const a of actBase) {
      await exec(
        conn,
        `INSERT INTO ims_enquiry_activities
           (id, tenant_id, enquiry_id, kind, direction, outcome, summary, details, actor_user_id, actor_name, created_at)
         VALUES
           (:id, :t, :eid, :kind, :dir, :outcome, :summary, :details, :uid, :uname, :dt)`,
        {
          id: tid(`ims:enq-act:${ed.key}:${a.suffix}`),
          t,
          eid: enqId,
          kind: a.kind,
          dir: a.dir,
          outcome: a.outcome,
          summary: a.summary,
          details: a.details,
          uid: owner?.userId ?? ownerUserId,
          uname: owner?.name ?? OWNER_NAME,
          dt: a.dt,
        },
      );
      bump("enquiry_activities");
    }

    // Seed Site Visit (+ optional synced ims_field_tasks task in Onsite Track!)
    if (ed.visit) {
      const vDate = addDays(IMS_TODAY, ed.visit.offsetDays);
      let fieldTaskId: string | null = null;
      if (ed.visit.syncFieldTask) {
        fieldTaskId = tid(`ims:enq-ftask:${ed.key}`);
        await exec(
          conn,
          `INSERT INTO ims_field_tasks
             (id, tenant_id, title, task_type, status, priority, assignee_user_id, assignee_name, party_id, party_name, site_address, due_on, notes, created_by, created_by_name)
           VALUES
             (:id, :t, :title, 'visit', :status, :prio, :assignTo, :assignName, :pid, :pname, :addr, :dueDate, :notes, :uid, :uname)`,
          {
            id: fieldTaskId,
            t,
            title: `Site Survey — ${enqNo} (${cCompany})`,
            status: ed.visit.status === "in_progress" ? "in_progress" : "open",
            prio: ed.priority === "urgent" ? "urgent" : ed.priority === "high" ? "high" : "normal",
            assignTo: owner?.userId ?? ownerUserId,
            assignName: owner?.name ?? OWNER_NAME,
            pid: custParty ? partyId(custParty.key) : null,
            pname: cCompany,
            addr: `${cCity}, ${cState}`,
            dueDate: vDate,
            notes: `Auto-synced from Enquiry ${enqNo}: ${ed.subject}`,
            uid: ownerUserId,
            uname: OWNER_NAME,
          },
        );
        bump("field_tasks");
      }

      await exec(
        conn,
        `INSERT INTO ims_enquiry_site_visits
           (id, tenant_id, enquiry_id, status, scheduled_at, visited_at,
            assigned_user_id, assigned_user_name, site_address, city, lat, lng,
            contact_person, contact_phone, feasibility, findings, measurements_json,
            recommended_scope, photo_note, field_task_id, created_by_user_id, created_by_name)
         VALUES
           (:id, :t, :eid, :status, :schedAt, :visAt,
            :uid, :uname, :addr, :city, :lat, :lng,
            :cPerson, :cPhone, :feas, :findings, :measJson,
            :scope, :photoNote, :ftId, :cUid, :cUname)`,
        {
          id: tid(`ims:enq-visit:${ed.key}`),
          t,
          eid: enqId,
          status: ed.visit.status,
          schedAt: mysqlDt(vDate, 11, 0),
          visAt: ed.visit.status === "completed" ? mysqlDt(vDate, 13, 30) : null,
          uid: owner?.userId ?? ownerUserId,
          uname: owner?.name ?? OWNER_NAME,
          addr: `${cCompany}, ${cCity}, ${cState}`,
          city: cCity,
          lat: ed.visit.lat ?? 12.9716,
          lng: ed.visit.lng ?? 77.5946,
          cPerson: cName,
          cPhone,
          feas: ed.visit.feasibility,
          findings: ed.visit.findings ?? null,
          measJson: JSON.stringify([
            { label: "Available Area", value: "3,400 sq.ft" },
            { label: "Sanctioned Load", value: "65 kW (3-Phase)" },
            { label: "Cable Run to LT Panel", value: "18 meters" },
          ]),
          scope: ed.visit.scope ?? null,
          photoNote: ed.visit.status === "completed" ? "Roof panorama, LT panel & earthing pit photos verified." : null,
          ftId: fieldTaskId,
          cUid: ownerUserId,
          cUname: OWNER_NAME,
        },
      );
      bump("enquiry_site_visits");
    }

    // Link quotations bidirectionally (ims_enquiry_quotations + ims_quotations.enquiry_id)
    if (ed.quoteKeys?.length) {
      for (let qi = 0; qi < ed.quoteKeys.length; qi++) {
        const qk = ed.quoteKeys[qi]!;
        const qObj = seededQuotes.get(qk);
        if (!qObj) continue;
        await exec(
          conn,
          `INSERT INTO ims_enquiry_quotations (id, tenant_id, enquiry_id, quotation_id, quote_no, is_primary, linked_by)
           VALUES (:id, :t, :eid, :qid, :qno, :isPrim, :by)`,
          {
            id: tid(`ims:enq-qlink:${ed.key}:${qk}`),
            t,
            eid: enqId,
            qid: qObj.id,
            qno: qObj.quoteNo,
            isPrim: qi === 0 ? 1 : 0,
            by: owner?.name ?? OWNER_NAME,
          },
        );
        await exec(
          conn,
          `UPDATE ims_quotations SET enquiry_id = :eid, enquiry_no = :eno WHERE tenant_id = :t AND id = :qid`,
          { t, eid: enqId, eno: enqNo, qid: qObj.id },
        );
        bump("enquiry_quotations");
      }
    }
  }

  // 5. Seed Item Serials (4 serialized SKUs × 12 serials = 48 serials across in_stock/issued/returned/damaged)
  const serialItems = items.slice(0, 4);
  const serialStatuses = ["in_stock", "in_stock", "in_stock", "in_stock", "in_stock", "in_stock", "issued", "issued", "issued", "issued", "returned", "damaged"] as const;
  for (let si = 0; si < serialItems.length; si++) {
    const it = serialItems[si]!;
    await exec(conn, `UPDATE ims_items SET track_serials = 1 WHERE tenant_id = :t AND id = :id`, { t, id: it.id });
    for (let k = 0; k < serialStatuses.length; k++) {
      const st = serialStatuses[k]!;
      const serialNo = `JTX-${String(it.sku || "SKU").replace(/[^A-Z0-9]/gi, "").slice(0, 8).toUpperCase()}-26${String(si + 1)}${String(k + 1).padStart(3, "0")}`;
      await exec(
        conn,
        `INSERT INTO ims_item_serials (id, tenant_id, item_id, serial_no, status, purchase_price, notes, created_by)
         VALUES (:id, :t, :itemId, :serialNo, :status, :price, :notes, :uid)`,
        {
          id: tid(`ims:serial:${si}:${k}`),
          t,
          itemId: it.id,
          serialNo,
          status: st,
          price: Number(it.cost_price ?? 1500),
          notes: st === "damaged" ? "Transit dent noticed at inward QC" : st === "returned" ? "Customer RMA replacement unit" : null,
          uid: ownerUserId,
        },
      );
      bump("item_serials");
    }
  }

  // 6. Seed Recurring Invoice Profiles (5 profiles: active / paused / completed)
  const recurDefs = [
    { key: "rec-1", custIdx: 0, name: "Cascade Monthly UPS AMC Retainer", status: "active", startDaysAgo: 85, nextOffset: 5, runs: 3 },
    { key: "rec-2", custIdx: 1, name: "Meridian Retail Lighting Maintenance", status: "active", startDaysAgo: 62, nextOffset: 12, runs: 2 },
    { key: "rec-3", custIdx: 2, name: "BluePeak Solar Monitoring & Cleaning", status: "active", startDaysAgo: 45, nextOffset: 0, runs: 2 },
    { key: "rec-4", custIdx: 3, name: "Northwind Hospital Quarterly Audit", status: "paused", startDaysAgo: 75, nextOffset: 20, runs: 1 },
    { key: "rec-5", custIdx: 4, name: "Q3 Short-Term Commissioning Retainer", status: "completed", startDaysAgo: 88, nextOffset: -5, runs: 3 },
  ];
  for (let i = 0; i < recurDefs.length; i++) {
    const rd = recurDefs[i]!;
    const cust = IMS_CUSTOMERS[rd.custIdx % IMS_CUSTOMERS.length]!;
    const inv = issuedInvoices[i % Math.max(1, issuedInvoices.length)];
    await exec(
      conn,
      `INSERT INTO ims_recurring_invoices
         (id, tenant_id, profile_name, status, frequency, repeat_every, start_on, next_run_on, end_on, auto_issue,
          customer_id, customer_name, customer_gstin, customer_address, customer_mobile, place_of_supply, intra_state,
          \`lines\`, round_to_rupee, payment_terms_days, account_manager_id, account_manager_name,
          last_run_on, last_invoice_id, last_invoice_no, run_count, created_by, created_by_name)
       VALUES
         (:id, :t, :name, :status, 'months', 1, :startOn, :nextRun, :endOn, 1,
          :cid, :cname, :gstin, :addr, :mob, :pos, :intra,
          :lines, 1, :terms, :uid, :uname,
          :lastRun, :lastInvId, :lastInvNo, :runs, :uid, :uname)`,
      {
        id: tid(`ims:recur:${rd.key}`),
        t,
        name: rd.name,
        status: rd.status,
        startOn: addDays(IMS_TODAY, -rd.startDaysAgo),
        nextRun: addDays(IMS_TODAY, rd.nextOffset),
        endOn: rd.status === "completed" ? addDays(IMS_TODAY, -2) : null,
        cid: partyId(cust.key),
        cname: cust.name,
        gstin: cust.gstin,
        addr: `${cust.city}, ${cust.state}`,
        mob: cust.mobile,
        pos: cust.state,
        intra: cust.stateCode === "29" ? 1 : 0,
        lines: JSON.stringify([{ name: rd.name, hsn: "9987", unit: "Month", qty: 1, rate: 25_000 + i * 7500, discountPct: 0, gstRate: 18 }]),
        terms: cust.terms,
        uid: ownerUserId,
        uname: OWNER_NAME,
        lastRun: addDays(IMS_TODAY, -15),
        lastInvId: inv?.id ?? null,
        lastInvNo: inv?.doc_no ?? null,
        runs: rd.runs,
      },
    );
    bump("recurring_invoices");
  }

  // 7. Seed Installment Plans & Dunning Runs
  for (let i = 0; i < Math.min(3, issuedInvoices.length); i++) {
    const inv = issuedInvoices[i]!;
    const planId = tid(`ims:inst-plan:${i}`);
    const total = Math.max(30_000, Number(inv.grand_total || 90_000));
    const part = Math.round((total / 3) * 100) / 100;
    const isComplete = i === 2;
    await exec(
      conn,
      `INSERT INTO ims_installment_plans (id, tenant_id, invoice_id, label, status, created_by, created_by_name)
       VALUES (:id, :t, :invId, :label, :status, :uid, :uname)`,
      {
        id: planId,
        t,
        invId: inv.id,
        label: `3-Milestone Plan (${inv.doc_no})`,
        status: isComplete ? "completed" : "active",
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    );
    bump("installment_plans");

    const sched = [
      { seq: 1, due: addDays(IMS_TODAY, -45), amt: part, paid: part, status: "paid", label: "Advance (33%)" },
      { seq: 2, due: addDays(IMS_TODAY, -10), amt: part, paid: isComplete ? part : Math.round(part * 0.5), status: isComplete ? "paid" : "overdue", label: "Delivery Milestone (33%)" },
      { seq: 3, due: addDays(IMS_TODAY, 15), amt: Math.round((total - part * 2) * 100) / 100, paid: isComplete ? Math.round((total - part * 2) * 100) / 100 : 0, status: isComplete ? "paid" : "pending", label: "Commissioning Handover (34%)" },
    ];
    for (const sc of sched) {
      await exec(
        conn,
        `INSERT INTO ims_installment_schedule (id, tenant_id, plan_id, seq_no, due_on, amount, amount_paid, status, label)
         VALUES (:id, :t, :planId, :seq, :due, :amt, :paid, :status, :label)`,
        {
          id: tid(`ims:inst-sched:${i}:${sc.seq}`),
          t,
          planId,
          seq: sc.seq,
          due: sc.due,
          amt: sc.amt,
          paid: sc.paid,
          status: sc.status,
          label: sc.label,
        },
      );
      bump("installment_schedule");
    }
  }

  const dunningLevels = [
    { key: "L1_FRIENDLY", label: "Level 1 — Friendly Reminder", tone: "friendly", status: "sent", daysAgo: 25 },
    { key: "L2_FIRM", label: "Level 2 — Firm Payment Notice", tone: "firm", status: "sent", daysAgo: 12 },
    { key: "L3_FINAL", label: "Level 3 — Final Demand Notice", tone: "final", status: "prepared", daysAgo: 3 },
    { key: "L1_FRIENDLY", label: "Level 1 — Friendly Reminder", tone: "friendly", status: "prepared", daysAgo: 1 },
  ];
  for (let i = 0; i < dunningLevels.length; i++) {
    const dl = dunningLevels[i]!;
    const cust = IMS_CUSTOMERS[i % IMS_CUSTOMERS.length]!;
    const inv = issuedInvoices[i % Math.max(1, issuedInvoices.length)];
    await exec(
      conn,
      `INSERT INTO ims_dunning_runs
         (id, tenant_id, customer_id, customer_name, level_key, level_label, letter_tone, total_due, invoice_ids, status, prepared_by, prepared_by_name, prepared_at, notes)
       VALUES
         (:id, :t, :cid, :cname, :lkey, :llabel, :tone, :due, :invIds, :status, :uid, :uname, :prepAt, :notes)`,
      {
        id: tid(`ims:dunning:${i}`),
        t,
        cid: partyId(cust.key),
        cname: cust.name,
        lkey: dl.key,
        llabel: dl.label,
        tone: dl.tone,
        due: Number(inv?.grand_total ?? 85_000),
        invIds: JSON.stringify(inv ? [inv.id] : []),
        status: dl.status,
        uid: ownerUserId,
        uname: OWNER_NAME,
        prepAt: mysqlDt(addDays(IMS_TODAY, -dl.daysAgo), 11, 0),
        notes: `Automated ${dl.label} for overdue receivables`,
      },
    );
    bump("dunning_runs");
  }

  // 8. Seed Corporate Invoice Varieties (proforma, credit_note, debit_note, retainer, progress)
  const corpVarieties: Array<{
    key: string;
    docKind: "proforma" | "credit_note" | "debit_note" | "retainer" | "progress";
    prefix: string;
    daysAgo: number;
    custIdx: number;
    rate: number;
    note: string;
  }> = [
    { key: "pf-1", docKind: "proforma", prefix: "PF", daysAgo: 16, custIdx: 0, rate: 1_25_000, note: "Proforma invoice for advance processing" },
    { key: "cn-1", docKind: "credit_note", prefix: "CN", daysAgo: 23, custIdx: 1, rate: 18_500, note: "Credit note for returned damaged LED batch" },
    { key: "dn-1", docKind: "debit_note", prefix: "DN", daysAgo: 19, custIdx: 2, rate: 14_200, note: "Debit note for additional site trenching works" },
    { key: "ret-1", docKind: "retainer", prefix: "RET", daysAgo: 9, custIdx: 3, rate: 75_000, note: "Project mobilization retainer invoice" },
    { key: "prg-1", docKind: "progress", prefix: "SI", daysAgo: 5, custIdx: 0, rate: 2_40_000, note: "Milestone 2 (60%) progress billing invoice" },
  ];

  for (let i = 0; i < corpVarieties.length; i++) {
    const cv = corpVarieties[i]!;
    const cust = IMS_CUSTOMERS[cv.custIdx % IMS_CUSTOMERS.length]!;
    const docDate = addDays(IMS_TODAY, -cv.daysAgo);
    const docNo = formatDocNo(biz, cv.prefix, docDate, 90 + i);
    const lines = [{ name: cv.note, hsn: "9954", unit: "Lot", qty: 1, rate: cv.rate, discountPct: 0, gstRate: 18 }];
    const intra = cust.stateCode === "29";
    const totals = computeTotals(lines, intra, true);
    const refInv = issuedInvoices[i % Math.max(1, issuedInvoices.length)];

    await exec(
      conn,
      `INSERT INTO ims_invoices
         (id, tenant_id, invoice_no, doc_kind, against_invoice_id, against_invoice_no, status, invoice_date, due_date,
          customer_id, customer_name, customer_gstin, customer_address, customer_mobile, place_of_supply, intra_state, \`lines\`,
          subtotal, discount_total, tax_total, cgst, sgst, igst, round_off, grand_total,
          amount_paid, notes, issued_at, created_by, created_by_name)
       VALUES
         (:id, :t, :docNo, :docKind, :refId, :refNo, 'issued', :docDate, :dueDate,
          :cid, :cname, :gstin, :addr, :mob, :pos, :intra, :lines,
          :sub, :disc, :totTax, :cgst, :sgst, :igst, :roundOff, :grand,
          0, :notes, :issuedAt, :uid, :uname)`,
      {
        id: tid(`ims:corp-inv:${cv.key}`),
        t,
        docNo,
        docKind: cv.docKind,
        refId: cv.docKind === "credit_note" || cv.docKind === "debit_note" ? refInv?.id ?? null : null,
        refNo: cv.docKind === "credit_note" || cv.docKind === "debit_note" ? refInv?.doc_no ?? null : null,
        docDate,
        dueDate: addDays(docDate, cust.terms),
        cid: partyId(cust.key),
        cname: cust.name,
        gstin: cust.gstin,
        addr: `${cust.city}, ${cust.state}`,
        mob: cust.mobile,
        pos: cust.state,
        intra: intra ? 1 : 0,
        lines: JSON.stringify(lines),
        sub: totals.subtotal,
        disc: totals.discountTotal,
        totTax: totals.taxTotal,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        roundOff: totals.roundOff,
        grand: totals.grandTotal,
        notes: cv.note,
        issuedAt: `${docDate} 12:00:00`,
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    );
    bump("corporate_invoices");
  }
}
