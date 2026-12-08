import crypto from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getJwtSecret } from "./env.js";
import type { OnPremProduct } from "./onprem-license-crypto.js";
import {
  decryptMigrationBundle,
  encryptMigrationBundle,
  exportTenantBundle,
  importTenantBundle,
} from "./tenant-migration.js";
import { healthCheckFromBundle, type MigrationHealthReport } from "./tenant-migration-health.js";

export type MigrationJobDirection = "export" | "import";
export type MigrationJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type MigrationJobSnapshot = {
  id: string;
  direction: MigrationJobDirection;
  scope: OnPremProduct;
  status: MigrationJobStatus;
  stage: string | null;
  stageLabel: string | null;
  progressPct: number;
  dryRun: boolean;
  artifactReady: boolean;
  downloadUrl?: string | null;
  tableCounts?: Record<string, number> | null;
  result?: unknown;
  health?: MigrationHealthReport | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  events?: Array<{
    at: string;
    stage: string;
    status: string;
    progressPct: number;
    message: string | null;
  }>;
};

const ARTIFACT_DIR = () =>
  path.resolve(process.env.MIGRATION_ARTIFACT_DIR ?? path.join(process.cwd(), "migration-artifacts"));

function newPublicId(): string {
  return crypto.randomBytes(13).toString("hex").slice(0, 26);
}

