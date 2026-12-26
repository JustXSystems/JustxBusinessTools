"use client";

import "./erp-launchpad.css";
import "./launchpad-settings.css";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { useOptionalSubscriptionContext } from "@/components/subscription/SubscriptionProvider";
import {
  ERP_PRODUCTS,
  orderErpProductsForLaunchpad,
  readErpLaunchpadPrefs,
  settingsTabsForProduct,
  withErpProductDisplayNames,
  writeErpLaunchpadPrefs,
  type ErpLaunchpadPrefs,
  type ErpProductDef,
} from "@/lib/erp-products";
import { isToolEntitled } from "@/lib/dynamic-tools";
import { withBasePath } from "@/lib/base-path";

const TAB_LABELS: Record<string, string> = {
  business: "Business",
  documents: "Documents",
  sales: "Sales & Billing",
  pricing: "Pricing",
  inventory: "Inventory & Purchasing",
  bom: "Bill of Materials",
  enquiries: "Enquiries",
  crm: "Customer Relationship Management",
  operations: "Operations",
  reminders: "Reminders",
  team: "Team",
  permissions: "Permissions",
  catalog: "Catalog",
  map: "Field map",
  navigation: "Layout",
  footer: "Footer",
  data: "Data",
  org: "Organization",
  finance: "Finance",
  hrpolicy: "Human Resources Policy",
  connect: "Connect",
  company: "Company letterhead",
  taxonomy: "Category / For",
  terms: "Terms",
  followups: "Follow-ups",
};

function settingsHref(product: ErpProductDef, tab?: string): string {
  if (product.runtime.kind === "native") {
    if (product.id === "quotationv1") return "/quotation";
    return product.href;
  }
  if (product.runtime.kind === "bos") {
    if (product.id === "erp-hrms") return "/bos?ws=settings&m=hrpolicy";
    return "/bos?ws=settings";
  }
  const t = tab || product.runtime.settingsTabs[0] || "business";
  return `${product.href}?m=settings&intent=${encodeURIComponent(t)}`;
}

/**
 * Unified Launchpad Settings — presentation prefs + per-product operational settings entry points.
 */
