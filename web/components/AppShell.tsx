import type { ReactNode } from "react";
import { Header, BottomNavigation } from "@/components/layout/Header";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { ApiHealthBanner } from "@/components/layout/ApiHealthBanner";
import { ImpersonationBanner } from "@/components/layout/ImpersonationBanner";
import { OfflineSyncBanner } from "@/components/layout/OfflineSyncBanner";
import { PoweredByFooter } from "@/components/layout/PoweredByFooter";
import { AnalyticsTracker } from "@/components/analytics/AnalyticsTracker";
import { ConfigProvider } from "@/components/config/ConfigProvider";
import { ToastProvider } from "@/components/common/ToastProvider";
import { LocaleProvider } from "@/components/i18n/LocaleProvider";
import { SubscriptionProvider } from "@/components/subscription/SubscriptionProvider";
import { SidebarLayoutProvider } from "@/components/layout/SidebarLayoutProvider";
import { PageWidthApplier } from "@/components/layout/PageWidthApplier";
import { OperatorLayoutChrome } from "@/components/layout/OperatorLayoutChrome";
import { HostCommandPalette } from "@/components/command-palette/HostCommandPalette";
import { OPERATOR_SIDEBAR_KEY } from "@/lib/sidebar-layout";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <ConfigProvider>
        <LocaleProvider>
          <SubscriptionProvider>
            <SidebarLayoutProvider storageKey={OPERATOR_SIDEBAR_KEY} collapseToOrb>
              <AnalyticsTracker />
              <PageWidthApplier />
              <ApiHealthBanner />
              <OfflineSyncBanner />
              <ImpersonationBanner />
              <OperatorLayoutChrome>
                <DesktopSidebar />
                <div className="operator-main min-h-full">
                  <Header />
                  <main className="page-shell">{children}</main>
                  <PoweredByFooter variant="bar" />
                  <BottomNavigation />
                </div>
              </OperatorLayoutChrome>
              <HostCommandPalette />
            </SidebarLayoutProvider>
          </SubscriptionProvider>
        </LocaleProvider>
      </ConfigProvider>
    </ToastProvider>
  );
}
