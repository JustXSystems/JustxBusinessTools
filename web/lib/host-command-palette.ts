/** Host ⌘K command catalog — pages, tools, and in-tool tabs. */

import type { BosCommand } from "@/components/bos";
import { operatorNavForUser } from "@/config/navigation.config";
import { getToolDefinition, uniqueTools, type ToolDefinition } from "@/config/tools.config";
import { resolveToolLaunch, STANDALONE_APP_BY_TOOL } from "@/lib/tool-launch";
import type { SessionUser } from "@/lib/types/auth";

export type HostToolTab = {
  id: string;
  label: string;
  keywords?: string;
};

/** In-tool segmented tabs addressable via `?tab=`. */
export const HOST_TOOL_TABS: Readonly<Record<string, ReadonlyArray<HostToolTab>>> = {
  quotationv1: [
    { id: "new", label: "Compose", keywords: "draft write quote" },
    { id: "list", label: "Saved", keywords: "open manage quotations" },
    { id: "notifications", label: "Alerts", keywords: "alerts notifications reminders" },
    { id: "history", label: "Activity", keywords: "activity audit timeline" },
    { id: "company", label: "Letterhead", keywords: "company profile letterhead" },
  ],
  sitesurveyv1: [
    { id: "new", label: "Compose", keywords: "wizard survey new" },
    { id: "list", label: "Saved", keywords: "open manage surveys" },
    { id: "history", label: "Activity", keywords: "history timeline" },
  ],
};

/** Friendly aliases → canonical tab ids. */
const TOOL_TAB_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  quotationv1: { alerts: "notifications", activity: "history", letterhead: "company" },
};

export function toolHref(
  toolId: string,
  tab?: string,
  catalog?: { id?: string; openStandalone?: boolean | null } | null,
): string {
  const launch = resolveToolLaunch(toolId, catalog);
  const base = launch.href;
  if (!tab) return base;
  const join = base.includes("?") ? "&" : "?";
  return `${base}${join}tab=${encodeURIComponent(tab)}`;
}

export function parseToolTab(toolId: string, raw: string | null | undefined): string | null {
  const tabs = HOST_TOOL_TABS[toolId];
  if (!tabs || !raw) return null;
  const id = String(raw).trim().toLowerCase();
  const canonical = TOOL_TAB_ALIASES[toolId]?.[id] ?? id;
  return tabs.some((t) => t.id === canonical) ? canonical : null;
}

/** Map a navigation href back to a catalog tool id (embedded or standalone). */
export function toolIdFromHref(href: string): string | null {
  const pathOnly = (href.split("?")[0] || href).replace(/\/+$/, "") || "/";
  const toolsMatch = pathOnly.match(/\/tools\/([^/]+)/);
  if (toolsMatch?.[1]) return toolsMatch[1];
  for (const [id, appPath] of Object.entries(STANDALONE_APP_BY_TOOL)) {
    if (pathOnly === appPath || pathOnly.endsWith(appPath)) return id;
  }
  return null;
}

type BuildOpts = {
  user: SessionUser | null | undefined;
  pathname: string;
  /** Licensed / entitled tool ids; when empty, fall back to catalog home tools. */
  licensedToolIds?: ReadonlyArray<string> | null;
  toolNames?: Record<string, string> | null;
  /** Org Placement rows; Hidden (`available === false`) excludes tools even when licensed. */
  catalog?: ReadonlyArray<{ id?: string; available?: boolean; openStandalone?: boolean | null }> | null;
  isAdmin?: boolean;
  onNavigate: (href: string) => void;
  onSignOut?: () => void;
  colorScheme?: "light" | "dark";
  onToggleColorScheme?: () => void;
};

function isPlacementHidden(
  toolId: string,
  catalog: BuildOpts["catalog"],
): boolean {
  if (!catalog?.length) return false;
  const row = catalog.find((c) => c.id === toolId);
  return row != null && row.available === false;
}

function entitledTools(opts: BuildOpts): ToolDefinition[] {
  const licensed = new Set((opts.licensedToolIds ?? []).map(String));
  const names = opts.toolNames ?? {};
  const all = uniqueTools()
    .map((e) => getToolDefinition(e.id))
    .filter((t): t is ToolDefinition => t != null && t.id !== "notifications");

  const filtered = licensed.size
    ? all.filter((t) => licensed.has(t.id) || t.subscriptionExempt)
    : all.filter((t) => t.showOnHome !== false);

  return filtered
    .filter((t) => !isPlacementHidden(t.id, opts.catalog))
    .map((t) => ({
      ...t,
      name: names[t.id]?.trim() || t.name,
    }));
}

/**
 * Build soft-BOS command palette entries for the host operator shell
 * (and standalone tool apps that share the same catalog).
 */
export function buildHostCommands(opts: BuildOpts): BosCommand[] {
  const { user, pathname, onNavigate, onSignOut } = opts;
  const nav = operatorNavForUser(user);
  const commands: BosCommand[] = [];

  for (const item of [...nav.workspace, ...nav.account]) {
    commands.push({
      id: `nav-${item.href}`,
      section: "Navigate",
      label: item.label,
      icon: "⧉",
      keywords: item.href.replace(/\//g, " "),
      onSelect: () => onNavigate(item.href),
    });
  }

  if (opts.isAdmin) {
    commands.push({
      id: "nav-admin",
      section: "Navigate",
      label: "Admin Console",
      icon: "⚙",
      keywords: "platform settings org",
      onSelect: () => onNavigate("/admin"),
    });
  }

  const tools = entitledTools(opts);
  for (const tool of tools) {
    const catalogRow = opts.catalog?.find((r) => r.id === tool.id);
    const href = toolHref(tool.id, undefined, catalogRow);
    commands.push({
      id: `tool-${tool.id}`,
      section: tool.category || "Tools",
      label: tool.name,
      icon: typeof tool.icon === "string" && tool.icon.length <= 3 ? tool.icon : "◇",
      keywords: `${tool.desc} ${tool.id}`,
      onSelect: () => onNavigate(href),
    });
  }

  // Contextual in-tool tabs when already on a tool that exposes them.
  const toolMatch = pathname.match(/\/tools\/([^/?#]+)/);
  const toolId = toolMatch?.[1] ?? null;
  const tabs = toolId ? HOST_TOOL_TABS[toolId] : null;
  if (toolId && tabs) {
    const catalogRow = opts.catalog?.find((r) => r.id === toolId);
    for (const tab of tabs) {
      commands.push({
        id: `tab-${toolId}-${tab.id}`,
        section: "This tool",
        label: `${opts.toolNames?.[toolId]?.trim() || getToolDefinition(toolId)?.name || toolId} · ${tab.label}`,
        icon: "›",
        keywords: tab.keywords,
        onSelect: () => onNavigate(toolHref(toolId, tab.id, catalogRow)),
      });
    }
  }

  commands.push({
    id: "home",
    section: "Quick actions",
    label: "Go to Home",
    icon: "⌂",
    keywords: "dashboard start",
    onSelect: () => onNavigate("/"),
  });

  if (opts.onToggleColorScheme) {
    const next = opts.colorScheme === "dark" ? "light" : "dark";
    commands.push({
      id: "theme",
      section: "Preferences",
      label: `Switch to ${next} mode`,
      icon: "◐",
      keywords: "theme appearance light dark color scheme",
      onSelect: opts.onToggleColorScheme,
    });
  }

  if (onSignOut) {
    commands.push({
      id: "signout",
      section: "Preferences",
      label: "Sign out",
      icon: "⎋",
      onSelect: onSignOut,
    });
  }

  const seen = new Set<string>();
  return commands.filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });
}
