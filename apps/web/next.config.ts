import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/** Index files of src/ that contain nothing but re-exports. */
const REEXPORT_ONLY =
  /[\\/]src[\\/](ui[\\/]ai|database|database[\\/]ui|database[\\/]ui[\\/]automations|editor[\\/]blocks)[\\/]index\.ts$/;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets `next dev` and a preview build run side by side without sharing a build directory.
  distDir: process.env.EASEL_DIST_DIR ?? ".next",
  poweredByHeader: false,
  // Shared with Easel Desktop as TypeScript source (packages/desktop-bridge).
  transpilePackages: ["@easel/desktop-bridge"],
  experimental: {
    serverActions: { bodySizeLimit: "8mb" },
    // A link reached by the pointer is prefetched in full (see useIntentPrefetch) and kept for
    // the minimum Next allows, so a click on it is served from the client's cache.
    staleTimes: { dynamic: 0, static: 30 },
    optimizePackageImports: ["lucide-react", "date-fns", "recharts"],
  },
  typescript: { ignoreBuildErrors: process.env.EASEL_SKIP_BUILD_TYPECHECK === "1" },
  serverExternalPackages: ["@cf-wasm/photon", "pdfjs-dist"],
  // Next 16 builds with Turbopack by default; Easel stays on webpack (`--webpack` in the dev and
  // build scripts) because this config loads @cf-wasm/photon's WebAssembly for image variants.
  webpack: (config, ctx) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true, layers: true };
    // These index files only re-export. Marked free of side effects, an import through one pulls
    // in just the modules it names: `import { AiMark } from "@/ui/ai"` no longer brings the
    // markdown renderer, model picker and agent avatars along.
    config.module.rules.push({ test: REEXPORT_ONLY, sideEffects: false });
    const split = config.optimization?.splitChunks;
    if (!ctx.isServer && !ctx.dev && split) {
      // Next caps a client entry at 25 initial chunks and leaves shared code under 20 kB inside
      // each entry. A route loads its layouts and page as separate entries, and the workspace
      // layout sits at that cap, so every workspace page shipped a few hundred kB (unminified) of
      // modules the layout had already sent. A higher cap and a smaller minimum let webpack
      // share those modules instead: about 45-55 kB less gzipped JS on a page's first load.
      split.maxInitialRequests = 100;
      split.minSize = 10_000;
    }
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

// Wires `next dev` to local bindings. Only for the dev server: under Next 16 the build process
// also looks like dev to OpenNext, and wrangler.jsonc's remote bindings would then need a
// Cloudflare API token just to compile.
export default function config(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER)
    void initOpenNextCloudflareForDev({
      ...(process.env.WRANGLER_CONFIG ? { configPath: process.env.WRANGLER_CONFIG } : {}),
      // A second dev server (another port, another EASEL_DIST_DIR) can keep its own local D1,
      // R2 and KV state instead of fighting the first one over the same SQLite files.
      ...(process.env.EASEL_PERSIST_DIR
        ? { persist: { path: process.env.EASEL_PERSIST_DIR } }
        : {}),
    });
  return nextConfig;
}
