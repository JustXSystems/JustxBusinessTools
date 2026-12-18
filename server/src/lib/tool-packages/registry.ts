import { DEFAULT_TOOL_SKUS } from "../tool-skus.js";
import type { ToolPackageManifest, ToolPackageRegistry, ToolPackageRuntime } from "./types.js";

const HOST_MIN = "1.0.0";
const PKG_VERSION = "1.0.0";

/** Suite / modular ERP metadata (mirrors web/lib/erp-products/registry.ts). */
const ERP_META: Record<
  string,
  {
    runtime: ToolPackageRuntime;
    route: string;
    icon: string;
    imsModules?: ReadonlyArray<string> | null;
    bosWorkspaces?: ReadonlyArray<string> | null;
    expandsTo?: ReadonlyArray<string>;
    launchpad?: boolean;
    weight?: "light" | "heavy";
  }
> = {
  imsdealer: {
    runtime: "ims-module",
    route: "/ims",
    icon: "📦",
    imsModules: null,
    expandsTo: ["imsdealer", "erp-crm", "erp-bom", "erp-inventory", "erp-purchasing", "erp-sales", "erp-field"],
    launchpad: true,
    weight: "heavy",
  },
  bos: {
    runtime: "bos-workspace",
    route: "/bos",
    icon: "🧭",
    bosWorkspaces: null,
    expandsTo: ["bos", "erp-hrms"],
    launchpad: true,
    weight: "heavy",
  },
  "erp-crm": {
    runtime: "ims-module",
    route: "/crm",
    icon: "🏢",
    launchpad: true,
    weight: "heavy",
  },
  "erp-bom": {
    runtime: "ims-module",
    route: "/bom",
    icon: "🧩",
    launchpad: true,
    weight: "heavy",
  },
  "erp-inventory": {
    runtime: "ims-module",
    route: "/inventory",
    icon: "📦",
    launchpad: true,
    weight: "heavy",
  },
  "erp-purchasing": {
    runtime: "ims-module",
    route: "/purchasing",
    icon: "🛒",
    launchpad: true,
    weight: "heavy",
  },
  "erp-sales": {
    runtime: "ims-module",
    route: "/sales",
    icon: "🧾",
    launchpad: true,
    weight: "heavy",
  },
  "erp-field": {
    runtime: "ims-module",
    route: "/field",
    icon: "🛰️",
    launchpad: true,
    weight: "heavy",
  },
  "erp-hrms": {
    runtime: "bos-workspace",
    route: "/hrms",
    icon: "👤",
    bosWorkspaces: ["hr", "settings"],
    launchpad: true,
    weight: "heavy",
  },
  quotationv1: {
    runtime: "native",
    route: "/quotation",
    icon: "📑",
    launchpad: true,
    weight: "light",
  },
};

const NATIVE_ROUTES: Record<string, string> = {
  quotation: "/tools/quotation",
  salesorder: "/tools/salesorder",
  invoice: "/tools/invoice",
  paymenttracker: "/tools/paymenttracker",
  po: "/tools/po",
  vendors: "/tools/vendors",
  stock: "/tools/stock",
  projects: "/tools/projects",
  amc: "/tools/amc",
  servicetasks: "/tools/servicetasks",
  installation: "/tools/installation",
  sitesurvey: "/tools/sitesurvey",
  sitesurveyv1: "/tools/sitesurveyv1",
  solarroi: "/tools/solarroi",
  gstcalc: "/tools/gstcalc",
  tdscalc: "/tools/tdscalc",
  taxcalc: "/tools/taxcalc",
  profitcalc: "/tools/profitcalc",
  emicalc: "/tools/emicalc",
  loancalc: "/tools/loancalc",
  dealercommission: "/tools/dealercommission",
  pricelist: "/tools/pricelist",
  creditlimit: "/tools/creditlimit",
  targettracker: "/tools/targettracker",
  dealerorders: "/tools/dealerorders",
  visitors: "/tools/visitors",
  notifications: "/tools/notifications",
  qrscanner: "/tools/qrscanner",
  qrgenerator: "/tools/qrgenerator",
  gmap2mappls: "/tools/gmap2mappls",
  "seo-meridian": "/tools/seo-meridian",
};

