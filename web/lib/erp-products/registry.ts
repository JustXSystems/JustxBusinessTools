import type { ErpProductDef } from "./types";

const SYS = ["dashboard", "settings", "helpdesk", "more"] as const;

/** Sellable ERP products — launchpad integration point; each SKU is independently licensable. */
export const ERP_PRODUCTS: ReadonlyArray<ErpProductDef> = [
  {
    id: "imsdealer",
    name: "Justxsystems IMS",
    shortName: "IMS",
    desc: "Full dealer ERP suite — inventory, purchasing, CRM, BOM, sales and field ops",
    icon: "/icons/IMS/justx-invoice-icon.svg",
    family: "suite",
    href: "/ims",
    sortOrder: 10,
    optIn: true,
    priceInr: 1499,
    tone: "emerald",
    runtime: { kind: "ims", modules: null, defaultModule: "dashboard", settingsTabs: ["business", "documents", "sales", "pricing", "inventory", "bom", "enquiries", "crm", "operations", "reminders", "team", "permissions", "catalog", "map", "navigation", "footer", "data"] },
  },
  {
    id: "bos",
    name: "Justxsystems BOS",
    shortName: "BOS",
    desc: "Business Operating System — finance, GST invoicing, HR and projects",
    icon: "/icons/BOS/png/app-light/bos-app-light-128.png",
    family: "suite",
    href: "/bos",
    sortOrder: 20,
    optIn: true,
    priceInr: 1499,
    tone: "blue",
    runtime: { kind: "bos", workspaces: null, defaultWorkspace: "home", settingsTabs: ["org", "finance", "hrpolicy", "connect"] },
  },
  {
    id: "erp-crm",
    name: "CRM",
    shortName: "CRM",
    desc: "Accounts, contacts, enquiries, opportunities, service and revenue command",
    icon: "🏢",
    family: "crm",
    href: "/crm",
    sortOrder: 30,
    optIn: true,
    priceInr: 799,
    tone: "blue",
    runtime: {
      kind: "ims",
      defaultModule: "crmActionDesk",
      modules: [
        ...SYS,
        "crmActionDesk",
        "crmRevenueCommand",
        "accounts",
        "contacts",
        "enquiries",
        "opportunities",
        "customer360",
        "crmService",
        "crmAutomation",
        "parties",
      ],
      settingsTabs: ["crm", "enquiries", "reminders", "team", "permissions"],
    },
  },
  {
    id: "erp-quotation",
    name: "Quotation",
    shortName: "Quotes",
    desc: "Category-based quotations with GST, PDF, approval and convert to SO / Invoice / BOM",
    icon: "📑",
    family: "commerce",
    href: "/quotation",
    sortOrder: 40,
    optIn: true,
    priceInr: 499,
    tone: "cyan",
    runtime: {
      kind: "ims",
      defaultModule: "quotations",
      modules: [...SYS, "quotations", "enquiries", "opportunities", "parties", "items", "customer360"],
      settingsTabs: ["sales", "pricing", "enquiries", "reminders"],
    },
  },
  {
    id: "erp-bom",
    name: "Bill of Materials",
    shortName: "BOM",
    desc: "Customer BOMs, packages, rate cards, delivery challans and returns",
    icon: "☰",
    family: "commerce",
    href: "/bom",
    sortOrder: 50,
    optIn: true,
    priceInr: 599,
    tone: "lavender",
    runtime: {
      kind: "ims",
      defaultModule: "bom",
      modules: [...SYS, "bom", "bomDc", "bomPackages", "bomRateCards", "bomCompare", "items", "parties"],
      settingsTabs: ["bom", "inventory", "pricing"],
    },
  },
  {
    id: "erp-inventory",
    name: "Inventory",
    shortName: "Stock",
    desc: "Stock in/out, full stock, checks, restock, items master and QR scan",
    icon: "▦",
    family: "operations",
    href: "/inventory",
    sortOrder: 60,
    optIn: true,
    priceInr: 699,
    tone: "emerald",
    runtime: {
      kind: "ims",
      defaultModule: "dashboard",
      modules: [...SYS, "stockin", "stockout", "stock", "checks", "lowstock", "items", "returns", "scanner", "history"],
      settingsTabs: ["inventory", "documents", "operations"],
    },
  },
  {
    id: "erp-purchasing",
    name: "Purchasing",
    shortName: "Purchase",
    desc: "Suppliers, purchase orders and approvals",
    icon: "🛒",
    family: "commerce",
    href: "/purchasing",
    sortOrder: 70,
    optIn: true,
    priceInr: 499,
    tone: "amber",
    runtime: {
      kind: "ims",
      defaultModule: "purchase",
      modules: [...SYS, "parties", "purchase", "approvals", "lowstock", "items", "payables"],
      settingsTabs: ["inventory", "documents", "reminders"],
    },
  },
  {
    id: "erp-sales",
    name: "Sales & Billing",
    shortName: "Sales",
    desc: "Sales orders, GST invoices, receivables, payables, ledger and daily closing",
    icon: "🧾",
    family: "finance",
    href: "/sales",
    sortOrder: 80,
    optIn: true,
    priceInr: 699,
    tone: "cyan",
    runtime: {
      kind: "ims",
      defaultModule: "salesOrders",
      modules: [...SYS, "salesOrders", "sales", "receivables", "payables", "ledger", "closing", "parties", "gst", "reports"],
      settingsTabs: ["sales", "pricing", "documents", "reminders"],
    },
  },
  {
    id: "erp-field",
    name: "Field Operations",
    shortName: "Field",
    desc: "Onsite check-ins, live location, damage returns and QR stock scan",
    icon: "🧭",
    family: "operations",
    href: "/field",
    sortOrder: 90,
    optIn: true,
    priceInr: 399,
    tone: "amber",
    runtime: {
      kind: "ims",
      defaultModule: "field",
      modules: [...SYS, "field", "returns", "scanner", "crmService"],
      settingsTabs: ["operations", "map", "reminders"],
    },
  },
  {
    id: "erp-hrms",
    name: "HRMS",
    shortName: "HR",
    desc: "Employees, leave, attendance, org chart and HR policy",
    icon: "👤",
    family: "people",
    href: "/hrms",
    sortOrder: 100,
    optIn: true,
    priceInr: 799,
    tone: "indigo",
    runtime: {
      kind: "bos",
      defaultWorkspace: "hr",
      workspaces: ["hr", "settings"],
      settingsTabs: ["hrpolicy"],
    },
  },
];

