import type { ToolDeploymentMode, ToolPackageDeployment } from "./types.js";

export function parseToolDeploymentMode(raw: unknown): ToolDeploymentMode {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "saas" || s === "cloud") return "saas";
  if (s === "onprem" || s === "on-prem" || s === "on_premise") return "onprem";
  if (s === "both" || s === "hybrid" || s === "all") return "both";
  return "both";
}

export function deploymentsFromMode(mode: ToolDeploymentMode): ToolPackageDeployment[] {
  if (mode === "saas") return ["saas"];
  if (mode === "onprem") return ["onprem"];
  return ["saas", "onprem"];
}

export function modeFromDeployments(
  deployments: ReadonlyArray<ToolPackageDeployment> | null | undefined,
): ToolDeploymentMode {
  const set = new Set(deployments ?? []);
  const saas = set.has("saas");
  const onprem = set.has("onprem");
  if (saas && onprem) return "both";
  if (onprem) return "onprem";
  return "saas";
}

export function deploymentModeLabel(mode: ToolDeploymentMode): string {
  if (mode === "saas") return "SaaS only";
  if (mode === "onprem") return "On-Prem only";
  return "SaaS + On-Prem";
}
