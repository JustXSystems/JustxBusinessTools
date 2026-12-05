import { Router } from "express";
import { pool } from "../../db.js";
import { logAudit } from "../../lib/audit.js";
import { applyPlanToOrganization } from "../../lib/payments/org-subscription.js";
import { isPlatformAdmin, orgEqualsSql, orgScopeParams } from "../../lib/platform-admin.js";
import {
  ensureSubscriptionPlanSchema,
  getCatalogPlan,
  listCatalogPlans,
} from "../../lib/subscription-plans.js";
import {
  listRenewalCandidates,
  runRenewalNoticeJob,
  markDueNoticesSent,
  runExpiredSubscriptionJob,
} from "../../lib/subscriptions/renewal-notices.js";
import { notifySubscriptionAssigned } from "../../lib/notification-billing.js";
import { resolveUserCategory } from "../../lib/pricing-engine.js";
import { isValidGstin, normalizeGstin } from "../../lib/gstin.js";
import {
  deletePromoCode,
  listPromoCodes,
  upsertPromoCode,
} from "../../lib/promo-codes.js";
import { activateToolCommerce } from "../../lib/commerce.js";
import { refreshOrgMrr, revokeToolLicensesForOrg } from "../../lib/tool-licenses.js";
import { getToolSku } from "../../lib/tool-skus.js";
import {
  getCommercePolicy,
  resetCommercePolicy,
  saveCommercePolicy,
} from "../../lib/config/commerce-policy.js";
import {
  getOnPremPricing,
  resetOnPremPricing,
  saveOnPremPricing,
} from "../../lib/config/onprem-pricing.js";

const router = Router();

function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86400000);
}

router.get("/plans", async (_req, res) => {
  res.json({ plans: await listCatalogPlans() });
});

router.post("/plans", async (_req, res) => {
  res.status(400).json({
    error: "Only two modes exist (limited / unlimited). Edit the Free or Pro plan instead of creating more.",
  });
});

router.put("/plans/:id", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to edit catalog plans" });
    return;
  }
  await ensureSubscriptionPlanSchema();
  const id = req.params.id;
  if (id !== "free" && id !== "pro") {
    res.status(400).json({ error: "Only the limited (free) and unlimited (pro) plans can be edited" });
    return;
  }

  // Availability-only patch
  if (req.body?.available != null && typeof req.body?.name !== "string") {
    await pool.query(`UPDATE subscription_plans SET available = :available WHERE id = :id`, {
      id,
      available: req.body.available ? 1 : 0,
    });
    await logAudit("plan.availability", "subscription_plan", id, { available: Boolean(req.body.available) }, req.ip);
    res.json({ ok: true, plan: await getCatalogPlan(id) });
    return;
  }

  const fullEdit = typeof req.body?.name === "string";
  if (!fullEdit) {
    res.status(400).json({ error: "Send the full plan fields to save" });
    return;
  }

  const accessMode = id === "pro" ? "unlimited" : "limited";
  const recordLimit =
    accessMode === "unlimited" ? null : Math.max(1, Number(req.body?.recordLimit ?? 28));
  const available = req.body?.available == null ? 1 : req.body.available ? 1 : 0;
  await pool.query(
    `UPDATE subscription_plans SET
       name = :name,
       tagline = :tagline,
       description = :description,
       price_inr = :price,
       billing_interval = :interval,
       record_limit = :limit,
       access_mode = :accessMode,
       features = :features,
       available = :available,
       highlighted = :highlighted,
       trial_days = :trialDays,
       tier_label = :tierLabel
     WHERE id = :id`,
    {
      id,
      name: String(req.body.name).trim(),
      tagline: req.body?.tagline ?? null,
      description: req.body?.description ?? null,
      price: Number(req.body?.priceInr ?? 0),
      interval: req.body?.billingInterval ?? "month",
      limit: recordLimit,
      accessMode,
      features: JSON.stringify(Array.isArray(req.body?.features) ? req.body.features : []),
      available,
      highlighted: Number(accessMode === "unlimited"),
      trialDays: Math.max(0, Math.min(365, Number(req.body?.trialDays ?? 0))),
      tierLabel: req.body?.tierLabel ? String(req.body.tierLabel).trim().slice(0, 40) : null,
    },
  );
  await logAudit("plan.update", "subscription_plan", id, { name: req.body.name, accessMode, available }, req.ip);
  res.json({ ok: true, plan: await getCatalogPlan(id) });
});

