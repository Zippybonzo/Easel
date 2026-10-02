import { DurableObject } from "cloudflare:workers";
import handler from "../.open-next/worker.js";
import { type EaselEnv, runWithEnv } from "../src/server/cf";
import { runScheduled } from "../src/server/cron";
import { PageDocument as PageDocumentDO } from "../src/server/durable-objects/page-document";
import { RateLimiter as RateLimiterDO } from "../src/server/durable-objects/rate-limiter";
import { WorkspacePresence as WorkspacePresenceDO } from "../src/server/durable-objects/workspace-presence";
import { withRequestStats } from "../src/server/perf-log";
import { consumeBatch } from "../src/server/queue/consumer";
import type { Job } from "../src/server/queue/types";
import { handleWebSocket, isWebSocketRoute } from "../src/server/ws";

function serve(request: Request, env: EaselEnv, ctx: ExecutionContext): Promise<Response> {
  if (isWebSocketRoute(new URL(request.url))) return handleWebSocket(request, env, ctx);
  return handler.fetch(request as never, env as never, ctx) as Promise<Response>;
}

export default {
  async fetch(request: Request, env: EaselEnv, ctx: ExecutionContext): Promise<Response> {
    if (env.EASEL_PERF_LOG === "1")
      return withRequestStats(request, env, ctx, (e, c) => serve(request, e, c));
    return serve(request, env, ctx);
  },

  async queue(batch: MessageBatch<unknown>, env: EaselEnv, ctx: ExecutionContext): Promise<void> {
    await runWithEnv(env, ctx, () => consumeBatch(batch as MessageBatch<Job>));
  },

  async scheduled(event: ScheduledController, env: EaselEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runWithEnv(env, ctx, () => runScheduled(event.cron)));
  },
} satisfies ExportedHandler<EaselEnv>;

export class PageDocument extends PageDocumentDO {}
export class WorkspacePresence extends WorkspacePresenceDO {}
export class RateLimiter extends RateLimiterDO {}

export class DOQueueHandler extends DurableObject<EaselEnv> {
  override async fetch(request: Request): Promise<Response> {
    try {
      const mod = await (Function("p", "return import(p)") as any)(
        "../.open-next/.build/durable-objects/queue.js",
      );
      const Handler = (mod as any).DOQueueHandler;
      if (Handler) {
        const instance = new Handler(this.ctx, this.env);
        Object.setPrototypeOf(this, Handler.prototype);
        return (instance as any).fetch(request);
      }
    } catch {}
    return new Response("DOQueueHandler not initialized - run opennext build", { status: 500 });
  }
}