function buildManifest(input: {
  toolId: string;
  name: string;
  category: string;
}): ToolPackageManifest {
  const erp = ERP_META[input.toolId];
  const runtime: ToolPackageRuntime = erp?.runtime ?? "native";
  const route = erp?.route ?? NATIVE_ROUTES[input.toolId] ?? `/tools/${input.toolId}`;
  const onPremCapable = Boolean(erp) || input.toolId === "quotationv1" || runtime === "native";

  return {
    toolId: input.toolId,
    name: input.name,
    version: PKG_VERSION,
    runtime,
    entry: {
      route,
      ...(erp?.imsModules !== undefined ? { imsModules: erp.imsModules } : {}),
      ...(erp?.bosWorkspaces !== undefined ? { bosWorkspaces: erp.bosWorkspaces } : {}),
    },
    requires: { hostMinVersion: HOST_MIN },
    capabilities: [`tool.${input.toolId}`],
    // Every commercial SKU is SaaS; On-Prem Host can run all packages (entitlement still gates).
    deployments: onPremCapable ? ["saas", "onprem"] : ["saas"],
    install: {
      weight: erp?.weight ?? "light",
    },
    ui: {
      icon: erp?.icon ?? "🧩",
      category: input.category || "General",
      launchpad: erp?.launchpad ?? input.toolId !== "notifications",
    },
    ...(erp?.expandsTo ? { expandsTo: erp.expandsTo } : {}),
  };
}

let cached: ToolPackageRegistry | null = null;

/** Full package registry derived from commercial SKUs + ERP runtime metadata. */
export function getToolPackageRegistry(): ToolPackageRegistry {
  if (cached) return cached;
  const map = new Map<string, ToolPackageManifest>();
  for (const sku of DEFAULT_TOOL_SKUS) {
    map.set(sku.toolId, buildManifest({ toolId: sku.toolId, name: sku.name, category: sku.category }));
  }
  // Ensure ERP meta packages exist even if a SKU row is temporarily missing.
  for (const [toolId, meta] of Object.entries(ERP_META)) {
    if (map.has(toolId)) continue;
    map.set(
      toolId,
      buildManifest({
        toolId,
        name: toolId,
        category: "ERP Launchpad",
      }),
    );
    const m = map.get(toolId)!;
    if (meta.expandsTo) (m as { expandsTo?: ReadonlyArray<string> }).expandsTo = meta.expandsTo;
  }
  cached = map;
  return cached;
}

export function getToolPackage(toolId: string): ToolPackageManifest | undefined {
  return getToolPackageRegistry().get(toolId);
}

export function listToolPackages(): ToolPackageManifest[] {
  return [...getToolPackageRegistry().values()].sort((a, b) => a.toolId.localeCompare(b.toolId));
}

export function listOnPremCapablePackages(): ToolPackageManifest[] {
  return listToolPackages().filter((p) => p.deployments.includes("onprem"));
}

/** Suite core SKU for an On-Prem product. */
export function suiteCoreToolId(product: "ims" | "bos"): string {
  return product === "ims" ? "imsdealer" : "bos";
}

/** Default modular set entitled with a suite when a-la-carte rows are empty (legacy). */
export function suiteLegacyBundle(product: "ims" | "bos"): readonly string[] {
  const core = suiteCoreToolId(product);
  const pkg = getToolPackage(core);
  return pkg?.expandsTo ?? [core];
}

/** Reset registry cache (tests). */
export function resetToolPackageRegistryForTests(): void {
  cached = null;
}

export type ToolPackageValidationIssue = {
  toolId: string;
  message: string;
};

/** CI / boot-time integrity check for the Universal Tool Runtime registry. */
export function validateToolPackageRegistry(): ToolPackageValidationIssue[] {
  const issues: ToolPackageValidationIssue[] = [];
  const pkgs = listToolPackages();
  if (pkgs.length === 0) {
    issues.push({ toolId: "*", message: "registry is empty" });
    return issues;
  }
  const ids = new Set(pkgs.map((p) => p.toolId));
  for (const pkg of pkgs) {
    if (!pkg.toolId.trim()) issues.push({ toolId: "(empty)", message: "missing toolId" });
    if (!/^\d+\.\d+\.\d+/.test(pkg.version)) {
      issues.push({ toolId: pkg.toolId, message: `invalid version ${pkg.version}` });
    }
    if (!pkg.deployments.length) {
      issues.push({ toolId: pkg.toolId, message: "deployments must be non-empty" });
    }
    if (!pkg.runtime) {
      issues.push({ toolId: pkg.toolId, message: "missing runtime" });
    }
    if (!pkg.ui?.category) {
      issues.push({ toolId: pkg.toolId, message: "missing ui.category" });
    }
    for (const peer of pkg.requires.peerToolIds ?? []) {
      if (!ids.has(peer)) {
        issues.push({ toolId: pkg.toolId, message: `unknown peerToolId ${peer}` });
      }
    }
    for (const child of pkg.expandsTo ?? []) {
      if (!ids.has(child)) {
        issues.push({ toolId: pkg.toolId, message: `expandsTo unknown toolId ${child}` });
      }
    }
  }
  return issues;
}