router.delete("/plans/:id", async (_req, res) => {
  res.status(400).json({ error: "The two modes cannot be deleted" });
});

router.post("/assign", async (req, res) => {
  const planId = String(req.body?.planId ?? "");
  const plan = await getCatalogPlan(planId);
  if (!plan || (planId !== "free" && planId !== "pro")) {
    res.status(400).json({ error: "Assign free (limited) or pro (unlimited)" });
    return;
  }
  const { requireAdminOrgId, adminResolveError } = await import("../../lib/admin/tenant-guard.js");
  const orgResolved = requireAdminOrgId(req.body?.organizationId);
  if (adminResolveError(orgResolved)) {
    res.status(orgResolved.status).json({ error: orgResolved.error });
    return;
  }
  const orgId = orgResolved;

  await applyPlanToOrganization(orgId, plan.id, {
    trialDays: plan.trialDays,
  });
  if (plan.id === "pro") {
    const licenseDays = plan.trialDays > 0 ? plan.trialDays : 365;
    const { activateAllToolsPack } = await import("../../lib/commerce.js");
    await activateAllToolsPack({
      orgId,
      source: plan.trialDays > 0 ? "trial" : "admin",
      periodEnd: new Date(Date.now() + licenseDays * 24 * 60 * 60 * 1000),
    });
  } else {
    const { deactivateToolCommerce } = await import("../../lib/commerce.js");
    await deactivateToolCommerce({ orgId });
  }
  await logAudit(
    "subscription.assign",
    "org_subscription",
    String(orgId),
    { planId: plan.id, mode: plan.id === "pro" ? "all_tools_pack" : "platform_limited" },
    req.ip,
  );
  await notifySubscriptionAssigned({
    organizationId: orgId,
    planId: plan.id,
    planName: plan.name,
    trialDays: plan.trialDays,
  });
  res.json({ ok: true, planId: plan.id, accessMode: plan.accessMode, organizationId: orgId });
});

