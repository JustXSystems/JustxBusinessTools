"use client";

import { useMemo, useState, useCallback } from "react";
import Link from "next/link";
import { fetchProfile, greeting } from "@/lib/api";
import { SubscriptionStatusStrip } from "@/components/home/SubscriptionStatusStrip";
import { HomeHeroUserCard } from "@/components/home/HomeHeroUserCard";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { CollectionViewSurface, HOME_DETAILS_COLUMNS, HOME_VIEW_FIELDS } from "@/components/common/CollectionViewSurface";
import { ToolCard } from "@/components/home/ToolCard";
import { ErpLaunchpad } from "@/components/erp/ErpLaunchpad";
import { isErpLaunchpadToolId } from "@/lib/erp-deployment";
import { useDebounce } from "@/hooks/useDebounce";
import { useHomeHeroCard, usePlatformConfig } from "@/components/config/ConfigProvider";
import { useSubscriptionContext } from "@/components/subscription/SubscriptionProvider";
import { hasVisibleHeroCard } from "@/lib/home-hero-card";
import {
  mergedHomeTools,
  homeToolsByCategory,
  filterHomeToolsBySelection,
  filterHomeToolsByCatalog,
  filterHomeToolsByLicense,
  filterHomeToolsByPersonalAccount,
  applyPersonalUsageOverrides,
  catalogEnabledOptInTools,
  uniqueToolsById,
} from "@/lib/dynamic-tools";
import type { ToolDefinition } from "@/config/tools.config";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useAuth } from "@/components/auth/AuthProvider";
import { isPersonalAccount } from "@/lib/personal-account";
import { useToolEntitlement } from "@/hooks/useToolEntitlement";

function filterMergedTools(query: string, tools: ToolDefinition[]): ToolDefinition[] {
  const q = query.trim().toLowerCase();
  if (!q) return tools;
  return tools.filter(
    (t) =>
      t.name.toLowerCase().includes(q) ||
      t.desc.toLowerCase().includes(q) ||
      t.category.toLowerCase().includes(q),
  );
}

