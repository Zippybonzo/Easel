import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// Every package is a devDependency and gets bundled, so the packaged app ships no node_modules.
// Preloads run sandboxed, which needs each one standalone (no shared chunks, nothing required).
export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      rolldownOptions: { input: { index: resolve(__dirname, "src/main/index.ts") } },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      isolatedEntries: true,
      rolldownOptions: {
        input: {
          chrome: resolve(__dirname, "src/preload/chrome.ts"),
          web: resolve(__dirname, "src/preload/web.ts"),
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, "src/renderer"),
    plugins: [react()],
    build: {
      minify: true,
      rolldownOptions: { input: { index: resolve(__dirname, "src/renderer/index.html") } },
    },
  },
});
