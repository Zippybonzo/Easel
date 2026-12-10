import handler from "../.open-next/worker.js";
import { type EaselEnv, runWithEnv } from "../src/server/cf";
import { handleCollab, isCollabRoute } from "../src/server/collab/http-sync";
import { runScheduled } from "../src/server/cron";
import { handleDesktop, isDesktopRoute } from "../src/server/desktop/http";
import { AgentRun as AgentRunDO } from "../src/server/durable-objects/agent-run";
import { ChatHub as ChatHubDO } from "../src/server/durable-objects/chat-hub";
import { ChatRoom as ChatRoomDO } from "../src/server/durable-objects/chat-room";
import { MailStream as MailStreamDO } from "../src/server/durable-objects/mail-stream";
import { PageDocument as PageDocumentDO } from "../src/server/durable-objects/page-document";
import { RateLimiter as RateLimiterDO } from "../src/server/durable-objects/rate-limiter";
import { WorkspacePresence as WorkspacePresenceDO } from "../src/server/durable-objects/workspace-presence";
import { traceDurableObject, withRequestStats } from "../src/server/perf-log";
import { consumeBatch } from "../src/server/queue/consumer";
import type { Job } from "../src/server/queue/types";
import { handleWebSocket, isWebSocketRoute } from "../src/server/ws";

function serve(request: Request, env: EaselEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (isWebSocketRoute(url)) return handleWebSocket(request, env, ctx);
  // The HTTP fallback for collaboration (and its socket probe), kept out of Next.js.
  if (isCollabRoute(url)) return handleCollab(request, env, ctx);
  // Easel Desktop's installers and update feed, streamed from R2 without Next.js.
  if (isDesktopRoute(url)) return handleDesktop(request, env);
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

  // Mail routed to this Worker by Cloudflare Email Routing (see docs/mail.md).
  async email(
    message: ForwardableEmailMessage,
    env: EaselEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    await runWithEnv(env, ctx, async () => {
      const { receiveEmail } = await import("../src/server/mail/inbound");
      await receiveEmail(message);
    });
  },

  async scheduled(event: ScheduledController, env: EaselEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runWithEnv(env, ctx, () => runScheduled(event.cron)));
  },
} satisfies ExportedHandler<EaselEnv>;

// With EASEL_PERF_LOG=1 each object logs what its handlers cost (see `traceDurableObject`);
// otherwise the constructors pass `ctx` and `env` through untouched.
export class PageDocument extends PageDocumentDO {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    const trace = traceDurableObject("page", ctx, env);
    super(ctx, trace.env);
    trace.attach(this);
  }
}
export class WorkspacePresence extends WorkspacePresenceDO {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    const trace = traceDurableObject("presence", ctx, env);
    super(ctx, trace.env);
    trace.attach(this);
  }
}
export class RateLimiter extends RateLimiterDO {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    const trace = traceDurableObject("limiter", ctx, env);
    super(ctx, trace.env);
    trace.attach(this);
  }
}
export class AgentRun extends AgentRunDO {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    const trace = traceDurableObject("agent", ctx, env);
    super(ctx, trace.env);
    trace.attach(this);
  }
}

export class MailStream extends MailStreamDO {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    const trace = traceDurableObject("mail", ctx, env);
    super(ctx, trace.env);
    trace.attach(this);
  }
}

export class ChatRoom extends ChatRoomDO {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    const trace = traceDurableObject("chat-room", ctx, env);
    super(ctx, trace.env);
    trace.attach(this);
  }
}

export class ChatHub extends ChatHubDO {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    const trace = traceDurableObject("chat-hub", ctx, env);
    super(ctx, trace.env);
    trace.attach(this);
  }
}

// OpenNext's ISR revalidation queue. The previous wrapper loaded it with
// Function("return import(p)"), which workerd refuses (no code generation from strings),
// so every revalidation request failed with a 500.
export { DOQueueHandler } from "../.open-next/worker.js";
