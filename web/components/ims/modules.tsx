"use client";

import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { ImsModuleKey, ImsPermission, ImsSession } from "@/lib/ims/api";
import { hasConnectedTools } from "@/lib/ims/connected";
import { DEFAULT_IMS_MODULE_CONFIGS, type ImsCrmModuleConfig } from "@/lib/ims/module-configs";
import StockInScreen from "./inventory/StockIn";
import StockOutScreen from "./inventory/StockOut";

/** CRM nav visibility from Settings → CRM (moduleConfigs.crm). */
function crmModuleVisible(session: ImsSession, flag: keyof ImsCrmModuleConfig): boolean {
  const crm = { ...DEFAULT_IMS_MODULE_CONFIGS.crm, ...(session.settings?.moduleConfigs?.crm ?? {}) };
  if (!crm.enabled) return false;
  const v = crm[flag];
  return typeof v === "boolean" ? v : true;
}

/**
 * Module registry — the single source for the sidebar, the command palette,
 * More actions and deep links (`?m=<key>&open=<id>`). Most modules are lazy
 * screens; Stock In/Out are **static** components (same chunk as the shell) so
 * React.lazy / webpack `default` remapping cannot leave a non-callable type.
 */

export type ImsSection =
  | "Inventory"
  | "Purchasing"
  | "Bill of Materials"
  | "Customer Relationship Management"
  | "Sales & Finance"
  | "Operations"
  | "Insights"
  | "Auditing"
  | "System";

export type ImsModuleDef = {
  key: ImsModuleKey;
  label: string;
  icon: string;
  section: ImsSection;
  /** One-line purpose, shown in More actions and the palette. */
  desc: string;
  keywords?: string;
  /** Shown when the caller holds any of these (omit = everyone). */
  anyOf?: ReadonlyArray<ImsPermission>;
  /** Only listed when the predicate passes (e.g. excise for liquor businesses). */
  when?: (session: ImsSession) => boolean;
  /** Hidden from the sidebar but reachable from More actions / palette / links. */
  navHidden?: boolean;
  /** Lazy or eager — both are valid `createElement` types. */
  component: ComponentType | LazyExoticComponent<ComponentType>;
};

const CHUNK_RELOAD_KEY = "ims:chunk-reload-ts";
const CHUNK_RELOAD_WINDOW_MS = 30_000;

export function isChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "ChunkLoadError") return true;
  return /Loading chunk \S+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(err.message);
}

/**
 * After a deployment replaces `_next/static/chunks/*`, an open browser tab may
 * try to load an old chunk hash. Reload once automatically (guarded by a 30s
 * sessionStorage window so offline tabs never loop).
 */
export function tryRecoverChunkError(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const prev = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
    const now = Date.now();
    if (Number.isFinite(prev) && now - prev < CHUNK_RELOAD_WINDOW_MS) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // sessionStorage unavailable (private mode / quota) — skip auto-reload to avoid loops.
    return false;
  }
  window.location.reload();
  return true;
}

/** Dynamic import with stale-chunk recovery and a hard check that `default` is callable. */
const screen = (name: string, load: () => Promise<{ default: ComponentType }>): LazyExoticComponent<ComponentType> =>
  lazy(async () => {
    let mod: { default: ComponentType };
    try {
      mod = await load();
    } catch (err) {
      if (isChunkLoadError(err)) {
        if (tryRecoverChunkError()) {
          // Keep Suspense fallback mounted while the page reloads cleanly onto the new build.
          return await new Promise<never>(() => {});
        }
        const wrapped = new Error("A newer version of IMS was deployed or your connection dropped. Click Retry to reload.");
        wrapped.name = "ChunkLoadError";
        throw wrapped;
      }
      throw err;
    }
    const Comp = mod.default;
    if (typeof Comp !== "function") {
      throw new Error(`IMS screen "${name}" failed to load (default export is ${typeof Comp})`);
    }
    return { default: Comp };
  });