function sealPassphrase(passphrase: string, publicId: string): string {
  const key = crypto.scryptSync(getJwtSecret(), `mig-job:${publicId}`, 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(passphrase, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString("base64");
}

function unsealPassphrase(sealed: string, publicId: string): string {
  const raw = Buffer.from(sealed, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const key = crypto.scryptSync(getJwtSecret(), `mig-job:${publicId}`, 32);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

async function appendEvent(
  db: Pool,
  jobId: number,
  stage: string,
  progressPct: number,
  message: string,
  status: string = "info",
): Promise<void> {
  await db.query(
    `INSERT INTO tenant_migration_job_events (job_id, stage, status, progress_pct, message)
     VALUES (:jobId, :stage, :status, :pct, :message)`,
    { jobId, stage, status, pct: progressPct, message: message.slice(0, 500) },
  );
  await db.query(
    `UPDATE tenant_migration_jobs
     SET current_stage = :stage,
         stage_label = :message,
         progress_pct = GREATEST(progress_pct, :pct),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = :jobId`,
    { jobId, stage, message: message.slice(0, 120), pct: progressPct },
  );
}

export async function enqueueMigrationJob(
  db: Pool,
  opts: {
    organizationId: number;
    tenantId: number;
    actorUserId?: number | null;
    direction: MigrationJobDirection;
    scope: OnPremProduct;
    passphrase: string;
    dryRun?: boolean;
    replaceExisting?: boolean;
    forceSchema?: boolean;
    archiveBase64?: string;
    deployment: "saas" | "onprem";
  },
): Promise<{ publicId: string }> {
  const [busy] = await db.query<RowDataPacket[]>(
    `SELECT public_id FROM tenant_migration_jobs
     WHERE tenant_id = :tenantId AND status IN ('queued','running')
     LIMIT 1`,
    { tenantId: opts.tenantId },
  );
  if (Array.isArray(busy) && busy[0]) {
    throw Object.assign(new Error("A migration job is already running for this tenant"), {
      status: 409,
      code: "MIGRATION_JOB_BUSY",
      jobId: String(busy[0].public_id),
    });
  }

  const publicId = newPublicId();
  let artifactKey: string | null = null;
  if (opts.direction === "import") {
    if (!opts.archiveBase64 || opts.archiveBase64.length < 16) {
      throw Object.assign(new Error("archiveBase64 required for import jobs"), { status: 400 });
    }
    const cleaned = opts.archiveBase64.replace(/^data:.*?;base64,/, "").replace(/\s+/g, "");
    const buf = Buffer.from(cleaned, "base64");
    await mkdir(ARTIFACT_DIR(), { recursive: true });
    artifactKey = path.join(ARTIFACT_DIR(), `${publicId}.jbt-tenant.enc`);
    await writeFile(artifactKey, buf);
  }

  const [res] = await db.query<ResultSetHeader>(
    `INSERT INTO tenant_migration_jobs
      (public_id, organization_id, tenant_id, actor_user_id, direction, scope, status,
       dry_run, replace_existing, force_schema, artifact_storage_key, passphrase_sealed,
       expires_at, current_stage, stage_label, progress_pct)
     VALUES
      (:publicId, :orgId, :tenantId, :actorUserId, :direction, :scope, 'queued',
       :dryRun, :replaceExisting, :forceSchema, :artifactKey, :sealed,
       DATE_ADD(NOW(), INTERVAL 2 DAY), 'queued', 'Queued', 0)`,
    {
      publicId,
      orgId: opts.organizationId,
      tenantId: opts.tenantId,
      actorUserId: opts.actorUserId ?? null,
      direction: opts.direction,
      scope: opts.scope,
      dryRun: opts.dryRun ? 1 : 0,
      replaceExisting: opts.replaceExisting ? 1 : 0,
      forceSchema: opts.forceSchema ? 1 : 0,
      artifactKey,
      sealed: sealPassphrase(opts.passphrase, publicId),
    },
  );
  await appendEvent(db, Number(res.insertId), "queued", 0, "Job queued");
  // Stash deployment in result_json seed for worker
  await db.query(`UPDATE tenant_migration_jobs SET result_json = :rj WHERE id = :id`, {
    id: res.insertId,
    rj: JSON.stringify({ deployment: opts.deployment }),
  });
  return { publicId };
}

export async function getMigrationJobSnapshot(
  db: Pool,
  publicId: string,
  opts?: { includeEvents?: boolean; downloadPathPrefix?: string },
): Promise<MigrationJobSnapshot | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM tenant_migration_jobs WHERE public_id = :publicId LIMIT 1`,
    { publicId },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;

  let events: MigrationJobSnapshot["events"];
  if (opts?.includeEvents !== false) {
    const [ev] = await db.query<RowDataPacket[]>(
      `SELECT stage, status, progress_pct, message, created_at
       FROM tenant_migration_job_events WHERE job_id = :id ORDER BY id ASC LIMIT 200`,
      { id: row.id },
    );
    events = (Array.isArray(ev) ? ev : []).map((e) => ({
      at: String(e.created_at ?? ""),
      stage: String(e.stage),
      status: String(e.status),
      progressPct: Number(e.progress_pct ?? 0),
      message: e.message == null ? null : String(e.message),
    }));
  }

  const artifactReady = row.status === "succeeded" && row.direction === "export" && Boolean(row.artifact_storage_key);
  return {
    id: String(row.public_id),
    direction: row.direction,
    scope: row.scope,
    status: row.status,
    stage: row.current_stage ?? null,
    stageLabel: row.stage_label ?? null,
    progressPct: Number(row.progress_pct ?? 0),
    dryRun: Boolean(row.dry_run),
    artifactReady,
    downloadUrl:
      artifactReady && opts?.downloadPathPrefix
        ? `${opts.downloadPathPrefix}/${row.public_id}/download`
        : null,
    tableCounts: row.table_counts_json
      ? (typeof row.table_counts_json === "string"
          ? JSON.parse(row.table_counts_json)
          : row.table_counts_json)
      : null,
    result: row.result_json
      ? typeof row.result_json === "string"
        ? JSON.parse(row.result_json)
        : row.result_json
      : null,
    health: row.health_json
      ? typeof row.health_json === "string"
        ? JSON.parse(row.health_json)
        : row.health_json
      : null,
    error: row.last_error ?? null,
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    events,
  };
}

export async function readMigrationJobArtifact(db: Pool, publicId: string): Promise<Buffer | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT artifact_storage_key, status, direction FROM tenant_migration_jobs WHERE public_id = :publicId LIMIT 1`,
    { publicId },
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || row.status !== "succeeded" || row.direction !== "export" || !row.artifact_storage_key) {
    return null;
  }
  try {
    return await readFile(String(row.artifact_storage_key));
  } catch {
    return null;
  }
}

export async function runMigrationJobById(db: Pool, jobId: number, workerId: string): Promise<void> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM tenant_migration_jobs WHERE id = :id LIMIT 1`,
    { id: jobId },
  );
  const job = Array.isArray(rows) ? rows[0] : null;
  if (!job) return;

  await db.query(
    `UPDATE tenant_migration_jobs
     SET status = 'running', locked_by = :workerId, locked_at = NOW(), started_at = COALESCE(started_at, NOW()),
         attempt_count = attempt_count + 1
     WHERE id = :id`,
    { id: jobId, workerId },
  );

  const publicId = String(job.public_id);
  const passphrase = unsealPassphrase(String(job.passphrase_sealed ?? ""), publicId);
  const seed =
    job.result_json == null
      ? {}
      : typeof job.result_json === "string"
        ? JSON.parse(job.result_json)
        : job.result_json;
  const deployment = (seed.deployment === "onprem" ? "onprem" : "saas") as "saas" | "onprem";

  try {
    if (job.direction === "export") {
      await appendEvent(db, jobId, "export_tables", 15, "Exporting portable tables");
      const bundle = await exportTenantBundle(db, {
        tenantId: Number(job.tenant_id),
        scope: job.scope,
        skipRowBudget: true,
        deployment,
      });
      await appendEvent(db, jobId, "encrypt", 80, "Encrypting archive");
      const enc = encryptMigrationBundle(bundle, passphrase);
      await mkdir(ARTIFACT_DIR(), { recursive: true });
      const artifactKey = path.join(ARTIFACT_DIR(), `${publicId}.jbt-tenant.enc`);
      await writeFile(artifactKey, enc);
      await db.query(
        `UPDATE tenant_migration_jobs SET
           artifact_storage_key = :artifactKey,
           artifact_bytes = :bytes,
           artifact_sha256 = :sha,
           schema_fingerprint = :fp,
           table_counts_json = :counts,
           result_json = :result,
           status = 'succeeded',
           progress_pct = 100,
           current_stage = 'done',
           stage_label = 'Export complete',
           finished_at = NOW(),
           passphrase_sealed = NULL
         WHERE id = :id`,
        {
          id: jobId,
          artifactKey,
          bytes: enc.length,
          sha: bundle.sha256,
          fp: bundle.schemaFingerprint ?? null,
          counts: JSON.stringify(bundle.tableCounts),
          result: JSON.stringify({
            deployment,
            tables: bundle.tables.length,
            files: bundle.files?.length ?? 0,
            formatVersion: bundle.formatVersion,
          }),
        },
      );
      await appendEvent(db, jobId, "done", 100, "Export complete", "ok");
      return;
    }

    await appendEvent(db, jobId, "decrypt", 20, "Decrypting archive");
    const raw = await readFile(String(job.artifact_storage_key));
    const bundle = decryptMigrationBundle(raw, passphrase);
    await appendEvent(db, jobId, "import_tables", 40, "Importing rows");
    const result = await importTenantBundle(db, bundle, {
      targetTenantId: Number(job.tenant_id),
      dryRun: Boolean(job.dry_run),
      replaceExisting: Boolean(job.replace_existing),
      forceSchema: Boolean(job.force_schema),
      deployment,
    });
    let health: MigrationHealthReport | null = null;
    if (!result.dryRun) {
      await appendEvent(db, jobId, "verify", 90, "Running health check");
      health = await healthCheckFromBundle(db, bundle, Number(job.tenant_id), result);
    }
    await db.query(
      `UPDATE tenant_migration_jobs SET
         source_tenant_id = :sourceTenantId,
         schema_fingerprint = :fp,
         table_counts_json = :counts,
         result_json = :result,
         health_json = :health,
         status = 'succeeded',
         progress_pct = 100,
         current_stage = 'done',
         stage_label = 'Import complete',
         finished_at = NOW(),
         passphrase_sealed = NULL
       WHERE id = :id`,
      {
        id: jobId,
        sourceTenantId: result.sourceTenantId,
        fp: result.schemaFingerprint ?? null,
        counts: JSON.stringify(result.tableCounts),
        result: JSON.stringify({ ...result, deployment }),
        health: health ? JSON.stringify(health) : null,
      },
    );
    await appendEvent(db, jobId, "done", 100, "Import complete", "ok");
  } catch (err) {
    const message = err instanceof Error ? err.message : "Migration job failed";
    await db.query(
      `UPDATE tenant_migration_jobs SET
         status = 'failed',
         last_error = :err,
         finished_at = NOW(),
         passphrase_sealed = NULL,
         current_stage = 'failed',
         stage_label = 'Failed'
       WHERE id = :id`,
      { id: jobId, err: message.slice(0, 500) },
    );
    await appendEvent(db, jobId, "failed", 100, message, "error").catch(() => undefined);
  }
}

export async function claimAndRunNextMigrationJob(db: Pool, workerId: string): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id FROM tenant_migration_jobs
     WHERE status = 'queued'
     ORDER BY id ASC
     LIMIT 1`,
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return false;
  await runMigrationJobById(db, Number(row.id), workerId);
  return true;
}

let migrationJobTimer: NodeJS.Timeout | null = null;

export function startTenantMigrationJobScheduler(db: Pool): void {
  if (migrationJobTimer) return;
  const workerId = `w-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
  const tick = () => {
    void claimAndRunNextMigrationJob(db, workerId).catch(() => undefined);
  };
  tick();
  migrationJobTimer = setInterval(tick, 5_000);
  migrationJobTimer.unref?.();
}

function csvEscape(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV audit of recent migration jobs for owners/admins (#181). */
export async function exportMigrationAuditCsv(
  db: Pool,
  opts: { organizationId?: number | null; tenantId?: number | null; limit?: number } = {},
): Promise<string> {
  const limit = Math.min(Math.max(1, opts.limit ?? 200), 1000);
  const where: string[] = ["1=1"];
  const params: Record<string, unknown> = { limit };
  if (opts.organizationId) {
    where.push("organization_id = :organizationId");
    params.organizationId = opts.organizationId;
  }
  if (opts.tenantId) {
    where.push("tenant_id = :tenantId");
    params.tenantId = opts.tenantId;
  }
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT public_id, direction, scope, status, dry_run, tenant_id, organization_id, actor_user_id,
            progress_pct, schema_fingerprint, last_error, started_at, finished_at, created_at,
            table_counts_json, result_json
     FROM tenant_migration_jobs
     WHERE ${where.join(" AND ")}
     ORDER BY id DESC
     LIMIT :limit`,
    params,
  );
  const header = [
    "job_id",
    "direction",
    "scope",
    "status",
    "dry_run",
    "tenant_id",
    "organization_id",
    "actor_user_id",
    "progress_pct",
    "total_rows",
    "schema_fingerprint",
    "schema_mismatch",
    "error",
    "started_at",
    "finished_at",
    "created_at",
  ];
  const lines = [header.join(",")];
  for (const r of Array.isArray(rows) ? rows : []) {
    const counts =
      typeof r.table_counts_json === "string"
        ? JSON.parse(r.table_counts_json || "{}")
        : (r.table_counts_json as Record<string, number> | null);
    const totalRows = counts
      ? Object.values(counts).reduce((a, b) => a + Number(b || 0), 0)
      : "";
    const result =
      typeof r.result_json === "string"
        ? JSON.parse(r.result_json || "{}")
        : ((r.result_json as Record<string, unknown> | null) ?? {});
    lines.push(
      [
        r.public_id,
        r.direction,
        r.scope,
        r.status,
        r.dry_run ? 1 : 0,
        r.tenant_id,
        r.organization_id,
        r.actor_user_id ?? "",
        r.progress_pct ?? 0,
        totalRows,
        r.schema_fingerprint ?? "",
        result?.schemaMismatch ? 1 : 0,
        r.last_error ?? "",
        r.started_at ?? "",
        r.finished_at ?? "",
        r.created_at ?? "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  return lines.join("\n");
}
