"use client";

import "./erp-launchpad.css";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { useOptionalSubscriptionContext } from "@/components/subscription/SubscriptionProvider";
import { getToolDefinition, OPT_IN_TOOL_IDS, type ToolDefinition } from "@/config/tools.config";
import {
  ERP_PRODUCTS,
  isErpProductId,
  orderErpProductsForLaunchpad,
  readErpLaunchpadPrefs,
  withErpProductDisplayNames,
  writeErpLaunchpadPrefs,
  type ErpLaunchpadPrefs,
  type ErpProductDef,
} from "@/lib/erp-products";
import {
  applyToolNameOverrides,
  catalogAlwaysOnHomeToolIds,
  isHomeToolAllowed,
  isToolEntitled,
} from "@/lib/dynamic-tools";
import {
  PlaneOwnershipIndicator,
  resolvePlaneOwnership,
} from "@/components/common/PlaneOwnershipIndicator";
import { isOnPremDeployment } from "@/lib/deployment-mode";
import { openStandaloneAppWindow, resolveToolLaunch } from "@/lib/tool-launch";
import { withBasePath } from "@/lib/base-path";
import { isImageIcon } from "@/lib/tool-icons";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { CollectionViewSurface, HOME_VIEW_FIELDS, LAUNCHPAD_DETAILS_COLUMNS } from "@/components/common/CollectionViewSurface";

const FAMILY_LABEL: Record<ErpProductDef["family"], string> = {
  suite: "Suite",
  crm: "Customer Relationship",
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

function LaunchpadProductTile({
  product,
  pinned,
  ownership,
  onOpen,
  onTogglePin,
}: {
  product: ErpProductDef;
  pinned: boolean;
  ownership: ReturnType<typeof resolvePlaneOwnership>;
  onOpen: () => void;
  onTogglePin: () => void;
}) {
  const details = useIsDetailsView();
  const pin = (
    <button
      type="button"
      className="erp-lp-pin"
      aria-pressed={pinned}
      aria-label={pinned ? `Unpin ${product.name}` : `Pin ${product.name}`}
      title={pinned ? "Unpin" : "Pin to top"}
      onClick={onTogglePin}
    >
      {pinned ? "★" : "☆"}
    </button>
  );
  if (details) {
    return (
      <tr>
        <td>
          <button type="button" className="cv-namecell" onClick={onOpen} title={product.desc}>
            <span className="erp-lp-ic">
              <ProductIcon product={product} />
            </span>
            <strong>{product.name}</strong>
          </button>
        </td>
        <td className="cv-cell-muted">{FAMILY_LABEL[product.family]}</td>
        <td className="cv-cell-muted">{product.desc}</td>
        <td>{pin}</td>
      </tr>
    );
  }
  return (
    <article className="erp-lp-tile" data-tone={product.tone}>
      <button type="button" className="erp-lp-open" onClick={onOpen} title={product.desc}>
        <span className="erp-lp-ic">
          <ProductIcon product={product} />
        </span>
        <h3 className="erp-lp-name">{product.name}</h3>
        <p className="erp-lp-desc">{product.desc}</p>
      </button>
      <div className="erp-lp-meta">
        <span className="erp-lp-family">{FAMILY_LABEL[product.family]}</span>
        {pin}
        <div className="erp-lp-planes">
          <PlaneOwnershipIndicator ownership={ownership} variant="chips" hideWhenEmpty />
        </div>
      </div>
    </article>
  );
}

function LaunchpadJbtTile({
  tool,
  ownership,
  onOpen,
}: {
  tool: { id: string; name: string; desc: string; icon: string; category: string; route: string };
  ownership: ReturnType<typeof resolvePlaneOwnership>;
  onOpen: () => void;
}) {
  const details = useIsDetailsView();
  const icon = tool.icon.startsWith("/") ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={withBasePath(tool.icon)} alt="" />
  ) : (
    <span aria-hidden>{tool.icon}</span>
  );
  if (details) {
    return (
      <tr>
        <td>
          <button type="button" className="cv-namecell" onClick={onOpen} title={tool.desc}>
            <span className="erp-lp-ic">{icon}</span>
            <strong>{tool.name}</strong>
          </button>
        </td>
        <td className="cv-cell-muted">{tool.category}</td>
        <td className="cv-cell-muted">{tool.desc}</td>
        <td />
      </tr>
    );
  }
  return (
    <article className="erp-lp-tile" data-tone="slate">
      <button type="button" className="erp-lp-open" onClick={onOpen} title={tool.desc}>
        <span className="erp-lp-ic">{icon}</span>
        <h3 className="erp-lp-name">{tool.name}</h3>
        <p className="erp-lp-desc">{tool.desc}</p>
      </button>
      <div className="erp-lp-meta">
        <span className="erp-lp-family">{tool.category}</span>
        <div className="erp-lp-planes">
          <PlaneOwnershipIndicator ownership={ownership} variant="chips" hideWhenEmpty />
        </div>
      </div>
    </article>
  );
}

