import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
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
};

initOpenNextCloudflareForDev(
  process.env.WRANGLER_CONFIG ? { configPath: process.env.WRANGLER_CONFIG } : undefined,
);

export default nextConfig;
