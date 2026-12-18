import "dotenv/config";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import adminRouter from "./routes/admin/index.js";
import analyticsRouter from "./routes/analytics.js";
import authRouter from "./routes/auth.js";
import configRouter from "./routes/config.js";
import documentsRouter from "./routes/documents.js";
import clientsRouter from "./routes/clients.js";
import expensesRouter from "./routes/expenses.js";
import invoicesRouter from "./routes/invoices.js";
import notificationsRouter from "./routes/notifications.js";
import profileRouter from "./routes/profile.js";
import profileTeamRouter from "./routes/profile-team.js";
import profileDriveRouter from "./routes/profile-drive.js";
import sequencesRouter from "./routes/sequences.js";
import statsRouter from "./routes/stats.js";
import subscriptionRouter from "./routes/subscription.js";
import onPremSelfServiceRouter from "./routes/onprem-self-service.js";
import installerKitRouter from "./routes/installer-kit.js";
import tenantMigrationRouter from "./routes/tenant-migration.js";
import toolMigrationRouter from "./routes/tool-migration.js";
import toolsRouter from "./routes/tools.js";
import tasksRouter from "./routes/tasks.js";
import webhooksRouter from "./routes/webhooks.js";
import filesRouter from "./routes/files.js";
import quotationV1Router from "./routes/quotation-v1.js";
import publicQuotationV1Router from "./routes/public-quotation-v1.js";
import publicBomProposalRouter from "./routes/public-bom-proposal.js";
import publicInvoicePortalRouter from "./routes/public-invoice-portal.js";
import publicCrmPortalRouter from "./routes/public-crm-portal.js";
import publicImsEnquiryRouter from "./routes/public-ims-enquiry.js";
import siteSurveyV1Router from "./routes/site-survey-v1.js";
import artifactsRouter from "./routes/artifacts.js";
import emailOutboxRouter from "./routes/email-outbox.js";
import bosRouter from "./routes/bos.js";
import imsRouter from "./routes/ims.js";
import partiesRouter from "./routes/parties.js";
import { requestContextMiddleware } from "./middleware/request-context.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { requireBranchAccess } from "./middleware/require-write.js";
import { requireOperatorActAs } from "./middleware/require-operator-act-as.js";
import { startAnalyticsRollupScheduler } from "./jobs/analytics-rollup.js";
import { startRenewalNoticeScheduler } from "./jobs/renewal-notices.js";
import { startOnPremLicenseReminderScheduler } from "./jobs/onprem-license-reminders.js";
import { startFollowUpReminderScheduler } from "./jobs/quotation-followup-reminders.js";
import { startTallySyncScheduler } from "./jobs/tally-sync.js";
import { initSmsProvider } from "./lib/auth/init-sms.js";
import { ensureArtifactDeliverySchema } from "./lib/artifact-delivery.js";
import { ensureEmailOutboxSchema } from "./lib/email-outbox.js";
import { startArtifactDispatchScheduler } from "./lib/artifact-dispatch.js";
import { startTenantMigrationJobScheduler } from "./lib/tenant-migration-jobs.js";
import { ensureProfileDriveSchema } from "./lib/profile-drive-oauth.js";
import { ensureGstinUniqueness } from "./lib/gstin.js";
import { ensureHomeToolIdsColumn } from "./lib/home-tools.js";
import { ensureDocumentAccentColorColumn } from "./lib/document-accent.js";
import { ensureThemePresetColumn } from "./lib/theme-presets.js";
import { ensurePlatformAdminSchema } from "./lib/platform-admin.js";
import { ensureActAsRoleSchema } from "./lib/auth/session.js";
import { ensureNotificationSchema } from "./lib/notification-schema.js";
import { isProductionRuntime, validateServerEnv } from "./lib/env.js";
import { isUnauthenticatedApiPath } from "./lib/public-paths.js";
import { shouldRunBackgroundJobsInApi } from "./lib/process-role.js";
import { rateLimit } from "./middleware/rate-limit.js";
import { runPendingMigrations } from "./lib/migrations.js";
import { ensureJustTestXImsOnStartup } from "./lib/justtestx-auto-seed.js";
import { installProcessErrorHandlers, reportError } from "./lib/error-reporting.js";
import { ensureMfaSchema } from "./lib/auth/mfa.js";
import { getActiveUserId } from "./lib/request-context.js";
import { getRequestId, log } from "./lib/logging.js";
import { pool } from "./db.js";
import publicStatusRouter from "./routes/public-status.js";
import publicGmap2MapplsRouter from "./routes/public-gmap2mappls.js";
import publicLicenseRouter from "./routes/public-license.js";
import publicInstallerRouter from "./routes/public-installer.js";

try {
  validateServerEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

installProcessErrorHandlers();

initSmsProvider();
void Promise.all([
  ensureGstinUniqueness(),
  ensurePlatformAdminSchema(),
  // Optional platform-only column — failure must not block live client auth.
  ensureActAsRoleSchema().catch((err) => {
    console.warn("[jbt] act_as_role schema ensure failed (platform act-as deferred)", err);
  }),
  ensureHomeToolIdsColumn(),
  ensureDocumentAccentColorColumn(),
  ensureThemePresetColumn(),
  ensureNotificationSchema(),
  ensureArtifactDeliverySchema(),
  ensureEmailOutboxSchema(),
  ensureProfileDriveSchema(),
  ensureMfaSchema(),
  runPendingMigrations(),
])
  .then(() => ensureJustTestXImsOnStartup())
  .catch((err) => {
    console.warn("Startup schema setup failed", err);
  });
const app = express();
const port = Number(process.env.PORT ?? 4000);

const corsOrigin = process.env.CORS_ORIGIN ?? "http://localhost:3000";

app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
  }),
);
app.use(cookieParser());
app.use(express.json({ limit: "30mb" }));
app.use(requestIdMiddleware);
app.use((_req, res, next) => {
  // Entitlements / billing / auth must not be served from intermediary HTTP caches.
  if (!_req.path.startsWith("/api/files")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
  }
  next();
});
app.use(requestContextMiddleware);

