/**
 * JustTestX CRM competitive pack (W14–W20) — 24-month scenario density for
 * cadences, playbooks, quotas, contracts/AMC, portal tokens, custom fields,
 * health scores, and extra closed/open pipeline across the IMS window.
 */
import { createHash, randomBytes } from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { addDays, exec, tid } from "./lib.js";
import { IMS_TODAY, IMS_WINDOW_DAYS, OWNER_NAME, partyId, type FieldStaff } from "./ims-scenario.js";

type Counts = Record<string, number>;

function mysqlDt(isoDate: string, hh = 10, mm = 30): string {
  return `${isoDate} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
}

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

const PLAYBOOKS: Array<{ stage: string; name: string; items: Array<{ id: string; label: string; required?: boolean }> }> = [
  {
    stage: "qualify",
    name: "Qualify — need & budget",
    items: [
      { id: "q1", label: "Confirm site / load requirement", required: true },
      { id: "q2", label: "Identify economic buyer", required: true },
      { id: "q3", label: "Budget band noted" },
      { id: "q4", label: "WhatsApp intro sent" },
    ],
  },
  {
    stage: "propose",
    name: "Propose — quote out",
    items: [
      { id: "p1", label: "Quotation linked", required: true },
      { id: "p2", label: "BOQ / BOM reviewed with tech", required: true },
      { id: "p3", label: "Follow-up cadence enrolled" },
    ],
  },
  {
    stage: "negotiate",
    name: "Negotiate — commercial",
    items: [
      { id: "n1", label: "Discount / credit discussed", required: true },
      { id: "n2", label: "Competitor comparison logged" },
      { id: "n3", label: "Payment terms agreed", required: true },
    ],
  },
  {
    stage: "verbal_commit",
    name: "Verbal commit — convert",
    items: [
      { id: "v1", label: "PO / advance confirmed", required: true },
      { id: "v2", label: "Draft SO ready", required: true },
      { id: "v3", label: "Delivery window locked" },
    ],
  },
];

export async function seedImsCrmCompetitivePack(
  conn: PoolConnection,
  tenantId: number,
  ownerUserId: number,
  fieldStaff: FieldStaff[],
  accountKeys: string[],
  primaryByParty: Map<string, string>,
  counts: Counts,
): Promise<void> {
  const bump = (k: string, n = 1) => {
    counts[k] = (counts[k] ?? 0) + n;
  };
  const t = tenantId;
  const window = Math.max(365, IMS_WINDOW_DAYS);

  // Custom field defs for opportunity + contact
  const fieldDefs: Array<{ entity: string; key: string; label: string; type: string; sort: number }> = [
    { entity: "opportunity", key: "competitor", label: "Competitor", type: "text", sort: 1 },
    { entity: "opportunity", key: "site_kw", label: "Site kW", type: "number", sort: 2 },
    { entity: "opportunity", key: "amc_interested", label: "AMC interested", type: "bool", sort: 3 },
    { entity: "opportunity", key: "survey_date", label: "Survey date", type: "date", sort: 4 },
    { entity: "contact", key: "linkedin", label: "LinkedIn", type: "text", sort: 1 },
    { entity: "contact", key: "preferred_wa_hour", label: "Preferred WA hour", type: "number", sort: 2 },
  ];
  for (const f of fieldDefs) {
    await exec(
      conn,
      `INSERT INTO ims_custom_field_defs
         (id, tenant_id, entity, field_key, label, field_type, required, show_on_doc, sort_no, active)
       VALUES
         (:id, :t, :entity, :key, :label, :type, 0, 0, :sort, 1)
       ON DUPLICATE KEY UPDATE label = VALUES(label), field_type = VALUES(field_type), active = 1`,
      {
        id: tid(`ims:crm:cfd:${f.entity}:${f.key}`),
        t,
        entity: f.entity,
        key: f.key,
        label: f.label,
        type: f.type,
        sort: f.sort,
      },
    ).catch(() => undefined);
    bump("crm_custom_field_defs");
  }

  // Playbooks
  for (const pb of PLAYBOOKS) {
    await exec(
      conn,
      `INSERT INTO ims_crm_playbooks (id, tenant_id, name, stage, checklist_json, active)
       VALUES (:id, :t, :name, :stage, :checklist, 1)
       ON DUPLICATE KEY UPDATE checklist_json = VALUES(checklist_json), active = 1`,
      {
        id: tid(`ims:crm:playbook:${pb.stage}`),
        t,
        name: pb.name,
        stage: pb.stage,
        checklist: JSON.stringify(pb.items),
      },
    );
    bump("crm_playbooks");
  }

  // Cadences
  const cadenceDefs = [
    {
      key: "wa-new-lead",
      name: "WhatsApp new-lead nurture",
      targetKind: "enquiry",
      steps: [
        { dayOffset: 0, channel: "whatsapp", template: "Thanks for reaching {{party}} — sharing brochure." },
        { dayOffset: 2, channel: "call", template: "Discovery call — load & budget." },
        { dayOffset: 5, channel: "whatsapp", template: "Gentle nudge with similar project photos." },
        { dayOffset: 10, channel: "email", template: "Formal proposal follow-up." },
      ],
    },
    {
      key: "quote-chase",
      name: "Quote chase (dealer)",
      targetKind: "opportunity",
      steps: [
        { dayOffset: 0, channel: "whatsapp", template: "Quote sent — happy to walk through lines." },
        { dayOffset: 3, channel: "call", template: "Commercial follow-up with champion." },
        { dayOffset: 7, channel: "whatsapp", template: "Any questions on GST / delivery?" },
        { dayOffset: 14, channel: "task", template: "Manager review if silent." },
      ],
    },
  ] as const;
  const cadenceIds = new Map<string, string>();
  for (const c of cadenceDefs) {
    const id = tid(`ims:crm:cadence:${c.key}`);
    cadenceIds.set(c.key, id);
    await exec(
      conn,
      `INSERT INTO ims_crm_cadences
         (id, tenant_id, name, target_kind, active, steps_json, created_by_user_id, created_by_name)
       VALUES (:id, :t, :name, :targetKind, 1, :steps, :uid, :uname)
       ON DUPLICATE KEY UPDATE steps_json = VALUES(steps_json), active = 1`,
      {
        id,
        t,
        name: c.name,
        targetKind: c.targetKind,
        steps: JSON.stringify(c.steps),
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    );
    bump("crm_cadences");
  }

  // Owner quotas — last 18 months + current + next
  for (let m = -17; m <= 1; m++) {
    const d = new Date(`${IMS_TODAY}T00:00:00`);
    d.setUTCMonth(d.getUTCMonth() + m);
    const periodYm = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    for (let oi = 0; oi < fieldStaff.length; oi++) {
      const owner = fieldStaff[oi]!;
      await exec(
        conn,
        `INSERT INTO ims_crm_owner_quotas
           (id, tenant_id, owner_user_id, owner_name, period_ym, target_amount, target_deals)
         VALUES (:id, :t, :ownerId, :ownerName, :periodYm, :amount, :deals)
         ON DUPLICATE KEY UPDATE target_amount = VALUES(target_amount), target_deals = VALUES(target_deals), owner_name = VALUES(owner_name)`,
        {
          id: tid(`ims:crm:quota:${owner.userId}:${periodYm}`),
          t,
          ownerId: owner.userId,
          ownerName: owner.name,
          periodYm,
          amount: 12_00_000 + oi * 2_50_000 + ((m + 17) % 5) * 1_00_000,
          deals: 8 + oi * 2 + ((m + 17) % 3),
        },
      );
      bump("crm_quotas");
    }
  }

  // Contracts / AMC / warranty across accounts (spread ends over 2 years)
  const kinds = ["amc", "warranty", "installed", "subscription"] as const;
  for (let i = 0; i < Math.min(120, accountKeys.length * 2); i++) {
    const key = accountKeys[i % accountKeys.length]!;
    const kind = kinds[i % kinds.length]!;
    const start = addDays(IMS_TODAY, -(40 + (i % window)));
    const ends = addDays(start, 180 + (i % 400));
    const status = ends < IMS_TODAY ? (i % 4 === 0 ? "expired" : "cancelled") : "active";
    await exec(
      conn,
      `INSERT INTO ims_crm_contracts
         (id, tenant_id, party_id, kind, title, serial_no, product_name, starts_on, ends_on, amount, status, notes, created_by_user_id, created_by_name)
       VALUES
         (:id, :t, :partyId, :kind, :title, :serial, :product, :starts, :ends, :amount, :status, :notes, :uid, :uname)
       ON DUPLICATE KEY UPDATE status = VALUES(status), ends_on = VALUES(ends_on), amount = VALUES(amount)`,
      {
        id: tid(`ims:crm:contract:${i}`),
        t,
        partyId: partyId(key),
        kind,
        title:
          kind === "amc"
            ? `AMC — ${key.toUpperCase()} critical power`
            : kind === "warranty"
              ? `Warranty — UPS/Battery pack`
              : kind === "installed"
                ? `Installed base — inverter #${i + 1}`
                : `Subscription monitoring`,
        serial: `SN-${10000 + i}`,
        product: ["5kVA UPS", "10kW Solar", "LED retrofit", "LAN backbone", "Battery bank"][i % 5],
        starts: start,
        ends,
        amount: 25_000 + (i % 20) * 8_500,
        status,
        notes: "JustTestX CRM installed-base / renewal seed",
        uid: ownerUserId,
        uname: OWNER_NAME,
      },
    );
    bump("crm_contracts");
  }

  // Portal tokens for showcase parties
  const portalKeys = accountKeys.slice(0, 24);
  for (let i = 0; i < portalKeys.length; i++) {
    const key = portalKeys[i]!;
    const raw = randomBytes(18).toString("base64url");
    const expires = addDays(IMS_TODAY, 14 + (i % 30));
    await exec(
      conn,
      `INSERT INTO ims_crm_portal_tokens
         (id, tenant_id, party_id, token_hash, purpose, expires_at, revoked, created_by_user_id)
       VALUES (:id, :t, :partyId, :hash, :purpose, :expires, 0, :uid)
       ON DUPLICATE KEY UPDATE expires_at = VALUES(expires_at), revoked = 0`,
      {
        id: tid(`ims:crm:portal:${key}`),
        t,
        partyId: partyId(key),
        hash: hashToken(raw),
        purpose: (["status", "quote", "service"] as const)[i % 3],
        expires: mysqlDt(expires, 23, 59),
        uid: ownerUserId,
      },
    );
    bump("crm_portal_tokens");
  }

  // Extra 2-year opportunities for forecast / lost-reason / health density
  const EXTRA_OPP = 280;
  const stages = ["qualify", "propose", "negotiate", "verbal_commit", "won", "lost"] as const;
  for (let i = 0; i < EXTRA_OPP; i++) {
    const key = accountKeys[i % accountKeys.length]!;
    const stage = stages[i % stages.length]!;
    const daysAgo =
      stage === "won" || stage === "lost"
        ? 15 + (i % Math.max(30, window - 30))
        : 1 + (i % 120);
    const created = addDays(IMS_TODAY, -daysAgo);
    // Spread expected close across past 18 months + next 6 months for forecast pulse
    const closeMonthOffset = -17 + (i % 24);
    const closeBase = new Date(`${IMS_TODAY}T00:00:00`);
    closeBase.setUTCMonth(closeBase.getUTCMonth() + closeMonthOffset);
    closeBase.setUTCDate(5 + (i % 20));
    const closeDate = closeBase.toISOString().slice(0, 10);
    const owner = fieldStaff[i % fieldStaff.length]!;
    const amount = 40_000 + (i % 55) * 35_000;
    const health =
      stage === "won" ? 100 : stage === "lost" ? 0 : 25 + ((i * 17) % 70);
    const doneIds =
      stage === "qualify"
        ? ["q1", "q2"]
        : stage === "propose"
          ? ["p1", "p2"]
          : stage === "negotiate"
            ? i % 3 === 0
              ? ["n1"]
              : ["n1", "n2", "n3"]
            : stage === "verbal_commit"
              ? ["v1", "v2", "v3"]
              : [];
    const custom = {
      competitor: ["Luminous", "Microtek", "Local EPC", "Schneider", ""][i % 5] || null,
      site_kw: 5 + (i % 40),
      amc_interested: i % 3 === 0,
      survey_date: addDays(created, 3),
    };
    await exec(
      conn,
      `INSERT INTO ims_crm_opportunities
         (id, tenant_id, opp_no, name, stage, party_id, primary_contact_id, amount, probability,
          expected_close_date, currency, owner_user_id, owner_name, next_follow_up_at, next_action,
          lost_reason, won_at, closed_at, health_score, playbook_progress_json, custom_fields_json,
          tags_json, created_by_user_id, created_by_name, created_at, updated_at)
       VALUES
         (:id, :t, :oppNo, :name, :stage, :partyId, :contactId, :amount, :prob,
          :closeDate, 'INR', :ownerId, :ownerName, :nextFu, :nextAction,
          :lostReason, :wonAt, :closedAt, :health, :playbook, :custom,
          :tags, :uid, :uname, :createdAt, :updatedAt)
       ON DUPLICATE KEY UPDATE
         stage = VALUES(stage), amount = VALUES(amount), health_score = VALUES(health_score),
         expected_close_date = VALUES(expected_close_date), custom_fields_json = VALUES(custom_fields_json)`,
      {
        id: tid(`ims:crm:opp:vol2:${i}`),
        t,
        oppNo: `OPP-2Y-${String(i + 1).padStart(4, "0")}`,
        name: `${key.toUpperCase()} — 2Y ${["Solar", "UPS", "Battery", "LED", "Network"][i % 5]} #${i + 1}`,
        stage,
        partyId: partyId(key),
        contactId: primaryByParty.get(key) ?? null,
        amount,
        prob:
          stage === "qualify"
            ? 20
            : stage === "propose"
              ? 40
              : stage === "negotiate"
                ? 60
                : stage === "verbal_commit"
                  ? 85
                  : stage === "won"
                    ? 100
                    : 0,
        closeDate,
        ownerId: owner.userId,
        ownerName: owner.name,
        nextFu:
          stage === "won" || stage === "lost"
            ? null
            : mysqlDt(addDays(IMS_TODAY, i % 5 === 0 ? -2 : 1 + (i % 8)), 11, 0),
        nextAction:
          stage === "won" || stage === "lost"
            ? null
            : ["Call champion", "Send revised quote", "Site survey", "WA nudge", "Credit check"][i % 5],
        lostReason: stage === "lost" ? ["Price / budget mismatch", "Went with competitor", "Project deferred", "No budget this FY", "Unresponsive"][i % 5] : null,
        wonAt: stage === "won" ? mysqlDt(addDays(created, 8), 16, 0) : null,
        closedAt: stage === "won" || stage === "lost" ? mysqlDt(addDays(created, 8), 16, 0) : null,
        health,
        playbook: JSON.stringify({ doneIds, pct: doneIds.length ? 70 : 0 }),
        custom: JSON.stringify(custom),
        tags: JSON.stringify(["JustTestX", "2y-volume", stage]),
        uid: ownerUserId,
        uname: OWNER_NAME,
        createdAt: mysqlDt(created, 9 + (i % 8), i % 50),
        updatedAt: mysqlDt(addDays(created, Math.min(20, i % 15)), 14, 0),
      },
    );
    bump("crm_opportunities_2y");

    // Activities trail for open + recent closed
    if (i % 2 === 0) {
      for (let a = 0; a < 1 + (i % 4); a++) {
        await exec(
          conn,
          `INSERT INTO ims_crm_opportunity_activities
             (id, tenant_id, opportunity_id, kind, direction, summary, actor_user_id, actor_name, created_at)
           VALUES (:id, :t, :oppId, :kind, :dir, :summary, :uid, :uname, :createdAt)
           ON DUPLICATE KEY UPDATE summary = VALUES(summary)`,
          {
            id: tid(`ims:crm:act:vol2:${i}:${a}`),
            t,
            oppId: tid(`ims:crm:opp:vol2:${i}`),
            kind: ["note", "call", "whatsapp", "email"][a % 4],
            dir: a % 2 === 0 ? "outbound" : "inbound",
            summary: `2Y seed activity ${a + 1} — ${["discovery", "quote walkthrough", "price pushback", "site visit"][a % 4]}`,
            uid: owner.userId,
            uname: owner.name,
            createdAt: mysqlDt(addDays(created, a), 10 + a, 15),
          },
        );
        bump("crm_activities_2y");
      }
    }
  }

  // Cadence enrollments on a sample of open opps / enquiries
  const openOpps = await exec(
    conn,
    `SELECT 1`,
    {},
  ).catch(() => undefined);
  void openOpps;
  for (let i = 0; i < 40; i++) {
    const key = accountKeys[i % accountKeys.length]!;
    const cadenceId = cadenceIds.get(i % 2 === 0 ? "quote-chase" : "wa-new-lead")!;
    const targetKind = i % 2 === 0 ? "opportunity" : "enquiry";
    await exec(
      conn,
      `INSERT INTO ims_crm_cadence_enrollments
         (id, tenant_id, cadence_id, target_kind, target_id, party_id, step_index, status, next_due_at, owner_user_id)
       VALUES (:id, :t, :cadenceId, :targetKind, :targetId, :partyId, :step, 'active', :nextDue, :ownerId)
       ON DUPLICATE KEY UPDATE next_due_at = VALUES(next_due_at), status = 'active'`,
      {
        id: tid(`ims:crm:enroll:${i}`),
        t,
        cadenceId,
        targetKind,
        targetId: targetKind === "opportunity" ? tid(`ims:crm:opp:vol2:${i}`) : tid(`ims:crm:enq:vol2:${i}`),
        partyId: partyId(key),
        step: i % 3,
        nextDue: mysqlDt(addDays(IMS_TODAY, (i % 6) - 1), 10, 0),
        ownerId: fieldStaff[i % fieldStaff.length]!.userId,
      },
    );
    bump("crm_cadence_enrollments");
  }

  // Extra enquiries across 2 years for source analytics
  for (let i = 0; i < 180; i++) {
    const key = accountKeys[i % accountKeys.length]!;
    const created = addDays(IMS_TODAY, -(1 + (i % window)));
    const sources = ["whatsapp", "phone", "website", "email", "referral", "campaign", "partner", "walk_in", "marketplace", "social"];
    const stage =
      i % 11 === 0
        ? "won"
        : i % 9 === 0
          ? "lost"
          : i % 7 === 0
            ? "quoted"
            : (["new", "acknowledged", "analyzing", "followup", "site_visit_scheduled"] as const)[i % 5];
    await exec(
      conn,
      `INSERT INTO ims_enquiries
         (id, tenant_id, enquiry_no, stage, priority, temperature, lead_score,
          source, sub_source, ack_status, ack_channel, ack_at, ack_sla_due_at,
          party_id, customer_name, customer_company, customer_phone, customer_email,
          customer_city, customer_state, subject, category, engagement, requirements, estimated_value,
          site_visit_required, owner_user_id, owner_name, next_follow_up_at, next_action,
          activity_count, site_visit_count, created_by_user_id, created_by_name, created_at)
       VALUES
         (:id, :t, :enqNo, :stage, :priority, :temp, :score,
          :source, '2Y CRM volume pack', 'sent', 'whatsapp', :ackAt, :ackSla,
          :partyId, :cName, :cCompany, :cPhone, :cEmail,
          'Bengaluru', 'Karnataka', :subject, :category, :engagement, :req, :estVal,
          :svr, :ownerId, :ownerName, :nextFu, :nextAction,
          :actCount, 0, :uid, :uname, :createdAt)
       ON DUPLICATE KEY UPDATE stage = VALUES(stage), estimated_value = VALUES(estimated_value)`,
      {
        id: tid(`ims:crm:enq:vol2:${i}`),
        t,
        enqNo: `ENQ-2Y-${String(i + 1).padStart(4, "0")}`,
        stage,
        priority: ["low", "normal", "high", "urgent"][i % 4],
        temp: ["cold", "warm", "hot"][i % 3],
        score: 25 + (i % 70),
        source: sources[i % sources.length],
        ackAt: mysqlDt(created, 10, 0),
        ackSla: mysqlDt(created, 14, 0),
        partyId: partyId(key),
        cName: `Contact ${key}`,
        cCompany: key.toUpperCase(),
        cPhone: `+91 98${String(50000000 + i).slice(0, 8)}`,
        cEmail: `enq.${key}.${i}@justtestx.example`,
        subject: `2Y enquiry — ${["Solar", "UPS", "LED", "LAN"][i % 4]} interest`,
        category: ["solar", "ups", "battery", "lighting", "other"][i % 5],
        engagement: ["sale", "amc", "srv", "pm"][i % 4],
        req: "High-volume 2-year CRM seed enquiry",
        estVal: 30_000 + (i % 40) * 22_000,
        svr: i % 4 === 0 ? 1 : 0,
        ownerId: fieldStaff[i % fieldStaff.length]!.userId,
        ownerName: fieldStaff[i % fieldStaff.length]!.name,
        nextFu: stage === "won" || stage === "lost" ? null : mysqlDt(addDays(IMS_TODAY, (i % 5) - 1), 11, 0),
        nextAction: stage === "won" || stage === "lost" ? null : "Follow up",
        actCount: 1 + (i % 5),
        uid: ownerUserId,
        uname: OWNER_NAME,
        createdAt: mysqlDt(created, 9, i % 50),
      },
    ).catch(() => undefined);
    bump("crm_enquiries_2y");
  }

  // Service tickets density across 2 years
  for (let i = 0; i < 100; i++) {
    const key = accountKeys[i % accountKeys.length]!;
    const created = addDays(IMS_TODAY, -(1 + (i % Math.min(400, window))));
    const status = ["open", "in_progress", "waiting", "resolved", "closed"][i % 5]!;
    const slaDue =
      status === "resolved" || status === "closed"
        ? mysqlDt(addDays(created, 1), 16, 0)
        : i % 5 === 0
          ? mysqlDt(addDays(created, -1), 10, 0)
          : mysqlDt(addDays(created, 1), 18, 0);
    const owner = fieldStaff[i % fieldStaff.length]!;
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
       ON DUPLICATE KEY UPDATE status = VALUES(status), sla_due_at = VALUES(sla_due_at), ticket_kind = 'customer'`,
      {
        id: tid(`ims:crm:tkt:vol2:${i}`),
        t,
        ticketNo: `SRV-2Y-${String(i + 1).padStart(4, "0")}`,
        subject: `${["Battery backup failing", "Inverter trip", "AMC visit due", "Spare request", "Noise complaint"][i % 5]} — ${key}`,
        category: ["ups", "battery", "solar", "other"][i % 4],
        engagement: ["srv", "amc", "pm", "gsr"][i % 4],
        priority: ["low", "normal", "high", "urgent"][i % 4],
        status,
        description: "JustTestX 2Y CRM service seed",
        thread: JSON.stringify([
          { at: mysqlDt(created, 10, 0), by: OWNER_NAME, text: "2Y volume seed ticket" },
        ]),
        uid: ownerUserId,
        uname: OWNER_NAME,
        assigneeId: owner.userId,
        assigneeName: owner.name,
        resolvedAt: status === "resolved" || status === "closed" ? mysqlDt(addDays(created, 2), 16, 0) : null,
        partyId: partyId(key),
        contactId: primaryByParty.get(key) ?? null,
        channel: ["whatsapp", "phone", "email", "portal", "walk_in"][i % 5],
        slaDue,
      },
    ).catch(() => undefined);
    bump("crm_tickets_2y");
  }
}
