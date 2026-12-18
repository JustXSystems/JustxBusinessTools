import type { Pool } from "mysql2/promise";
import { healQuotationV1AfterImport } from "./quotationv1.js";
import { requireToolMigrationAdapter } from "./registry.js";
import type {
  ToolMigrationImportResult,
  ToolMigrationPack,
  ToolMigrationSlice,
} from "./types.js";

export type ApplyToolPackInput = {
  db: Pool;
  orgId: number;
  profileId: number;
  pack: ToolMigrationPack;
  dryRun?: boolean;
  replaceExisting?: boolean;
  /** When importing a queue, continue after a rolled-back failure. */
  continueOnFailure?: boolean;
};

/**
 * Import one tool pack with snapshot → apply → health → heal → rollback.
 */
export async function applyToolMigrationPack(input: ApplyToolPackInput): Promise<ToolMigrationImportResult> {
  const adapter = requireToolMigrationAdapter(input.pack.toolId);
  const dryRun = Boolean(input.dryRun);
  const replaceExisting = input.replaceExisting !== false; // default replace for tool slice
  const ctx = {
    db: input.db,
    orgId: input.orgId,
    profileId: input.profileId,
    dryRun,
    replaceExisting,
  };

  let snapshot: ToolMigrationSlice[] = [];
  let healed = false;
  let rolledBack = false;

  if (!dryRun && replaceExisting) {
    snapshot = await adapter.snapshot(ctx);
  }

  try {
    const imported = await adapter.importPack(ctx, input.pack);
    let health = await adapter.healthCheck(ctx, input.pack);

    if (!dryRun && !health.ok) {
      // Auto-heal once
      if (input.pack.toolId === "quotationv1") {
        healed = await healQuotationV1AfterImport(input.db, input.profileId, input.orgId, input.pack);
      }
      health = await adapter.healthCheck(ctx, input.pack);
    }

    if (!dryRun && !health.ok) {
      if (snapshot.length) {
        await adapter.restore(ctx, snapshot);
        rolledBack = true;
      }
      return {
        toolId: input.pack.toolId,
        dryRun,
        replaced: replaceExisting,
        slicesImported: input.pack.slices.length,
        totalRows: imported.totalRows,
        sliceCounts: imported.sliceCounts,
        healed,
        rolledBack,
        health: {
          ...health,
          ok: false,
          issues: [
            ...health.issues,
            {
              code: "ROLLED_BACK",
              severity: "error",
              message: rolledBack
                ? "Import failed health checks after heal; tool data restored from snapshot"
                : "Import failed health checks; no snapshot available to restore",
            },
          ],
        },
      };
    }

    return {
      toolId: input.pack.toolId,
      dryRun,
      replaced: replaceExisting,
      slicesImported: input.pack.slices.length,
      totalRows: imported.totalRows,
      sliceCounts: imported.sliceCounts,
      healed,
      rolledBack: false,
      health,
    };
  } catch (err) {
    if (!dryRun && snapshot.length) {
      try {
        await adapter.restore(ctx, snapshot);
        rolledBack = true;
      } catch (restoreErr) {
        console.error("[tool-migration] restore after failure also failed", restoreErr);
      }
    }
    if (input.continueOnFailure) {
      return {
        toolId: input.pack.toolId,
        dryRun,
        replaced: replaceExisting,
        slicesImported: 0,
        totalRows: 0,
        sliceCounts: {},
        healed,
        rolledBack,
        health: {
          ok: false,
          toolId: input.pack.toolId,
          expectedRows: 0,
          actualRows: 0,
          issues: [
            {
              code: "IMPORT_EXCEPTION",
              severity: "error",
              message: err instanceof Error ? err.message : "Import failed",
            },
          ],
          checkedAt: new Date().toISOString(),
        },
      };
    }
    throw err;
  }
}

/** Apply multiple packs sequentially; each tool rolls back independently on failure. */
export async function applyToolMigrationQueue(
  input: Omit<ApplyToolPackInput, "pack"> & { packs: ToolMigrationPack[] },
): Promise<ToolMigrationImportResult[]> {
  const results: ToolMigrationImportResult[] = [];
  for (const pack of input.packs) {
    const result = await applyToolMigrationPack({
      ...input,
      pack,
      continueOnFailure: true,
    });
    results.push(result);
  }
  return results;
}
