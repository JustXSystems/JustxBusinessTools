/**
 * On-Prem Host local package store — install / disable / uninstall without rebuilding images.
 * Entitlement still comes from the lease; this store controls what is runnable on the appliance.
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { INNODB_UTF8MB4_UNICODE, ensureTablesUtf8mb4UnicodeCi } from "../mysql-charset.js";
import { resolveLibraryCardState, type LibraryCardState } from "./library-state.js";
import { getToolPackage, listOnPremCapablePackages } from "./registry.js";

export type HostPackageState = "installed" | "disabled" | "uninstalled";

export type HostPackageRow = {
  toolId: string;
  version: string;
  state: HostPackageState;
  updatedAt: string | null;
};

let schemaReady: Promise<void> | null = null;

export async function ensureHostPackageStoreSchema(db: Pool): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS host_tool_packages (
          tool_id VARCHAR(64) NOT NULL,
          version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
          state VARCHAR(20) NOT NULL DEFAULT 'installed',
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (tool_id),
          KEY idx_htp_state (state)
        ) ${INNODB_UTF8MB4_UNICODE}
      `);
      await ensureTablesUtf8mb4UnicodeCi(["host_tool_packages"]);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

function parseState(raw: unknown): HostPackageState {
  const s = String(raw ?? "").toLowerCase();
  if (s === "disabled" || s === "uninstalled" || s === "installed") return s;
  return "installed";
}

export async function listHostPackages(db: Pool): Promise<HostPackageRow[]> {
  await ensureHostPackageStoreSchema(db);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT tool_id, version, state, updated_at FROM host_tool_packages ORDER BY tool_id`,
  );
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    toolId: String(r.tool_id),
    version: String(r.version ?? "1.0.0"),
    state: parseState(r.state),
    updatedAt: r.updated_at ? new Date(r.updated_at as string | Date).toISOString() : null,
  }));
}

export async function getHostPackage(db: Pool, toolId: string): Promise<HostPackageRow | null> {
  await ensureHostPackageStoreSchema(db);
  const id = String(toolId || "").trim();
  if (!id) return null;
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT tool_id, version, state, updated_at FROM host_tool_packages WHERE tool_id = :toolId LIMIT 1`,
    { toolId: id },
  );
  const r = Array.isArray(rows) ? rows[0] : null;
  if (!r) return null;
  return {
    toolId: String(r.tool_id),
    version: String(r.version ?? "1.0.0"),
    state: parseState(r.state),
    updatedAt: r.updated_at ? new Date(r.updated_at as string | Date).toISOString() : null,
  };
}

async function upsertState(
  db: Pool,
  toolId: string,
  state: HostPackageState,
  version?: string,
): Promise<HostPackageRow> {
  await ensureHostPackageStoreSchema(db);
  const id = String(toolId || "").trim();
  if (!id) throw Object.assign(new Error("toolId required"), { status: 400 });
  const pkg = getToolPackage(id);
  const ver = (version || pkg?.version || "1.0.0").trim() || "1.0.0";
  await db.query(
    `INSERT INTO host_tool_packages (tool_id, version, state)
     VALUES (:toolId, :version, :state)
     ON DUPLICATE KEY UPDATE
       version = VALUES(version),
       state = VALUES(state),
       updated_at = CURRENT_TIMESTAMP`,
    { toolId: id, version: ver, state },
  );
  return (await getHostPackage(db, id))!;
}

export async function installHostPackage(db: Pool, toolId: string): Promise<HostPackageRow> {
  return upsertState(db, toolId, "installed");
}

export async function disableHostPackage(db: Pool, toolId: string): Promise<HostPackageRow> {
  return upsertState(db, toolId, "disabled");
}

/** Keep licence / entitlement; stop running the package on this Host. */
export async function uninstallHostPackage(db: Pool, toolId: string): Promise<HostPackageRow> {
  return upsertState(db, toolId, "uninstalled");
}

/**
 * Sync store with lease entitlements: newly entitled tools become installed.
 * Does not revive explicitly disabled/uninstalled packages.
 */
export async function syncHostPackagesFromEntitlements(
  db: Pool,
  licensedToolIds: ReadonlyArray<string>,
): Promise<{ inserted: string[] }> {
  await ensureHostPackageStoreSchema(db);
  const existing = new Map((await listHostPackages(db)).map((r) => [r.toolId, r]));
  const inserted: string[] = [];
  for (const toolId of licensedToolIds) {
    const id = String(toolId || "").trim();
    if (!id || existing.has(id)) continue;
    const pkg = getToolPackage(id);
    if (pkg && !pkg.deployments.includes("onprem")) continue;
    await installHostPackage(db, id);
    inserted.push(id);
  }
  return { inserted };
}

/**
 * Runnable on Launchpad / API gates: entitled AND not disabled/uninstalled.
 * Missing store row = installed (backward compatible until sync runs).
 */
export function resolveRunnableToolIds(
  licensedToolIds: ReadonlyArray<string>,
  hostPackages: ReadonlyArray<Pick<HostPackageRow, "toolId" | "state">>,
): string[] {
  const byId = new Map(hostPackages.map((p) => [p.toolId, p.state]));
  const out: string[] = [];
  for (const id of licensedToolIds) {
    const state = byId.get(id);
    if (state === "disabled" || state === "uninstalled") continue;
    out.push(id);
  }
  return out;
}

/** Library view: every on-prem capable package + entitlement + local state. */
export function buildHostPackageLibrary(input: {
  licensedToolIds: ReadonlyArray<string>;
  hostPackages: ReadonlyArray<HostPackageRow>;
}): Array<{
  toolId: string;
  name: string;
  version: string;
  category: string;
  runtime: string;
  entitled: boolean;
  state: HostPackageState | "available";
  /** Unified Market / Admin / On-Prem Library card state. */
  libraryState: LibraryCardState;
  runnable: boolean;
}> {
  const licensed = new Set(input.licensedToolIds);
  const byId = new Map(input.hostPackages.map((p) => [p.toolId, p]));
  const runnableSet = new Set(resolveRunnableToolIds(input.licensedToolIds, input.hostPackages));

  return listOnPremCapablePackages().map((pkg) => {
    const row = byId.get(pkg.toolId);
    const entitled = licensed.has(pkg.toolId);
    const state: HostPackageState | "available" = row?.state ?? (entitled ? "installed" : "available");
    return {
      toolId: pkg.toolId,
      name: pkg.name,
      version: row?.version ?? pkg.version,
      category: pkg.ui.category,
      runtime: pkg.runtime,
      entitled,
      state,
      libraryState: resolveLibraryCardState({ entitled, packageState: state }),
      runnable: runnableSet.has(pkg.toolId),
    };
  });
}
