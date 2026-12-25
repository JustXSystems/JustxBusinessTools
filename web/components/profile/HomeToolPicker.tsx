"use client";

import { useMemo } from "react";
import Link from "next/link";
import type { PlatformToolDefinition } from "@/components/config/ConfigProvider";
import { useOptionalPlatformConfig } from "@/components/config/ConfigProvider";
import {
  PlaneOwnershipIndicator,
  resolvePlaneOwnership,
} from "@/components/common/PlaneOwnershipIndicator";
import { useOptionalSubscriptionContext } from "@/components/subscription/SubscriptionProvider";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { useIsDetailsView } from "@/components/common/CollectionViewContext";
import { CollectionViewSurface, HOME_DETAILS_COLUMNS, HOME_VIEW_FIELDS } from "@/components/common/CollectionViewSurface";
import type { ToolDefinition } from "@/config/tools.config";
import { isOnPremDeployment } from "@/lib/deployment-mode";
import {
  applyPersonalUsageOverrides,
  catalogAlwaysOnHomeToolIds,
  filterHomeToolsByCatalog,
  filterHomeToolsByLicense,
  filterHomeToolsByPersonalAccount,
  homeToolsByCategory,
  licensedOptInTools,
  mergedHomeTools,
} from "@/lib/dynamic-tools";
import { ToolIconMark } from "@/components/common/ToolIconMark";

type Props = {
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  /** Admin-published tools; omit on public register (builtins only). */
  platformTools?: PlatformToolDefinition[];
  /**
   * When true, only GSTIN-independent (personalUsage) tools are listed —
   * used for individual registration and personal /profile tool selection.
   */
  personalOnly?: boolean;
  /**
   * Limit the list to tools this organization is licensed for. Omit to list every tool
   * (public register, admin editing another profile).
   */
  isLicensed?: (toolId: string) => boolean;
  /** Double-click a tool to open it. Omit to disable. A double-click never changes the selection. */
  onOpenTool?: (tool: ToolDefinition) => void;
};

export function HomeToolPicker({
  selectedIds,
  onChange,
  disabled,
  platformTools = [],
  personalOnly = false,
  isLicensed,
  onOpenTool,
}: Props) {
  const configCtx = useOptionalPlatformConfig();
  const subscriptionCtx = useOptionalSubscriptionContext();
  const skuCatalog = subscriptionCtx?.subscription?.catalog ?? null;
  const onPremHost = isOnPremDeployment();
  const groupTools = configCtx?.config?.toolGrouping?.enabled !== false;
  const personalUsage = configCtx?.config?.toolPersonalUsage ?? {};
  const toolNames = configCtx?.config?.toolNames ?? {};
  const catalog = configCtx?.config?.catalog;
  const { allTools, pinnedIds } = useMemo(() => {
    const merged = applyPersonalUsageOverrides(mergedHomeTools(platformTools, toolNames), personalUsage);
    const byAccount = filterHomeToolsByPersonalAccount(merged, personalOnly, personalUsage);
    if (!isLicensed) return { allTools: byAccount, pinnedIds: new Set<string>() };
    // Placement Hidden is final — licensed tools stay out until Visible on home → Live.
    const licensed = filterHomeToolsByCatalog(filterHomeToolsByLicense(byAccount, isLicensed), catalog);
    const alwaysOn = catalogAlwaysOnHomeToolIds(catalog);
    const catalogById = new Map((catalog ?? []).map((row) => [row.id, row]));
    const optIn = filterHomeToolsByPersonalAccount(
      applyPersonalUsageOverrides(licensedOptInTools(isLicensed, toolNames), personalUsage),
      personalOnly,
      personalUsage,
    ).filter((t) => {
      if (licensed.some((l) => l.id === t.id)) return false;
      // Only Placement Live opt-ins (licence alone is not enough).
      return catalogById.get(t.id)?.available === true;
    });
    return {
      allTools: [...licensed, ...optIn],
      pinnedIds: new Set(optIn.filter((t) => alwaysOn.has(t.id)).map((t) => t.id)),
    };
  }, [platformTools, personalOnly, personalUsage, toolNames, isLicensed, catalog]);
  const groups = useMemo(
    () => homeToolsByCategory(allTools, { group: groupTools }),
    [allTools, groupTools],
  );
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleIds = useMemo(() => new Set(allTools.map((t) => t.id)), [allTools]);
  const selectedVisibleCount = useMemo(
    () => allTools.filter((t) => selected.has(t.id) || pinnedIds.has(t.id)).length,
    [allTools, selected, pinnedIds],
  );

  function toggle(id: string) {
    if (disabled || pinnedIds.has(id)) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  }

  const chips = (tools: typeof allTools) => (
    <CollectionBody
      className="home-tool-picker-grid"
      columns={HOME_DETAILS_COLUMNS}
      items={tools}
      itemKey={(tool) => tool.id}
      sortValue={(tool, key) => (key === "category" ? tool.category : tool.name)}
      renderItem={(tool) => {
        const pinned = pinnedIds.has(tool.id);
        const on = selected.has(tool.id) || pinned;
        const ownership = resolvePlaneOwnership(tool.id, {
          catalog: skuCatalog,
          onPremHost,
          licensedHere: isLicensed ? isLicensed(tool.id) : true,
        });
        return (
          <HomeToolChip
            key={tool.id}
            tool={tool}
            pinned={pinned}
            on={on}
            disabled={disabled}
            ownership={ownership}
            onOpenTool={onOpenTool}
            onToggle={() => toggle(tool.id)}
          />
        );
      }}
    />
  );

  return (
    <CollectionViewSurface screen="profile-home-tools" defaultView="medium" fields={HOME_VIEW_FIELDS}>
    <div className="home-tool-picker">
      <div className="home-tool-picker-toolbar">
        <span className="home-tool-picker-meta">
          {selectedVisibleCount} of {allTools.length} tools selected for home
          {isLicensed ? " · licensed tools only" : ""}
          {personalOnly ? " · personal tools only" : ""}
        </span>
        <button
          type="button"
          className="home-tool-picker-action"
          disabled={disabled}
          onClick={() =>
            onChange(
              isLicensed
                ? [...new Set([...selectedIds, ...allTools.filter((t) => !pinnedIds.has(t.id)).map((t) => t.id)])]
                : allTools.map((t) => t.id),
            )
          }
        >
          Select all
        </button>
        <button
          type="button"
          className="home-tool-picker-action"
          disabled={disabled}
          // Only clears what is listed; selections for tools hidden from this list (e.g. a lapsed licence) are kept.
          onClick={() => onChange(isLicensed ? selectedIds.filter((id) => !visibleIds.has(id)) : [])}
        >
          Clear
        </button>
      </div>
      {allTools.length === 0 ? (
        <p className="section-note">
          No licensed tools yet. Add tools under <Link href="/subscription">Tool Market</Link> — free tools need no
          payment — to choose them for Home.
        </p>
      ) : null}
      {groupTools
        ? groups.map((group) => (
            <div key={group.category} className="home-tool-picker-group">
              <div className="category-head">
                <span className="category-title">{group.category}</span>
                <span className="category-count">{group.tools.length}</span>
              </div>
              {chips(group.tools)}
            </div>
          ))
        : chips(groups.flatMap((g) => g.tools))}
    </div>
    </CollectionViewSurface>
  );
}

