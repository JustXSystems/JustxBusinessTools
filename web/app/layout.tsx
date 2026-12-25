import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { IBM_Plex_Sans, IBM_Plex_Mono, Inter, Outfit, Space_Grotesk } from "next/font/google";
import { buildForcePhoneInlineScript } from "@jbt/shared";
import "./globals.css";
import { ClientInit } from "@/components/ClientInit";
import { HostColorSchemeProvider } from "@/components/theme/HostColorSchemeProvider";
import { buildHostColorSchemeInlineScript, HOST_COLOR_SCHEME_COOKIE } from "@/lib/host-color-scheme";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { BrandingProvider } from "@/components/branding/BrandingProvider";
import { DocumentIconSync } from "@/components/branding/DocumentIconSync";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { ShellRouter } from "@/components/ShellRouter";

// Soft BOS is the sole platform theme — IBM Plex is always the UI typeface.
const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
  variable: "--font-plex-sans",
  display: "swap",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
});
// Kept for legacy IMS skin CSS variable references (skin is retired; pack is always bos).
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-inter",
  display: "swap",
});
// Public marketing home — corporate futuristic display + body.
const phSans = Outfit({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ph-sans",
  display: "swap",
});
const phDisplay = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-ph-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Justxsystems",
  description: "Quotations, invoices, stock, projects, and calculators for Indian businesses.",
  appleWebApp: {
    capable: true,
    title: "Justxsystems",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [{ url: "/icons/justx-logo.png", type: "image/png", sizes: "512x512" }],
    apple: "/icons/justx-logo.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#5B8DEF",
  width: "device-width",
  initialScale: 1,
  minimumScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

/** Before paint: lock phone layout to real CSS width (fixes Android ~980px shrink). */
const FORCE_PHONE_SCRIPT = buildForcePhoneInlineScript();
/** Before paint: restore a public Light/Dark choice so every screen starts on the right scheme. */
const HOST_SCHEME_SCRIPT = buildHostColorSchemeInlineScript();

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const storedScheme = (await cookies()).get(HOST_COLOR_SCHEME_COOKIE)?.value;
  const scheme = storedScheme === "dark" ? "dark" : "light";
  return (
    <html
      lang="en"
      data-pack="bos"
      data-scheme={scheme}
      data-theme={scheme}
      suppressHydrationWarning
      style={{ colorScheme: scheme }}
      className={`h-full ${plexSans.variable} ${plexMono.variable} ${inter.variable} ${phSans.variable} ${phDisplay.variable}`}
    >
      <body className="min-h-full">
        <script dangerouslySetInnerHTML={{ __html: FORCE_PHONE_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: HOST_SCHEME_SCRIPT }} />
        <ClientInit />
        <HostColorSchemeProvider>
          <BrandingProvider>
            <DocumentIconSync />
            <InstallPrompt />
            <Suspense fallback={null}>
              <AuthProvider>
                <ShellRouter>{children}</ShellRouter>
              </AuthProvider>
            </Suspense>
          </BrandingProvider>
        </HostColorSchemeProvider>
      </body>
    </html>
  );
}
