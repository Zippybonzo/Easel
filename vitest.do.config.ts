import { resolve } from "node:path";
import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  test: {
    name: "do",
    include: ["tests/do/**/*.test.ts"],
    poolOptions: {
      workers: {
        singleWorker: true,
        isolatedStorage: false,
        main: "./tests/do/worker.ts",
        miniflare: {
          compatibilityDate: "2025-09-06",
          compatibilityFlags: ["nodejs_compat"],
          durableObjects: {
            PAGE_DOC: { className: "PageDocument", useSQLite: true },
            PRESENCE: { className: "WorkspacePresence", useSQLite: true },
            MAIL_STREAM: { className: "MailStream", useSQLite: true },
            CHAT_ROOM: { className: "ChatRoom", useSQLite: true },
            CHAT_HUB: { className: "ChatHub", useSQLite: true },
          },
          d1Databases: ["DB"],
          queueProducers: { JOBS: "easel-jobs" },
          r2Buckets: ["FILES"],
          kvNamespaces: ["SESSIONS", "CACHE"],
          bindings: {
            APP_URL: "http://localhost",
            WORKSPACE_DISCORD_GUILD_ID: "0",
            CF_IMAGES_ENABLED: "false",
            SESSION_SECRET: "test-secret",
          },
        },
      },
    },
  },
});
