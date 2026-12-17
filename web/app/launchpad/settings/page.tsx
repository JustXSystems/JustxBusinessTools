"use client";

import { LaunchpadSettingsPage } from "@/components/erp/LaunchpadSettingsPage";
import { useAuth } from "@/components/auth/AuthProvider";
import { SplashMark, EmptySplash } from "@/components/auth/SplashScreen";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { withBasePath } from "@/lib/base-path";

export default function LaunchpadSettingsRoute() {
  const { user, loading } = useAuth();
  const { branding, loading: brandingLoading } = usePlatformBranding();

  if (loading) {
    return brandingLoading ? <EmptySplash /> : <SplashMark branding={branding} />;
  }

  if (!user) {
    if (typeof window !== "undefined") {
      window.location.assign(withBasePath("/login?next=/launchpad/settings"));
    }
    return brandingLoading ? <EmptySplash /> : <SplashMark branding={branding} />;
  }

  return <LaunchpadSettingsPage />;
}
