"use client";

import Link from "next/link";
import { BosIcon } from "@/components/bos/icons";
import { usePlatformConfig } from "@/components/config/ConfigProvider";
import { getToolDefinition } from "@/config/tools.config";
import { withBasePath } from "@/lib/base-path";
import { openStandaloneAppWindow, resolveToolLaunch } from "@/lib/tool-launch";

/** Opens a tool the same way Home does: standalone apps in their own window, the rest inside the shell. */
export function OpenToolButton({
  toolId,
  className = "btn btn-secondary btn-sm",
  children = "Open",
}: {
  toolId: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const { config } = usePlatformConfig();
  const catalogRow = config?.catalog?.find((c) => c.id === toolId);
  const launch = resolveToolLaunch(toolId, catalogRow, getToolDefinition(toolId)?.route ?? `/tools/${toolId}`);
  const label = typeof children === "string" ? children : "Open";
  const mark = (
    <>
      <BosIcon name="login" className="fit-ico" width={16} height={16} />
      <span className="fit-txt">{children}</span>
    </>
  );
  const fitClass = `${className} fit-btn`;

  if (launch.openInNewWindow) {
    const href = withBasePath(launch.href);
    return (
      <a
        href={href}
        className={fitClass}
        aria-label={label}
        title="Opens as an independent app window"
        onClick={(e) => {
          e.preventDefault();
          if (!openStandaloneAppWindow(launch.href, toolId, href)) window.location.assign(href);
        }}
      >
        {mark}
      </a>
    );
  }
  return (
    <Link href={launch.href} className={fitClass} aria-label={label} title={label}>
      {mark}
    </Link>
  );
}
