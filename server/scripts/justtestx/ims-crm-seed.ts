/**
 * JustTestX IMS CRM suite seeder — Accounts, Contacts, Opportunities, Service,
 * Automation, enquiry `won`, Document Flow links, Action Desk scenario coverage.
 *
 * Runs after the 2-year ERP world + modern commercial overlay so every CRM screen
 * has realistic rows across stages, tiers, lifecycles, SLA states, and ERP links.
 */
import type { PoolConnection } from "mysql2/promise";
import { normalizePhone } from "../../src/ims/crm-logic.js";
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
] as const;

/** Soft-duplicate of Cascade for Accounts → Duplicates UI (same GSTIN). */
const SOFT_DUP_KEY = "cascade_dup";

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

  // ── CRM Settings (all modules on, dealer gates enabled) ───────────────────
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

  // ── Soft-duplicate party (Accounts merge / duplicates screen) ─────────────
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

  // Overdue AR parties → at_risk; others get lifecycle mix
  const overdueParties = await q(
    conn,
    `SELECT DISTINCT customer_id AS id
     FROM ims_invoices
     WHERE tenant_id = :t AND status = 'issued'
       AND grand_total - amount_paid > 0.005
       AND due_date < DATE_SUB(:today, INTERVAL 30 DAY)
       AND customer_id IS NOT NULL
     LIMIT 40`,
    { t, today: IMS_TODAY },
  );
  const overdueSet = new Set(overdueParties.map((r) => String(r.id)));

  const lifecycleByKey: Record<string, "prospect" | "active" | "at_risk" | "churned"> = {
    pixel: "prospect",
    cashmh: "prospect",
    cascade: "active",
    meridian: "active",
    bluepeak: "active",
    northwind: "active",
    oriole: "active",
    harbor: "active",
    zenith: "at_risk",
    bright: "active",
    spark: "active",
    netzone: "active",
    govt: "active",
    [SOFT_DUP_KEY]: "prospect",
  };
  // Force one churned account with no recent commercial intent
  lifecycleByKey.cashmh = "churned";

  const tierByKey: Record<string, "A" | "B" | "C"> = {
    cascade: "A",
    meridian: "A",
    bluepeak: "A",
    northwind: "A",
    govt: "A",
    oriole: "B",
    harbor: "B",
    zenith: "B",
    bright: "B",
    spark: "B",
    netzone: "C",
    pixel: "C",
    cashmh: "C",
    [SOFT_DUP_KEY]: "C",
  };

  const allCustomers = [
    ...IMS_CUSTOMERS,
    {
      key: SOFT_DUP_KEY,
      kind: "customer" as const,
      name: "Cascade Fintech Private Limited",
      contact: cascade.contact,
      mobile: cascade.mobile,
      email: cascade.email,
      gstin: cascade.gstin,
      city: cascade.city,
      state: cascade.state,
      stateCode: cascade.stateCode,
      creditLimit: 50_000,
      terms: 30,
      tags: "duplicate,crm",
    },
  ];

  // Cascade Mysuru branch as child of Cascade HQ (hierarchy)
  const parentCascadeId = partyId("cascade");

  // Only a subset become at_risk from AR (keep healthy `active` accounts for Accounts filters).
  const forceAtRiskKeys = new Set(["zenith", "netzone", "spark"]);
  for (let i = 0; i < allCustomers.length; i++) {
    const c = allCustomers[i]!;
    const pid = partyId(c.key);
    let lifecycle = lifecycleByKey[c.key] ?? "active";
    if (
      (forceAtRiskKeys.has(c.key) || overdueSet.has(pid)) &&
      (lifecycleByKey[c.key] === "at_risk" || forceAtRiskKeys.has(c.key)) &&
      lifecycle !== "churned" &&
      lifecycle !== "prospect"
    ) {
      lifecycle = "at_risk";
    }
    const tier = tierByKey[c.key] ?? (i % 3 === 0 ? "A" : i % 3 === 1 ? "B" : "C");
    const industry = INDUSTRIES[i % INDUSTRIES.length]!;
    const parentId = c.key === SOFT_DUP_KEY ? parentCascadeId : null;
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
        partyId: pid,
        t,
        industry,
        website: `https://${c.key.replace(/_/g, "")}.example`,
        tier,
        parentId,
        lifecycle,
        revenue: tier === "A" ? 5_00_00_000 + i * 10_00_000 : tier === "B" ? 80_00_000 + i * 2_00_000 : 12_00_000,
        band: tier === "A" ? "200-500" : tier === "B" ? "50-200" : "1-50",
        notes: `JustTestX CRM account · ${lifecycle} · tier ${tier}`,
      },
    );
    bump("crm_accounts");
  }

  // ── Contacts (buying committee per major account) ─────────────────────────
  type ContactDef = {
    key: string;
    partyKey: string;
    name: string;
    title: string;
    role: "champion" | "economic" | "technical" | "user" | "gatekeeper";
    phone: string;
    email: string;
    primary?: boolean;
    wa?: boolean;
    active?: boolean;
  };

  const contactDefs: ContactDef[] = [
    // Cascade — full committee (Mark Won hard gate)
    { key: "ct-cascade-champ", partyKey: "cascade", name: "Ananya Rao", title: "Head of Facilities", role: "champion", phone: "+91 98450 88001", email: "ananya.rao@cascadefintech.example", primary: true },
    { key: "ct-cascade-econ", partyKey: "cascade", name: "Vikram Sethi", title: "CFO", role: "economic", phone: "+91 98450 88002", email: "vikram.sethi@cascadefintech.example" },
    { key: "ct-cascade-tech", partyKey: "cascade", name: "Neha Iyer", title: "IT Architect", role: "technical", phone: "+91 98450 88003", email: "neha.iyer@cascadefintech.example" },
    { key: "ct-cascade-user", partyKey: "cascade", name: "Rahul Menon", title: "Site Engineer", role: "user", phone: "+91 98450 88004", email: "rahul.menon@cascadefintech.example", wa: false },
    { key: "ct-cascade-gate", partyKey: "cascade", name: "Priya Desai", title: "EA to CFO", role: "gatekeeper", phone: "+91 98450 88005", email: "priya.desai@cascadefintech.example" },
    // Meridian
    { key: "ct-meridian-champ", partyKey: "meridian", name: "Sanjay Kapoor", title: "Store Ops Lead", role: "champion", phone: "+91 98450 88101", email: "sanjay@meridianretail.example", primary: true },
    { key: "ct-meridian-econ", partyKey: "meridian", name: "Latha Krishnan", title: "Purchase Head", role: "economic", phone: "+91 98450 88102", email: "latha@meridianretail.example" },
    { key: "ct-meridian-tech", partyKey: "meridian", name: "Omar Farooq", title: "Network Admin", role: "technical", phone: "+91 98450 88103", email: "omar@meridianretail.example" },
    // BluePeak (IGST)
    { key: "ct-bluepeak-champ", partyKey: "bluepeak", name: "Meera Joshi", title: "Projects Director", role: "champion", phone: "+91 98200 88201", email: "meera@bluepeak.example", primary: true },
    { key: "ct-bluepeak-econ", partyKey: "bluepeak", name: "Arjun Patel", title: "Finance Controller", role: "economic", phone: "+91 98200 88202", email: "arjun@bluepeak.example" },
    // Northwind
    { key: "ct-northwind-champ", partyKey: "northwind", name: "Dr. Kavita Nair", title: "Facilities CIO", role: "champion", phone: "+91 98100 88301", email: "kavita@northwind.example", primary: true },
    { key: "ct-northwind-tech", partyKey: "northwind", name: "Imran Qureshi", title: "Biomedical Engg", role: "technical", phone: "+91 98100 88302", email: "imran@northwind.example" },
    // Oriole
    { key: "ct-oriole-champ", partyKey: "oriole", name: "Suresh Balan", title: "Plant IT Head", role: "champion", phone: "+91 98400 88401", email: "suresh@oriole.example", primary: true },
    { key: "ct-oriole-econ", partyKey: "oriole", name: "Deepa Rajan", title: "Commercial Manager", role: "economic", phone: "+91 98400 88402", email: "deepa@oriole.example" },
    // Harbor
    { key: "ct-harbor-champ", partyKey: "harbor", name: "Sister Mary Thomas", title: "Admin Trustee", role: "champion", phone: "+91 98450 88501", email: "admin@harboredu.example", primary: true },
    // Zenith (at_risk)
    { key: "ct-zenith-champ", partyKey: "zenith", name: "Harish Patel", title: "Ops Manager", role: "champion", phone: "+91 98250 88601", email: "harish@zenithagri.example", primary: true },
    { key: "ct-zenith-econ", partyKey: "zenith", name: "Nidhi Shah", title: "Accounts", role: "economic", phone: "+91 98250 88602", email: "nidhi@zenithagri.example" },
    // Bright / Spark / Netzone / Pixel / Govt
    { key: "ct-bright-owner", partyKey: "bright", name: "Ramesh Bright", title: "Owner", role: "economic", phone: "+91 98450 20001", email: "orders@brighthomes.example", primary: true },
    { key: "ct-spark-lead", partyKey: "spark", name: "Karthik Site", title: "Site Lead", role: "champion", phone: "+91 98450 20002", email: "po@sparkline.example", primary: true },
    { key: "ct-netzone-buy", partyKey: "netzone", name: "Purchase Desk", title: "Buyer", role: "user", phone: "+91 98450 20003", email: "buy@netzone.example", primary: true },
    { key: "ct-pixel-studio", partyKey: "pixel", name: "Asha Pixel", title: "Studio Lead", role: "champion", phone: "+91 98450 88701", email: "asha@pixelforge.example", primary: true },
    { key: "ct-govt-indent", partyKey: "govt", name: "Indent Officer", title: "Stores Officer", role: "gatekeeper", phone: "+91 80 2222 3000", email: "stores@pwd.example", primary: true },
    { key: "ct-govt-eng", partyKey: "govt", name: "EE Electrical", title: "Executive Engineer", role: "economic", phone: "+91 98450 88801", email: "ee.electrical@pwd.example" },
    // Inactive contact (soft-deleted)
    { key: "ct-cascade-old", partyKey: "cascade", name: "Legacy Contact", title: "Ex-AP", role: "user", phone: "+91 98450 88999", email: "legacy@cascadefintech.example", active: false },
  ];

  const contactIds = new Map<string, string>();
  for (const cd of contactDefs) {
    const id = tid(`ims:crm:contact:${cd.key}`);
    contactIds.set(cd.key, id);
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
         is_primary = VALUES(is_primary), active = VALUES(active), whatsapp_opt_in = VALUES(whatsapp_opt_in)`,
      {
        id,
        t,
        partyId: partyId(cd.partyKey),
        name: cd.name,
        title: cd.title,
        role: cd.role,
        phone: cd.phone,
        phoneNorm: normalizePhone(cd.phone),
        email: cd.email,
        wa: cd.wa === false ? 0 : 1,
        primary: cd.primary ? 1 : 0,
        active: cd.active === false ? 0 : 1,
        notes: "JustTestX CRM contact",
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    );
    bump("crm_contacts");
  }

  // ── Pull existing ERP docs for Document Flow links ────────────────────────
  const quotes = await q(
    conn,
    `SELECT id, quote_no AS doc_no, party_id, status, grand_total, quote_date
     FROM ims_quotations WHERE tenant_id = :t ORDER BY quote_date DESC LIMIT 40`,
    { t },
  );
  const sos = await q(
    conn,
    `SELECT id, so_no AS doc_no, customer_id, status, grand_total, order_date
     FROM ims_sales_orders WHERE tenant_id = :t ORDER BY order_date DESC LIMIT 20`,
    { t },
  );
  const invoices = await q(
    conn,
    `SELECT id, invoice_no AS doc_no, customer_id, status, grand_total, invoice_date, amount_paid
     FROM ims_invoices WHERE tenant_id = :t AND status = 'issued' ORDER BY invoice_date DESC LIMIT 40`,
    { t },
  );
  const enquiries = await q(
    conn,
    `SELECT id, enquiry_no, stage, party_id, subject, estimated_value, owner_user_id, owner_name,
            primary_quotation_id, primary_quote_no, customer_company
     FROM ims_enquiries WHERE tenant_id = :t ORDER BY created_at DESC LIMIT 40`,
    { t },
  );

  // ── Opportunities across all stages + Action Desk buckets ─────────────────
  type OppDef = {
    key: string;
    partyKey: string;
    contactKey?: string;
    stage: "qualify" | "propose" | "negotiate" | "verbal_commit" | "won" | "lost";
    name: string;
    amount: number;
    daysAgo: number;
    closeOffset: number;
    enquiryIdx?: number;
    quoteIdx?: number;
    soIdx?: number;
    invIdx?: number;
    followUpOffset?: number;
    nextAction?: string;
    lostReason?: string;
    hot?: boolean;
  };

  const oppDefs: OppDef[] = [
    // Open pipeline
    { key: "opp-qualify-1", partyKey: "pixel", contactKey: "ct-pixel-studio", stage: "qualify", name: "PixelForge studio UPS refresh", amount: 85_000, daysAgo: 12, closeOffset: 25, followUpOffset: -2, nextAction: "Qualify budget with champion" },
    { key: "opp-qualify-2", partyKey: "netzone", contactKey: "ct-netzone-buy", stage: "qualify", name: "NetZone Hubballi switch stack", amount: 1_45_000, daysAgo: 8, closeOffset: 40, followUpOffset: 1, nextAction: "Send catalogue pack" },
    { key: "opp-propose-1", partyKey: "harbor", contactKey: "ct-harbor-champ", stage: "propose", name: "Harbor campus LED retrofit", amount: 3_20_000, daysAgo: 28, closeOffset: 14, quoteIdx: 2, followUpOffset: 0, nextAction: "Walk proposal with trustee" },
    { key: "opp-propose-2", partyKey: "bright", contactKey: "ct-bright-owner", stage: "propose", name: "Bright Homes dealer stock fill", amount: 1_10_000, daysAgo: 18, closeOffset: 10, followUpOffset: -1, nextAction: "Follow up quote review" },
    { key: "opp-negotiate-1", partyKey: "oriole", contactKey: "ct-oriole-champ", stage: "negotiate", name: "Oriole plant network core", amount: 6_50_000, daysAgo: 45, closeOffset: 7, quoteIdx: 0, hot: true, followUpOffset: 2, nextAction: "Negotiate payment milestones" },
    { key: "opp-negotiate-2", partyKey: "spark", contactKey: "ct-spark-lead", stage: "negotiate", name: "Sparkline site MCB + cable package", amount: 2_40_000, daysAgo: 22, closeOffset: 5, followUpOffset: -3, nextAction: "Counter on discount" },
    { key: "opp-verbal-1", partyKey: "meridian", contactKey: "ct-meridian-champ", stage: "verbal_commit", name: "Meridian warehouse solar EPC", amount: 7_80_000, daysAgo: 35, closeOffset: 3, quoteIdx: 1, hot: true, followUpOffset: 0, nextAction: "Collect PO / Mark Won" },
    { key: "opp-verbal-2", partyKey: "bluepeak", contactKey: "ct-bluepeak-champ", stage: "verbal_commit", name: "BluePeak Mumbai hub UPS", amount: 4_90_000, daysAgo: 40, closeOffset: 1, hot: true, followUpOffset: -1, nextAction: "Confirm delivery window" },
    { key: "opp-close-due", partyKey: "northwind", contactKey: "ct-northwind-champ", stage: "negotiate", name: "Northwind OT wing lighting", amount: 5_20_000, daysAgo: 50, closeOffset: 0, hot: true, followUpOffset: 0, nextAction: "Close before month-end" },
    // Won deals with ERP links
    { key: "opp-won-1", partyKey: "cascade", contactKey: "ct-cascade-champ", stage: "won", name: "Cascade lithium battery rack", amount: 5_20_000, daysAgo: 90, closeOffset: -60, enquiryIdx: 0, quoteIdx: 3, soIdx: 0, invIdx: 0 },
    { key: "opp-won-2", partyKey: "meridian", contactKey: "ct-meridian-econ", stage: "won", name: "Meridian POS networking kit", amount: 2_10_000, daysAgo: 120, closeOffset: -90, soIdx: 1, invIdx: 1 },
    { key: "opp-won-3", partyKey: "govt", contactKey: "ct-govt-eng", stage: "won", name: "PWD stores annual indent — switchgear", amount: 9_50_000, daysAgo: 200, closeOffset: -150, invIdx: 2 },
    { key: "opp-won-old", partyKey: "oriole", contactKey: "ct-oriole-econ", stage: "won", name: "Oriole FY24 cabling project", amount: 3_80_000, daysAgo: 400, closeOffset: -360, invIdx: 5 },
    // Lost
    { key: "opp-lost-1", partyKey: "zenith", contactKey: "ct-zenith-champ", stage: "lost", name: "Zenith agri cold-storage solar", amount: 11_00_000, daysAgo: 70, closeOffset: -40, lostReason: "Price / budget mismatch" },
    { key: "opp-lost-2", partyKey: "pixel", contactKey: "ct-pixel-studio", stage: "lost", name: "PixelForge full UPS takeover", amount: 1_80_000, daysAgo: 55, closeOffset: -30, lostReason: "Went with competitor" },
    { key: "opp-lost-3", partyKey: "harbor", contactKey: "ct-harbor-champ", stage: "lost", name: "Harbor hostel Wi-Fi mesh", amount: 2_60_000, daysAgo: 160, closeOffset: -120, lostReason: "Project deferred" },
    // High-value open without economic (gate testing — primary champion only)
    { key: "opp-gate-hv", partyKey: "cascade", contactKey: "ct-cascade-champ", stage: "verbal_commit", name: "Cascade HQ DC UPS upgrade (HV gate)", amount: 12_50_000, daysAgo: 15, closeOffset: 8, hot: true, followUpOffset: 1, nextAction: "Need economic buyer on deal before Won" },
  ];

  const seededOpps: Array<{ id: string; key: string; oppNo: string; stage: string; partyId: string }> = [];

  for (let i = 0; i < oppDefs.length; i++) {
    const d = oppDefs[i]!;
    const id = tid(`ims:crm:opp:${d.key}`);
    const created = addDays(IMS_TODAY, -d.daysAgo);
    const closeDate = addDays(IMS_TODAY, d.closeOffset);
    const oppNo = formatDocNo(biz, "OPP", created, i + 1);
    const owner = fieldStaff[i % fieldStaff.length]!;
    const enq = d.enquiryIdx !== undefined ? enquiries[d.enquiryIdx % Math.max(1, enquiries.length)] : null;
    const quote = d.quoteIdx !== undefined ? quotes[d.quoteIdx % Math.max(1, quotes.length)] : null;
    const so = d.soIdx !== undefined ? sos[d.soIdx % Math.max(1, sos.length)] : null;
    const inv = d.invIdx !== undefined ? invoices[d.invIdx % Math.max(1, invoices.length)] : null;
    const contactId = d.contactKey ? contactIds.get(d.contactKey) ?? null : null;

    const probability =
      d.stage === "qualify"
        ? 20
        : d.stage === "propose"
          ? 40
          : d.stage === "negotiate"
            ? d.hot
              ? 65
              : 60
            : d.stage === "verbal_commit"
              ? 85
              : d.stage === "won"
                ? 100
                : 0;

    const wonAt = d.stage === "won" ? mysqlDt(closeDate, 16, 0) : null;
    const closedAt = d.stage === "won" || d.stage === "lost" ? mysqlDt(closeDate, 16, 5) : null;
    const nextFu =
      d.followUpOffset !== undefined && d.stage !== "won" && d.stage !== "lost"
        ? mysqlDt(addDays(IMS_TODAY, d.followUpOffset), 11, 0)
        : null;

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
        name: d.name,
        stage: d.stage,
        partyId: partyId(d.partyKey),
        contactId,
        enqId: enq ? String(enq.id) : null,
        enqNo: enq ? String(enq.enquiry_no) : null,
        amount: d.amount,
        prob: probability,
        closeDate,
        ownerId: owner.userId,
        ownerName: owner.name,
        quoteId: quote ? String(quote.id) : null,
        quoteNo: quote ? String(quote.doc_no) : null,
        soId: so ? String(so.id) : null,
        invId: inv ? String(inv.id) : null,
        nextFu,
        nextAction: d.nextAction ?? null,
        lostReason: d.lostReason ?? null,
        wonAt,
        closedAt,
        tags: JSON.stringify(d.hot ? ["hot", "JustTestX"] : ["JustTestX"]),
        uid: ownerUserId,
        uname: OWNER_NAME,
        createdAt: mysqlDt(created, 9, 15),
        updatedAt: mysqlDt(addDays(created, Math.min(5, d.daysAgo)), 14, 20),
      },
    );
    bump("crm_opportunities");
    seededOpps.push({ id, key: d.key, oppNo, stage: d.stage, partyId: partyId(d.partyKey) });

    // Activities
    const acts: Array<{ kind: string; summary: string; daysBefore: number }> = [
      { kind: "note", summary: "Deal created from JustTestX CRM seed", daysBefore: d.daysAgo },
      { kind: "call", summary: "Discovery call — requirements captured", daysBefore: Math.max(1, d.daysAgo - 2) },
    ];
    if (d.stage !== "qualify") {
      acts.push({ kind: "whatsapp", summary: "Shared proposal summary on WhatsApp", daysBefore: Math.max(1, d.daysAgo - 5) });
    }
    if (d.stage === "won") {
      acts.push({ kind: "stage", summary: "Marked Won — customer committed", daysBefore: Math.max(0, -d.closeOffset) });
    }
    if (d.stage === "lost") {
      acts.push({ kind: "stage", summary: `Marked Lost — ${d.lostReason}`, daysBefore: Math.max(0, -d.closeOffset) });
    }
    for (let ai = 0; ai < acts.length; ai++) {
      const a = acts[ai]!;
      await exec(
        conn,
        `INSERT INTO ims_crm_opportunity_activities
          (id, tenant_id, opportunity_id, kind, direction, summary, details, actor_user_id, actor_name, created_at)
         VALUES
          (:id, :t, :oppId, :kind, 'outbound', :summary, :details, :uid, :uname, :createdAt)`,
        {
          id: tid(`ims:crm:oppact:${d.key}:${ai}`),
          t,
          oppId: id,
          kind: a.kind,
          summary: a.summary,
          details: "JustTestX CRM activity seed",
          uid: owner.userId,
          uname: owner.name,
          createdAt: mysqlDt(addDays(IMS_TODAY, -a.daysBefore), 10 + ai, 15),
        },
      );
      bump("crm_opp_activities");
    }
  }

  // ── Promote 2 quoted enquiries → won + link opportunities ─────────────────
  const quotedEnqs = enquiries.filter((e) => String(e.stage) === "quoted").slice(0, 2);
  for (let i = 0; i < quotedEnqs.length; i++) {
    const enq = quotedEnqs[i]!;
    const wonOpp = seededOpps.filter((o) => o.stage === "won")[i];
    if (!wonOpp) break;
    await exec(
      conn,
      `UPDATE ims_enquiries
       SET stage = 'won',
           opportunity_id = :oppId,
           opportunity_no = :oppNo,
           closed_at = COALESCE(closed_at, :closedAt),
           closed_by = COALESCE(closed_by, :closedBy),
           next_follow_up_at = NULL,
           next_action = 'Won deal — see linked opportunity'
       WHERE tenant_id = :t AND id = :id`,
      {
        t,
        id: enq.id,
        oppId: wonOpp.id,
        oppNo: wonOpp.oppNo,
        closedAt: mysqlDt(addDays(IMS_TODAY, -5 - i * 3), 15, 0),
        closedBy: OWNER_NAME,
      },
    );
    await exec(
      conn,
      `UPDATE ims_crm_opportunities
       SET enquiry_id = :enqId, enquiry_no = :enqNo
       WHERE tenant_id = :t AND id = :oppId`,
      { t, oppId: wonOpp.id, enqId: enq.id, enqNo: enq.enquiry_no },
    );
    bump("crm_enquiry_won");
  }

  // ── Customer Service tickets (SLA / channels / statuses) ──────────────────
  const serviceDefs: Array<{
    key: string;
    partyKey: string;
    contactKey?: string;
    channel: string;
    status: string;
    priority: string;
    subject: string;
    slaOffsetMin: number;
    daysAgo: number;
  }> = [
    { key: "svc-1", partyKey: "cascade", contactKey: "ct-cascade-user", channel: "whatsapp", status: "open", priority: "high", subject: "Cascade — inverter fault alarm", slaOffsetMin: -90, daysAgo: 1 },
    { key: "svc-2", partyKey: "meridian", contactKey: "ct-meridian-tech", channel: "phone", status: "in_progress", priority: "normal", subject: "Meridian — AP offline in warehouse", slaOffsetMin: 180, daysAgo: 2 },
    { key: "svc-3", partyKey: "bluepeak", contactKey: "ct-bluepeak-champ", channel: "email", status: "waiting", priority: "normal", subject: "BluePeak — UPS battery health report", slaOffsetMin: 600, daysAgo: 4 },
    { key: "svc-4", partyKey: "northwind", contactKey: "ct-northwind-champ", channel: "portal", status: "open", priority: "urgent", subject: "Northwind — OT lighting flicker", slaOffsetMin: -30, daysAgo: 0 },
    { key: "svc-5", partyKey: "oriole", contactKey: "ct-oriole-champ", channel: "field", status: "resolved", priority: "normal", subject: "Oriole — switch replacement completed", slaOffsetMin: -1440, daysAgo: 12 },
    { key: "svc-6", partyKey: "harbor", contactKey: "ct-harbor-champ", channel: "walk_in", status: "closed", priority: "low", subject: "Harbor — spare LED panels query", slaOffsetMin: -2880, daysAgo: 20 },
    { key: "svc-7", partyKey: "zenith", contactKey: "ct-zenith-champ", channel: "whatsapp", status: "open", priority: "high", subject: "Zenith — payment dispute / collections", slaOffsetMin: -200, daysAgo: 3 },
    { key: "svc-8", partyKey: "govt", contactKey: "ct-govt-indent", channel: "email", status: "in_progress", priority: "high", subject: "PWD — indent clarification on MCB ratings", slaOffsetMin: 40, daysAgo: 1 },
    { key: "svc-9", partyKey: "spark", contactKey: "ct-spark-lead", channel: "phone", status: "open", priority: "normal", subject: "Sparkline — delivery delay complaint", slaOffsetMin: -15, daysAgo: 0 },
    { key: "svc-10", partyKey: "bright", contactKey: "ct-bright-owner", channel: "whatsapp", status: "waiting", priority: "low", subject: "Bright Homes — warranty claim form", slaOffsetMin: 1200, daysAgo: 6 },
  ];

  for (let i = 0; i < serviceDefs.length; i++) {
    const s = serviceDefs[i]!;
    const id = tid(`ims:crm:ticket:${s.key}`);
    const created = addDays(IMS_TODAY, -s.daysAgo);
    const ticketNo = formatDocNo(biz, "TKC", created, i + 1);
    const assignee = fieldStaff[(i + 1) % fieldStaff.length]!;
    const resolved = s.status === "resolved" || s.status === "closed";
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
       ON DUPLICATE KEY UPDATE
         status = VALUES(status), sla_due_at = VALUES(sla_due_at), ticket_kind = 'customer'`,
      {
        id,
        t,
        ticketNo,
        subject: s.subject,
        priority: s.priority,
        status: s.status,
        description: `${s.subject} — JustTestX CRM service seed`,
        thread: JSON.stringify([
          {
            at: mysqlDt(created, 10, 0),
            by: OWNER_NAME,
            text: "Ticket logged from CRM Action Desk seed",
          },
          ...(resolved
            ? [{ at: mysqlDt(addDays(created, 1), 16, 0), by: assignee.name, text: "Resolved — verified with customer" }]
            : [{ at: mysqlDt(created, 11, 0), by: assignee.name, text: "Acknowledged — engineer assigned" }]),
        ]),
        uid: ownerUserId,
        uname: OWNER_NAME,
        assigneeId: assignee.userId,
        assigneeName: assignee.name,
        resolvedAt: resolved ? mysqlDt(addDays(created, 1), 16, 30) : null,
        partyId: partyId(s.partyKey),
        contactId: s.contactKey ? contactIds.get(s.contactKey) ?? null : null,
        channel: s.channel,
        slaDue: offsetMinutesFromNow(s.slaOffsetMin),
      },
    );
    bump("crm_service_tickets");
  }

  // ── Automation rules (all triggers) + sample runs ─────────────────────────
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

  const runSamples: Array<{ ruleKey: string; entityType: string; entityId: string; status: string; detail: string; daysAgo: number }> = [
    { ruleKey: "rule-enq-created", entityType: "enquiry", entityId: String(enquiries[0]?.id ?? tid("ims:crm:run:enq")), status: "ok", detail: "Assigned owner via round-robin; in-app notify queued", daysAgo: 6 },
    { ruleKey: "rule-ack-sla", entityType: "enquiry", entityId: String(enquiries[1]?.id ?? tid("ims:crm:run:ack")), status: "ok", detail: "Ack SLA breach alerted owner", daysAgo: 3 },
    { ruleKey: "rule-followup", entityType: "enquiry", entityId: String(enquiries[2]?.id ?? tid("ims:crm:run:fu")), status: "ok", detail: "WhatsApp follow-up template prepared", daysAgo: 2 },
    { ruleKey: "rule-opp-stage", entityType: "opportunity", entityId: seededOpps[6]?.id ?? tid("ims:crm:run:opp"), status: "ok", detail: "Stage → verbal_commit notify + email", daysAgo: 1 },
    { ruleKey: "rule-svc-sla", entityType: "ticket", entityId: tid("ims:crm:ticket:svc-1"), status: "ok", detail: "Service SLA breach notified", daysAgo: 0 },
    { ruleKey: "rule-inv-overdue", entityType: "invoice", entityId: String(invoices[0]?.id ?? tid("ims:crm:run:inv")), status: "ok", detail: "Collections field task + WA nudge", daysAgo: 4 },
    { ruleKey: "rule-inv-overdue", entityType: "invoice", entityId: String(invoices[1]?.id ?? tid("ims:crm:run:inv2")), status: "error", detail: "WhatsApp channel not configured — in-app still sent", daysAgo: 1 },
  ];

  for (let i = 0; i < runSamples.length; i++) {
    const run = runSamples[i]!;
    const ruleId = ruleIds.get(run.ruleKey)!;
    const rule = ruleDefs.find((x) => x.key === run.ruleKey)!;
    await exec(
      conn,
      `INSERT INTO ims_crm_automation_runs
        (id, tenant_id, rule_id, rule_name, trigger_key, entity_type, entity_id, status, detail, actions_json, created_at)
       VALUES
        (:id, :t, :ruleId, :ruleName, :trigger, :entityType, :entityId, :status, :detail, :actions, :createdAt)`,
      {
        id: tid(`ims:crm:run:${run.ruleKey}:${i}`),
        t,
        ruleId,
        ruleName: rule.name,
        trigger: rule.trigger,
        entityType: run.entityType,
        entityId: run.entityId,
        status: run.status,
        detail: run.detail,
        actions: JSON.stringify(rule.actions),
        createdAt: mysqlDt(addDays(IMS_TODAY, -run.daysAgo), 13, 10 + i),
      },
    );
    bump("crm_automation_runs");
  }

  // Timeline breadcrumb events for Customer 360
  for (const [i, opp] of seededOpps.slice(0, 5).entries()) {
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
        createdAt: mysqlDt(addDays(IMS_TODAY, -(i + 1)), 12, 0),
      },
    );
    bump("crm_events");
  }
}
