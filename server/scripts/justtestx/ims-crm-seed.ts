/**
 * JustTestX IMS CRM suite seeder — high-volume, scenario-dense pack so every CRM
 * screen (Accounts, Contacts, Opportunities, Action Desk, Service, Automation,
 * Customer 360, Enquiries won) looks like a busy dealer pipeline.
 */
import type { PoolConnection } from "mysql2/promise";
import { normalizePhone } from "../../src/ims/crm-logic.js";
import { computeTotals } from "../../src/ims/logic.js";
import { DEFAULT_IMS_MODULE_CONFIGS } from "../../src/ims/module-configs.js";
import { addDays, exec, formatDocNo, q, tid } from "./lib.js";
import {
  IMS_CUSTOMERS,
  IMS_SETTINGS,
  IMS_TODAY,
  IMS_WINDOW_START,
  OWNER_NAME,
  partyId,
  type FieldStaff,
  type ImsParty,
} from "./ims-scenario.js";

type Counts = Record<string, number>;

function mysqlDt(isoDate: string, hh = 10, mm = 30): string {
  return `${isoDate} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
}

function offsetMinutesFromNow(mins: number): string {
  const d = new Date(Date.now() + mins * 60_000);
  return d.toISOString().slice(0, 19).replace("T", " ");
}

const INDUSTRIES = [
  "Fintech",
  "Retail",
  "Logistics",
  "Healthcare",
  "Manufacturing",
  "Education",
  "AgriTech",
  "Media",
  "Electrical Dealer",
  "Contracting",
  "IT Services",
  "Government",
  "Hospitality",
  "Real Estate",
  "Pharma",
  "Automotive",
] as const;

const CITIES: Array<{ city: string; state: string; stateCode: string }> = [
  { city: "Bengaluru", state: "Karnataka", stateCode: "29" },
  { city: "Mysuru", state: "Karnataka", stateCode: "29" },
  { city: "Hubballi", state: "Karnataka", stateCode: "29" },
  { city: "Mangaluru", state: "Karnataka", stateCode: "29" },
  { city: "Mumbai", state: "Maharashtra", stateCode: "27" },
  { city: "Pune", state: "Maharashtra", stateCode: "27" },
  { city: "Chennai", state: "Tamil Nadu", stateCode: "33" },
  { city: "Coimbatore", state: "Tamil Nadu", stateCode: "33" },
  { city: "Hyderabad", state: "Telangana", stateCode: "36" },
  { city: "Ahmedabad", state: "Gujarat", stateCode: "24" },
  { city: "New Delhi", state: "Delhi", stateCode: "07" },
  { city: "Jaipur", state: "Rajasthan", stateCode: "08" },
];

const FIRST = ["Ananya", "Vikram", "Neha", "Rahul", "Priya", "Sanjay", "Meera", "Arjun", "Kavita", "Imran", "Suresh", "Deepa", "Harish", "Nidhi", "Karthik", "Asha", "Ramesh", "Latha", "Omar", "Sister"];
const LAST = ["Rao", "Sethi", "Iyer", "Menon", "Desai", "Kapoor", "Joshi", "Patel", "Nair", "Qureshi", "Balan", "Rajan", "Shah", "Site", "Pixel", "Bright", "Krishnan", "Farooq", "Thomas", "Kumar"];
const ROLES = ["champion", "economic", "technical", "user", "gatekeeper"] as const;
const STAGES = ["qualify", "propose", "negotiate", "verbal_commit", "won", "lost"] as const;
const CHANNELS = ["whatsapp", "phone", "email", "portal", "walk_in", "field"] as const;
const TICKET_STATUSES = ["open", "in_progress", "waiting", "resolved", "closed"] as const;
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
const SOURCES = ["whatsapp", "phone", "website", "email", "referral", "campaign", "partner", "walk_in", "marketplace", "social", "other"] as const;
const LOST_REASONS = ["Price / budget mismatch", "Went with competitor", "Project deferred", "No budget this FY", "Scope changed", "Unresponsive"];

const SOFT_DUP_KEY = "cascade_dup";

/** Extra mid-market + enterprise customers for a dense Accounts book. */
function buildExtraCustomers(): ImsParty[] {
  const names = [
    "Aether Solar EPC",
    "Beacon Hospitals Group",
    "Cedar Malls Pvt Ltd",
    "Delta Warehousing Co",
    "Evergreen Schools Trust",
    "Falcon Auto Components",
    "Glacier Cold Chain",
    "Horizon Hotels India",
    "Indigo Pharma Labs",
    "Jade Realty Developers",
    "Kite Digital Parks",
    "Lotus Co-working Spaces",
    "Maple Textile Mills",
    "Nimbus Cloud DC",
    "Orbit Metro Rail Stores",
    "Prism Glass Works",
    "Quartz Minerals Ltd",
    "Riverfront Convention",
    "Summit Ski Resorts",
    "Tide Marine Services",
    "Umbra Security Systems",
    "Vortex Wind Energy",
    "Willow Senior Care",
    "Xylon Furniture Mart",
    "Yellow Cab Fleet Ops",
    "Zephyr Airport Retail",
    "Acme Switchgear Traders",
    "Bolt Electricals Hubli",
    "Circuit Bazaar Online",
    "Dynasty Lighting Gallery",
    "Ember Kitchen Equipment",
    "Forge Industrial Park",
    "Granite Data Centers",
    "Helix Biotech Campus",
    "Ivory Banquet Halls",
    "Juniper Agro Mandi",
    "Karma Yoga Retreats",
    "Lumen Smart Cities",
    "Monarch Multiplexes",
    "Nova Battery Recycling",
  ];
  return names.map((name, i) => {
    const loc = CITIES[i % CITIES.length]!;
    const key = `xcust${String(i + 1).padStart(2, "0")}`;
    const gstin =
      i % 7 === 0
        ? null
        : `${loc.stateCode}${name.replace(/[^A-Z]/gi, "").slice(0, 5).toUpperCase().padEnd(5, "X")}${String(1000 + i)}F1Z${i % 9}`;
    return {
      key,
      kind: "customer" as const,
      name,
      contact: `${FIRST[i % FIRST.length]} ${LAST[i % LAST.length]}`,
      mobile: `+91 98${String(40000000 + i * 137).slice(0, 8)}`,
      email: `crm.${key}@justtestx.example`,
      gstin,
      city: loc.city,
      state: loc.state,
      stateCode: loc.stateCode,
      creditLimit: 50_000 + (i % 10) * 75_000,
      terms: [7, 15, 21, 30, 45, 60][i % 6]!,
      tags: i % 5 === 0 ? "enterprise,ams" : i % 3 === 0 ? "dealer" : "commercial",
    };
  });
}

export async function seedImsCrmModules(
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
  const ownerPool = fieldStaff.map((s) => s.userId);
  const extraCustomers = buildExtraCustomers();
  const allCustomers: ImsParty[] = [...IMS_CUSTOMERS, ...extraCustomers];

  // ── CRM Settings (all modules on) ─────────────────────────────────────────
  const crmCfg = {
    ...DEFAULT_IMS_MODULE_CONFIGS.crm,
    enabled: true,
    requirePrimaryContactOnHighValue: true,
    requireBuyingCommitteeOnHighValue: true,
    highValueWonContactInr: 100_000,
    hotDealAmountInr: 100_000,
    hotDealProbability: 60,
    atRiskAfterOverdueDays: 30,
    defaultCreateSoOnWon: true,
    serviceSlaHours: 24,
    digestPushEnabled: true,
  };
  await exec(
    conn,
    `UPDATE ims_settings
     SET module_configs_json = JSON_MERGE_PATCH(
       COALESCE(module_configs_json, CAST('{}' AS JSON)),
       CAST(:patch AS JSON)
     )
     WHERE tenant_id = :t`,
    { t, patch: JSON.stringify({ crm: crmCfg }) },
  );
  bump("crm_settings");

  // Soft-duplicate Cascade for merge UI
  const cascade = IMS_CUSTOMERS.find((c) => c.key === "cascade")!;
  await exec(
    conn,
    `INSERT INTO ims_parties
      (id, tenant_id, kind, name, contact_person, mobile, email, gstin, address, city, state, state_code,
       payment_terms_days, credit_limit, opening_balance, tags, notes, active, created_by)
     VALUES
      (:id, :t, 'customer', :name, :contact, :mobile, :email, :gstin, :address, :city, :state, :stateCode,
       :terms, :creditLimit, 0, :tags, 'JustTestX CRM soft-duplicate of Cascade — for merge UI', 1, :userId)
     ON DUPLICATE KEY UPDATE name = VALUES(name), gstin = VALUES(gstin), notes = VALUES(notes), active = 1`,
    {
      id: partyId(SOFT_DUP_KEY),
      t,
      name: "Cascade Fintech Private Limited",
      contact: cascade.contact,
      mobile: cascade.mobile,
      email: cascade.email,
      gstin: cascade.gstin,
      address: `${cascade.city}, ${cascade.state}`,
      city: cascade.city,
      state: cascade.state,
      stateCode: cascade.stateCode,
      terms: cascade.terms,
      creditLimit: 50_000,
      tags: "duplicate,crm",
      userId: ownerUserId,
    },
  );
  bump("crm_soft_dup_party");

  // Extra customer parties
  for (const p of extraCustomers) {
    await exec(
      conn,
      `INSERT INTO ims_parties
        (id, tenant_id, kind, name, contact_person, mobile, email, gstin, address, city, state, state_code,
         payment_terms_days, credit_limit, opening_balance, tags, notes, active, created_by)
       VALUES
        (:id, :t, :kind, :name, :contact, :mobile, :email, :gstin, :address, :city, :state, :stateCode,
         :terms, :creditLimit, 0, :tags, 'JustTestX CRM high-volume account', 1, :userId)
       ON DUPLICATE KEY UPDATE name = VALUES(name), mobile = VALUES(mobile), email = VALUES(email), active = 1`,
      {
        id: partyId(p.key),
        t,
        kind: p.kind,
        name: p.name,
        contact: p.contact,
        mobile: p.mobile,
        email: p.email,
        gstin: p.gstin,
        address: `${p.city}, ${p.state}`,
        city: p.city,
        state: p.state,
        stateCode: p.stateCode,
        terms: p.terms,
        creditLimit: p.creditLimit,
        tags: p.tags,
        userId: ownerUserId,
      },
    );
    bump("crm_extra_parties");
  }

  const forceAtRiskKeys = new Set(["zenith", "netzone", "spark", "xcust05", "xcust12", "xcust21"]);
  const forceChurned = new Set(["cashmh", "xcust28"]);
  const forceProspect = new Set(["pixel", "xcust01", "xcust02", "xcust03", SOFT_DUP_KEY]);
  const parentCascadeId = partyId("cascade");

  const accountKeys = [...allCustomers.map((c) => c.key), SOFT_DUP_KEY];
  for (let i = 0; i < accountKeys.length; i++) {
    const key = accountKeys[i]!;
    const c = key === SOFT_DUP_KEY
      ? { ...cascade, key: SOFT_DUP_KEY, name: "Cascade Fintech Private Limited" }
      : allCustomers.find((x) => x.key === key)!;
    let lifecycle: "prospect" | "active" | "at_risk" | "churned" = "active";
    if (forceChurned.has(key)) lifecycle = "churned";
    else if (forceProspect.has(key)) lifecycle = "prospect";
    else if (forceAtRiskKeys.has(key)) lifecycle = "at_risk";
    const tier: "A" | "B" | "C" = i % 5 === 0 ? "A" : i % 3 === 0 ? "C" : "B";
    await exec(
      conn,
      `INSERT INTO ims_crm_accounts
        (party_id, tenant_id, industry, website, account_tier, parent_party_id, lifecycle_stage,
         annual_revenue, employee_band, notes)
       VALUES
        (:partyId, :t, :industry, :website, :tier, :parentId, :lifecycle, :revenue, :band, :notes)
       ON DUPLICATE KEY UPDATE
         industry = VALUES(industry), website = VALUES(website), account_tier = VALUES(account_tier),
         parent_party_id = VALUES(parent_party_id), lifecycle_stage = VALUES(lifecycle_stage),
         annual_revenue = VALUES(annual_revenue), employee_band = VALUES(employee_band), notes = VALUES(notes)`,
      {
        partyId: partyId(key),
        t,
        industry: INDUSTRIES[i % INDUSTRIES.length],
        website: `https://${key.replace(/_/g, "")}.example`,
        tier,
        parentId: key === SOFT_DUP_KEY || key === "xcust01" ? parentCascadeId : null,
        lifecycle,
        revenue: tier === "A" ? 8_00_00_000 + i * 5_00_000 : tier === "B" ? 1_20_00_000 + i * 2_00_000 : 25_00_000 + i * 50_000,
        band: tier === "A" ? "500+" : tier === "B" ? "50-200" : "1-50",
        notes: `JustTestX CRM · ${lifecycle} · tier ${tier}`,
      },
    );
    bump("crm_accounts");
  }

  // ── Contacts — buying committee for every account ─────────────────────────
  const contactIds = new Map<string, string>();
  const primaryByParty = new Map<string, string>();
  for (let pi = 0; pi < accountKeys.length; pi++) {
    const pKey = accountKeys[pi]!;
    const committeeCount = pKey === "cascade" || pKey === "meridian" || pKey === "govt" ? 5 : 2 + (pi % 3);
    for (let ci = 0; ci < committeeCount; ci++) {
      const role = ROLES[ci % ROLES.length]!;
      const cKey = `ct-${pKey}-${role}-${ci}`;
      const id = tid(`ims:crm:contact:${cKey}`);
      contactIds.set(cKey, id);
      const isPrimary = ci === 0;
      if (isPrimary) primaryByParty.set(pKey, id);
      const phone = `+91 9${String(800000000 + pi * 17 + ci * 3).slice(0, 9)}`;
      await exec(
        conn,
        `INSERT INTO ims_crm_contacts
          (id, tenant_id, party_id, full_name, title, decision_role, phone, phone_norm, email,
           whatsapp_opt_in, is_primary, active, notes, created_by_user_id, created_by_name)
         VALUES
          (:id, :t, :partyId, :name, :title, :role, :phone, :phoneNorm, :email,
           :wa, :primary, :active, :notes, :uid, :uname)
         ON DUPLICATE KEY UPDATE
           full_name = VALUES(full_name), decision_role = VALUES(decision_role),
           is_primary = VALUES(is_primary), active = VALUES(active)`,
        {
          id,
          t,
          partyId: partyId(pKey),
          name: `${FIRST[(pi + ci) % FIRST.length]} ${LAST[(pi * 3 + ci) % LAST.length]}`,
          title:
            role === "economic"
              ? "CFO / Purchase Head"
              : role === "champion"
                ? "Facilities / Ops Lead"
                : role === "technical"
                  ? "IT / Plant Engineer"
                  : role === "gatekeeper"
                    ? "EA / Indent Desk"
                    : "End User",
          role,
          phone,
          phoneNorm: normalizePhone(phone),
          email: `${role}.${pKey}.${ci}@justtestx.example`,
          wa: ci === 3 ? 0 : 1,
          primary: isPrimary ? 1 : 0,
          active: pKey === "cascade" && ci === 4 ? 0 : 1,
          notes: "JustTestX CRM contact",
          uid: ownerUserId,
          uname: OWNER_NAME,
        },
      );
      bump("crm_contacts");
    }
  }

  // ── ERP docs for Document Flow links ──────────────────────────────────────
  const items = await q(
    conn,
    `SELECT id, sku, name, unit, hsn, selling_price AS sell_price, gst_rate FROM ims_items WHERE tenant_id = :t AND active = 1 ORDER BY sku LIMIT 24`,
    { t },
  );
  const quotes = await q(
    conn,
    `SELECT id, quote_no AS doc_no, party_id, status, grand_total, quote_date
     FROM ims_quotations WHERE tenant_id = :t ORDER BY quote_date DESC LIMIT 80`,
    { t },
  );
  const sos = await q(
    conn,
    `SELECT id, so_no AS doc_no, customer_id, status, grand_total, order_date
     FROM ims_sales_orders WHERE tenant_id = :t ORDER BY order_date DESC LIMIT 40`,
    { t },
  );
  const invoices = await q(
    conn,
    `SELECT id, invoice_no AS doc_no, customer_id, status, grand_total, invoice_date, amount_paid
     FROM ims_invoices WHERE tenant_id = :t AND status = 'issued' ORDER BY invoice_date DESC LIMIT 120`,
    { t },
  );
  let enquiries = await q(
    conn,
    `SELECT id, enquiry_no, stage, party_id, subject, estimated_value, owner_user_id, owner_name,
            primary_quotation_id, primary_quote_no, customer_company
     FROM ims_enquiries WHERE tenant_id = :t ORDER BY created_at DESC LIMIT 120`,
    { t },
  );

  // ── Bulk quotations (Quotations CRM tab density) ──────────────────────────
  const quoteStatuses = ["draft", "sent", "approved", "rejected", "sent", "approved"] as const;
  for (let i = 0; i < 48; i++) {
    const cust = allCustomers[i % allCustomers.length]!;
    const daysAgo = 3 + (i % 400);
    const qDate = addDays(IMS_TODAY, -daysAgo);
    const qId = tid(`ims:crm:quote:bulk:${i}`);
    const quoteNo = formatDocNo(biz, "QT", qDate, 100 + i);
    const it1 = items[i % Math.max(1, items.length)];
    const it2 = items[(i + 5) % Math.max(1, items.length)];
    const lines = [
      {
        itemId: it1?.id ?? null,
        sku: String(it1?.sku ?? "SKU"),
        name: String(it1?.name ?? "LED Panel"),
        hsn: String(it1?.hsn ?? "9405"),
        unit: String(it1?.unit ?? "pcs"),
        qty: 8 + (i % 20),
        rate: Number(it1?.sell_price ?? 2500),
        discountPct: i % 4 === 0 ? 5 : 0,
        gstRate: Number(it1?.gst_rate ?? 18),
      },
      {
        itemId: it2?.id ?? null,
        sku: String(it2?.sku ?? "SKU2"),
        name: String(it2?.name ?? "Cable"),
        hsn: String(it2?.hsn ?? "8544"),
        unit: String(it2?.unit ?? "coil"),
        qty: 2 + (i % 8),
        rate: Number(it2?.sell_price ?? 4800),
        discountPct: 0,
        gstRate: Number(it2?.gst_rate ?? 18),
      },
    ];
    const intra = cust.stateCode === "29";
    const totals = computeTotals(lines, intra, true);
    const status = quoteStatuses[i % quoteStatuses.length]!;
    await exec(
      conn,
      `INSERT INTO ims_quotations
        (id, tenant_id, quote_no, revision, parent_quote_id, category, engagement, status,
         quote_date, valid_until, follow_up_date, party_id, customer_name, customer_company,
         customer_city, customer_state, customer_gstin, customer_phone, customer_email, customer_address,
         subtotal, discount_total, taxable, cgst, sgst, igst, total_gst, buyback_less, round_off, grand_total,
         lines_json, extra_charge_json, display_json, notes, history_json,
         prepared_by, prepared_by_phone, prepared_by_email, created_by_user_id, approval_token,
         finance_sent, approved_at, approved_by, rejected_at, rejected_by)
       VALUES
        (:id, :t, :quoteNo, 1, NULL, :cat, :eng, :status,
         :qDate, :validUntil, :followUp, :partyId, :cName, :cCompany,
         :cCity, :cState, :cGstin, :cPhone, :cEmail, :cAddr,
         :subtotal, :disc, :taxable, :cgst, :sgst, :igst, :totalGst, 0, :roundOff, :grandTotal,
         :linesJson, '[]', '{}', :notes, '[]',
         :prepBy, :prepPhone, :prepEmail, :uid, :token,
         0, :appAt, :appBy, :rejAt, :rejBy)
       ON DUPLICATE KEY UPDATE status = VALUES(status), grand_total = VALUES(grand_total)`,
      {
        id: qId,
        t,
        quoteNo,
        cat: ["solar", "ups", "lighting", "networking", "switchgear"][i % 5],
        eng: i % 3 === 0 ? "epc" : "sale",
        status,
        qDate,
        validUntil: addDays(qDate, 15),
        followUp: status === "sent" ? addDays(IMS_TODAY, i % 2 === 0 ? -1 : 2) : null,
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
        roundOff: totals.roundOff,
        grandTotal: totals.grandTotal,
        linesJson: JSON.stringify(lines),
        notes: "JustTestX CRM bulk quotation",
        prepBy: OWNER_NAME,
        prepPhone: IMS_SETTINGS.phone,
        prepEmail: IMS_SETTINGS.email,
        uid: ownerUserId,
        token: tid(`ims:crm:qtoken:${i}`).replace(/-/g, "").slice(0, 32),
        appAt: status === "approved" ? mysqlDt(addDays(qDate, 2), 14, 0) : null,
        appBy: status === "approved" ? OWNER_NAME : null,
        rejAt: status === "rejected" ? mysqlDt(addDays(qDate, 3), 11, 0) : null,
        rejBy: status === "rejected" ? "Customer" : null,
      },
    );
    bump("crm_quotations");
    quotes.push({ id: qId, doc_no: quoteNo, party_id: partyId(cust.key), status, grand_total: totals.grandTotal, quote_date: qDate });
  }

  // ── Action Desk open enquiries (ack / follow-up / today) ──────────────────
  for (let i = 0; i < 36; i++) {
    const cust = allCustomers[i % allCustomers.length]!;
    const daysAgo = i < 8 ? i : 4 + (i % 60);
    const created = addDays(IMS_TODAY, -daysAgo);
    const enqId = tid(`ims:crm:enq:desk:${i}`);
    const enqNo = formatDocNo(biz, "ENQ", created, 200 + i);
    const stage =
      i < 6 ? "new" : i < 12 ? "acknowledged" : i < 18 ? "followup" : i < 24 ? "analyzing" : i < 30 ? "site_visit_scheduled" : "quoted";
    const ackStatus = i < 4 ? "pending" : i === 5 ? "failed" : "sent";
    const ackSla =
      i < 3 ? offsetMinutesFromNow(-45 - i * 10) : i < 6 ? offsetMinutesFromNow(20 + i) : mysqlDt(created, 12, 0);
    const followUp =
      stage === "quoted"
        ? null
        : i % 3 === 0
          ? mysqlDt(addDays(IMS_TODAY, -1 - (i % 4)), 11, 0)
          : i % 3 === 1
            ? mysqlDt(IMS_TODAY, 15, 0)
            : mysqlDt(addDays(IMS_TODAY, 2 + (i % 5)), 11, 0);
    const owner = fieldStaff[i % fieldStaff.length]!;
    await exec(
      conn,
      `INSERT INTO ims_enquiries
        (id, tenant_id, enquiry_no, stage, priority, temperature, lead_score,
         source, sub_source, ack_status, ack_channel, ack_at, ack_sla_due_at,
         party_id, customer_name, customer_company, customer_phone, customer_phone_norm, customer_email,
         customer_city, customer_state, subject, category, engagement, requirements, estimated_value,
         site_visit_required, owner_user_id, owner_name, next_follow_up_at, next_action,
         activity_count, site_visit_count, created_by_user_id, created_by_name, created_at)
       VALUES
        (:id, :t, :enqNo, :stage, :prio, :temp, :score,
         :source, :sub, :ackStatus, :ackChannel, :ackAt, :ackSla,
         :partyId, :cName, :cCompany, :cPhone, :cPhoneNorm, :cEmail,
         :cCity, :cState, :subject, :cat, :eng, :req, :estVal,
         :svReq, :ownerId, :ownerName, :nextFu, :nextAct,
         :actCount, 0, :uid, :uname, :createdAt)
       ON DUPLICATE KEY UPDATE stage = VALUES(stage), ack_status = VALUES(ack_status), next_follow_up_at = VALUES(next_follow_up_at)`,
      {
        id: enqId,
        t,
        enqNo,
        stage,
        prio: PRIORITIES[i % PRIORITIES.length],
        temp: i % 4 === 0 ? "hot" : i % 3 === 0 ? "warm" : "cold",
        score: 35 + (i % 55),
        source: SOURCES[i % SOURCES.length],
        sub: "JustTestX CRM desk seed",
        ackStatus,
        ackChannel: CHANNELS[i % CHANNELS.length],
        ackAt: ackStatus === "sent" ? mysqlDt(created, 10, 20) : null,
        ackSla,
        partyId: partyId(cust.key),
        cName: cust.contact,
        cCompany: cust.name,
        cPhone: cust.mobile,
        cPhoneNorm: normalizePhone(cust.mobile),
        cEmail: cust.email,
        cCity: cust.city,
        cState: cust.state,
        subject: `${cust.name.split(" ")[0]} — ${["Solar EPC", "UPS refresh", "LED retrofit", "Network core", "Switchgear indent"][i % 5]}`,
        cat: ["solar", "ups", "lighting", "networking", "switchgear"][i % 5],
        eng: i % 2 === 0 ? "epc" : "sale",
        req: "High-volume CRM seed enquiry for Action Desk coverage",
        estVal: 75_000 + (i % 20) * 85_000,
        svReq: i % 4 === 0 ? 1 : 0,
        ownerId: owner.userId,
        ownerName: owner.name,
        nextFu: followUp,
        nextAct: ackStatus === "pending" ? "Send acknowledgement" : "Advance stage / book visit",
        actCount: 1 + (i % 5),
        uid: ownerUserId,
        uname: OWNER_NAME,
        createdAt: mysqlDt(created, 9, 10 + (i % 40)),
      },
    );
    bump("crm_enquiries");
  }
  enquiries = await q(
    conn,
    `SELECT id, enquiry_no, stage, party_id, subject, estimated_value, owner_user_id, owner_name,
            primary_quotation_id, primary_quote_no, customer_company
     FROM ims_enquiries WHERE tenant_id = :t ORDER BY created_at DESC LIMIT 200`,
    { t },
  );

  // ── Opportunities — dense 2-year pipeline (~120) ──────────────────────────
  const seededOpps: Array<{ id: string; key: string; oppNo: string; stage: string; partyId: string }> = [];
  const OPP_COUNT = 120;
  for (let i = 0; i < OPP_COUNT; i++) {
    const cust = allCustomers[i % allCustomers.length]!;
    const stage = STAGES[i % STAGES.length]!;
    // Bias open pipeline heavier for Action Desk
    const stageFinal =
      i < 20
        ? (["qualify", "propose", "negotiate", "verbal_commit"] as const)[i % 4]!
        : i < 35
          ? "verbal_commit"
          : stage;
    const daysAgo = stageFinal === "won" || stageFinal === "lost" ? 40 + (i % 650) : 1 + (i % 90);
    const created = addDays(IMS_TODAY, -daysAgo);
    const closeOffset =
      stageFinal === "won" || stageFinal === "lost"
        ? -(10 + (i % 40))
        : i % 7 === 0
          ? 0
          : i % 5 === 0
            ? -2
            : 3 + (i % 25);
    const amount = 55_000 + (i % 40) * 42_500 + (stageFinal === "verbal_commit" ? 2_00_000 : 0);
    const key = `opp-bulk-${i}`;
    const id = tid(`ims:crm:opp:${key}`);
    const oppNo = formatDocNo(biz, "OPP", created, 50 + i);
    const owner = fieldStaff[i % fieldStaff.length]!;
    const contactId = primaryByParty.get(cust.key) ?? null;
    const quote = quotes[i % Math.max(1, quotes.length)];
    const so = stageFinal === "won" ? sos[i % Math.max(1, sos.length)] : null;
    const inv = stageFinal === "won" ? invoices[i % Math.max(1, invoices.length)] : null;
    const enq = enquiries[i % Math.max(1, enquiries.length)];
    const probability =
      stageFinal === "qualify"
        ? 20
        : stageFinal === "propose"
          ? 40
          : stageFinal === "negotiate"
            ? 60 + (i % 2) * 5
            : stageFinal === "verbal_commit"
              ? 80 + (i % 3) * 5
              : stageFinal === "won"
                ? 100
                : 0;
    const followUpOffset =
      stageFinal === "won" || stageFinal === "lost"
        ? undefined
        : i % 4 === 0
          ? -1 - (i % 5)
          : i % 4 === 1
            ? 0
            : 1 + (i % 6);
    const nextFu =
      followUpOffset !== undefined ? mysqlDt(addDays(IMS_TODAY, followUpOffset), 10 + (i % 6), 15) : null;
    const closeDate = addDays(IMS_TODAY, closeOffset);
    await exec(
      conn,
      `INSERT INTO ims_crm_opportunities
        (id, tenant_id, opp_no, name, stage, party_id, primary_contact_id, enquiry_id, enquiry_no,
         amount, probability, expected_close_date, currency, owner_user_id, owner_name,
         primary_quotation_id, primary_quote_no, sales_order_id, invoice_id,
         next_follow_up_at, next_action, lost_reason, won_at, closed_at, tags_json,
         created_by_user_id, created_by_name, created_at, updated_at)
       VALUES
        (:id, :t, :oppNo, :name, :stage, :partyId, :contactId, :enqId, :enqNo,
         :amount, :prob, :closeDate, 'INR', :ownerId, :ownerName,
         :quoteId, :quoteNo, :soId, :invId,
         :nextFu, :nextAction, :lostReason, :wonAt, :closedAt, :tags,
         :uid, :uname, :createdAt, :updatedAt)
       ON DUPLICATE KEY UPDATE
         stage = VALUES(stage), amount = VALUES(amount), probability = VALUES(probability),
         next_follow_up_at = VALUES(next_follow_up_at), next_action = VALUES(next_action)`,
      {
        id,
        t,
        oppNo,
        name: `${cust.name.split(" ")[0]} — ${["Solar", "UPS", "LED", "LAN", "MCB", "Battery", "EPC"][i % 7]} deal #${i + 1}`,
        stage: stageFinal,
        partyId: partyId(cust.key),
        contactId,
        enqId: stageFinal !== "qualify" ? String(enq?.id ?? null) : null,
        enqNo: stageFinal !== "qualify" ? String(enq?.enquiry_no ?? null) : null,
        amount,
        prob: probability,
        closeDate,
        ownerId: owner.userId,
        ownerName: owner.name,
        quoteId: stageFinal !== "qualify" && quote ? String(quote.id) : null,
        quoteNo: stageFinal !== "qualify" && quote ? String(quote.doc_no) : null,
        soId: so ? String(so.id) : null,
        invId: inv ? String(inv.id) : null,
        nextFu,
        nextAction:
          stageFinal === "verbal_commit"
            ? "Collect PO / Mark Won"
            : stageFinal === "negotiate"
              ? "Counter commercial terms"
              : stageFinal === "propose"
                ? "Walk proposal with champion"
                : stageFinal === "qualify"
                  ? "Confirm budget & authority"
                  : null,
        lostReason: stageFinal === "lost" ? LOST_REASONS[i % LOST_REASONS.length] : null,
        wonAt: stageFinal === "won" ? mysqlDt(closeDate, 16, 0) : null,
        closedAt: stageFinal === "won" || stageFinal === "lost" ? mysqlDt(closeDate, 16, 5) : null,
        tags: JSON.stringify(
          amount >= 100_000 && probability >= 60 && stageFinal !== "won" && stageFinal !== "lost"
            ? ["hot", "JustTestX"]
            : ["JustTestX"],
        ),
        uid: ownerUserId,
        uname: OWNER_NAME,
        createdAt: mysqlDt(created, 9, 15),
        updatedAt: mysqlDt(addDays(created, Math.min(8, daysAgo)), 14, 20),
      },
    );
    bump("crm_opportunities");
    seededOpps.push({ id, key, oppNo, stage: stageFinal, partyId: partyId(cust.key) });

    const actCount = stageFinal === "qualify" ? 2 : 3 + (i % 3);
    for (let ai = 0; ai < actCount; ai++) {
      const kinds = ["note", "call", "whatsapp", "email", "stage"] as const;
      await exec(
        conn,
        `INSERT INTO ims_crm_opportunity_activities
          (id, tenant_id, opportunity_id, kind, direction, summary, details, actor_user_id, actor_name, created_at)
         VALUES
          (:id, :t, :oppId, :kind, 'outbound', :summary, :details, :uid, :uname, :createdAt)`,
        {
          id: tid(`ims:crm:oppact:${key}:${ai}`),
          t,
          oppId: id,
          kind: kinds[ai % kinds.length],
          summary: `CRM activity ${ai + 1} · ${stageFinal}`,
          details: "JustTestX high-volume CRM activity",
          uid: owner.userId,
          uname: owner.name,
          createdAt: mysqlDt(addDays(IMS_TODAY, -Math.max(0, daysAgo - ai)), 10 + ai, 15),
        },
      );
      bump("crm_opp_activities");
    }
  }

  // Promote several quoted enquiries → won
  const quotedEnqs = enquiries.filter((e) => String(e.stage) === "quoted").slice(0, 8);
  const wonOpps = seededOpps.filter((o) => o.stage === "won");
  for (let i = 0; i < Math.min(quotedEnqs.length, wonOpps.length); i++) {
    const enq = quotedEnqs[i]!;
    const wonOpp = wonOpps[i]!;
    await exec(
      conn,
      `UPDATE ims_enquiries
       SET stage = 'won', opportunity_id = :oppId, opportunity_no = :oppNo,
           closed_at = COALESCE(closed_at, :closedAt), closed_by = COALESCE(closed_by, :closedBy),
           next_follow_up_at = NULL, next_action = 'Won deal — see linked opportunity'
       WHERE tenant_id = :t AND id = :id`,
      {
        t,
        id: enq.id,
        oppId: wonOpp.id,
        oppNo: wonOpp.oppNo,
        closedAt: mysqlDt(addDays(IMS_TODAY, -2 - i), 15, 0),
        closedBy: OWNER_NAME,
      },
    );
    bump("crm_enquiry_won");
  }

  // ── Service tickets (~48) ─────────────────────────────────────────────────
  for (let i = 0; i < 48; i++) {
    const cust = allCustomers[i % allCustomers.length]!;
    const status = TICKET_STATUSES[i % TICKET_STATUSES.length]!;
    const daysAgo = i % 25;
    const created = addDays(IMS_TODAY, -daysAgo);
    const slaOffset =
      status === "resolved" || status === "closed"
        ? -1440
        : i % 5 === 0
          ? -60 - i * 3
          : i % 5 === 1
            ? 30
            : 180 + i * 10;
    const assignee = fieldStaff[(i + 1) % fieldStaff.length]!;
    const resolved = status === "resolved" || status === "closed";
    await exec(
      conn,
      `INSERT INTO ims_tickets
        (id, tenant_id, ticket_no, subject, category, priority, status, description, thread,
         raised_by, raised_by_name, assigned_to, assigned_to_name, resolved_at,
         party_id, contact_id, channel, ticket_kind, sla_due_at)
       VALUES
        (:id, :t, :ticketNo, :subject, 'customer_service', :priority, :status, :description, :thread,
         :uid, :uname, :assigneeId, :assigneeName, :resolvedAt,
         :partyId, :contactId, :channel, 'customer', :slaDue)
       ON DUPLICATE KEY UPDATE status = VALUES(status), sla_due_at = VALUES(sla_due_at), ticket_kind = 'customer'`,
      {
        id: tid(`ims:crm:ticket:bulk:${i}`),
        t,
        ticketNo: formatDocNo(biz, "TKC", created, 20 + i),
        subject: `${cust.name.split(" ")[0]} — ${["inverter alarm", "AP offline", "UPS health", "lighting flicker", "delivery delay", "warranty claim", "billing dispute", "spare request"][i % 8]}`,
        priority: PRIORITIES[i % PRIORITIES.length],
        status,
        description: "JustTestX CRM service seed — high volume",
        thread: JSON.stringify([
          { at: mysqlDt(created, 10, 0), by: OWNER_NAME, text: "Ticket logged" },
          {
            at: mysqlDt(created, 11, 0),
            by: assignee.name,
            text: resolved ? "Resolved with customer" : "Engineer assigned",
          },
        ]),
        uid: ownerUserId,
        uname: OWNER_NAME,
        assigneeId: assignee.userId,
        assigneeName: assignee.name,
        resolvedAt: resolved ? mysqlDt(addDays(created, 1), 16, 30) : null,
        partyId: partyId(cust.key),
        contactId: primaryByParty.get(cust.key) ?? null,
        channel: CHANNELS[i % CHANNELS.length],
        slaDue: offsetMinutesFromNow(slaOffset),
      },
    );
    bump("crm_service_tickets");
  }

  // ── Automation rules + dense run history ──────────────────────────────────
  const ruleDefs: Array<{
    key: string;
    name: string;
    trigger: string;
    priority: number;
    actions: Array<Record<string, unknown>>;
    active?: boolean;
  }> = [
    {
      key: "rule-enq-created",
      name: "Notify + RR on new enquiry",
      trigger: "enquiry.created",
      priority: 10,
      actions: [
        ...(ownerPool.length ? [{ kind: "assign_owner", ownerPool }] : []),
        { kind: "notify_inapp", title: "New enquiry", body: "A new lead landed in IMS CRM." },
      ],
    },
    {
      key: "rule-ack-sla",
      name: "Ack SLA breach → in-app alert",
      trigger: "ack.sla_breach",
      priority: 20,
      actions: [{ kind: "notify_inapp", title: "Ack SLA breached", body: "Acknowledge the enquiry now." }],
    },
    {
      key: "rule-followup",
      name: "Overdue follow-up → WhatsApp + alert",
      trigger: "followup.overdue",
      priority: 30,
      actions: [
        { kind: "notify_inapp", title: "Follow-up overdue", body: "Call or WhatsApp the prospect today." },
        { kind: "send_whatsapp_template", reminderKind: "followup", templateKey: "ims.crm.followup" },
      ],
    },
    {
      key: "rule-opp-stage",
      name: "Opp stage change → notify owner",
      trigger: "opportunity.stage_changed",
      priority: 35,
      actions: [
        { kind: "notify_inapp", title: "Opportunity stage changed", body: "Review next action on the deal." },
        { kind: "send_email_template", templateKey: "ims.crm.opp_stage", subject: "Deal stage update" },
      ],
    },
    {
      key: "rule-svc-sla",
      name: "Service SLA breach → ticket + alert",
      trigger: "service.sla_breach",
      priority: 40,
      actions: [
        { kind: "notify_inapp", title: "Service SLA breached", body: "Customer ticket needs attention." },
        { kind: "create_service_ticket", title: "Escalation — SLA breach", channel: "portal" },
      ],
    },
    {
      key: "rule-inv-overdue",
      name: "Invoice overdue → collections nudge",
      trigger: "invoice.overdue",
      priority: 50,
      actions: [
        { kind: "notify_inapp", title: "Invoice overdue", body: "Collect payment or log an AR promise." },
        { kind: "create_field_task", title: "Collections visit / call", body: "Overdue invoice — confirm payment plan." },
        { kind: "send_whatsapp_template", reminderKind: "collections", templateKey: "ims.crm.collections" },
      ],
    },
    {
      key: "rule-inactive",
      name: "(Paused) Demo inactive rule",
      trigger: "enquiry.created",
      priority: 90,
      active: false,
      actions: [{ kind: "notify_inapp", title: "Should not fire", body: "Inactive rule for UI toggle testing." }],
    },
  ];

  const ruleIds = new Map<string, string>();
  for (const r of ruleDefs) {
    const id = tid(`ims:crm:rule:${r.key}`);
    ruleIds.set(r.key, id);
    await exec(
      conn,
      `INSERT INTO ims_crm_automation_rules
        (id, tenant_id, name, trigger_key, conditions_json, actions_json, active, priority,
         created_by_user_id, created_by_name)
       VALUES
        (:id, :t, :name, :trigger, NULL, :actions, :active, :priority, :uid, :uname)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name), actions_json = VALUES(actions_json), active = VALUES(active), priority = VALUES(priority)`,
      {
        id,
        t,
        name: r.name,
        trigger: r.trigger,
        actions: JSON.stringify(r.actions),
        active: r.active === false ? 0 : 1,
        priority: r.priority,
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    );
    bump("crm_automation_rules");
  }

  const activeRules = ruleDefs.filter((r) => r.active !== false);
  for (let i = 0; i < 60; i++) {
    const rule = activeRules[i % activeRules.length]!;
    const ruleId = ruleIds.get(rule.key)!;
    await exec(
      conn,
      `INSERT INTO ims_crm_automation_runs
        (id, tenant_id, rule_id, rule_name, trigger_key, entity_type, entity_id, status, detail, actions_json, created_at)
       VALUES
        (:id, :t, :ruleId, :ruleName, :trigger, :entityType, :entityId, :status, :detail, :actions, :createdAt)`,
      {
        id: tid(`ims:crm:run:bulk:${i}`),
        t,
        ruleId,
        ruleName: rule.name,
        trigger: rule.trigger,
        entityType: rule.trigger.startsWith("invoice")
          ? "invoice"
          : rule.trigger.startsWith("service")
            ? "ticket"
            : rule.trigger.startsWith("opportunity")
              ? "opportunity"
              : "enquiry",
        entityId: String(
          rule.trigger.startsWith("invoice")
            ? invoices[i % Math.max(1, invoices.length)]?.id
            : rule.trigger.startsWith("opportunity")
              ? seededOpps[i % seededOpps.length]?.id
              : enquiries[i % Math.max(1, enquiries.length)]?.id ?? tid(`ims:crm:runent:${i}`),
        ),
        status: i % 11 === 0 ? "error" : "ok",
        detail: i % 11 === 0 ? "Channel unavailable — in-app still sent" : `Automation run #${i + 1} · ${rule.trigger}`,
        actions: JSON.stringify(rule.actions),
        createdAt: mysqlDt(addDays(IMS_TODAY, -(i % 45)), 13, i % 50),
      },
    );
    bump("crm_automation_runs");
  }

  // Timeline events for Customer 360
  for (const [i, opp] of seededOpps.slice(0, 40).entries()) {
    await exec(
      conn,
      `INSERT INTO ims_events
        (tenant_id, actor_user_id, actor_name, event_type, entity_type, entity_id, summary, payload, created_at)
       VALUES
        (:t, :uid, :uname, 'crm.opportunity.seeded', 'opportunity', :entityId, :summary, :payload, :createdAt)`,
      {
        t,
        uid: ownerUserId,
        uname: OWNER_NAME,
        entityId: opp.id,
        summary: `CRM seed opportunity ${opp.oppNo} (${opp.stage})`,
        payload: JSON.stringify({ key: opp.key, windowStart: IMS_WINDOW_START }),
        createdAt: mysqlDt(addDays(IMS_TODAY, -(i % 90)), 12, 0),
      },
    );
    bump("crm_events");
  }
}