/**
 * ERP product launchpad — primary home surface for sellable suites, modular ERP tools,
 * and any other licensed JBT tools (SaaS catalog or On-Prem lease / feature flags).
 * Visibility follows Business Profile → My Tools on Home (`homeToolIds`).
 */
export function ErpLaunchpad({
  compact = false,
  homeToolIds = null,
}: {
  compact?: boolean;
  /** Profile allowlist; null = legacy show-all. Always-on opt-in (Live Placement) still appear. */
  homeToolIds?: string[] | null;
}) {
  const { user } = useAuth();
  const { config } = usePlatformConfig();
  const subscriptionCtx = useOptionalSubscriptionContext();
  const skuCatalog = subscriptionCtx?.subscription?.catalog ?? null;
  const catalog = config?.catalog ?? [];
  const toolNames = config?.toolNames ?? {};
  const configLicensed = useMemo(() => new Set(config?.licensedToolIds ?? []), [config?.licensedToolIds]);
  const onPrem = isOnPremDeployment() || user?.deploymentMode === "onprem";
  const [prefs, setPrefs] = useState<ErpLaunchpadPrefs>(() => readErpLaunchpadPrefs());
  const alwaysOnHome = useMemo(() => catalogAlwaysOnHomeToolIds(catalog), [catalog]);

  const isLicensed = useCallback(
    (toolId: string) => {
      if (configLicensed.has(toolId)) return true;
      if (user?.isPlatformAdmin) return true;
      if (subscriptionCtx?.isToolLicensed(toolId)) return true;
      if (subscriptionCtx?.subscription && isToolEntitled(toolId, subscriptionCtx.subscription)) return true;
      return false;
    },
    [configLicensed, subscriptionCtx, user?.isPlatformAdmin],
  );

  const ownershipFor = useCallback(
    (toolId: string) =>
      resolvePlaneOwnership(toolId, {
        catalog: skuCatalog,
        onPremHost: onPrem,
        licensedHere: isLicensed(toolId),
      }),
    [skuCatalog, onPrem, isLicensed],
  );

  const available = useMemo(() => {
    return ERP_PRODUCTS.filter((p) => {
      if (!isLicensed(p.id)) return false;
      if (!isHomeToolAllowed(p.id, homeToolIds, alwaysOnHome)) return false;
      // On-Prem: lease/catalog from appliance is enough (no SaaS Placement gate).
      if (onPrem) return true;
      const row = catalog.find((c) => c.id === p.id);
      // Explicit Placement hide still wins; missing row is OK when licensed + selected for Home.
      if (row && row.available === false) return false;
      return true;
    });
  }, [alwaysOnHome, catalog, homeToolIds, isLicensed, onPrem]);

  const products = useMemo(
    () => withErpProductDisplayNames(orderErpProductsForLaunchpad(available, prefs), toolNames),
    [available, prefs, toolNames],
  );

  /** Non-ERP JBT tools that appear on the same launchpad when licensed and selected for Home. */
  const jbtTools = useMemo(() => {
    const ids = new Set<string>([...configLicensed]);
    for (const row of catalog) {
      if (row.available !== false) ids.add(row.id);
    }
    if (homeToolIds) {
      for (const id of homeToolIds) ids.add(id);
    }
    for (const id of alwaysOnHome) ids.add(id);
    for (const id of OPT_IN_TOOL_IDS) {
      if (isLicensed(id)) ids.add(id);
    }
    const out: ToolDefinition[] = [];
    for (const id of ids) {
      if (isErpProductId(id)) continue;
      if (!isHomeToolAllowed(id, homeToolIds, alwaysOnHome)) continue;
      if (!isLicensed(id) && !onPrem) continue;
      if (onPrem && !configLicensed.has(id) && !isLicensed(id)) continue;
      const def = getToolDefinition(id);
      if (!def || def.id === "notifications") continue;
      // SaaS: respect catalog availability for non-ERP tools
      if (!onPrem) {
        const row = catalog.find((c) => c.id === id);
        if (row && row.available === false) continue;
      }
      out.push(def);
    }
    return applyToolNameOverrides(out, toolNames).sort((a, b) => a.name.localeCompare(b.name));
  }, [alwaysOnHome, catalog, configLicensed, homeToolIds, isLicensed, onPrem, toolNames]);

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

  const openById = useCallback(
    (toolId: string, fallbackHref: string) => {
      const row = catalog.find((c) => c.id === toolId);
      const launch = resolveToolLaunch(toolId, row, fallbackHref);
      if (launch.openInNewWindow) {
        const absolute = `${window.location.origin}${withBasePath(launch.href)}`;
        if (!openStandaloneAppWindow(launch.href, toolId, absolute)) {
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
          <p className="erp-lp-kicker">{onPrem ? "On-Premise ERP" : "Justxsystems ERP"}</p>
          <h2 id="erp-lp-title" className="erp-lp-title">
            Launchpad
          </h2>
          {!compact ? (
            <p className="erp-lp-sub">
              Tools you chose under Business Profile → My Tools on Home. Pin and reorder in Launchpad Settings.
            </p>
          ) : null}
        </div>
        <div className="erp-lp-actions">
          <Link href="/profile?tab=tools" className="erp-lp-link is-primary">
            My Tools on Home
          </Link>
          <Link href="/launchpad/settings" className="erp-lp-link">
            Launchpad Settings
          </Link>
          {!onPrem ? (
            <Link href="/subscription" className="erp-lp-link">
              Tool Market
            </Link>
          ) : null}
        </div>
      </div>

      {products.length === 0 && jbtTools.length === 0 ? (
        <div className="erp-lp-empty">
          {homeToolIds != null && homeToolIds.length === 0 && alwaysOnHome.size === 0 ? (
            <>
              No tools selected for Home yet. Choose them in{" "}
              <Link href="/profile?tab=tools">Business Profile → My Tools on Home</Link>.
            </>
          ) : homeToolIds != null && alwaysOnHome.size === 0 ? (
            <>
              None of your My Tools selections are available on Launchpad yet. Update{" "}
              <Link href="/profile?tab=tools">My Tools on Home</Link>, or license tools in{" "}
              <Link href="/subscription">Tool Market</Link>.
            </>
          ) : onPrem ? (
            <>No licensed tools on this appliance yet. Activate an IMS, BOS, or Suite lease, or ask IT Admin to enable tools.</>
          ) : (
            <>
              No ERP products on your launchpad yet. License tools in <Link href="/subscription">Tool Market</Link>, then
              ask an admin to mark them Live in Placement.
            </>
          )}
        </div>
      ) : (
        <CollectionViewSurface screen="home-launchpad" defaultView="medium" fields={HOME_VIEW_FIELDS}>
          {products.length > 0 ? (
            <CollectionBody
              className="erp-lp-grid"
              columns={LAUNCHPAD_DETAILS_COLUMNS}
              items={products}
              itemKey={(product) => product.id}
              sortValue={(product, key) =>
                key === "family" ? FAMILY_LABEL[product.family] : key === "blurb" ? product.desc : product.name
              }
              caption="Launchpad products"
              renderItem={(product) => (
                <LaunchpadProductTile
                  key={product.id}
                  product={product}
                  pinned={prefs.pinnedIds.includes(product.id)}
                  ownership={ownershipFor(product.id)}
                  onOpen={() => openById(product.id, product.href)}
                  onTogglePin={() => togglePin(product.id)}
                />
              )}
            />
          ) : null}

          {jbtTools.length > 0 ? (
            <div style={{ marginTop: products.length ? 22 : 0 }}>
              <h3 className="erp-lp-kicker" style={{ marginBottom: 10 }}>
                Licensed JBT tools
              </h3>
              <CollectionBody
                className="erp-lp-grid"
                columns={LAUNCHPAD_DETAILS_COLUMNS}
                items={jbtTools}
                itemKey={(tool) => tool.id}
                sortValue={(tool, key) => (key === "family" ? tool.category : key === "blurb" ? tool.desc : tool.name)}
                caption="Licensed JBT tools"
                renderItem={(tool) => (
                  <LaunchpadJbtTile
                    key={tool.id}
                    tool={tool}
                    ownership={ownershipFor(tool.id)}
                    onOpen={() => openById(tool.id, tool.route)}
                  />
                )}
              />
            </div>
          ) : null}
        </CollectionViewSurface>
      )}
    </section>
  );
}