const BY_ID = new Map(ERP_PRODUCTS.map((p) => [p.id, p]));

export function getErpProduct(id: string): ErpProductDef | undefined {
  return BY_ID.get(id);
}

export function isErpProductId(id: string): boolean {
  return BY_ID.has(id);
}

/** All catalog tool ids that are ERP launchpad products. */
export const ERP_PRODUCT_IDS: ReadonlyArray<string> = ERP_PRODUCTS.map((p) => p.id);

export const ERP_OPT_IN_PRODUCT_IDS: ReadonlySet<string> = new Set(
  ERP_PRODUCTS.filter((p) => p.optIn).map((p) => p.id),
);

/** Suite SKUs that unlock “full” IMS/BOS; modular products sell separately. */
export const ERP_SUITE_PRODUCT_IDS: ReadonlySet<string> = new Set(
  ERP_PRODUCTS.filter((p) => p.family === "suite").map((p) => p.id),
);

export function erpProductsByFamily(): Array<{ family: ErpProductDef["family"]; label: string; products: ErpProductDef[] }> {
  const labels: Record<ErpProductDef["family"], string> = {
    suite: "Suites",
    crm: "Customer",
    commerce: "Commerce",
    operations: "Operations",
    people: "People",
    finance: "Finance",
  };
  const order: ErpProductDef["family"][] = ["suite", "crm", "commerce", "finance", "operations", "people"];
  return order
    .map((family) => ({
      family,
      label: labels[family],
      products: ERP_PRODUCTS.filter((p) => p.family === family),
    }))
    .filter((g) => g.products.length > 0);
}

/** IMS module allowlist for a product; null = no extra filter (full suite). */
export function imsModulesForProduct(productId: string): ReadonlySet<string> | null {
  const p = getErpProduct(productId);
  if (!p || p.runtime.kind !== "ims") return null;
  if (p.runtime.modules == null) return null;
  return new Set(p.runtime.modules);
}

export function bosWorkspacesForProduct(productId: string): ReadonlySet<string> | null {
  const p = getErpProduct(productId);
  if (!p || p.runtime.kind !== "bos") return null;
  if (p.runtime.workspaces == null) return null;
  return new Set(p.runtime.workspaces);
}

export function settingsTabsForProduct(productId: string): ReadonlyArray<string> {
  const p = getErpProduct(productId);
  if (!p) return [];
  return p.runtime.settingsTabs;
}
