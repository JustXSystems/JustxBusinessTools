"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { EmailOutboxDot } from "@/components/layout/EmailOutboxDot";
import { NotificationDot } from "@/components/layout/NotificationDot";
import { useSubscriptionContext } from "@/components/subscription/SubscriptionProvider";
import { operatorNavForUser, type NavIconId } from "@/config/navigation.config";

export type OperatorNavItem = {
  href: string;
  label: string;
  icon: NavIconId;
  active: boolean;
  badge?: ReactNode;
};

export type OperatorNavSection = {
  id: "workspace" | "account" | "admin";
  label: string;
  items: OperatorNavItem[];
};

export function isNavActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

function navBadgeFor(href: string): ReactNode {
  if (href === "/notifications") {
    return (
      <span className="ds-nav-badge-slot">
        <NotificationDot />
      </span>
    );
  }
  if (href === "/email-outbox") {
    return (
      <span className="ds-nav-badge-slot">
        <EmailOutboxDot />
      </span>
    );
  }
  return undefined;
}

/** Everything the sidebar and the floating launcher show: grouped pages, plan label, who is signed in. */
export function useOperatorNav() {
  const pathname = usePathname() ?? "/";
  const { user, isAdmin, logout } = useAuth();
  const { subscription, isToolLicensed } = useSubscriptionContext();
  const { workspace, account } = operatorNavForUser(user);

  const toItem = (item: { href: string; label: string; icon: NavIconId }): OperatorNavItem => ({
    ...item,
    active: isNavActive(pathname, item.href),
    badge: navBadgeFor(item.href),
  });

  const all: OperatorNavSection[] = [
    { id: "workspace", label: "Workspace", items: workspace.map(toItem) },
    { id: "account", label: "Account", items: account.map(toItem) },
  ];
  if (isAdmin) {
    all.push({
      id: "admin",
      label: "Administration",
      items: [{ href: "/admin", label: "Admin Console", icon: "admin", active: pathname.startsWith("/admin") }],
    });
  }
  const sections = all.filter((s) => s.items.length > 0);

  const licensedCount = (subscription?.catalog ?? []).filter(
    (s) => !s.includedFree && (s.licensed || isToolLicensed(s.toolId)),
  ).length;
  const planLabel =
    licensedCount > 0
      ? `${licensedCount} tool${licensedCount === 1 ? "" : "s"}`
      : subscription?.planName || "Freemium";

  const role = user?.isPlatformAdmin
    ? user.actAsRole
      ? `Acting as ${user.actAsRole}`
      : "Platform admin"
    : user?.role;

  return {
    sections,
    planLabel,
    user,
    role,
    organizationName: user?.organizationName || "Your business workspace",
    logout: () => void logout(),
  };
}
