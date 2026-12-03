import { describe, expect, it } from "vitest";
import type { ImsPermission } from "@/lib/ims/api";
import type { ImsModuleDef } from "../modules";
import {
  DEFAULT_QUICK_COUNT,
  availableQuickActions,
  buildFocusCards,
  filterModules,
  healthScore,
  isSectionVisible,
  selectQuickActions,
} from "./home-layout";

const mod = (key: string, label: string, section: ImsModuleDef["section"], keywords = ""): ImsModuleDef =>
  ({ key, label, section, desc: `${label} desc`, keywords, icon: "•", component: () => null }) as unknown as ImsModuleDef;

const MODS = [
  mod("items", "Items", "Inventory", "product sku barcode"),
  mod("purchase", "Purchase Orders", "Purchasing", "po buy"),
  mod("receivables", "Accounts Receivable", "Sales & Finance", "collection dues"),
];

describe("IMS home layout", () => {
  it("hides only the sections the user turned off", () => {
    expect(isSectionVisible([], "kpis")).toBe(true);
    expect(isSectionVisible(["kpis"], "kpis")).toBe(false);
    expect(isSectionVisible(["kpis"], "focus")).toBe(true);
  });

  it("searches label, keywords and section; every term must match", () => {
    expect(filterModules(MODS, "sku").map((m) => m.key)).toEqual(["items"]);
    expect(filterModules(MODS, "purchase po").map((m) => m.key)).toEqual(["purchase"]);
    expect(filterModules(MODS, "finance").map((m) => m.key)).toEqual(["receivables"]);
    expect(filterModules(MODS, "items po")).toEqual([]);
    expect(filterModules(MODS, "", "Purchasing").map((m) => m.key)).toEqual(["purchase"]);
  });

  it("offers quick actions only for permitted, visible modules and respects the user's choice", () => {
    const perms = new Set<ImsPermission>(["sales", "items", "stockIn"]);
    const can = (p: ImsPermission) => perms.has(p);
    const visible = new Set(["sales", "items", "stockin", "lowstock"]);
    const available = availableQuickActions(can, visible);
    expect(available.map((q) => q.id)).toEqual(["invoice", "item", "stockin", "restock"]);
    expect(selectQuickActions(available, []).length).toBeLessThanOrEqual(DEFAULT_QUICK_COUNT);
    expect(selectQuickActions(available, ["restock", "invoice", "po"]).map((q) => q.id)).toEqual(["restock", "invoice"]);
  });

  it("builds focus cards with tones and role-gated entries", () => {
    const base = {
      lowStock: 3,
      outOfStock: 1,
      pendingApprovals: 0,
      overdue: 0,
      overdueCount: 0,
      overdueLabel: "₹0",
      alerts: 2,
      deadStockItems: 0,
    };
    const limited = buildFocusCards({ ...base, can: () => false });
    expect(limited.map((c) => c.key)).toEqual(["restock", "alerts"]);
    expect(limited[0]).toMatchObject({ value: "4", tone: "coral", module: "lowstock" });

    const full = buildFocusCards({ ...base, can: () => true, overdue: 12000, overdueCount: 2, overdueLabel: "₹12K", deadStockItems: 5 });
    expect(full.map((c) => c.key)).toEqual(["restock", "approvals", "overdue", "alerts", "idle"]);
    expect(full.find((c) => c.key === "approvals")?.tone).toBe("emerald");
    expect(full.find((c) => c.key === "overdue")).toMatchObject({ value: "₹12K", tone: "coral" });
  });

  it("scores stock health", () => {
    expect(healthScore(0, 0)).toBe(100);
    expect(healthScore(45, 60)).toBe(75);
    expect(healthScore(80, 60)).toBe(100);
  });
});
