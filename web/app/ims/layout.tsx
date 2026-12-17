import type { Metadata, Viewport } from "next";
import { getBasePath } from "@/lib/base-path";

const base = getBasePath();
const svgIconPath = `${base}/icons/IMS/justx-invoice-icon.svg`;
const faviconPath = `${base}/icons/IMS/favicon.ico`;
const icon512Path = `${base}/icons/IMS/justx-invoice-icon-512.png`;
const icon1024Path = `${base}/icons/IMS/justx-invoice-icon-1024.png`;
const manifestPath = `${base}/ims/manifest`;

export const metadata: Metadata = {
  title: "Inventory Management System",
  description:
    "Inventory, purchasing, GST sales, receivables and field ops for dealers — connected to your Justxsystems Business Tools.",
  applicationName: "Inventory Management System",
  appleWebApp: {
    capable: true,
    title: "Inventory Management System",
    statusBarStyle: "default",
  },
  openGraph: {
    title: "Inventory Management System",
    description:
      "Inventory, purchasing, GST sales, receivables and field ops for dealers — connected to your Justxsystems Business Tools.",
    siteName: "Inventory Management System",
    images: [{ url: icon1024Path, width: 1024, height: 1024, alt: "Inventory Management System" }],
  },
  icons: {
    icon: [
      { url: svgIconPath, type: "image/svg+xml" },
      { url: faviconPath, sizes: "any" },
      { url: icon512Path, type: "image/png", sizes: "512x512" },
    ],
    shortcut: faviconPath,
    apple: [{ url: icon512Path, sizes: "512x512", type: "image/png" }],
  },
  manifest: manifestPath,
};

export const viewport: Viewport = {
  themeColor: "#0A33FF",
};

export default function ImsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
