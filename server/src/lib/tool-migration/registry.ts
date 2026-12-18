import type { ToolMigrationAdapter } from "./types.js";
import { quotationV1MigrationAdapter } from "./quotationv1.js";

const ADAPTERS = new Map<string, ToolMigrationAdapter>();

function register(adapter: ToolMigrationAdapter): void {
  ADAPTERS.set(adapter.toolId, adapter);
}

register(quotationV1MigrationAdapter);

export function getToolMigrationAdapter(toolId: string): ToolMigrationAdapter | undefined {
  return ADAPTERS.get(String(toolId || "").trim().toLowerCase());
}

export function listToolMigrationAdapters(): ToolMigrationAdapter[] {
  return [...ADAPTERS.values()].sort((a, b) => a.toolId.localeCompare(b.toolId));
}

export function requireToolMigrationAdapter(toolId: string): ToolMigrationAdapter {
  const a = getToolMigrationAdapter(toolId);
  if (!a) {
    throw Object.assign(
      new Error(
        `Tool "${toolId}" does not support On-Prem data migration yet. Supported: ${listToolMigrationAdapters()
          .map((x) => x.toolId)
          .join(", ")}`,
      ),
      { status: 400, code: "TOOL_MIGRATION_UNSUPPORTED" },
    );
  }
  return a;
}
