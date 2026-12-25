"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BosRoot, CommandPalette, useCommandHotkey, type BosCommand } from "@/components/bos";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePlatformConfig, type PlatformCatalogTool } from "@/components/config/ConfigProvider";
import { buildHostCommands, toolIdFromHref } from "@/lib/host-command-palette";
import { withBasePath } from "@/lib/base-path";
import { openStandaloneAppWindow, resolveToolLaunch, supportsStandaloneApp } from "@/lib/tool-launch";
import {
  readActiveHostColorScheme,
  setHostColorScheme,
  subscribeHostColorScheme,
} from "@/lib/host-color-scheme";

/** Paths that already ship a richer in-app ⌘K palette. */
const OWN_PALETTE_PREFIXES = ["/ims", "/bos", "/admin"] as const;

function hasOwnPalette(pathname: string): boolean {
  return OWN_PALETTE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const OPEN_HOST_COMMAND_PALETTE_EVENT = "jbt:open-command-palette";

/**
 * Soft-BOS ⌘K palette for the host operator shell and standalone tool apps.
 * IMS / BOS / Admin keep their richer in-app palettes; this covers everything else.
 */
export function HostCommandPalette() {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const { user, logout, isAdmin } = useAuth();
  const { config } = usePlatformConfig();
  const [open, setOpen] = useState(false);
  const colorScheme = useSyncExternalStore(
    subscribeHostColorScheme,
    readActiveHostColorScheme,
    () => "light" as const,
  );

  const navigate = useCallback(
    (href: string) => {
      const toolId = toolIdFromHref(href);
      if (toolId && supportsStandaloneApp(toolId)) {
        const catalogRow = config?.catalog?.find((r: PlatformCatalogTool) => r.id === toolId);
        const launch = resolveToolLaunch(toolId, catalogRow, href.startsWith("/tools/") ? href : `/tools/${toolId}`);
        if (launch.mode === "standalone" && launch.openInNewWindow) {
          const absolute = withBasePath(launch.href);
          const opened = openStandaloneAppWindow(launch.href, toolId, absolute);
          if (opened) return;
          router.push(launch.href);
          return;
        }
      }
      router.push(href);
    },
    [config?.catalog, router],
  );

  const commands: BosCommand[] = useMemo(
    () =>
      buildHostCommands({
        user,
        pathname,
        licensedToolIds: config?.licensedToolIds ?? null,
        toolNames: config?.toolNames ?? null,
        catalog: config?.catalog ?? null,
        isAdmin,
        onNavigate: navigate,
        onSignOut: () => void logout(),
        colorScheme,
        onToggleColorScheme: () => setHostColorScheme(colorScheme === "dark" ? "light" : "dark"),
      }),
    [user, pathname, config?.licensedToolIds, config?.toolNames, config?.catalog, isAdmin, navigate, logout, colorScheme],
  );

  useCommandHotkey(() => {
    if (hasOwnPalette(pathname)) return;
    setOpen(true);
  });

  useEffect(() => {
    const onOpen = () => {
      if (hasOwnPalette(pathname)) return;
      setOpen(true);
    };
    window.addEventListener(OPEN_HOST_COMMAND_PALETTE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_HOST_COMMAND_PALETTE_EVENT, onOpen);
  }, [pathname]);

  if (!user || hasOwnPalette(pathname)) return null;

  return (
    <BosRoot canvas={false}>
      <CommandPalette
        open={open}
        onClose={() => setOpen(false)}
        commands={commands}
        placeholder="Type a command, tool, or page…"
      />
    </BosRoot>
  );
}
