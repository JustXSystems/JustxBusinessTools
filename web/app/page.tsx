"use client";

import { useSearchParams } from "next/navigation";
import { HomeDashboard } from "@/components/home/HomeDashboard";
import { PublicHomePage } from "@/components/public-home/PublicHomePage";
import { OnPremSuiteHome } from "@/components/onprem/OnPremSuiteHome";
import { useAuth } from "@/components/auth/AuthProvider";
import { SplashMark, EmptySplash } from "@/components/auth/SplashScreen";
import { usePlatformBranding } from "@/components/branding/BrandingProvider";
import { isPublicHomePreview } from "@/lib/auth-access";
import { isOnPremDeployment } from "@/lib/deployment-mode";

export default function HomePage() {
  const { user, loading } = useAuth();
  const searchParams = useSearchParams();
  const { branding, loading: brandingLoading } = usePlatformBranding();

  if (isOnPremDeployment() || user?.deploymentMode === "onprem") {
    return <OnPremSuiteHome />;
  }

  const previewPublic = isPublicHomePreview("/", searchParams);

  if (loading) {
    return brandingLoading ? <EmptySplash /> : <SplashMark branding={branding} />;
  }

  if (user && !previewPublic) {
    return <HomeDashboard />;
  }

  return <PublicHomePage />;
}
