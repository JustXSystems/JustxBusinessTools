"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useActiveColorMode } from "@/components/common/ToolIconMark";
import { themeCssVars } from "@/lib/public-home/style";
import type { PublicHomeConfig, PublicHomeSection, PublicHomeTheme } from "@/lib/public-home/types";
import {
  PhCtaSection,
  PhFeaturesSection,
  PhFooterSection,
  PhHeaderSection,
  PhHeroSection,
  PhMarqueeSection,
  PhPillarsSection,
  PhStatsSection,
  PhToolsShowcaseSection,
} from "./sections";

/** Soft BOS is the sole shipping skin — public home follows the active Light/Dark scheme. */
const BOS_PUBLIC_HOME_LIGHT: PublicHomeTheme = {
  colorScheme: "light",
  bg0: "#F5F6F8",
  bg1: "#FAFBFC",
  accent: "#5B8DEF",
  accentStrong: "#4271D6",
  textHi: "#1B1F27",
  textMid: "#667085",
  fontSans: "var(--font-plex-sans), 'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif",
  fontDisplay: "var(--font-plex-sans), 'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif",
  radius: "16px",
};

const BOS_PUBLIC_HOME_DARK: PublicHomeTheme = {
  colorScheme: "dark",
  bg0: "#1C1C1E",
  bg1: "#262628",
  accent: "#6E9BFF",
  accentStrong: "#618DED",
  textHi: "#F2F2F7",
  textMid: "#98989D",
  fontSans: "var(--font-plex-sans), 'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif",
  fontDisplay: "var(--font-plex-sans), 'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif",
  radius: "16px",
};

function SectionView({ section }: { section: PublicHomeSection }) {
  if (!section.enabled) return null;
  switch (section.type) {
    case "header":
      return <PhHeaderSection section={section} />;
    case "hero":
      return <PhHeroSection section={section} />;
    case "stats":
      return <PhStatsSection section={section} />;
    case "pillars":
      return <PhPillarsSection section={section} />;
    case "marquee":
      return <PhMarqueeSection section={section} />;
    case "toolsShowcase":
      return <PhToolsShowcaseSection section={section} />;
    case "features":
      return <PhFeaturesSection section={section} />;
    case "cta":
      return <PhCtaSection section={section} />;
    case "footer":
      return <PhFooterSection section={section} />;
    default:
      return null;
  }
}

export function PublicHomePage() {
  const router = useRouter();
  const colorMode = useActiveColorMode();
  const homeTheme = colorMode === "dark" ? BOS_PUBLIC_HOME_DARK : BOS_PUBLIC_HOME_LIGHT;
  const [config, setConfig] = useState<PublicHomeConfig | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = await api<{ publicHome: PublicHomeConfig }>("/config/public-home");
        if (!alive) return;
        // Disabled, missing, or partial payload → same guest UX as before (login).
        if (!data.publicHome?.enabled) {
          router.replace("/login");
          return;
        }
        setConfig(data.publicHome);
        if (data.publicHome.seo?.title) {
          document.title = data.publicHome.seo.title;
        }
        const desc = data.publicHome.seo?.description;
        if (desc) {
          let meta = document.querySelector('meta[name="description"]');
          if (!meta) {
            meta = document.createElement("meta");
            meta.setAttribute("name", "description");
            document.head.appendChild(meta);
          }
          meta.setAttribute("content", desc);
        }
      } catch {
        // Rolling deploy / API blip must not strand guests — fall back to login.
        if (alive) router.replace("/login");
      }
    })();
    return () => {
      alive = false;
    };
  }, [router]);

  if (!config) {
    return (
      <div
        className="ph-root"
        data-scheme={colorMode}
        style={{
          ...themeCssVars(homeTheme),
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          color: "var(--ph-muted, var(--bos-text-muted, #667085))",
        }}
        aria-busy="true"
      >
        Loading…
      </div>
    );
  }

  return (
    <div className="ph-root" style={themeCssVars(homeTheme)} data-scheme={colorMode}>
      {config.sections.map((section) => (
        <SectionView key={section.id} section={section} />
      ))}
    </div>
  );
}
