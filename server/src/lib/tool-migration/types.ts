import type { Pool, PoolConnection } from "mysql2/promise";

/** Portable per-tool SaaS → On-Prem migration pack (format v3). */
export type ToolMigrationPack = {
  formatVersion: 3;
  toolId: string;
  exportedAt: string;
  sourceOrgId: number;
  sourceProfileId: number;
  schemaFingerprint: string;
  sliceCounts: Record<string, number>;
  slices: ToolMigrationSlice[];
  sha256: string;
};

export type ToolMigrationSlice = {
  name: string;
  /** Logical row bags — adapter-defined shape. */
  rows: Array<Record<string, unknown>>;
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

export type ToolMigrationHealthIssue = {
  code: string;
  severity: "info" | "warn" | "error";
  message: string;
  slice?: string;
};

export type ToolMigrationHealthReport = {
  ok: boolean;
  toolId: string;
  expectedRows: number;
  actualRows: number;
  issues: ToolMigrationHealthIssue[];
  checkedAt: string;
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
  health: ToolMigrationHealthReport;
};

export type ToolMigrationExportContext = {
  db: Pool | PoolConnection;
  orgId: number;
  profileId: number;
};

export type ToolMigrationImportContext = {
  db: Pool | PoolConnection;
  orgId: number;
  profileId: number;
  dryRun: boolean;
  replaceExisting: boolean;
};

export type ToolMigrationAdapter = {
  toolId: string;
  toolName: string;
  preflight(ctx: ToolMigrationExportContext): Promise<ToolMigrationPreflight>;
  exportPack(ctx: ToolMigrationExportContext): Promise<Omit<ToolMigrationPack, "sha256"> & { sha256?: string }>;
  /**
   * Apply pack onto target. Caller owns outer heal/rollback orchestration;
   * adapter should be transactional when `dryRun` is false.
   */
  importPack(ctx: ToolMigrationImportContext, pack: ToolMigrationPack): Promise<{
    sliceCounts: Record<string, number>;
    totalRows: number;
  }>;
  healthCheck(ctx: ToolMigrationImportContext, pack: ToolMigrationPack): Promise<ToolMigrationHealthReport>;
  /** Capture restore point for this tool on target (before replace). */
  snapshot(ctx: ToolMigrationImportContext): Promise<ToolMigrationSlice[]>;
  /** Restore a prior snapshot after failed import. */
  restore(ctx: ToolMigrationImportContext, slices: ToolMigrationSlice[]): Promise<void>;
};
