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
import { seedImsCrmCompetitivePack } from "./ims-crm-seed-competitive.js";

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

/** Hero accounts that must light every Customer 360 panel + Document Flow. */
const SHOWCASE_KEYS = [
  "cascade",
  "meridian",
  "harbor",
  "bright",
  "zenith",
  "govt",
  "spark",
  "netzone",
  "xcust01",
  "xcust05",
  "xcust12",
  "xcust21",
] as const;

/** Mirror into jbt_parties so CRM Accounts/360 work even if ims_parties is still a base table. */
async function mirrorPartyToRegistry(
  conn: PoolConnection,
  row: {
    id: string;
    tenantId: number;
    kind: string;
    name: string;
    contact: string | null;
    mobile: string | null;
    email: string | null;
    gstin: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    stateCode: string | null;
    terms: number | null;
    creditLimit: number | null;
    tags: string | null;
    notes: string | null;
    userId: number;
  },
): Promise<void> {
  await exec(
    conn,
    `INSERT INTO jbt_parties
      (id, tenant_id, kind, name, contact_person, mobile, email, gstin, address, city, state, state_code,
       payment_terms_days, credit_limit, opening_balance, tags, notes, active, created_by)
     VALUES
      (:id, :t, :kind, :name, :contact, :mobile, :email, :gstin, :address, :city, :state, :stateCode,
       :terms, :creditLimit, 0, :tags, :notes, 1, :userId)
     ON DUPLICATE KEY UPDATE
       kind = VALUES(kind), name = VALUES(name), contact_person = VALUES(contact_person),
       mobile = VALUES(mobile), email = VALUES(email), gstin = VALUES(gstin),
       address = VALUES(address), city = VALUES(city), state = VALUES(state),
       state_code = VALUES(state_code), payment_terms_days = VALUES(payment_terms_days),
       credit_limit = VALUES(credit_limit), tags = VALUES(tags), notes = VALUES(notes), active = 1`,
    {
      id: row.id,
      t: row.tenantId,
      kind: row.kind,
      name: row.name,
      contact: row.contact,
      mobile: row.mobile,
      email: row.email,
      gstin: row.gstin,
      address: row.address,
      city: row.city,
      state: row.state,
      stateCode: row.stateCode,
      terms: row.terms,
      creditLimit: row.creditLimit,
      tags: row.tags,
      notes: row.notes,
      userId: row.userId,
    },
  ).catch(() => undefined);
  await exec(
    conn,
    `INSERT IGNORE INTO jbt_party_origins (tenant_id, party_id, source_tool, source_ref)
     VALUES (:t, :id, 'ims', :id)`,
    { t: row.tenantId, id: row.id },
  ).catch(() => undefined);
}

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
    "Orbit Cold Storage",
    "Prism Textile Mills",
    "Quartz Dental Chains",
    "Ridge Hill Resorts",
    "Slate Print Media",
    "Torch EV Charging",
    "Ultra Pack Foods",
    "Vista Mall Ops",
    "Wave Telecom Towers",
    "Yotta Colocation",
    "Zinc Pharma Warehouses",
    "Amber Co-working",
    "Blaze Fire Systems",
    "Coral Aquaculture",
    "Drift Logistics Hub",
    "Echo Broadcast Studios",
    "Flint Mining Camp",
    "Glow Neon Signage",
    "Hawk Security Ops",
    "Iris Eye Hospitals",
    "Jade Jewelry Parks",
    "Knot Ship Chandlers",
    "Leaf Organic Retail",
    "Mist Spa Chains",
    "Nexus Esports Arenas",
    "Oasis Desert Camps",
    "Peak Adventure Parks",
    "Quest Coaching Centers",
    "Rust Farm Equipment",
    "Sage Ayurveda Clinics",
    "Tide Port Cranes",
    "Unit Prefab Housing",
    "Vibe Nightclub Group",
    "Wisp Laundry Chains",
    "Axon Robotics Lab",
    "Beacon Lighthouse Trust",
    "Cipher Fintech Nest",
    "Delta Pumpsets",
    "Epoch Museum Lights",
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
    digestCronEnabled: true,
    mergeRehomeDocs: true,
    lostReasonAnalyticsEnabled: true,
    dealIntelligenceEnabled: true,
    forecastEnabled: true,
    forecastHorizonMonths: 6,
    cadencesEnabled: true,
    ticketToFieldEnabled: true,
    installedBaseEnabled: true,
    partsToStockHintEnabled: true,
    customFieldsEnabled: true,
    playbooksEnabled: true,
    playbookEnforceChecklist: false,
    quotasEnabled: true,
    sourceAnalyticsEnabled: true,
    atRiskRadarEnabled: true,
    showRevenueCommand: true,
    portalLiteEnabled: true,
    discountApprovalPct: 12,
    creditApprovalInr: 5_00_000,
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
  await mirrorPartyToRegistry(conn, {
    id: partyId(SOFT_DUP_KEY),
    tenantId: t,
    kind: "customer",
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
    notes: "JustTestX CRM soft-duplicate of Cascade — for merge UI",
    userId: ownerUserId,
  });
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
    await mirrorPartyToRegistry(conn, {
      id: partyId(p.key),
      tenantId: t,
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
      notes: "JustTestX CRM high-volume account",
      userId: ownerUserId,
    });
    bump("crm_extra_parties");
  }

  // Ensure core IMS customers are also visible to CRM (jbt registry)
  for (const p of IMS_CUSTOMERS) {
    await mirrorPartyToRegistry(conn, {
      id: partyId(p.key),
      tenantId: t,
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
      notes: "JustTestX IMS seed",
      userId: ownerUserId,
    });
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
  for (let i = 0; i < 72; i++) {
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
  for (let i = 0; i < 48; i++) {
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

  // ── Opportunities — dense 2-year pipeline ─────────────────────────────────
  const seededOpps: Array<{ id: string; key: string; oppNo: string; stage: string; partyId: string }> = [];
  const OPP_COUNT = 320;
  for (let i = 0; i < OPP_COUNT; i++) {
    const cust = allCustomers[i % allCustomers.length]!;
    const pid = partyId(cust.key);
    const stage = STAGES[i % STAGES.length]!;
    // Bias open pipeline heavier for Action Desk
    const stageFinal =
      i < 48
        ? (["qualify", "propose", "negotiate", "verbal_commit"] as const)[i % 4]!
        : i < 80
          ? "verbal_commit"
          : stage;
    const daysAgo = stageFinal === "won" || stageFinal === "lost" ? 40 + (i % 680) : 1 + (i % 120);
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
    const partyQuotes = quotes.filter((q) => String(q.party_id) === pid);
    const quote = partyQuotes[i % Math.max(1, partyQuotes.length)] ?? quotes[i % Math.max(1, quotes.length)];
    const partySos = sos.filter((s) => String(s.customer_id) === pid);
    const so = stageFinal === "won" ? partySos[i % Math.max(1, partySos.length)] ?? sos[i % Math.max(1, sos.length)] : null;
    const partyInvs = invoices.filter((inv) => String(inv.customer_id) === pid);
    const inv = stageFinal === "won" ? partyInvs[i % Math.max(1, partyInvs.length)] ?? invoices[i % Math.max(1, invoices.length)] : null;
    const partyEnqs = enquiries.filter((e) => String(e.party_id) === pid);
    const enq = partyEnqs[i % Math.max(1, partyEnqs.length)] ?? enquiries[i % Math.max(1, enquiries.length)];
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
        partyId: pid,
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
    seededOpps.push({ id, key, oppNo, stage: stageFinal, partyId: pid });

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

  // ── Service tickets (~64 + showcase heroes) — Category + For = quote taxonomy ─
  const SERVICE_CHANNELS_SEED = ["whatsapp", "phone", "email", "portal", "walk_in"] as const;
  const SERVICE_SCENARIOS = [
    {
      key: "inv-fault",
      category: "inverter",
      engagement: "srv",
      subject: "Inverter fault — site down",
      desc: "Customer WhatsApp: inverter showing fault code E04, production line idle. Need engineer today.",
      upsell: null as string | null,
      waitingParts: false,
    },
    {
      key: "ups-warranty",
      category: "ups",
      engagement: "srv",
      subject: "Warranty claim — UPS battery bank",
      desc: "UPS batteries swollen within warranty window. Serial logged; brand claim pending photos + invoice copy.",
      upsell: null,
      waitingParts: true,
    },
    {
      key: "solar-amc",
      category: "solar",
      engagement: "amc",
      subject: "AMC renewal due — preventive visit",
      desc: "Annual AMC expires in 12 days. Customer asked for comprehensive vs non-comprehensive quote.",
      upsell: "AMC renewal — comprehensive cover",
      waitingParts: false,
    },
    {
      key: "ups-spare",
      category: "ups",
      engagement: "srv",
      subject: "Spare request — contactor + MCB",
      desc: "Field tech confirmed worn contactor on panel. Customer wants spare billed and stocked for next visit.",
      upsell: "Spare kit + labour — panel refresh",
      waitingParts: true,
    },
    {
      key: "other-billing",
      category: "other",
      engagement: "gsr",
      subject: "Billing dispute — service visit charge",
      desc: "Customer disputes labour line on last service invoice. Finance + service to reconcile site notes.",
      upsell: null,
      waitingParts: false,
    },
    {
      key: "solar-epc",
      category: "solar",
      engagement: "epc",
      subject: "Installation follow-up — commissioning",
      desc: "New solar install; customer wants commissioning checklist + handover training.",
      upsell: "Extended warranty add-on",
      waitingParts: false,
    },
    {
      key: "battery-sale",
      category: "battery",
      engagement: "sale",
      subject: "Delivery damage — carton crushed",
      desc: "Battery delivery reported crushed carton. Photos on WhatsApp; need RTN / replacement.",
      upsell: null,
      waitingParts: false,
    },
    {
      key: "ups-pm",
      category: "ups",
      engagement: "pm",
      subject: "Preventive health check — UPS",
      desc: "Scheduled quarterly health check. Readings look soft; recommend battery refresh quote.",
      upsell: "Battery bank replacement quote",
      waitingParts: false,
    },
  ] as const;

  for (let i = 0; i < 64; i++) {
    const cust = allCustomers[i % allCustomers.length]!;
    const scenario = SERVICE_SCENARIOS[i % SERVICE_SCENARIOS.length]!;
    // Bias open/waiting/SLA-breached for Action Desk density; keep resolved/closed for history.
    const status =
      i % 11 === 0
        ? "waiting"
        : i % 7 === 0
          ? "in_progress"
          : i % 5 === 0
            ? "open"
            : i % 9 === 0
              ? "closed"
              : TICKET_STATUSES[i % TICKET_STATUSES.length]!;
    const daysAgo = i % 25;
    const created = addDays(IMS_TODAY, -daysAgo);
    const breachedOpen = status === "open" || status === "in_progress" || status === "waiting";
    const slaOffset =
      status === "resolved" || status === "closed"
        ? -1440
        : i % 4 === 0 && breachedOpen
          ? -90 - i * 4 // Action Desk service_sla
          : i % 5 === 1
            ? 45
            : 180 + i * 8;
    const assignee = fieldStaff[(i + 1) % fieldStaff.length]!;
    const resolved = status === "resolved" || status === "closed";
    const priority = i % 6 === 0 ? "urgent" : i % 4 === 0 ? "high" : PRIORITIES[i % PRIORITIES.length]!;
    const channel = SERVICE_CHANNELS_SEED[i % SERVICE_CHANNELS_SEED.length]!;
    const shortName = cust.name.split(" ")[0]!;
    const subject = `${shortName} — ${scenario.subject}`;
    const commercialNote =
      resolved && scenario.upsell
        ? `\n\nUpsell intent: customer open to “${scenario.upsell}”. Create Opportunity from Service on resolve.`
        : scenario.upsell && status === "waiting"
          ? `\n\nCommercial hook: ${scenario.upsell} — quote after parts land.`
          : "";
    const description = `${scenario.desc}${commercialNote}\n\nJustTestX CRM service · ${scenario.category}/${scenario.engagement}`;
    const thread = [
      { at: mysqlDt(created, 9, 15), by: cust.contact || shortName, text: `Logged via ${channel}: ${scenario.desc.slice(0, 120)}` },
      { at: mysqlDt(created, 10, 5), by: OWNER_NAME, text: "Ticket accepted · SLA clock started" },
      {
        at: mysqlDt(created, 11, 20),
        by: assignee.name,
        text:
          status === "waiting" || scenario.waitingParts
            ? "Site checked. Waiting on parts / brand claim — customer updated on WhatsApp."
            : status === "in_progress"
              ? "Engineer en route / on site. Readings and photos attached in thread."
              : "Assigned to field engineer",
      },
    ];
    if (resolved) {
      thread.push({
        at: mysqlDt(addDays(created, 1), 16, 0),
        by: assignee.name,
        text: scenario.upsell
          ? `Issue closed. Customer asked for commercial follow-up: ${scenario.upsell}.`
          : "Resolved with customer confirmation on WhatsApp.",
      });
    } else if (i % 4 === 0 && breachedOpen) {
      thread.push({
        at: mysqlDt(created, 18, 0),
        by: OWNER_NAME,
        text: "SLA breach — escalated to Action Desk Service SLA bucket.",
      });
    }

    await exec(
      conn,
      `INSERT INTO ims_tickets
        (id, tenant_id, ticket_no, subject, category, engagement, priority, status, description, thread,
         raised_by, raised_by_name, assigned_to, assigned_to_name, resolved_at,
         party_id, contact_id, channel, ticket_kind, sla_due_at)
       VALUES
        (:id, :t, :ticketNo, :subject, :category, :engagement, :priority, :status, :description, :thread,
         :uid, :uname, :assigneeId, :assigneeName, :resolvedAt,
         :partyId, :contactId, :channel, 'customer', :slaDue)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         category = VALUES(category),
         engagement = VALUES(engagement),
         priority = VALUES(priority),
         description = VALUES(description),
         thread = VALUES(thread),
         sla_due_at = VALUES(sla_due_at),
         ticket_kind = 'customer'`,
      {
        id: tid(`ims:crm:ticket:bulk:${i}`),
        t,
        ticketNo: formatDocNo(biz, "TKC", created, 20 + i),
        subject,
        category: scenario.category,
        engagement: scenario.engagement,
        priority,
        status,
        description,
        thread: JSON.stringify(thread),
        uid: ownerUserId,
        uname: OWNER_NAME,
        assigneeId: assignee.userId,
        assigneeName: assignee.name,
        resolvedAt: resolved ? mysqlDt(addDays(created, 1), 16, 30) : null,
        partyId: partyId(cust.key),
        contactId: primaryByParty.get(cust.key) ?? null,
        channel,
        slaDue: offsetMinutesFromNow(slaOffset),
      },
    );
    bump("crm_service_tickets");
  }

  // Hero tickets on every showcase party: 1 open SLA-breached + 1 resolved upsell-ready.
  for (let si = 0; si < SHOWCASE_KEYS.length; si++) {
    const key = SHOWCASE_KEYS[si]!;
    const cust = allCustomers.find((c) => c.key === key) ?? IMS_CUSTOMERS.find((c) => c.key === key);
    if (!cust) continue;
    const assignee = fieldStaff[si % fieldStaff.length]!;
    const openScenario = SERVICE_SCENARIOS[si % SERVICE_SCENARIOS.length]!;
    const upsellScenario = SERVICE_SCENARIOS.find((s) => s.upsell) ?? SERVICE_SCENARIOS[2]!;
    const openCreated = addDays(IMS_TODAY, -(1 + (si % 3)));
    const resolvedCreated = addDays(IMS_TODAY, -(8 + (si % 5)));

    await exec(
      conn,
      `INSERT INTO ims_tickets
        (id, tenant_id, ticket_no, subject, category, engagement, priority, status, description, thread,
         raised_by, raised_by_name, assigned_to, assigned_to_name, resolved_at,
         party_id, contact_id, channel, ticket_kind, sla_due_at)
       VALUES
        (:id, :t, :ticketNo, :subject, :category, :engagement, 'urgent', 'open', :description, :thread,
         :uid, :uname, :assigneeId, :assigneeName, NULL,
         :partyId, :contactId, 'whatsapp', 'customer', :slaDue)
       ON DUPLICATE KEY UPDATE
         status = 'open', priority = 'urgent', category = VALUES(category), engagement = VALUES(engagement),
         sla_due_at = VALUES(sla_due_at), description = VALUES(description)`,
      {
        id: tid(`ims:crm:ticket:show:open:${key}`),
        t,
        ticketNo: formatDocNo(biz, "TKC", openCreated, 800 + si),
        subject: `${cust.name.split(" ")[0]} — Showcase · ${openScenario.subject}`,
        category: openScenario.category,
        engagement: openScenario.engagement,
        description: `${openScenario.desc}\n\nShowcase open ticket for Customer 360 + Action Desk Service SLA.`,
        thread: JSON.stringify([
          { at: mysqlDt(openCreated, 9, 0), by: cust.contact || OWNER_NAME, text: "Urgent WhatsApp complaint — site impact." },
          { at: mysqlDt(openCreated, 9, 40), by: assignee.name, text: "Acknowledged. Engineer allotted; SLA at risk." },
          { at: mysqlDt(openCreated, 14, 0), by: OWNER_NAME, text: "Escalated — still open past SLA." },
        ]),
        uid: ownerUserId,
        uname: OWNER_NAME,
        assigneeId: assignee.userId,
        assigneeName: assignee.name,
        partyId: partyId(key),
        contactId: primaryByParty.get(key) ?? null,
        slaDue: offsetMinutesFromNow(-120 - si * 15),
      },
    );
    bump("crm_showcase_service_open");

    await exec(
      conn,
      `INSERT INTO ims_tickets
        (id, tenant_id, ticket_no, subject, category, engagement, priority, status, description, thread,
         raised_by, raised_by_name, assigned_to, assigned_to_name, resolved_at,
         party_id, contact_id, channel, ticket_kind, sla_due_at)
       VALUES
        (:id, :t, :ticketNo, :subject, :category, :engagement, 'high', 'resolved', :description, :thread,
         :uid, :uname, :assigneeId, :assigneeName, :resolvedAt,
         :partyId, :contactId, 'phone', 'customer', :slaDue)
       ON DUPLICATE KEY UPDATE
         status = 'resolved', category = VALUES(category), engagement = VALUES(engagement),
         description = VALUES(description), thread = VALUES(thread)`,
      {
        id: tid(`ims:crm:ticket:show:upsell:${key}`),
        t,
        ticketNo: formatDocNo(biz, "TKC", resolvedCreated, 860 + si),
        subject: `${cust.name.split(" ")[0]} — Showcase · ${upsellScenario.subject}`,
        category: upsellScenario.category,
        engagement: upsellScenario.engagement,
        description: `${upsellScenario.desc}\n\nUpsell intent: ${upsellScenario.upsell}. Demo: Resolve → Create Opportunity.`,
        thread: JSON.stringify([
          { at: mysqlDt(resolvedCreated, 10, 0), by: cust.contact || OWNER_NAME, text: "Called about recurring failure / contract gap." },
          { at: mysqlDt(resolvedCreated, 11, 30), by: assignee.name, text: "Fault fixed on site. Discussed commercial cover." },
          {
            at: mysqlDt(addDays(resolvedCreated, 1), 15, 0),
            by: assignee.name,
            text: `Resolved. Customer interested in: ${upsellScenario.upsell}.`,
          },
        ]),
        uid: ownerUserId,
        uname: OWNER_NAME,
        assigneeId: assignee.userId,
        assigneeName: assignee.name,
        resolvedAt: mysqlDt(addDays(resolvedCreated, 1), 15, 0),
        partyId: partyId(key),
        contactId: primaryByParty.get(key) ?? null,
        slaDue: offsetMinutesFromNow(-2880),
      },
    );
    bump("crm_showcase_service_upsell");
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
  for (let i = 0; i < 80; i++) {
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
  for (const [i, opp] of seededOpps.slice(0, 60).entries()) {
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
        payload: JSON.stringify({ key: opp.key, windowStart: IMS_WINDOW_START, partyId: opp.partyId }),
        createdAt: mysqlDt(addDays(IMS_TODAY, -(i % 90)), 12, 0),
      },
    );
    bump("crm_events");
  }

  // ── Action Desk + Customer 360 densifier (high-performing dealer book) ────
  // Stamp AR promises on open overdue invoices so Collections + 360 promises light up.
  const openIssued = await q(
    conn,
    `SELECT id, customer_id, grand_total, amount_paid, due_date
     FROM ims_invoices
     WHERE tenant_id = :t AND status = 'issued'
       AND due_date IS NOT NULL AND due_date < :today
       AND (grand_total - COALESCE(amount_paid, 0)) > 0.005
     ORDER BY due_date ASC LIMIT 80`,
    { t, today: IMS_TODAY },
  );
  for (let i = 0; i < openIssued.length; i++) {
    const inv = openIssued[i]!;
    const balance = Math.max(0, Number(inv.grand_total) - Number(inv.amount_paid ?? 0));
    const promiseDate =
      i % 4 === 0 ? addDays(IMS_TODAY, -2 - (i % 5)) : i % 4 === 1 ? IMS_TODAY : addDays(IMS_TODAY, 2 + (i % 7));
    await exec(
      conn,
      `UPDATE ims_invoices
       SET promise_date = :promiseDate, promise_amount = :promiseAmount,
           notes = COALESCE(NULLIF(notes, ''), :note)
       WHERE tenant_id = :t AND id = :id`,
      {
        t,
        id: inv.id,
        promiseDate,
        promiseAmount: Math.round(balance * (0.4 + (i % 5) * 0.1) * 100) / 100,
        note: "JustTestX CRM collections promise — WA confirm pending",
      },
    );
    bump("crm_ar_promises");
  }

  // Field visits due today / overdue for Action Desk field_due + 360 field panel.
  for (let i = 0; i < 24; i++) {
    const cust = allCustomers[i % allCustomers.length]!;
    const owner = fieldStaff[i % fieldStaff.length]!;
    const dueOn = i < 8 ? addDays(IMS_TODAY, -1 - (i % 4)) : i < 16 ? IMS_TODAY : addDays(IMS_TODAY, 1 + (i % 3));
    const status = i % 5 === 0 ? "in_progress" : "open";
    await exec(
      conn,
      `INSERT INTO ims_field_tasks
        (id, tenant_id, title, task_type, status, priority, assignee_user_id, assignee_name, party_id, party_name,
         site_address, due_on, notes, created_by, created_by_name)
       VALUES
        (:id, :t, :title, :taskType, :status, :priority, :assigneeId, :assigneeName, :partyId, :partyName,
         :site, :dueOn, :notes, :uid, :uname)
       ON DUPLICATE KEY UPDATE status = VALUES(status), due_on = VALUES(due_on)`,
      {
        id: tid(`ims:crm:field:desk:${i}`),
        t,
        title: `${["Site survey", "Collections visit", "Handover", "AMC check", "Installation follow-up"][i % 5]} — ${cust.name.split(" ")[0]}`,
        taskType: ["visit", "collection", "installation", "service", "delivery"][i % 5],
        status,
        priority: i % 4 === 0 ? "urgent" : i % 3 === 0 ? "high" : "normal",
        assigneeId: owner.userId,
        assigneeName: owner.name,
        partyId: partyId(cust.key),
        partyName: cust.name,
        site: `${cust.city} site`,
        dueOn,
        notes: "JustTestX CRM Action Desk field seed",
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    );
    bump("crm_field_tasks");
  }

  // Site visits on desk enquiries so Document Flow "Site Visit" lights.
  const deskEnqs = await q(
    conn,
    `SELECT id, enquiry_no, party_id, customer_company FROM ims_enquiries
     WHERE tenant_id = :t AND enquiry_no LIKE '%ENQ%' AND stage IN ('site_visit_scheduled','analyzing','followup','quoted','won')
     ORDER BY created_at DESC LIMIT 40`,
    { t },
  );
  for (let i = 0; i < deskEnqs.length; i++) {
    const enq = deskEnqs[i]!;
    const owner = fieldStaff[i % fieldStaff.length]!;
    await exec(
      conn,
      `INSERT INTO ims_enquiry_site_visits
        (id, tenant_id, enquiry_id, status, scheduled_at, visited_at,
         assigned_user_id, assigned_user_name, site_address, city,
         feasibility, findings, created_by_user_id, created_by_name)
       VALUES
        (:id, :t, :enqId, :status, :scheduledAt, :visitedAt,
         :assigneeId, :assigneeName, :site, :city,
         :feas, :findings, :uid, :uname)
       ON DUPLICATE KEY UPDATE status = VALUES(status), findings = VALUES(findings)`,
      {
        id: tid(`ims:crm:sitevisit:${i}`),
        t,
        enqId: enq.id,
        status: i % 3 === 0 ? "completed" : i % 3 === 1 ? "scheduled" : "in_progress",
        scheduledAt: mysqlDt(addDays(IMS_TODAY, i % 2 === 0 ? -1 : 1), 11, 0),
        visitedAt: i % 3 === 0 ? mysqlDt(addDays(IMS_TODAY, -1), 15, 30) : null,
        assigneeId: owner.userId,
        assigneeName: owner.name,
        site: String(enq.customer_company ?? "Customer site"),
        city: CITIES[i % CITIES.length]!.city,
        feas: i % 3 === 0 ? "feasible" : "pending",
        findings: "JustTestX CRM site visit for Document Flow",
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    ).catch(() => undefined);
    bump("crm_site_visits");
  }

  // Showcase accounts: ensure BOM + BOM DC so stock path + 360 panels are dense.
  const sampleItem = items[0];
  for (let si = 0; si < SHOWCASE_KEYS.length; si++) {
    const key = SHOWCASE_KEYS[si]!;
    const cust = allCustomers.find((c) => c.key === key) ?? IMS_CUSTOMERS.find((c) => c.key === key);
    if (!cust) continue;
    const pid = partyId(key);
    const bomDate = addDays(IMS_TODAY, -(10 + si));
    const bomId = tid(`ims:crm:bom:show:${key}`);
    const bomNo = formatDocNo(biz, "BOM", bomDate, 300 + si);
    const materials = 85_000 + si * 12_500;
    const marginPct = 18;
    const taxPct = 18;
    const marginAmt = Math.round(materials * (marginPct / 100) * 100) / 100;
    const taxAmt = Math.round((materials + marginAmt) * (taxPct / 100) * 100) / 100;
    const grand = materials + marginAmt + taxAmt;
    await exec(
      conn,
      `INSERT INTO ims_bom_docs
        (id, tenant_id, package_id, package_name, doc_no, status, doc_date, capacity_label, title, customer_name, location,
         project_ref, quotation_ref, party_id, margin_pct, tax_pct, materials_total, margin_amount, tax_amount, grand_total,
         materials_cost, notes, prepared_by, valid_until, payment_terms, delivery_terms, warranty_terms, scope_of_supply, exclusions,
         revision, variables_json, options_json, created_by, created_by_name)
       VALUES
        (:id, :t, NULL, NULL, :docNo, 'confirmed', :docDate, 'CRM showcase', :title, :customerName, :location,
         :projectRef, NULL, :partyId, :marginPct, :taxPct, :materialsTotal, :marginAmount, :taxAmount, :grandTotal,
         :materialsCost, :notes, :preparedBy, :validUntil, '30 days', 'Ex-works', '12 months', 'Supply + install', 'Civil works',
         1, '{}', '{}', :uid, :uname)
       ON DUPLICATE KEY UPDATE status = 'confirmed', party_id = VALUES(party_id), grand_total = VALUES(grand_total)`,
      {
        id: bomId,
        t,
        docNo: bomNo,
        docDate: bomDate,
        title: `${cust.name.split(" ")[0]} — CRM showcase BOM`,
        customerName: cust.name,
        location: cust.city,
        projectRef: `CRM-${key.toUpperCase()}`,
        partyId: pid,
        marginPct,
        taxPct,
        materialsTotal: materials,
        marginAmount: marginAmt,
        taxAmount: taxAmt,
        grandTotal: grand,
        materialsCost: Math.round(materials * 0.72 * 100) / 100,
        notes: "JustTestX CRM showcase BOM for Customer 360 / Document Flow",
        preparedBy: OWNER_NAME,
        validUntil: addDays(bomDate, 30),
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    ).catch(() => undefined);
    bump("crm_showcase_bom");

    await exec(
      conn,
      `INSERT INTO ims_bom_doc_lines
        (id, tenant_id, doc_id, section, sort_no, line_kind, item_id, description, make_text, qty, unit,
         scale_by_capacity, rate, amount, cost_rate, issued_qty, remarks, optional_flag, service_spare, scrap_pct)
       VALUES
        (:id, :t, :docId, 'Supply', 1, 'stock', :itemId, :description, 'JustTestX', :qty, :unit,
         0, :rate, :amount, :costRate, 0, 'CRM showcase', 0, 0, 0)
       ON DUPLICATE KEY UPDATE amount = VALUES(amount)`,
      {
        id: tid(`ims:crm:bomline:show:${key}`),
        t,
        docId: bomId,
        itemId: sampleItem?.id ?? null,
        description: String(sampleItem?.name ?? "LED Panel Pack"),
        qty: 10 + si,
        unit: String(sampleItem?.unit ?? "pcs"),
        rate: Number(sampleItem?.sell_price ?? 2500),
        amount: materials,
        costRate: Number(sampleItem?.sell_price ?? 2500) * 0.7,
      },
    ).catch(() => undefined);

    const dcId = tid(`ims:crm:bomdc:show:${key}`);
    await exec(
      conn,
      `INSERT INTO ims_bom_dcs
        (id, tenant_id, bom_doc_id, doc_no, status, doc_date, ship_to, transporter, vehicle_no, notes,
         verified_by, verified_by_name, verified_at, approved_by, approved_by_name, approved_at, stock_posted,
         created_by, created_by_name)
       VALUES
        (:id, :t, :bomId, :docNo, 'approved', :docDate, :shipTo, 'JustTestX Logistics', 'KA01CRM', :notes,
         :uid, :uname, :approvedAt, :uid, :uname, :approvedAt, 1, :uid, :uname)
       ON DUPLICATE KEY UPDATE status = 'approved', bom_doc_id = VALUES(bom_doc_id)`,
      {
        id: dcId,
        t,
        bomId,
        docNo: formatDocNo(biz, "BDC", bomDate, 300 + si),
        docDate: addDays(bomDate, 2),
        shipTo: `${cust.name}, ${cust.city}`,
        notes: "JustTestX CRM showcase BOM DC",
        uid: ownerUserId,
        uname: OWNER_NAME,
        approvedAt: mysqlDt(addDays(bomDate, 2), 16, 0),
      },
    ).catch(() => undefined);
    bump("crm_showcase_bom_dc");

    // Guarantee an open opportunity + ticket + quote on every showcase party.
    const showOpp = seededOpps.find((o) => o.partyId === pid && o.stage !== "lost");
    if (!showOpp) {
      const oid = tid(`ims:crm:opp:show:${key}`);
      await exec(
        conn,
        `INSERT INTO ims_crm_opportunities
          (id, tenant_id, opp_no, name, stage, party_id, primary_contact_id, amount, probability, expected_close_date,
           currency, owner_user_id, owner_name, next_follow_up_at, next_action, tags_json,
           created_by_user_id, created_by_name, created_at, updated_at)
         VALUES
          (:id, :t, :oppNo, :name, 'negotiate', :partyId, :contactId, :amount, 70, :closeDate,
           'INR', :ownerId, :ownerName, :nextFu, 'Walk commercial with CFO', :tags,
           :uid, :uname, :createdAt, :updatedAt)
         ON DUPLICATE KEY UPDATE stage = VALUES(stage), amount = VALUES(amount)`,
        {
          id: oid,
          t,
          oppNo: formatDocNo(biz, "OPP", IMS_TODAY, 900 + si),
          name: `${cust.name.split(" ")[0]} — Showcase pipeline deal`,
          partyId: pid,
          contactId: primaryByParty.get(key) ?? null,
          amount: 2_50_000 + si * 75_000,
          closeDate: addDays(IMS_TODAY, 5 + si),
          ownerId: fieldStaff[si % fieldStaff.length]!.userId,
          ownerName: fieldStaff[si % fieldStaff.length]!.name,
          nextFu: mysqlDt(IMS_TODAY, 14, 0),
          tags: JSON.stringify(["hot", "showcase", "JustTestX"]),
          uid: ownerUserId,
          uname: OWNER_NAME,
          createdAt: mysqlDt(addDays(IMS_TODAY, -5), 10, 0),
          updatedAt: mysqlDt(IMS_TODAY, 9, 0),
        },
      );
      bump("crm_showcase_opps");
    }
  }

  // Lost + disqualified enquiry scenarios for Enquiries filters / analytics.
  for (let i = 0; i < 12; i++) {
    const cust = allCustomers[(i + 7) % allCustomers.length]!;
    const created = addDays(IMS_TODAY, -(20 + i * 3));
    const stage = i % 2 === 0 ? "lost" : "disqualified";
    await exec(
      conn,
      `INSERT INTO ims_enquiries
        (id, tenant_id, enquiry_no, stage, priority, temperature, lead_score,
         source, sub_source, ack_status, ack_channel, ack_at, ack_sla_due_at,
         party_id, customer_name, customer_company, customer_phone, customer_phone_norm, customer_email,
         customer_city, customer_state, subject, category, engagement, requirements, estimated_value,
         site_visit_required, owner_user_id, owner_name, next_follow_up_at, next_action,
         activity_count, site_visit_count, closed_at, closed_by, lost_reason,
         created_by_user_id, created_by_name, created_at)
       VALUES
        (:id, :t, :enqNo, :stage, 'normal', 'cold', :score,
         :source, 'CRM closed-stage pack', 'sent', 'whatsapp', :ackAt, :ackSla,
         :partyId, :cName, :cCompany, :cPhone, :cPhoneNorm, :cEmail,
         :cCity, :cState, :subject, 'lighting', 'sale', :req, :estVal,
         0, :ownerId, :ownerName, NULL, NULL,
         2, 0, :closedAt, :closedBy, :lostReason,
         :uid, :uname, :createdAt)
       ON DUPLICATE KEY UPDATE stage = VALUES(stage), lost_reason = VALUES(lost_reason)`,
      {
        id: tid(`ims:crm:enq:closed:${i}`),
        t,
        enqNo: formatDocNo(biz, "ENQ", created, 400 + i),
        stage,
        score: 20 + (i % 30),
        source: SOURCES[i % SOURCES.length],
        ackAt: mysqlDt(created, 10, 0),
        ackSla: mysqlDt(created, 12, 0),
        partyId: partyId(cust.key),
        cName: cust.contact,
        cCompany: cust.name,
        cPhone: cust.mobile,
        cPhoneNorm: normalizePhone(cust.mobile),
        cEmail: cust.email,
        cCity: cust.city,
        cState: cust.state,
        subject: `${cust.name.split(" ")[0]} — ${stage === "lost" ? "Lost to competitor" : "Disqualified — no budget"}`,
        req: "Closed-stage CRM seed for Enquiries filters",
        estVal: 40_000 + i * 15_000,
        ownerId: fieldStaff[i % fieldStaff.length]!.userId,
        ownerName: fieldStaff[i % fieldStaff.length]!.name,
        closedAt: mysqlDt(addDays(created, 5), 16, 0),
        closedBy: OWNER_NAME,
        lostReason: stage === "lost" ? LOST_REASONS[i % LOST_REASONS.length] : "Out of ICP / no project",
        uid: ownerUserId,
        uname: OWNER_NAME,
        createdAt: mysqlDt(created, 9, 0),
      },
    );
    bump("crm_enquiries_closed");
  }

  // Competitive CRM pack — cadences, playbooks, quotas, contracts, portal, 2Y volume
  await seedImsCrmCompetitivePack(conn, tenantId, ownerUserId, fieldStaff, accountKeys, primaryByParty, counts);
}
