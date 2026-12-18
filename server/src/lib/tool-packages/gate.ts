/**
 * Capability gate: a tool may run on the Host only when entitled by lease
 * and not disabled/uninstalled in the local package store.
 */
import type { HostPackageRow, HostPackageState } from "./host-store.js";
import { resolveRunnableToolIds } from "./host-store.js";

export type ToolRunDenialCode =
  | "TOOL_NOT_LICENSED"
  | "TOOL_PACKAGE_DISABLED"
  | "TOOL_PACKAGE_UNINSTALLED";

export type ToolRunGateOk = { ok: true };
export type ToolRunGateDenied = {
  ok: false;
  code: ToolRunDenialCode;
  status: 403;
  error: string;
};
export type ToolRunGateResult = ToolRunGateOk | ToolRunGateDenied;

function packageState(
  toolId: string,
  hostPackages: ReadonlyArray<Pick<HostPackageRow, "toolId" | "state">>,
): HostPackageState | null {
  const row = hostPackages.find((p) => p.toolId === toolId);
  return row?.state ?? null;
}

/**
 * Pure gate used by On-Prem API middleware and tests.
 * Missing store row = installed (backward compatible until sync runs).
 */
export function evaluateToolRunGate(input: {
  toolId: string;
  entitledToolIds: ReadonlyArray<string>;
  hostPackages: ReadonlyArray<Pick<HostPackageRow, "toolId" | "state">>;
  /** Optional display name for error copy. */
  toolName?: string;
}): ToolRunGateResult {
  const toolId = String(input.toolId || "").trim();
  const label = input.toolName?.trim() || toolId || "Tool";
  if (!toolId) {
    return {
      ok: false,
      code: "TOOL_NOT_LICENSED",
      status: 403,
      error: `${label} is not licensed for this On-Premise installation.`,
    };
  }

  const entitled = new Set(input.entitledToolIds.map(String));
  if (!entitled.has(toolId)) {
    return {
      ok: false,
      code: "TOOL_NOT_LICENSED",
      status: 403,
      error: `${label} is not licensed for this On-Premise installation. Purchase an On-Prem licence in JBT Online.`,
    };
  }

  const state = packageState(toolId, input.hostPackages);
  if (state === "disabled") {
    return {
      ok: false,
      code: "TOOL_PACKAGE_DISABLED",
      status: 403,
      error: `${label} is installed but disabled on this Host. Re-enable it under On-Prem Admin → Packages.`,
    };
  }
  if (state === "uninstalled") {
    return {
      ok: false,
      code: "TOOL_PACKAGE_UNINSTALLED",
      status: 403,
      error: `${label} is entitled but not installed on this Host. Install it under On-Prem Admin → Packages.`,
    };
  }

  // Defensive: keep aligned with resolveRunnableToolIds for installed / missing rows.
  const runnable = new Set(resolveRunnableToolIds([toolId], input.hostPackages));
  if (!runnable.has(toolId)) {
    return {
      ok: false,
      code: "TOOL_PACKAGE_DISABLED",
      status: 403,
      error: `${label} is not runnable on this Host.`,
    };
  }

  return { ok: true };
}

/** True when any of the candidate tool ids is entitled and runnable. */
export function anyToolRunnable(input: {
  toolIds: ReadonlyArray<string>;
  entitledToolIds: ReadonlyArray<string>;
  hostPackages: ReadonlyArray<Pick<HostPackageRow, "toolId" | "state">>;
}): boolean {
  const runnable = new Set(resolveRunnableToolIds(input.entitledToolIds, input.hostPackages));
  return input.toolIds.some((id) => runnable.has(id));
}