export const IMS_MODULES: ReadonlyArray<ImsModuleDef> = [
  /* Inventory */
  { key: "dashboard", label: "Dashboard", icon: "◧", section: "Inventory", desc: "Stock health, movements and what needs attention", keywords: "home overview kpi", component: screen("dashboard", () => import("./inventory/Dashboard")) },
  { key: "stockin", label: "Stock In", icon: "⬇", section: "Inventory", desc: "Receive goods into stock", keywords: "goods received inward grn", anyOf: ["stockIn"], component: StockInScreen },
  { key: "stockout", label: "Stock Out", icon: "⬆", section: "Inventory", desc: "Issue or sell goods from stock", keywords: "outward dispatch issue", anyOf: ["stockOut"], component: StockOutScreen },
  { key: "stock", label: "Full Stock", icon: "▦", section: "Inventory", desc: "Every item with stock, value and aging", keywords: "inventory valuation aging", component: screen("stock", () => import("./inventory/FullStock")) },
  { key: "checks", label: "Stock Check", icon: "☑", section: "Inventory", desc: "Count physical stock and reconcile", keywords: "audit count physical verification", anyOf: ["stockCheck", "approvals"], component: screen("checks", () => import("./inventory/StockChecks")) },
  { key: "lowstock", label: "Restock List", icon: "⚠", section: "Inventory", desc: "Items below minimum and reorder suggestions", keywords: "low stock reorder", component: screen("lowstock", () => import("./inventory/LowStock")) },
  { key: "items", label: "Items", icon: "📦", section: "Inventory", desc: "Products master — add, edit, import", keywords: "product catalog sku barcode", component: screen("items", () => import("./inventory/Items")) },

  /* Purchasing */
  { key: "parties", label: "Suppliers & Customers", icon: "🚚", section: "Purchasing", desc: "Vendors, customers, GSTIN and credit", keywords: "vendor supplier customer party", anyOf: ["suppliers", "po", "sales", "receivables", "payables"], component: screen("parties", () => import("./purchase/Parties")) },
  { key: "purchase", label: "Purchase Orders", icon: "🛒", section: "Purchasing", desc: "Create, send and receive purchase orders", keywords: "po order copy buy", anyOf: ["po", "approvals"], component: screen("purchase", () => import("./purchase/PurchaseOrders")) },
  { key: "approvals", label: "Approvals", icon: "🛡", section: "Purchasing", desc: "POs, bills and stock checks awaiting sign-off", keywords: "approve reject pending", anyOf: ["approvals"], component: screen("approvals", () => import("./purchase/Approvals")) },

  /* Bill of Materials — own group so Sales & Finance stays billing/ledger focused */
  { key: "bom", label: "Create / Maintain", icon: "☰", section: "Bill of Materials", desc: "Compose customer BOMs, live preview and print", keywords: "bom bill of materials package quote materials builder create maintain", anyOf: ["bom"], component: screen("bom", () => import("./bom/Builder")) },
  { key: "bomDc", label: "DC & Returns", icon: "◫", section: "Bill of Materials", desc: "Delivery challans and unused-material returns (RTN docs)", keywords: "dc delivery challan return rtn unused materials verify approve reject stock out zig-rtn", anyOf: ["bom"], component: screen("bomDc", () => import("./bom/DcReturns")) },
  { key: "bomPackages", label: "Packages", icon: "⧉", section: "Bill of Materials", desc: "Reusable templates for kits and projects (owners / admins)", keywords: "bom package template kit assembly recipe", anyOf: ["bomPackages"], component: screen("bomPackages", () => import("./bom/Packages")) },
  { key: "bomRateCards", label: "Rate Cards", icon: "₨", section: "Bill of Materials", desc: "Price books for package and customer BOM lines", keywords: "bom rate card price book sell cost", anyOf: ["bom", "bomPackages"], component: screen("bomRateCards", () => import("./bom/RateCards")) },
  { key: "bomCompare", label: "Compare", icon: "⇄", section: "Bill of Materials", desc: "Diff packages or customer BOMs line by line", keywords: "bom compare diff package variant", anyOf: ["bom", "bomPackages"], component: screen("bomCompare", () => import("./bom/Compare")) },

  /* CRM — relationship & pre-cash pipeline (visibility from Settings → CRM) */
  { key: "crmActionDesk", label: "Action Desk", icon: "⚡", section: "Customer Relationship Management", desc: "Daily WhatsApp, call and SLA queue across enquiries, deals, service and field", keywords: "action desk queue ack followup whatsapp call sla hot", anyOf: ["enquiries", "crmOpportunities", "crmService", "field"], when: (s) => crmModuleVisible(s, "showActionDesk"), component: screen("crmActionDesk", () => import("./crm/ActionDesk")) },
  { key: "crmRevenueCommand", label: "Revenue Command", icon: "◈", section: "Customer Relationship Management", desc: "Pipeline, forecast, collections, service SLA and at-risk radar in one command view", keywords: "revenue command center forecast pipeline radar quota lost reasons sources renewals", anyOf: ["reports", "crmOpportunities", "crmAccounts"], when: (s) => crmModuleVisible(s, "showRevenueCommand"), component: screen("crmRevenueCommand", () => import("./crm/RevenueCommandCenter")) },
  { key: "accounts", label: "Accounts", icon: "🏢", section: "Customer Relationship Management", desc: "Customer companies — tier, lifecycle, owner and pipeline", keywords: "account customer company crm party tier lifecycle", anyOf: ["crmAccounts"], when: (s) => crmModuleVisible(s, "showAccounts"), component: screen("accounts", () => import("./crm/AccountsModule")) },
  { key: "contacts", label: "Contacts", icon: "👤", section: "Customer Relationship Management", desc: "Buying-committee people linked to accounts", keywords: "contact person champion economic buyer whatsapp", anyOf: ["crmAccounts"], when: (s) => crmModuleVisible(s, "showContacts"), component: screen("contacts", () => import("./crm/ContactsModule")) },
  { key: "enquiries", label: "Enquiries", icon: "📩", section: "Customer Relationship Management", desc: "Omnichannel lead intake, smart acknowledgement, follow-ups, site visits & quote closure", keywords: "enquiry inquiry lead crm prospect website whatsapp phone campaign site visit quote", anyOf: ["enquiries", "quotations", "sales"], when: (s) => crmModuleVisible(s, "showEnquiries"), component: screen("enquiries", () => import("./enquiries/EnquiriesModule")) },
  { key: "opportunities", label: "Opportunities", icon: "🎯", section: "Customer Relationship Management", desc: "Commercial deals from enquiry or direct — qualify to won", keywords: "opportunity deal pipeline kanban won lost negotiate", anyOf: ["crmOpportunities"], when: (s) => crmModuleVisible(s, "showOpportunities"), component: screen("opportunities", () => import("./crm/OpportunitiesModule")) },
  { key: "quotations", label: "Quotations", icon: "📑", section: "Customer Relationship Management", desc: "Category-based quotations with GST, PDF, approval and 1-click convert to sales order / invoice / bill of materials", keywords: "quote quotation estimate proposal pdf whatsapp email buyback", anyOf: ["quotations", "sales"], when: (s) => crmModuleVisible(s, "showQuotations"), component: screen("quotations", () => import("./quotations/QuotationsModule")) },
  { key: "customer360", label: "Customer 360", icon: "◉", section: "Customer Relationship Management", desc: "Unified party workspace — quotations, sales orders, invoices, receivables, field and tickets", keywords: "customer 360 account profile timeline document flow", anyOf: ["crmAccounts"], when: (s) => crmModuleVisible(s, "showCustomer360"), component: screen("customer360", () => import("./crm/Customer360")) },
  { key: "crmService", label: "Service", icon: "🛠", section: "Customer Relationship Management", desc: "Customer tickets with SLA, WhatsApp and party link", keywords: "service ticket sla customer support whatsapp", anyOf: ["crmService"], when: (s) => crmModuleVisible(s, "showService"), component: screen("crmService", () => import("./crm/ServiceModule")) },
  { key: "crmAutomation", label: "Automation", icon: "⟳", section: "Customer Relationship Management", desc: "Explainable rules for assign, remind, WhatsApp and stage moves", keywords: "automation rules triggers runs sla breach", anyOf: ["crmAutomation"], when: (s) => crmModuleVisible(s, "showAutomation"), component: screen("crmAutomation", () => import("./crm/AutomationModule")) },

  /* Sales & finance — post-win cash */
  { key: "salesOrders", label: "Sales Orders", icon: "📝", section: "Sales & Finance", desc: "Customer orders, delivery challans and the SO → DC → invoice wizard", keywords: "so sales order customer order dc delivery challan dispatch invoice wizard", anyOf: ["sales"], component: screen("salesOrders", () => import("./finance/SalesOrders")) },
  { key: "sales", label: "Invoices & Billing", icon: "🧾", section: "Sales & Finance", desc: "GST invoices, bills and POS counter", keywords: "invoice bill pos sale gst", anyOf: ["sales"], component: screen("sales", () => import("./finance/Sales")) },
  { key: "receivables", label: "Accounts Receivable", icon: "💰", section: "Sales & Finance", desc: "Collections, aging, reminders and promises", keywords: "ar collection outstanding dues reminder", anyOf: ["receivables"], component: screen("receivables", () => import("./finance/Receivables")) },
  { key: "payables", label: "Accounts Payable", icon: "📤", section: "Sales & Finance", desc: "Supplier bills, approvals and payment runs", keywords: "ap vendor bill payment", anyOf: ["payables", "approvals"], component: screen("payables", () => import("./finance/Payables")) },
  { key: "ledger", label: "Credit / Debit Ledger", icon: "📒", section: "Sales & Finance", desc: "Party ledgers and running balances", keywords: "khata ledger statement credit debit", anyOf: ["receivables", "payables", "reports"], component: screen("ledger", () => import("./finance/Ledger")) },
  { key: "closing", label: "Daily Closing", icon: "🗓", section: "Sales & Finance", desc: "Close the day: sales, cash and expenses", keywords: "day end cash register expense", anyOf: ["closing"], component: screen("closing", () => import("./finance/Closing")) },

  /* Operations */
  { key: "field", label: "Onsite Track", icon: "🧭", section: "Operations", desc: "Field staff check-ins, live location and tasks", keywords: "gps location technician visit", component: screen("field", () => import("./field/Onsite")) },
  { key: "returns", label: "Damage & Returns", icon: "🔧", section: "Operations", desc: "Customer / supplier returns and damaged stock", keywords: "return damage write off quarantine", anyOf: ["damage"], component: screen("returns", () => import("./inventory/Returns")) },
  { key: "scanner", label: "QR Stock Scan", icon: "⌗", section: "Operations", desc: "Scan barcodes / QR to look up and move stock", keywords: "qr barcode scan camera", anyOf: ["stockIn", "stockOut", "stockCheck", "items"], component: screen("scanner", () => import("./inventory/Scanner")) },

  /* Insights */
  { key: "reports", label: "Reports", icon: "📊", section: "Insights", desc: "Stock, sales, purchase and staff reports", keywords: "analytics export excel csv", anyOf: ["reports"], component: screen("reports", () => import("./insights/Reports")) },
  { key: "gst", label: "GST / HSN", icon: "％", section: "Insights", desc: "GSTR-1 / 3B ready summaries and HSN", keywords: "gstr tax hsn return", anyOf: ["reports", "audit"], component: screen("gst", () => import("./insights/Gst")) },
  { key: "history", label: "Transactions & Activity", icon: "🕘", section: "Insights", desc: "Every stock movement and change, searchable", keywords: "history log audit trail movement", component: screen("history", () => import("./inventory/History")) },

  /* Auditing */
  { key: "audit", label: "Auditing / CA", icon: "✔", section: "Auditing", desc: "Auditor workspace, flags, queries and bank recon", keywords: "ca auditor compliance bank reconcile", anyOf: ["audit", "reports"], component: screen("audit", () => import("./system/Audit")) },
  { key: "excise", label: "Excise Records", icon: "🍷", section: "Auditing", desc: "Permits, batches and duty paid", keywords: "excise liquor permit duty", when: (s) => s.settings.exciseActive, component: screen("excise", () => import("./system/Excise")) },

  /* System */
  { key: "integrations", label: "Tally & POS", icon: "🔌", section: "System", desc: "Tally ERP sync and POS integration", keywords: "tally pos sync integration xml", anyOf: ["integrations"], component: screen("integrations", () => import("./system/Integrations")) },
  { key: "connect", label: "Connected Tools", icon: "⧉", section: "System", desc: "Quotations, BOS catalog and other JBT tools", keywords: "quotation bos import link", when: hasConnectedTools, component: screen("connect", () => import("./system/Connect")) },
  { key: "helpdesk", label: "Help Desk & FAQ", icon: "🛟", section: "System", desc: "Raise a ticket or browse common questions", keywords: "support ticket help faq", component: screen("helpdesk", () => import("./system/Helpdesk")) },
  { key: "settings", label: "Settings", icon: "⚙", section: "System", desc: "Business profile, team, roles and preferences", keywords: "preferences team roles permissions prefix", component: screen("settings", () => import("./settings/Settings")) },
  { key: "more", label: "More Actions", icon: "⊞", section: "System", desc: "Every action in one place, with favourites", keywords: "all actions launcher", component: screen("more", () => import("./MoreActions")) },
];

export const MODULE_KEYS: ReadonlySet<string> = new Set(IMS_MODULES.map((x) => x.key));

/** Modules this caller can see (Admin profile ceiling + permission + business-type gates). */
export function visibleModules(
  session: ImsSession,
  /** Extra product allowlist (ERP modular SKUs). null/undefined = no extra filter. */
  productModules?: ReadonlySet<string> | null,
): ImsModuleDef[] {
  const perms = new Set(session.access.perms);
  const ceiling = session.enabledModules;
  const allowed = ceiling == null ? null : new Set(ceiling);
  // Match server normalizeEnabledModules: BOM Create/Maintain implies DC & Returns.
  if (allowed?.has("bom")) allowed.add("bomDc");
  return IMS_MODULES.filter(
    (x) =>
      (allowed == null || allowed.has(x.key)) &&
      (productModules == null || productModules.has(x.key)) &&
      (!x.anyOf || x.anyOf.some((p) => perms.has(p))) &&
      (!x.when || x.when(session)),
  );
}

export const moduleDef = (key: string): ImsModuleDef | undefined => IMS_MODULES.find((x) => x.key === key);
