/**
 * Universal Tool Runtime — package contract shared by SaaS and On-Prem Host.
 * Every installable product is identified by `toolId` and declared here.
 */

export type ToolPackageRuntime = "native" | "ims-module" | "bos-workspace" | "hybrid";

export type ToolPackageDeployment = "saas" | "onprem";

/** Admin-controlled plane for a commercial SKU (maps onto `deployments`). */
export type ToolDeploymentMode = "saas" | "onprem" | "both";

export type ToolPackageManifest = {
  /** Canonical catalog / license / lease id. */
  toolId: string;
  name: string;
  /** Semver package version (Host pins this on On-Prem). */
  version: string;
  runtime: ToolPackageRuntime;
  entry: {
    route?: string;
    imsModules?: ReadonlyArray<string> | null;
    bosWorkspaces?: ReadonlyArray<string> | null;
  };
  requires: {
    hostMinVersion: string;
    peerToolIds?: ReadonlyArray<string>;
  };
  /** API / feature capability keys this package needs. */
  capabilities: ReadonlyArray<string>;
  deployments: ReadonlyArray<ToolPackageDeployment>;
  install: {
    weight: "light" | "heavy";
    migrations?: ReadonlyArray<string>;
  };
  ui: {
    icon: string;
    category: string;
    launchpad: boolean;
  };
  /**
   * When this package is a suite SKU, these toolIds are entitled with it
   * (legacy bundle / default modular set). Empty for leaf tools.
   */
  expandsTo?: ReadonlyArray<string>;
};

export type ToolPackageRegistry = ReadonlyMap<string, ToolPackageManifest>;
