import { apiUrl } from "@/lib/api-base";

export type MigrationScope = "ims" | "bos" | "suite";
export type MigrationSurface = "saas" | "onprem";

export type MigrationPreflight = {
  tenantId: number;
  scope: MigrationScope;
  schemaFingerprint: string;
  tableCounts: Record<string, number>;
  totalRows: number;
  tableCount: number;
  empty?: boolean;
};

export type MigrationInspectSummary = {
  formatVersion: number;
  exportedAt: string;
  sourceTenantId: number;
  scope: MigrationScope;
  schemaFingerprint: string | null;
  tables: number;
  totalRows: number;
  sha256: string;
  tableCounts: Record<string, number>;
  empty?: boolean;
};

export type MigrationImportResult = {
  dryRun: boolean;
  sourceTenantId: number;
  targetTenantId: number;
  scope: MigrationScope;
  tablesImported: number;
  totalRows: number;
  tableCounts: Record<string, number>;
  skippedTables: string[];
  droppedColumns?: Record<string, string[]>;
  sharedUpsertOnly?: string[];
  filesImported?: number;
  filesSkipped?: string[];
  urlsRewritten?: number;
  schemaFingerprint?: string;
  schemaMismatch?: boolean;
};

export type MigrationHealthReport = {
  ok: boolean;
  tenantId: number;
  scope: MigrationScope;
  schemaFingerprint: string;
  schemaMatch: boolean | null;
  expectedRows: number;
  actualRows: number;
  tableDiffs: Array<{ table: string; expected: number; actual: number; delta: number }>;
  issues: Array<{ code: string; severity: "info" | "warn" | "error"; message: string; table?: string }>;
  checkedAt: string;
};

export const MIGRATION_MIN_PASSPHRASE = 12;

export function migrationApiBase(surface: MigrationSurface): string {
  return surface === "saas"
    ? "/api/subscription/tenant-migration"
    : "/api/onprem/admin/migration";
}

async function readError(res: Response): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  return data.error || data.code || `Request failed (HTTP ${res.status})`;
}

export async function fetchMigrationPreflight(
  surface: MigrationSurface,
  scope: MigrationScope,
  tenantId?: number,
): Promise<{ preflight: MigrationPreflight; note?: string; limits?: { maxSyncRows: number; minPassphrase: number } }> {
  const qs = new URLSearchParams({ scope });
  if (surface === "onprem" && tenantId) qs.set("tenantId", String(tenantId));
  const res = await fetch(apiUrl(`${migrationApiBase(surface)}/preflight?${qs}`), {
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function exportMigrationArchive(
  surface: MigrationSurface,
  opts: { scope: MigrationScope; passphrase: string; tenantId?: number },
): Promise<{ blob: Blob; filename: string; sha256: string; schema: string }> {
  const res = await fetch(apiUrl(`${migrationApiBase(surface)}/export`), {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope: opts.scope,
      passphrase: opts.passphrase,
      ...(surface === "onprem" && opts.tenantId ? { tenantId: opts.tenantId } : {}),
    }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  const match = /filename="([^"]+)"/.exec(cd);
  return {
    blob,
    filename: match?.[1] || `jbt-tenant-${opts.scope}.jbt-tenant.enc`,
    sha256: res.headers.get("X-JBT-Migration-Sha256") || "",
    schema: res.headers.get("X-JBT-Migration-Schema") || "",
  };
}

export async function inspectMigrationArchive(
  surface: MigrationSurface,
  opts: { passphrase: string; file: File | Blob },
): Promise<{ summary: MigrationInspectSummary; note?: string }> {
  const archiveBase64 = await blobToBase64(opts.file);
  const res = await fetch(apiUrl(`${migrationApiBase(surface)}/inspect`), {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passphrase: opts.passphrase, archiveBase64 }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function importMigrationArchiveBinary(
  surface: MigrationSurface,
  opts: {
    passphrase: string;
    file: File | Blob;
    dryRun: boolean;
    replaceExisting: boolean;
    tenantId?: number;
  },
): Promise<{ result: MigrationImportResult; health?: MigrationHealthReport | null; note?: string }> {
  const body = await opts.file.arrayBuffer();
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "X-JBT-Migration-Passphrase": opts.passphrase,
    "X-JBT-Migration-Dry-Run": opts.dryRun ? "true" : "false",
    "X-JBT-Migration-Replace": opts.replaceExisting ? "true" : "false",
  };
  if (surface === "onprem" && opts.tenantId) {
    headers["X-JBT-Migration-Target-Tenant"] = String(opts.tenantId);
  }
  const res = await fetch(apiUrl(`${migrationApiBase(surface)}/import-binary`), {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers,
    body,
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read archive file"));
    reader.readAsDataURL(blob);
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadMigrationAuditCsv(
  surface: MigrationSurface,
  opts?: { tenantId?: number },
): Promise<void> {
  const qs = new URLSearchParams();
  if (surface === "onprem" && opts?.tenantId) qs.set("tenantId", String(opts.tenantId));
  const res = await fetch(apiUrl(`${migrationApiBase(surface)}/audit/export${qs.size ? `?${qs}` : ""}`), {
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await readError(res));
  const blob = await res.blob();
  const stamp = new Date().toISOString().slice(0, 10);
  downloadBlob(blob, `migration-audit-${stamp}.csv`);
}

export function shortFingerprint(fp: string | null | undefined): string {
  if (!fp) return "—";
  return `${fp.slice(0, 10)}…${fp.slice(-6)}`;
}

export async function enqueueMigrationExportJob(
  surface: MigrationSurface,
  opts: { scope: MigrationScope; passphrase: string; tenantId?: number },
): Promise<{ jobId: string; pollUrl: string }> {
  const res = await fetch(apiUrl(`${migrationApiBase(surface)}/jobs/export`), {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope: opts.scope,
      passphrase: opts.passphrase,
      ...(surface === "onprem" && opts.tenantId ? { tenantId: opts.tenantId } : {}),
    }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as { jobId: string; pollUrl: string };
  return data;
}

export async function pollMigrationJob(
  surface: MigrationSurface,
  jobId: string,
): Promise<{
  status: string;
  progressPct: number;
  stageLabel: string | null;
  artifactReady: boolean;
  error: string | null;
  downloadUrl: string | null;
}> {
  const res = await fetch(apiUrl(`${migrationApiBase(surface)}/jobs/${jobId}`), {
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as {
    job: {
      status: string;
      progressPct: number;
      stageLabel: string | null;
      artifactReady: boolean;
      error: string | null;
      downloadUrl?: string | null;
    };
  };
  return {
    status: data.job.status,
    progressPct: data.job.progressPct,
    stageLabel: data.job.stageLabel,
    artifactReady: data.job.artifactReady,
    error: data.job.error,
    downloadUrl: data.job.downloadUrl ?? null,
  };
}