function HomeToolChip({
  tool,
  pinned,
  on,
  disabled,
  ownership,
  onOpenTool,
  onToggle,
}: {
  tool: ToolDefinition;
  pinned: boolean;
  on: boolean;
  disabled?: boolean;
  ownership: ReturnType<typeof resolvePlaneOwnership>;
  onOpenTool?: (tool: ToolDefinition) => void;
  onToggle: () => void;
}) {
  const details = useIsDetailsView();
  const chip = (
    <button
      type="button"
      className={`home-tool-chip ${on ? "is-selected" : ""}`}
      disabled={disabled && !onOpenTool}
      aria-disabled={disabled ? true : undefined}
      aria-pressed={on}
      title={
        pinned
          ? "Always on Home while licensed" + (onOpenTool ? " · double-click to open" : "")
          : onOpenTool
            ? "Click to select · double-click to open"
            : undefined
      }
      onClick={onToggle}
      onDoubleClick={onOpenTool ? () => onOpenTool(tool) : undefined}
    >
      <span className="home-tool-chip-icon" aria-hidden>
        <ToolIconMark toolId={tool.id} fallback={tool.icon} size={22} sizeHint="sm" className="home-tool-chip-icon-img" />
      </span>
      <span className="home-tool-chip-name">{tool.name}</span>
      {pinned ? <span className="home-tool-chip-note">Always on Home</span> : null}
      {on ? <span className="home-tool-chip-check">✓</span> : null}
      <span className="home-tool-chip-planes">
        <PlaneOwnershipIndicator ownership={ownership} variant="chips" hideWhenEmpty />
      </span>
    </button>
  );
  if (details) {
    return (
      <tr>
        <td>
          <span className="cv-namecell">
            <ToolIconMark toolId={tool.id} fallback={tool.icon} size={22} sizeHint="sm" />
            <strong>{tool.name}</strong>
          </span>
        </td>
        <td className="cv-cell-muted">{tool.category}</td>
        <td>{on ? "On Home" : "Hidden"}</td>
        <td>
          <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || pinned} onClick={onToggle}>
            {pinned ? "Always on" : on ? "Remove" : "Add"}
          </button>
        </td>
      </tr>
    );
  }
  return chip;
}
