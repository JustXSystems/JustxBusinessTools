"use client";

import "./erp-launchpad.css";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { useSubscriptionContext } from "@/components/subscription/SubscriptionProvider";
import { useToolEntitlement } from "@/hooks/useToolEntitlement";
import {
  ERP_PRODUCTS,
  orderErpProductsForLaunchpad,
  readErpLaunchpadPrefs,
  writeErpLaunchpadPrefs,
  type ErpLaunchpadPrefs,
  type ErpProductDef,
} from "@/lib/erp-products";
import { openStandaloneAppWindow, resolveToolLaunch } from "@/lib/tool-launch";
import { withBasePath } from "@/lib/base-path";
import { isImageIcon } from "@/lib/tool-icons";

const FAMILY_LABEL: Record<ErpProductDef["family"], string> = {
  suite: "Suite",
  crm: "Customer",
  commerce: "Commerce",
  operations: "Operations",
  people: "People",
  finance: "Finance",
};

function ProductIcon({ product }: { product: ErpProductDef }) {
  if (isImageIcon(product.icon) || product.icon.startsWith("/")) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={withBasePath(product.icon)} alt="" />
    );
  }
  return <span aria-hidden>{product.icon}</span>;
}

/**
 * ERP product launchpad — primary home surface for sellable suites and modular tools.
 */
export function ErpLaunchpad() {
  const { config } = usePlatformConfig();
  const { isToolLicensed } = useSubscriptionContext();
  const isEntitled = useToolEntitlement();
  const catalog = config?.catalog ?? [];
  const [prefs, setPrefs] = useState<ErpLaunchpadPrefs>(() => readErpLaunchpadPrefs());

  const available = useMemo(() => {
    return ERP_PRODUCTS.filter((p) => {
      const row = catalog.find((c) => c.id === p.id);
      // Opt-in: require catalog available (or platform admin path via entitlement).
      if (row && row.available === false) return false;
      if (!row && p.optIn) return false;
      return isEntitled(p.id) || isToolLicensed(p.id);
    });
  }, [catalog, isEntitled, isToolLicensed]);

  const products = useMemo(() => orderErpProductsForLaunchpad(available, prefs), [available, prefs]);

  const persist = useCallback((next: ErpLaunchpadPrefs) => {
    setPrefs(writeErpLaunchpadPrefs(next));
  }, []);

  const togglePin = useCallback(
    (id: string) => {
      const pinned = prefs.pinnedIds.includes(id)
        ? prefs.pinnedIds.filter((x) => x !== id)
        : [...prefs.pinnedIds, id];
      persist({ ...prefs, pinnedIds: pinned });
    },
    [prefs, persist],
  );

  const openProduct = useCallback(
    (product: ErpProductDef) => {
      const row = catalog.find((c) => c.id === product.id);
      const launch = resolveToolLaunch(product.id, row, product.href);
      if (launch.openInNewWindow) {
        const absolute = `${window.location.origin}${withBasePath(launch.href)}`;
        if (!openStandaloneAppWindow(launch.href, product.id, absolute)) {
          window.location.assign(withBasePath(launch.href));
        }
        return;
      }
      window.location.assign(withBasePath(launch.href));
    },
    [catalog],
  );

  return (
    <section className="erp-lp" aria-labelledby="erp-lp-title">
      <div className="erp-lp-head">
        <div>
          <p className="erp-lp-kicker">Justxsystems ERP</p>
          <h2 id="erp-lp-title" className="erp-lp-title">
            Launchpad
          </h2>
          <p className="erp-lp-sub">
            Open any licensed product — suites or modular tools. Each product keeps its own settings in Launchpad
            Settings.
          </p>
        </div>
        <div className="erp-lp-actions">
          <Link href="/launchpad/settings" className="erp-lp-link is-primary">
            Launchpad Settings
          </Link>
          <Link href="/subscription" className="erp-lp-link">
            Tool Market
          </Link>
        </div>
      </div>

      {products.length === 0 ? (
        <div className="erp-lp-empty">
          No ERP products on your launchpad yet. License IMS, BOS, CRM, BOM, Quotation, Inventory, HRMS and more in{" "}
          <Link href="/subscription">Tool Market</Link>, then ask an admin to mark them Live in Placement.
        </div>
      ) : (
        <div className="erp-lp-grid">
          {products.map((product) => {
            const pinned = prefs.pinnedIds.includes(product.id);
            return (
              <article key={product.id} className="erp-lp-tile" data-tone={product.tone}>
                <button type="button" className="erp-lp-open" onClick={() => openProduct(product)} title={product.desc}>
                  <span className="erp-lp-ic">
                    <ProductIcon product={product} />
                  </span>
                  <h3 className="erp-lp-name">{product.shortName}</h3>
                  <p className="erp-lp-desc">{product.desc}</p>
                </button>
                <div className="erp-lp-meta">
                  <span className="erp-lp-family">{FAMILY_LABEL[product.family]}</span>
                  <button
                    type="button"
                    className="erp-lp-pin"
                    aria-pressed={pinned}
                    aria-label={pinned ? `Unpin ${product.shortName}` : `Pin ${product.shortName}`}
                    title={pinned ? "Unpin" : "Pin to top"}
                    onClick={() => togglePin(product.id)}
                  >
                    {pinned ? "★" : "☆"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
