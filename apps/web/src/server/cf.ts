import { AsyncLocalStorage } from "node:async_hooks";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export type EaselEnv = {
  DB: D1Database;
  FILES: R2Bucket;
  SESSIONS: KVNamespace;
  CACHE: KVNamespace;
  JOBS: Queue<any>;
  PAGE_DOC: DurableObjectNamespace;
  PRESENCE: DurableObjectNamespace;
  RATE_LIMIT?: DurableObjectNamespace;
  /** Pushes new mail to open tabs as server-sent events (Mail); absent in some test setups. */
  MAIL_STREAM?: DurableObjectNamespace;
  /** Easel Chat: relays a room's live events to the people in it (docs/chat.md). */
  CHAT_ROOM?: DurableObjectNamespace;
  /** Easel Chat: a workspace's unread stream (hibernatable WebSockets). */
  CHAT_HUB?: DurableObjectNamespace;
  /** Runs agent replies independently of the browser; absent in some test setups. */
  AGENT_RUN?: DurableObjectNamespace;
  ASSETS: Fetcher;
  APP_URL: string;
  WORKSPACE_DISCORD_GUILD_ID?: string;
  PLATFORM_ADMIN_DISCORD_IDS?: string;
  MULTI_TENANCY?: string;
  CF_IMAGES_ENABLED: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  DISCORD_BOT_TOKEN?: string;
  DISCORD_WEBHOOK_URL?: string;
  SESSION_SECRET: string;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET?: string;
  TURNSTILE_SECRET_KEY?: string;
  UNSPLASH_ACCESS_KEY?: string;
  E2E_TEST_MODE?: string;
  /** Account for per-base D1 databases; falls back to R2_ACCOUNT_ID. */
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** API token with D1 Edit; without it bases use shared storage in DB. */
  CLOUDFLARE_D1_API_TOKEN?: string;
  /** OpenRouter key every AI call is made with. Without it there is no AI anywhere. */
  OPENROUTER_API_KEY?: string;
  /** Override for tests and local mocks (scripts/mock-openrouter.ts). */
  OPENROUTER_BASE_URL?: string;
  /** GIF search in Easel Chat (src/server/chat/gifs.ts). GIPHY wins when both are set. */
  GIPHY_API_KEY?: string;
  TENOR_API_KEY?: string;
  /** Web Push (src/server/push): the VAPID key pair as a private JWK. Without it, no push. */
  VAPID_PRIVATE_KEY?: string;
  /** Google OAuth client for connecting Gmail inboxes (Mail). Without it only worker addresses work. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Gmail push: the Pub/Sub topic Gmail publishes to (projects/…/topics/…). Without it, polling. */
  GOOGLE_PUBSUB_TOPIC?: string;
  /** Shared secret in the push subscription's endpoint URL (`?token=`). */
  GOOGLE_PUBSUB_TOKEN?: string;
  /** If set, the push request's Google-signed OIDC token must carry this audience too. */
  GOOGLE_PUBSUB_AUDIENCE?: string;
  /** Microsoft Entra app for connecting Outlook / Microsoft 365 mailboxes. */
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
  /** Domains the Worker receives mail for and members can claim addresses on ("zippee.me"). */
  MAIL_DOMAINS?: string;
  /** Cloudflare Email Service binding (`send_email`): sends from worker addresses. */
  EMAIL?: {
    send(message: {
      from: string | { email: string; name: string };
      to?: string | string[] | { email: string; name: string }[];
      cc?: string[];
      bcc?: string[];
      subject: string;
      html?: string;
      text?: string;
      replyTo?: string;
      headers?: Record<string, string>;
      attachments?: {
        content: string | ArrayBuffer | ArrayBufferView;
        filename: string;
        type: string;
        disposition: "attachment" | "inline";
        contentId?: string;
      }[];
    }): Promise<{ messageId: string }>;
  };
  /**
   * Where Easel Desktop's download page and update feed send people when this server has no
   * desktop release of its own in R2 (src/server/desktop). Easel's release server by default;
   * "off" for none.
   */
  DESKTOP_RELEASE_SERVER?: string;
  /** "1" logs per-request D1/KV/DO counts; see src/server/perf-log.ts. */
  EASEL_PERF_LOG?: string;
};

type Scope = { env: EaselEnv; ctx: ExecutionContext | null };

const scope = new AsyncLocalStorage<Scope>();

const detachedCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

export function runWithEnv<T>(e: EaselEnv, executionCtx: ExecutionContext | null, fn: () => T): T {
  return scope.run({ env: e, ctx: executionCtx }, fn);
}

let override: EaselEnv | null = null;
export const setEnvOverride = (e: EaselEnv | null) => {
  override = e;
};

export function env(): EaselEnv {
  const scoped = scope.getStore();
  if (scoped) return scoped.env;
  if (override) return override;
  return getCloudflareContext().env as unknown as EaselEnv;
}

export function ctx(): ExecutionContext {
  const scoped = scope.getStore();
  if (scoped) return scoped.ctx ?? detachedCtx;
  if (override) return detachedCtx;
  return getCloudflareContext().ctx as ExecutionContext;
}

export function waitUntil(p: Promise<unknown>): void {
  try {
    ctx().waitUntil(p);
  } catch {
    void p;
  }
}