const authRateLimit = rateLimit({
  name: "auth",
  windowMs: 15 * 60_000,
  max: Number(process.env.RATE_LIMIT_AUTH_MAX ?? 60),
});
const webhookRateLimit = rateLimit({
  name: "webhooks",
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_WEBHOOK_MAX ?? 120),
});
const publicQuoteRateLimit = rateLimit({
  name: "public-quote",
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_PUBLIC_QUOTE_MAX ?? 60),
});
const licenseRateLimit = rateLimit({
  name: "license-v1",
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_LICENSE_MAX ?? 300),
});

app.use((req, res, next) => {
  if (isUnauthenticatedApiPath(req.path)) {
    next();
    return;
  }
  requireBranchAccess(req, res, next);
});

app.use((req, res, next) => {
  requireOperatorActAs(req, res, next);
});

app.get("/api/health", async (_req, res) => {
  let db: "ok" | "error" = "ok";
  try {
    await pool.query("SELECT 1");
  } catch {
    db = "error";
  }
  const ok = db === "ok";
  res.status(ok ? 200 : 503).json({
    ok,
    service: "justx-api",
    db,
    requestId: getRequestId() ?? null,
  });
});

// Rate-limit only credential / OTP / OAuth entry points — NOT /me, switch-branch, logout.
// Blanket /api/auth limiting exhausted the budget during normal session checks (IMS SPA navigations).
app.use("/api/auth/login", authRateLimit);
app.use("/api/auth/register", authRateLimit);
app.use("/api/auth/otp", authRateLimit);
app.use("/api/auth/mfa/verify", authRateLimit);
app.use("/api/auth/google", authRateLimit);
app.use("/api/auth", authRouter);
app.use("/api/files", filesRouter);
app.use("/api/admin", adminRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/config", configRouter);
app.use("/api/documents", documentsRouter);
app.use("/api/clients", clientsRouter);
app.use("/api/invoices", invoicesRouter);
app.use("/api/tasks", tasksRouter);
app.use("/api/expenses", expensesRouter);
// Mount /team (and /drive) before /profile so nested paths are never shadowed.
app.use("/api/profile/team", profileTeamRouter);
app.use("/api/profile/drive", profileDriveRouter);
app.use("/api/profile", profileRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/sequences", sequencesRouter);
app.use("/api/tools", toolsRouter);
app.use("/api/stats", statsRouter);
app.use("/api/subscription/onprem-licenses", onPremSelfServiceRouter);
app.use("/api/subscription/installer-kit", installerKitRouter);
app.use("/api/subscription/tenant-migration", tenantMigrationRouter);
app.use("/api/subscription/tool-migration", toolMigrationRouter);
app.use("/api/subscription", subscriptionRouter);
app.use("/api/webhooks", webhookRateLimit, webhooksRouter);
app.use("/api/public/quotation-v1", publicQuoteRateLimit, publicQuotationV1Router);
app.use("/api/public/bom-proposal", publicQuoteRateLimit, publicBomProposalRouter);
app.use("/api/public/invoice-portal", publicQuoteRateLimit, publicInvoicePortalRouter);
app.use("/api/public/crm-portal", publicQuoteRateLimit, publicCrmPortalRouter);
app.use("/api/public/ims-enquiry", publicQuoteRateLimit, publicImsEnquiryRouter);
app.use("/api/public/status", publicStatusRouter);
app.use("/api/public/gmap2mappls", publicQuoteRateLimit, publicGmap2MapplsRouter);
app.use("/api/license/v1", licenseRateLimit, publicLicenseRouter);
app.use("/api/installer/v1", licenseRateLimit, publicInstallerRouter);
app.use("/api/quotation-v1", quotationV1Router);
app.use("/api/site-survey-v1", siteSurveyV1Router);
app.use("/api/artifacts", artifactsRouter);
app.use("/api/email-outbox", emailOutboxRouter);
app.use("/api/bos", bosRouter);
app.use("/api/ims", imsRouter);
app.use("/api/parties", partiesRouter);

app.use(
  (
    err: Error,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const requestId = getRequestId() ?? undefined;
    void reportError(err, {
      path: req.path,
      method: req.method,
      userId: getActiveUserId(),
      requestId,
    });
    const message = isProductionRuntime()
      ? "Server error"
      : err.message || "Server error";
    res.status(500).json({ error: message, requestId: requestId ?? null });
  },
);

app.listen(port, () => {
  log.info("api_listen", { port, role: process.env.JBT_PROCESS_ROLE ?? "all" });
  if (shouldRunBackgroundJobsInApi()) {
    startArtifactDispatchScheduler();
    startAnalyticsRollupScheduler();
    startRenewalNoticeScheduler();
    startOnPremLicenseReminderScheduler();
    startFollowUpReminderScheduler();
    startTallySyncScheduler();
    startTenantMigrationJobScheduler(pool);
  } else {
    log.info("jobs_deferred_to_worker");
  }
});
