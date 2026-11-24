import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Local stress tests: real migrations and query code on node:sqlite (the engine D1 runs on).
// `pnpm vitest run --config vitest.stress.config.ts tests/stress/<file>`
export default defineConfig({
  resolve: { alias: { "@": resolve(__dirname, "./src"), "@app": resolve(__dirname, "./app") } },
  test: {
    include: ["tests/stress/**/*.test.ts"],
    environment: "node",
    testTimeout: 3_600_000,
    hookTimeout: 3_600_000,
    fileParallelism: false,
  },
});
