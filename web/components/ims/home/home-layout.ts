import type { ImsModuleKey, ImsPermission } from "@/lib/ims/api";
import type { ImsModuleDef, ImsSection } from "../modules";

/* ---------- Sections the user can show / hide (Customize home) ---------- */

export type HomeSectionId = "quick" | "focus" | "launchpad" | "kpis" | "flow" | "analytics" | "attention" | "activity";

export const HOME_SECTIONS: ReadonlyArray<{
  id: HomeSectionId;
  label: string;
  desc: string;
}> = [
  {
    id: "quick",
    label: "Quick actions",
    desc: "One-tap shortcuts for everyday work",
  },
  {
    id: "focus",
    label: "Today's focus",
    desc: "Restock, approvals, dues and alerts that need you",
  },
  {
    id: "launchpad",
    label: "Launchpad",
    desc: "Pinned, recent and every workspace with search",
  },
  {
    id: "kpis",
    label: "Key numbers",
    desc: "Items, stock value, sales, receivables and more",
  },
  {
    id: "flow",
    label: "Stock flow",
    desc: "Movement totals, 14-day in vs out and stock health",
  },
  {
    id: "analytics",
    label: "Category & aging",
    desc: "Value by category and days since last movement",
  },
  {
    id: "attention",
    label: "Alerts & insights",
    desc: "Notifications and inventory insights",
  },
  {
    id: "activity",
    label: "Movers & activity",
    desc: "Top movers and the latest stock movements",
  },
];

/** Per-browser list of hidden section ids (empty = everything visible). */
export const HOME_HIDDEN_KEY = "ims.home.hidden";
/** Per-browser list of chosen quick action ids (empty = role-based defaults). */
export const HOME_QUICK_KEY = "ims.home.quick";

export const isSectionVisible = (hidden: ReadonlyArray<string>, id: HomeSectionId) => !hidden.includes(id);

/* ---------- Quick actions ---------- */

export type QuickActionDef = {
  id: string;
  label: string;
  icon: string;
  module: ImsModuleKey;
  intent?: string;
  /** Visible when the caller holds any of these (omit = everyone who sees the module). */
  anyOf?: ReadonlyArray<ImsPermission>;
};

export const QUICK_ACTIONS: ReadonlyArray<QuickActionDef> = [
  {
    id: "invoice",
    label: "Create invoice",
    icon: "🧾",
    module: "sales",
    intent: "new",
    anyOf: ["sales"],
  },
  {
    id: "item",
    label: "Add product",
    icon: "📦",
    module: "items",
    intent: "new",
    anyOf: ["items"],
  },
  {
    id: "stockin",
    label: "Stock in",
    icon: "⬇",
    module: "stockin",
    anyOf: ["stockIn"],
  },
  {
    id: "stockout",
    label: "Stock out",
    icon: "⬆",
    module: "stockout",
    anyOf: ["stockOut"],
  },
  {
    id: "scan",
    label: "Scan stock",
    icon: "⌗",
    module: "scanner",
    anyOf: ["stockIn", "stockOut", "stockCheck", "items"],
  },
  {
    id: "payment",
    label: "Receive payment",
    icon: "💰",
    module: "receivables",
    intent: "pay",
    anyOf: ["receivables"],
  },
  {
    id: "po",
    label: "Create PO",
    icon: "🛒",
    module: "purchase",
    intent: "new",
    anyOf: ["po"],
  },
  {
    id: "enquiry",
    label: "New enquiry",
    icon: "📩",
    module: "enquiries",
    intent: "new",
    anyOf: ["enquiries", "quotations", "sales"],
  },
  {
    id: "actionDesk",
    label: "Action Desk",
    icon: "⚡",
    module: "crmActionDesk",
    anyOf: ["enquiries", "crmOpportunities", "crmService", "field"],
  },
  {
    id: "quotation",
    label: "Quotations",
    icon: "📑",
    module: "quotations",
    anyOf: ["quotations", "sales"],
  },
  {
    id: "so",
    label: "New sales order",
    icon: "📝",
    module: "salesOrders",
    intent: "new",
    anyOf: ["sales"],
  },
  {
    id: "check",
    label: "Start stock check",
    icon: "☑",
    module: "checks",
    intent: "new",
    anyOf: ["stockCheck"],
  },
  {
    id: "bom",
    label: "Build a BOM",
    icon: "☰",
    module: "bom",
    anyOf: ["bom"],
  },
  {
    id: "closing",
    label: "Daily closing",
    icon: "🗓",
    module: "closing",
    anyOf: ["closing"],
  },
  { id: "restock", label: "Restock list", icon: "⚠", module: "lowstock" },
  {
    id: "reports",
    label: "Reports",
    icon: "📊",
    module: "reports",
    anyOf: ["reports"],
  },
];