export function LaunchpadSettingsPage() {
  const { config } = usePlatformConfig();
  const subscriptionCtx = useOptionalSubscriptionContext();
  const catalog = config?.catalog ?? [];
  const toolNames = config?.toolNames ?? {};
  const configLicensed = useMemo(() => new Set(config?.licensedToolIds ?? []), [config?.licensedToolIds]);
  const [prefs, setPrefs] = useState<ErpLaunchpadPrefs>(() => readErpLaunchpadPrefs());
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const available = useMemo(() => {
    return ERP_PRODUCTS.filter((p) => {
      const licensed =
        configLicensed.has(p.id) ||
        Boolean(subscriptionCtx?.isToolLicensed(p.id)) ||
        Boolean(subscriptionCtx?.subscription && isToolEntitled(p.id, subscriptionCtx.subscription));
      if (!licensed) return false;
      const row = catalog.find((c) => c.id === p.id);
      if (row && row.available === false) return false;
      if (!row && p.optIn && !configLicensed.has(p.id)) return false;
      return true;
    });
  }, [catalog, configLicensed, subscriptionCtx]);

  const products = useMemo(
    () => withErpProductDisplayNames(orderErpProductsForLaunchpad(available, { ...prefs, hiddenIds: [] }), toolNames),
    [available, prefs, toolNames],
  );
  const selected = products.find((p) => p.id === selectedId) ?? products[0] ?? null;

  const persist = useCallback((next: ErpLaunchpadPrefs) => {
    setPrefs(writeErpLaunchpadPrefs(next));
  }, []);

  const toggleHidden = (id: string) => {
    const hidden = prefs.hiddenIds.includes(id)
      ? prefs.hiddenIds.filter((x) => x !== id)
      : [...prefs.hiddenIds, id];
    persist({ ...prefs, hiddenIds: hidden });
  };

  const togglePin = (id: string) => {
    const pinned = prefs.pinnedIds.includes(id)
      ? prefs.pinnedIds.filter((x) => x !== id)
      : [...prefs.pinnedIds, id];
    persist({ ...prefs, pinnedIds: pinned });
  };

  const move = (id: string, dir: -1 | 1) => {
    const ids = products.map((p) => p.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const next = [...ids];
    const tmp = next[i]!;
    next[i] = next[j]!;
    next[j] = tmp;
    persist({ ...prefs, orderIds: next });
  };

  return (
    <div className="lp-settings">
      <header className="lp-settings-hero">
        <div>
          <p className="erp-lp-kicker">ERP Launchpad</p>
          <h1 className="lp-settings-title">Launchpad Settings</h1>
          <p className="lp-settings-sub">
            Configure which products appear on your launchpad, and open each product&apos;s operational settings from
            one place. Every sellable tool owns its configuration here.
          </p>
        </div>
        <Link href="/" className="erp-lp-link">
          ← Back to Launchpad
        </Link>
      </header>

      <div className="lp-settings-layout">
        <aside className="lp-settings-rail" aria-label="Products">
          <h2 className="lp-settings-rail-title">Products</h2>
          {products.length === 0 ? (
            <p className="lp-settings-muted">
              No licensed ERP products yet. Visit <Link href="/subscription">Tool Market</Link>.
            </p>
          ) : (
            <ul className="lp-settings-list">
              {products.map((p) => {
                const active = selected?.id === p.id;
                const hidden = prefs.hiddenIds.includes(p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`lp-settings-item${active ? " is-active" : ""}${hidden ? " is-hidden" : ""}`}
                      onClick={() => setSelectedId(p.id)}
                    >
                      <span className="lp-settings-item-name">{p.name}</span>
                      <span className="lp-settings-item-id">{p.id}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <main className="lp-settings-main">
          {!selected ? (
            <div className="lp-settings-empty">Select a product to configure.</div>
          ) : (
            <>
              <div className="lp-settings-product-head">
                <div>
                  <h2>{selected.name}</h2>
                  <p>{selected.desc}</p>
                </div>
                <a className="erp-lp-link is-primary" href={withBasePath(selected.href)}>
                  Open {selected.name}
                </a>
              </div>

              <section className="lp-settings-card">
                <h3>Launchpad presentation</h3>
                <p className="lp-settings-muted">Pin, hide, or reorder this product on your home launchpad.</p>
                <div className="lp-settings-controls">
                  <button type="button" className="erp-lp-link" onClick={() => togglePin(selected.id)}>
                    {prefs.pinnedIds.includes(selected.id) ? "Unpin" : "Pin to top"}
                  </button>
                  <button type="button" className="erp-lp-link" onClick={() => toggleHidden(selected.id)}>
                    {prefs.hiddenIds.includes(selected.id) ? "Show on launchpad" : "Hide on launchpad"}
                  </button>
                  <button type="button" className="erp-lp-link" onClick={() => move(selected.id, -1)}>
                    Move up
                  </button>
                  <button type="button" className="erp-lp-link" onClick={() => move(selected.id, 1)}>
                    Move down
                  </button>
                </div>
              </section>

              <section className="lp-settings-card">
                <h3>Operational settings</h3>
                <p className="lp-settings-muted">
                  Open the settings owned by this product. Changes save inside the product&apos;s settings store.
                </p>
                <div className="lp-settings-tabs">
                  {settingsTabsForProduct(selected.id).map((tab) => (
                    <a key={tab} className="erp-lp-link" href={withBasePath(settingsHref(selected, tab))}>
                      {TAB_LABELS[tab] ?? tab}
                    </a>
                  ))}
                </div>
              </section>

              <section className="lp-settings-card">
                <h3>Licensing & placement</h3>
                <p className="lp-settings-muted">
                  Admins control Live / Hidden and standalone vs embedded under Admin → Tools → Placement. Buy or renew
                  seats in Tool Market.
                </p>
                <div className="lp-settings-controls">
                  <Link href="/subscription" className="erp-lp-link">
                    Tool Market
                  </Link>
                  <Link href="/admin/tools" className="erp-lp-link">
                    Admin Placement
                  </Link>
                </div>
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