export function HomeDashboard() {
  const { user, isAdmin } = useAuth();
  const { config } = usePlatformConfig();
  const homeHeroCard = useHomeHeroCard();
  const { subscription, isToolLicensed } = useSubscriptionContext();
  const isEntitled = useToolEntitlement();
  const platformTools = config?.tools ?? [];
  const catalog = config?.catalog ?? [];
  const personalUsage = config?.toolPersonalUsage ?? {};
  const toolNames = config?.toolNames ?? {};
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 200);
  const [businessName, setBusinessName] = useState("");
  const [profileGstin, setProfileGstin] = useState<string | null>(null);
  const [homeToolIds, setHomeToolIds] = useState<string[] | null>(null);
  const [apiError, setApiError] = useState("");
  const personal = isPersonalAccount(user, profileGstin);

  const loadProfile = useCallback(async () => {
    if (!config) return;
    try {
      const p = await fetchProfile();
      setBusinessName(p.businessName || "");
      setProfileGstin(p.gstin ?? null);
      setHomeToolIds(p.homeToolIds ?? null);
      setApiError("");
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Failed to load profile");
    }
  }, [config]);

  useLiveRefresh(loadProfile, { intervalMs: 90_000, enabled: Boolean(config), deps: [Boolean(config)] });

  const allTools = useMemo(() => {
    const merged = applyPersonalUsageOverrides(mergedHomeTools(platformTools, toolNames), personalUsage);
    const byCatalog = filterHomeToolsByCatalog(merged, catalog);
    const selected = uniqueToolsById([
      ...filterHomeToolsBySelection(byCatalog, homeToolIds),
      // Only Placement Live opt-ins (Hidden is final — licence does not bypass).
      ...applyPersonalUsageOverrides(catalogEnabledOptInTools(catalog, toolNames), personalUsage),
    ]);
    // Home utilities grid — ERP launchpad products render in ErpLaunchpad, not duplicated here.
    return filterHomeToolsByLicense(
      filterHomeToolsByPersonalAccount(selected, personal, personalUsage),
      isEntitled,
    ).filter((t) => !isErpLaunchpadToolId(t.id));
  }, [platformTools, catalog, homeToolIds, personal, personalUsage, toolNames, isEntitled]);
  const groupTools = config?.toolGrouping?.enabled !== false;
  const filtered = useMemo(() => filterMergedTools(debouncedSearch, allTools), [debouncedSearch, allTools]);
  const categorized = useMemo(
    () => homeToolsByCategory(allTools, { group: groupTools }),
    [allTools, groupTools],
  );
  const isSearching = debouncedSearch.trim().length > 0;

  const toolCount = allTools.length;
  const categoryCount = categorized.length;

  const licensedCount = (subscription?.catalog ?? []).filter(
    (s) => !s.includedFree && (s.licensed || isToolLicensed(s.toolId)),
  ).length;
  const planLabel =
    licensedCount > 0
      ? `${licensedCount} licensed tool${licensedCount === 1 ? "" : "s"}`
      : subscription?.planName || "Freemium";
  const showUserCard = Boolean(user) && hasVisibleHeroCard(homeHeroCard);

  return (
    <div className="home-dashboard">
      {apiError ? (
        <div className="error-banner">
          API unavailable ({apiError}). Start MySQL with <code>npm run db:up</code> and run{" "}
          <code>npm run db:setup</code>, then <code>npm run dev</code>.
        </div>
      ) : null}

      <div className="home-hero home-hero-corp">
        <div className="home-hero-mesh" aria-hidden />
        <div className={`home-hero-inner${showUserCard ? " has-user-card" : ""}`}>
          <div className="home-hero-main">
            <div className="home-hero-greeting">
              {greeting()}
              {businessName ? ` · ${businessName}` : ""}
            </div>
            <div className="home-hero-title">Your ERP Launchpad</div>
            <div className="home-hero-sub">
              Open IMS, BOS, CRM, BOM, Quotation, Inventory, HRMS and more — each product is licensed
              and configured separately, with utilities below.
            </div>
            <div className="search-box">
              <span aria-hidden>🔍</span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tools — quotation, survey, GST…"
                aria-label="Search tools"
              />
            </div>
            {toolCount > 0 ? (
              <div className="home-hero-stats">
                <div className="home-stat">
                  <span className="home-stat-value">{toolCount}</span>
                  <span>{toolCount === 1 ? "Tool on home" : "Tools on home"}</span>
                </div>
                {groupTools && categoryCount > 0 ? (
                  <div className="home-stat">
                    <span className="home-stat-value">{categoryCount}</span>
                    <span>{categoryCount === 1 ? "Category" : "Categories"}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
            {!businessName ? (
              <div className="quick-row">
                <Link href="/profile" className="quick-chip">
                  ✨ Set up your business profile first →
                </Link>
              </div>
            ) : (
              <div className="quick-row">
                <Link href="/sync" className="quick-chip">
                  Sync pending files to Download Folder →
                </Link>
              </div>
            )}
            {homeToolIds && homeToolIds.length === 0 ? (
              <div className="quick-row">
                <Link href="/profile" className="quick-chip">
                  Choose tools to show on home →
                </Link>
              </div>
            ) : null}
          </div>

          {showUserCard ? (
            <HomeHeroUserCard
              settings={homeHeroCard}
              user={user}
              businessName={businessName}
              gstin={profileGstin}
              planLabel={planLabel}
              isAdmin={isAdmin}
            />
          ) : null}
        </div>
      </div>

      <SubscriptionStatusStrip />

      {!isSearching ? <ErpLaunchpad homeToolIds={homeToolIds} /> : null}

      <CollectionViewSurface screen="home-tools" defaultView="medium" fields={HOME_VIEW_FIELDS}>
      {isSearching ? (
        <>
          <div className="category-head">
            <span className="category-title">Search results</span>
            <span className="category-count">{filtered.length} tools</span>
          </div>
          {filtered.length ? (
            <CollectionBody
              className="tool-grid"
              columns={HOME_DETAILS_COLUMNS}
              items={filtered}
              itemKey={(tool) => tool.id}
              sortValue={(tool, key) => (key === "category" ? tool.category : tool.name)}
              renderItem={(tool) => <ToolCard key={tool.id} tool={tool} />}
              caption="Search results"
            />
          ) : (
            <div className="empty-state">
              <div className="es-icon">🔍</div>
              <div className="es-title">No tools match &quot;{debouncedSearch}&quot;</div>
              <div className="es-sub">Try a different search term.</div>
            </div>
          )}
        </>
      ) : categorized.length === 0 ? (
        <div className="empty-state">
          <div className="es-icon">🧰</div>
          <div className="es-title">No tools in My Tools yet</div>
          <div className="es-sub">
            Add tools under <Link href="/subscription">Tool Market</Link> (free tools need no payment), then
            pick them in <Link href="/profile">Business Profile</Link>.
          </div>
        </div>
      ) : groupTools ? (
        categorized.map((group) => (
          <section key={group.category} className="category-block">
            <div className="category-head">
              <span className="category-title">{group.category}</span>
              <span className="category-count">{group.tools.length}</span>
            </div>
            <CollectionBody
              className="tool-grid"
              columns={HOME_DETAILS_COLUMNS}
              items={group.tools}
              itemKey={(tool) => tool.id}
              sortValue={(tool, key) => (key === "category" ? tool.category : tool.name)}
              renderItem={(tool) => <ToolCard key={tool.id} tool={tool} />}
              caption={group.category}
            />
          </section>
        ))
      ) : (
        <CollectionBody
          className="tool-grid"
          columns={HOME_DETAILS_COLUMNS}
          items={categorized.flatMap((g) => g.tools)}
          itemKey={(tool) => tool.id}
          sortValue={(tool, key) => (key === "category" ? tool.category : tool.name)}
          renderItem={(tool) => <ToolCard key={tool.id} tool={tool} />}
          caption="Home tools"
        />
      )}
      </CollectionViewSurface>
    </div>
  );
}
