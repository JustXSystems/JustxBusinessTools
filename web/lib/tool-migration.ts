import { apiUrl } from "@/lib/api-base";

export type ToolMigrationSurface = "saas" | "onprem";

export type ToolMigrationSupported = {
  toolId: string;
  name: string;
};

export type ToolMigrationPreflight = {
  toolId: string;
  toolName: string;
  sourceOrgId: number;
  sourceProfileId: number;
  schemaFingerprint: string;
  sliceCounts: Record<string, number>;
  totalRows: number;
  empty: boolean;
};

export type ToolMigrationImportResult = {
  toolId: string;
  dryRun: boolean;
  replaced: boolean;
  slicesImported: number;
  totalRows: number;
  sliceCounts: Record<string, number>;
  healed: boolean;
  rolledBack: boolean;
  health: {
    ok: boolean;
    toolId: string;
    expectedRows: number;
    actualRows: number;
    issues: Array<{ code: string; severity: string; message: string; slice?: string }>;
    checkedAt: string;
  };
};

export const TOOL_MIGRATION_MIN_PASSPHRASE = 12;

export function toolMigrationApiBase(surface: ToolMigrationSurface): string {
  return surface === "saas"
    ? "/api/subscription/tool-migration"
    : "/api/onprem/admin/migration/tools";
}

async function readError(res: Response): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  return data.error || data.code || `Request failed (HTTP ${res.status})`;
}

export async function fetchSupportedToolMigrations(
  surface: ToolMigrationSurface,
): Promise<{ tools: ToolMigrationSupported[]; minPassphrase: number; note?: string }> {
  const res = await fetch(apiUrl(`${toolMigrationApiBase(surface)}/supported`), { credentials: "include" });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function fetchToolMigrationPreflight(
  surface: ToolMigrationSurface,
  toolId: string,
): Promise<{ preflight: ToolMigrationPreflight }> {
  const qs = new URLSearchParams({ toolId });
  const res = await fetch(apiUrl(`${toolMigrationApiBase(surface)}/preflight?${qs}`), {
    credentials: "include",
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function exportToolMigrationPack(
  surface: ToolMigrationSurface,
  toolId: string,
  passphrase: string,
): Promise<{
  toolId: string;
  filename: string;
  sha256: string;
  sliceCounts: Record<string, number>;
  exportedAt: string;
  archiveBase64: string;
  bytes: number;
}> {
  const res = await fetch(apiUrl(`${toolMigrationApiBase(surface)}/export`), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ toolId, passphrase }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export async function importToolMigrationPack(
  surface: ToolMigrationSurface,
  input: {
    toolId?: string;
    passphrase: string;
    archiveBase64: string;
    dryRun: boolean;
    replaceExisting?: boolean;
  },
): Promise<{ result: ToolMigrationImportResult }> {
  const res = await fetch(apiUrl(`${toolMigrationApiBase(surface)}/import`), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 422) {
    throw new Error((data as { error?: string }).error || `Import failed (HTTP ${res.status})`);
  }
  return data as { result: ToolMigrationImportResult };
}

export async function requestToolMigration(
  surface: ToolMigrationSurface,
  toolId: string,
): Promise<{ toolId: string; name: string; status: string; message: string; saasExportPath?: string }> {
  const res = await fetch(apiUrl(`${toolMigrationApiBase(surface)}/request`), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ toolId }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

export function downloadBase64File(filename: string, base64: string): void {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