router.get("/active", async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT s.plan_id, s.status, s.current_period_start, s.current_period_end, s.mrr_inr, s.payment_provider,
            s.organization_id, o.name AS org_name,
            p.name AS plan_name, p.price_inr, p.access_mode, p.record_limit
     FROM org_subscriptions s
     LEFT JOIN subscription_plans p ON p.id = s.plan_id
     LEFT JOIN organizations o ON o.id = s.organization_id
     WHERE ${orgEqualsSql("s.organization_id")}
     ORDER BY o.name, s.organization_id`,
    orgScopeParams(),
  );
  const list = Array.isArray(rows) ? rows : [];

  // Enrich each org with user category (GSTIN + branch count), active licenses/trials, and record usage.
  const orgCategoryMeta = new Map<
    number,
    { branchCount: number; hasValidGstin: boolean; activeLicenses: number; activeTrials: number; totalRecords: number }
  >();
  const ensureMeta = (orgId: number) => {
    let cur = orgCategoryMeta.get(orgId);
    if (!cur) {
      cur = { branchCount: 0, hasValidGstin: false, activeLicenses: 0, activeTrials: 0, totalRecords: 0 };
      orgCategoryMeta.set(orgId, cur);
    }
    return cur;
  };

  try {
    const [bpRows] = await pool.query(
      `SELECT organization_id, gstin FROM business_profiles WHERE ${orgEqualsSql("organization_id")}`,
      orgScopeParams(),
    );
    for (const row of Array.isArray(bpRows) ? bpRows : []) {
      const r = row as { organization_id?: number; gstin?: string | null };
      const orgId = Number(r.organization_id);
      if (!orgId) continue;
      const m = ensureMeta(orgId);
      m.branchCount += 1;
      if (isValidGstin(normalizeGstin(r.gstin))) m.hasValidGstin = true;
    }
  } catch {
    /* ignore */
  }

  try {
    const [licRows] = await pool.query(
      `SELECT bp.organization_id, COUNT(*) AS cnt
       FROM profile_tool_licenses l
       INNER JOIN business_profiles bp ON bp.id = l.business_profile_id
       WHERE ${orgEqualsSql("bp.organization_id")}
         AND l.status = 'active'
         AND (l.current_period_end IS NULL OR l.current_period_end > NOW())
       GROUP BY bp.organization_id`,
      orgScopeParams(),
    );
    for (const row of Array.isArray(licRows) ? licRows : []) {
      const r = row as { organization_id?: number; cnt?: number };
      const orgId = Number(r.organization_id);
      if (orgId) ensureMeta(orgId).activeLicenses = Number(r.cnt) || 0;
    }
  } catch {
    /* ignore */
  }

  try {
    const [trialRows] = await pool.query(
      `SELECT organization_id, COUNT(*) AS cnt
       FROM org_subscription_items
       WHERE ${orgEqualsSql("organization_id")}
         AND status = 'active'
         AND source = 'trial'
       GROUP BY organization_id`,
      orgScopeParams(),
    );
    for (const row of Array.isArray(trialRows) ? trialRows : []) {
      const r = row as { organization_id?: number; cnt?: number };
      const orgId = Number(r.organization_id);
      if (orgId) ensureMeta(orgId).activeTrials = Number(r.cnt) || 0;
    }
  } catch {
    /* ignore */
  }

  try {
    const [usageRows] = await pool.query(
      `SELECT bp.organization_id, COALESCE(SUM(u.record_count), 0) AS total_records
       FROM tool_usage u
       INNER JOIN business_profiles bp ON bp.id = u.business_profile_id
       WHERE ${orgEqualsSql("bp.organization_id")}
       GROUP BY bp.organization_id`,
      orgScopeParams(),
    );
    for (const row of Array.isArray(usageRows) ? usageRows : []) {
      const r = row as { organization_id?: number; total_records?: number };
      const orgId = Number(r.organization_id);
      if (orgId) ensureMeta(orgId).totalRecords = Number(r.total_records) || 0;
    }
  } catch {
    /* ignore */
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const commercePolicy = await getCommercePolicy();

  const tenants = list.map((item) => {
    const r = item as Record<string, unknown>;
    const orgId = Number(r.organization_id);
    const periodEnd = r.current_period_end ? String(r.current_period_end) : null;
    let daysLeft: number | null = null;
    if (periodEnd) {
      daysLeft = daysBetween(today, new Date(periodEnd));
    }
    const meta = orgCategoryMeta.get(orgId);
    const branchCount = Math.max(1, meta?.branchCount ?? 1);
    const userCategory = resolveUserCategory({
      gstin: meta?.hasValidGstin ? "27ABCDE1234F1Z5" : null,
      branchCount,
      enterpriseMinBranches: commercePolicy.enterpriseMinBranches,
    });
    return {
      organizationId: orgId,
      organizationName: String(r.org_name ?? ""),
      planId: String(r.plan_id),
      planName: r.plan_name ? String(r.plan_name) : String(r.plan_id),
      status: String(r.status),
      mrrInr: Number(r.mrr_inr ?? 0),
      periodStart: r.current_period_start ? String(r.current_period_start).slice(0, 10) : null,
      periodEnd: periodEnd ? periodEnd.slice(0, 10) : null,
      daysLeft,
      accessMode: String(r.access_mode ?? (r.plan_id === "pro" ? "unlimited" : "limited")),
      recordLimit: r.record_limit == null ? null : Number(r.record_limit),
      provider: (r.payment_provider as string | null) ?? null,
      userCategory,
      branchCount,
      activeLicenses: meta?.activeLicenses ?? 0,
      activeTrials: meta?.activeTrials ?? 0,
      totalRecords: meta?.totalRecords ?? 0,
    };
  });

  const row = list[0] as Record<string, unknown> | undefined;
  const r = row ?? null;
  res.json({
    subscription: r
      ? {
          planId: String(r.plan_id),
          planName: r.plan_name ? String(r.plan_name) : String(r.plan_id),
          status: String(r.status),
          periodStart: r.current_period_start ? String(r.current_period_start) : null,
          periodEnd: r.current_period_end ? String(r.current_period_end) : null,
          mrrInr: Number(r.mrr_inr ?? 0),
          provider: (r.payment_provider as string | null) ?? null,
          priceInr: Number(r.price_inr ?? 0),
          accessMode: String(r.access_mode ?? (r.plan_id === "pro" ? "unlimited" : "limited")),
          recordLimit: r.record_limit == null ? null : Number(r.record_limit),
        }
      : null,
    tenants,
    summary: {
      total: tenants.length,
      unlimited: tenants.filter((t) => t.accessMode === "unlimited" || t.planId === "pro").length,
      limited: tenants.filter((t) => t.accessMode !== "unlimited" && t.planId !== "pro").length,
      renewingSoon: tenants.filter((t) => t.daysLeft != null && t.daysLeft >= 0 && t.daysLeft <= 14).length,
      totalMrr: tenants.reduce((sum, t) => sum + t.mrrInr, 0),
      personal: tenants.filter((t) => t.userCategory === "individual").length,
      business: tenants.filter((t) => t.userCategory === "business").length,
      enterprise: tenants.filter((t) => t.userCategory === "enterprise").length,
      activeTrials: tenants.reduce((sum, t) => sum + t.activeTrials, 0),
      mrrByCategory: {
        individual: tenants
          .filter((t) => t.userCategory === "individual")
          .reduce((sum, t) => sum + t.mrrInr, 0),
        business: tenants
          .filter((t) => t.userCategory === "business")
          .reduce((sum, t) => sum + t.mrrInr, 0),
        enterprise: tenants
          .filter((t) => t.userCategory === "enterprise")
          .reduce((sum, t) => sum + t.mrrInr, 0),
      },
    },
  });
});

router.post("/grant-tool", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to grant tool licenses" });
    return;
  }
  const orgId = Number(req.body?.organizationId ?? 0);
  const toolId = String(req.body?.toolId ?? "").trim();
  const mode = req.body?.mode === "trial" ? "trial" : "paid";
  const days = Math.max(1, Math.min(730, Math.round(Number(req.body?.days ?? (mode === "trial" ? 14 : 30)))));
  if (!orgId || !toolId) {
    res.status(400).json({ error: "organizationId and toolId are required" });
    return;
  }
  const sku = await getToolSku(toolId);
  if (!sku) {
    res.status(404).json({ error: `Tool SKU '${toolId}' not found` });
    return;
  }
  const [profileRows] = await pool.query(
    `SELECT id FROM business_profiles WHERE organization_id = :orgId ORDER BY id ASC`,
    { orgId },
  );
  const profileIds = (Array.isArray(profileRows) ? profileRows : [])
    .map((r) => Number((r as { id?: number }).id))
    .filter((id) => id > 0);
  if (profileIds.length === 0) {
    res.status(404).json({ error: "No business profiles found for this organization" });
    return;
  }
  let latestEnd: Date | null = null;
  for (const profileId of profileIds) {
    const out = await activateToolCommerce({
      profileId,
      orgId,
      toolIds: [toolId],
      source: mode === "trial" ? "trial" : "admin",
      defaultDays: days,
      preferTrial: mode === "trial",
    });
    latestEnd = out.periodEnd;
  }
  const mrrInr = await refreshOrgMrr(orgId);
  await logAudit(
    "subscription.grant_tool",
    "org_tool_license",
    `${orgId}:${toolId}`,
    { orgId, toolId, mode, days, profileCount: profileIds.length, mrrInr },
    req.ip,
  );
  res.json({
    ok: true,
    organizationId: orgId,
    toolId,
    mode,
    days,
    profileCount: profileIds.length,
    periodEnd: latestEnd ? latestEnd.toISOString() : null,
    mrrInr,
  });
});

router.get("/tenants/:orgId/licenses", async (req, res) => {
  const orgId = Number(req.params.orgId);
  if (!orgId) {
    res.status(400).json({ error: "Invalid organizationId" });
    return;
  }
  const [rows] = await pool.query(
    `SELECT l.tool_id,
            COALESCE(sku.name, l.tool_id) AS tool_name,
            COALESCE(sku.price_inr, 0) AS price_inr,
            COUNT(DISTINCT l.business_profile_id) AS branch_count,
            MIN(l.current_period_end) AS period_end,
            MAX(CASE WHEN si.source = 'trial' AND si.status = 'active' THEN 1 ELSE 0 END) AS is_trial,
            MAX(si.source) AS source
     FROM profile_tool_licenses l
     INNER JOIN business_profiles bp ON bp.id = l.business_profile_id
     LEFT JOIN tool_skus sku ON sku.tool_id = l.tool_id
     LEFT JOIN org_subscription_items si
       ON si.organization_id = bp.organization_id AND si.tool_id = l.tool_id AND si.status = 'active'
     WHERE bp.organization_id = :orgId
       AND ${orgEqualsSql("bp.organization_id")}
       AND l.status = 'active'
       AND (l.current_period_end IS NULL OR l.current_period_end > NOW())
     GROUP BY l.tool_id, sku.name, sku.price_inr
     ORDER BY period_end ASC`,
    { ...orgScopeParams(), orgId },
  );
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const licenses = (Array.isArray(rows) ? rows : []).map((row) => {
    const r = row as Record<string, unknown>;
    const periodEnd = r.period_end ? String(r.period_end).slice(0, 10) : null;
    return {
      toolId: String(r.tool_id),
      toolName: String(r.tool_name ?? r.tool_id),
      priceInr: Number(r.price_inr ?? 0),
      branchCount: Number(r.branch_count ?? 1),
      periodEnd,
      daysLeft: periodEnd ? daysBetween(today, new Date(periodEnd)) : null,
      isTrial: Number(r.is_trial ?? 0) > 0,
      source: r.source ? String(r.source) : "admin",
    };
  });
  res.json({ organizationId: orgId, licenses });
});

router.post("/revoke-tool", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to revoke tool licenses" });
    return;
  }
  const orgId = Number(req.body?.organizationId ?? 0);
  const toolId = String(req.body?.toolId ?? "").trim();
  if (!orgId || !toolId) {
    res.status(400).json({ error: "organizationId and toolId are required" });
    return;
  }
  await revokeToolLicensesForOrg(orgId, [toolId]);
  await pool.query(
    `UPDATE org_subscription_items SET status = 'cancelled'
     WHERE organization_id = :orgId AND tool_id = :toolId AND status = 'active'`,
    { orgId, toolId },
  );
  const mrrInr = await refreshOrgMrr(orgId);
  await logAudit(
    "subscription.revoke_tool",
    "profile_tool_license",
    `${orgId}:${toolId}`,
    { orgId, toolId, mrrInr },
    req.ip,
  );
  res.json({ ok: true, organizationId: orgId, toolId, mrrInr });
});

router.get("/renewals", async (req, res) => {
  const withinDays = Math.max(1, Number(req.query.withinDays ?? 14));
  res.json({ candidates: await listRenewalCandidates(withinDays), withinDays });
});

router.post("/renewals/run", async (req, res) => {
  const withinDays = Math.max(1, Number(req.body?.withinDays ?? 14));
  const result = await runRenewalNoticeJob(withinDays);
  const expired = await runExpiredSubscriptionJob();
  const autoSent = await markDueNoticesSent();
  await logAudit(
    "subscription.renewals.run",
    "subscription_notice",
    "batch",
    { ...result, expired, autoSent, withinDays },
    req.ip,
  );
  res.json({ ...result, expired, autoSent, withinDays });
});

router.get("/notices", async (_req, res) => {
  const [rows] = await pool.query(
    `SELECT id, organization_id, kind, channel, title, body, due_at, sent_at, created_at
     FROM subscription_notices WHERE ${orgEqualsSql("organization_id")} ORDER BY created_at DESC LIMIT 50`,
    orgScopeParams(),
  );
  res.json({
    notices: (Array.isArray(rows) ? rows : []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: Number(r.id),
        organizationId: Number(r.organization_id),
        kind: String(r.kind),
        channel: String(r.channel),
        title: String(r.title),
        body: String(r.body),
        dueAt: r.due_at ? String(r.due_at) : null,
        sentAt: r.sent_at ? String(r.sent_at) : null,
        createdAt: String(r.created_at),
      };
    }),
  });
});

router.post("/notices", async (req, res) => {
  const { requireAdminOrgId, adminResolveError } = await import("../../lib/admin/tenant-guard.js");
  const orgResolved = requireAdminOrgId(req.body?.organizationId);
  if (adminResolveError(orgResolved)) {
    res.status(orgResolved.status).json({ error: orgResolved.error });
    return;
  }
  const orgId = orgResolved;
  const title = String(req.body?.title ?? "").trim();
  const body = String(req.body?.body ?? "").trim();
  if (!title || !body) {
    res.status(400).json({ error: "title and body required" });
    return;
  }
  const [result] = await pool.query(
    `INSERT INTO subscription_notices (organization_id, kind, channel, title, body, due_at)
     VALUES (:orgId, :kind, :channel, :title, :body, :dueAt)`,
    {
      orgId,
      kind: req.body?.kind ?? "renewal",
      channel: req.body?.channel ?? "in_app",
      title,
      body,
      dueAt: req.body?.dueAt ?? null,
    },
  );
  res.status(201).json({ id: Number((result as { insertId: number }).insertId) });
});

router.post("/notices/:id/send", async (req, res) => {
  await pool.query(
    `UPDATE subscription_notices SET sent_at = CURRENT_TIMESTAMP
     WHERE id = :id AND ${orgEqualsSql("organization_id")}`,
    { id: Number(req.params.id), ...orgScopeParams() },
  );
  await logAudit("subscription.notice.send", "subscription_notice", req.params.id, undefined, req.ip);
  res.json({ ok: true });
});

router.get("/promos", async (_req, res) => {
  res.json({ promos: await listPromoCodes() });
});

router.post("/promos", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to manage promo codes" });
    return;
  }
  try {
    const promo = await upsertPromoCode({
      code: String(req.body?.code ?? ""),
      description: req.body?.description ?? null,
      discountType: req.body?.discountType,
      discountValue: Number(req.body?.discountValue ?? 0),
      userCategory: req.body?.userCategory,
      billingCycle: req.body?.billingCycle,
      minAmountInr: req.body?.minAmountInr,
      maxRedemptions: req.body?.maxRedemptions,
      maxPerOrg: req.body?.maxPerOrg,
      expiresAt: req.body?.expiresAt ?? null,
      active: req.body?.active,
      featured: req.body?.featured,
    });
    await logAudit("promo.upsert", "promo_code", promo.code, {
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      userCategory: promo.userCategory,
      billingCycle: promo.billingCycle,
    }, req.ip);
    res.status(201).json({ promo });
  } catch (err) {
    const status = Number((err as { status?: number }).status) || 400;
    res.status(status).json({ error: err instanceof Error ? err.message : "Could not save promo code" });
  }
});

router.delete("/promos/:code", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to manage promo codes" });
    return;
  }
  await deletePromoCode(req.params.code);
  await logAudit("promo.delete", "promo_code", req.params.code, undefined, req.ip);
  res.json({ ok: true });
});

router.get("/policy", async (_req, res) => {
  res.json({ policy: await getCommercePolicy() });
});

router.put("/policy", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to edit commerce policy" });
    return;
  }
  const before = await getCommercePolicy();
  const policy = await saveCommercePolicy(req.body ?? {});
  await logAudit("commerce_policy.update", "platform_config", "commerce_policy", { before, after: policy }, req.ip);
  res.json({ ok: true, policy });
});

router.post("/policy/reset", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to reset commerce policy" });
    return;
  }
  const policy = await resetCommercePolicy();
  await logAudit("commerce_policy.reset", "platform_config", "commerce_policy", { after: policy }, req.ip);
  res.json({ ok: true, policy });
});

router.get("/onprem-pricing", async (_req, res) => {
  res.json({ pricing: await getOnPremPricing() });
});

router.put("/onprem-pricing", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to edit On-Premise pricing" });
    return;
  }
  const before = await getOnPremPricing();
  const pricing = await saveOnPremPricing(req.body ?? {});
  await logAudit("onprem_pricing.update", "platform_config", "onprem_pricing", { before, after: pricing }, req.ip);
  res.json({ ok: true, pricing });
});

router.post("/onprem-pricing/reset", async (req, res) => {
  if (!isPlatformAdmin()) {
    res.status(403).json({ error: "Platform admin required to reset On-Premise pricing" });
    return;
  }
  const pricing = await resetOnPremPricing();
  await logAudit("onprem_pricing.reset", "platform_config", "onprem_pricing", { after: pricing }, req.ip);
  res.json({ ok: true, pricing });
});

export default router;
