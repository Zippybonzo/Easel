import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets `next dev` and a preview build run side by side without sharing a build directory.
  distDir: process.env.EASEL_DIST_DIR ?? ".next",
  poweredByHeader: false,
  experimental: {
    serverActions: { bodySizeLimit: "8mb" },
    optimizePackageImports: ["lucide-react", "date-fns", "recharts"],
  },
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: process.env.EASEL_SKIP_BUILD_TYPECHECK === "1" },
  serverExternalPackages: ["@cf-wasm/photon", "pdfjs-dist"],
  webpack: (config) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true, layers: true };
    return config;
  },
  images: { unoptimized: true },
  // Applied by the router without running middleware. Only headers no API route sets
  // differently: routing headers win over a handler's own, and /api/files must keep its
  // sandbox CSP and stay frameable for PDF and media embeds.
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "x-content-type-options", value: "nosniff" },
          { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

initOpenNextCloudflareForDev(
  process.env.WRANGLER_CONFIG ? { configPath: process.env.WRANGLER_CONFIG } : undefined,
);

export default nextConfig;