/** How many quick actions show before the user customises them. */
export const DEFAULT_QUICK_COUNT = 8;

/**
 * Quick actions this caller may use (permission + module visible to them), in the user's chosen order.
 * `chosen` empty → the first `DEFAULT_QUICK_COUNT` permitted actions.
 */
export function availableQuickActions(can: (p: ImsPermission) => boolean, visibleModules: ReadonlySet<string>): QuickActionDef[] {
  return QUICK_ACTIONS.filter((q) => visibleModules.has(q.module) && (!q.anyOf || q.anyOf.some(can)));
}

export function selectQuickActions(available: ReadonlyArray<QuickActionDef>, chosen: ReadonlyArray<string>): QuickActionDef[] {
  if (!chosen.length) return available.slice(0, DEFAULT_QUICK_COUNT);
  const byId = new Map(available.map((q) => [q.id, q]));
  return chosen.map((id) => byId.get(id)).filter((q): q is QuickActionDef => Boolean(q));
}

/* ---------- Launchpad search ---------- */

/** Every whitespace-separated term must match the label, description, keywords or section. */
export function filterModules(defs: ReadonlyArray<ImsModuleDef>, query: string, section: ImsSection | "all" = "all"): ImsModuleDef[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return defs.filter((d) => {
    if (section !== "all" && d.section !== section) return false;
    if (!terms.length) return true;
    const hay = `${d.label} ${d.desc} ${d.keywords ?? ""} ${d.section}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

/* ---------- Today's focus ---------- */

export type FocusTone = "coral" | "amber" | "blue" | "emerald";

export type FocusCard = {
  key: string;
  label: string;
  value: string;
  hint: string;
  tone: FocusTone;
  icon: string;
  module: ImsModuleKey;
  intent?: string;
};

export type FocusInput = {
  can: (p: ImsPermission) => boolean;
  lowStock: number;
  outOfStock: number;
  pendingApprovals: number;
  overdue: number;
  overdueCount: number;
  overdueLabel: string;
  alerts: number;
  deadStockItems: number;
};

/** Action cards for what needs attention right now; "all clear" cards keep the strip stable. */
export function buildFocusCards(i: FocusInput): FocusCard[] {
  const restock = i.lowStock + i.outOfStock;
  const cards: Array<FocusCard | null> = [
    {
      key: "restock",
      label: "Restock",
      value: String(restock),
      hint: restock ? `${i.outOfStock} out · ${i.lowStock} low` : "Every item above minimum",
      tone: i.outOfStock ? "coral" : restock ? "amber" : "emerald",
      icon: "⚠",
      module: "lowstock",
    },
    i.can("approvals")
      ? {
          key: "approvals",
          label: "Approvals",
          value: String(i.pendingApprovals),
          hint: i.pendingApprovals ? "Waiting for your sign-off" : "You're all caught up",
          tone: i.pendingApprovals ? "blue" : "emerald",
          icon: "🛡",
          module: "approvals",
        }
      : null,
    i.can("receivables")
      ? {
          key: "overdue",
          label: "Overdue dues",
          value: i.overdue > 0 ? i.overdueLabel : "0",
          hint: i.overdue > 0 ? `${i.overdueCount} invoice${i.overdueCount === 1 ? "" : "s"} past due` : "Nothing overdue",
          tone: i.overdue > 0 ? "coral" : "emerald",
          icon: "💰",
          module: "receivables",
        }
      : null,
    {
      key: "alerts",
      label: "Alerts",
      value: String(i.alerts),
      hint: i.alerts ? "Notifications to review" : "No new alerts",
      tone: i.alerts ? "amber" : "emerald",
      icon: "🔔",
      module: "dashboard",
      intent: "alerts",
    },
    i.deadStockItems
      ? {
          key: "idle",
          label: "Idle stock",
          value: String(i.deadStockItems),
          hint: "No movement for 90+ days",
          tone: "amber",
          icon: "⏳",
          module: "stock",
          intent: "aging:90+",
        }
      : null,
  ];
  return cards.filter((c): c is FocusCard => c !== null);
}

/** Share of items in healthy stock, 0-100 (100 when there are no items yet). */
export function healthScore(goodStock: number, totalItems: number): number {
  if (!totalItems) return 100;
  return Math.max(0, Math.min(100, Math.round((goodStock / totalItems) * 100)));
}
