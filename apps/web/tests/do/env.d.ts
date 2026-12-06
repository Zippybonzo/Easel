/// <reference types="@cloudflare/vitest-pool-workers" />

declare module "cloudflare:test" {
  interface ProvidedEnv {
    PAGE_DOC: DurableObjectNamespace;
    PRESENCE: DurableObjectNamespace;
    MAIL_STREAM: DurableObjectNamespace;
    CHAT_ROOM: DurableObjectNamespace;
    CHAT_HUB: DurableObjectNamespace;
    DB: D1Database;
    FILES: R2Bucket;
    CACHE: KVNamespace;
    SESSIONS: KVNamespace;
    JOBS: Queue<unknown>;
  }
}
