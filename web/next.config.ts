import type { NextConfig } from "next";
import path from "path";

const apiPort = process.env.API_PROXY_PORT || "4000";
const apiProxyOrigin = (process.env.API_PROXY_ORIGIN || `http://localhost:${apiPort}`).replace(/\/+$/, "");

/** e.g. "/jbt" for https://www.justxsystems.com/jbt — leave empty for root hosting */
function normalizeBasePath(raw: string | undefined): string | undefined {
  const v = (raw ?? "").trim();
  if (!v || v === "/") return undefined;
  const withSlash = v.startsWith("/") ? v : `/${v}`;
  return withSlash.replace(/\/$/, "");
}

const basePath = normalizeBasePath(process.env.NEXT_PUBLIC_BASE_PATH);

const nextConfig: NextConfig = {
  ...(basePath ? { basePath } : {}),
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  // Sourcemaps bloat web/.next by ~100MB+. Opt in only when debugging prod stacks:
  //   NEXT_PROD_SOURCEMAPS=1 npm run build -w web
  productionBrowserSourceMaps: process.env.NEXT_PROD_SOURCEMAPS === "1",
  transpilePackages: ["@jbt/shared"],
  turbopack: {
    root: path.join(__dirname, ".."),
  },
  async redirects() {
    return [
      {
        source: "/pinway",
        destination: "/googlemaps2mappls",
        permanent: true,
      },
      {
        source: "/pinway/:path*",
        destination: "/googlemaps2mappls/:path*",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiProxyOrigin}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
