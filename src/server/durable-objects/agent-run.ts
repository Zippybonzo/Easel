import { DurableObject } from "cloudflare:workers";
import type { AiStreamEvent } from "@/ai/types";
import type { ChatTurnInput } from "../ai/agent/chat";
import { appendEvent } from "../ai/run-log";
import { sseFrame } from "../ai/sse";
import { type EaselEnv, runWithEnv } from "../cf";

type StartBody = {
  turn: ChatTurnInput;
  prepared: Parameters<typeof import("../ai/agent/chat").streamChatTurn>[1];
};

const HEARTBEAT_MS = 15_000;
const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-transform",
  "x-accel-buffering": "no",
};
const encoder = new TextEncoder();

/**
 * One agent reply, run here instead of inside the browser's request, one object per
 * conversation. The browser only watches: closing the tab or refreshing doesn't stop the run,
 * and coming back replays what has happened so far and follows the rest. Stop is an explicit
 * call. Messages the person sends while it works wait in an inbox the run reads between steps.
 *
 * Memory only, on purpose: the answer itself is saved to D1 by the run, so nothing here needs
 * to outlive it. If the object is evicted mid-run (a deploy), the run ends with it and the next
 * look at the conversation finds no live run.
 */
export class AgentRun extends DurableObject<EaselEnv> {
  private running = false;
  private log: AiStreamEvent[] = [];
  private inbox: string[] = [];
  private abort: AbortController | null = null;
  private watchers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  override async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname === "/start") {
      if (this.running) return Response.json({ running: true }, { status: 409 });
      const body = (await request.json()) as StartBody;
      const stream = this.watch();
      this.begin(body);
      return stream;
    }
    if (request.method === "GET" && pathname === "/events")
      return this.running ? this.watch() : new Response(null, { status: 204 });
    if (request.method === "GET" && pathname === "/status")
      return Response.json({ running: this.running });
    if (request.method === "POST" && pathname === "/inbox") {
      const { text } = (await request.json()) as { text?: string };
      if (!this.running || !text) return Response.json({ running: this.running });
      this.inbox.push(text);
      return Response.json({ running: true });
    }
    if (request.method === "POST" && pathname === "/stop") {
      this.abort?.abort();
      return Response.json({ stopped: this.running });
    }
    return new Response("Not found", { status: 404 });
  }

  /** A stream that replays the log, then follows new events until the run ends. */
  private watch(): Response {
    let mine: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        mine = controller;
        for (const event of this.log) controller.enqueue(sseFrame(event));
        if (this.running || !this.log.length) this.watchers.add(controller);
        else controller.close();
      },
      cancel: () => {
        if (mine) this.watchers.delete(mine);
      },
    });
    return new Response(body, { headers: SSE_HEADERS });
  }

  private emit(event: AiStreamEvent): void {
    appendEvent(this.log, event);
    const frame = sseFrame(event);
    for (const watcher of this.watchers) {
      try {
        watcher.enqueue(frame);
      } catch {
        this.watchers.delete(watcher);
      }
    }
  }

  private begin(body: StartBody): void {
    this.running = true;
    this.log = [];
    this.inbox = [];
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.heartbeat = setInterval(() => {
      for (const watcher of this.watchers) {
        try {
          watcher.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          this.watchers.delete(watcher);
        }
      }
    }, HEARTBEAT_MS);
    void this.execute(body, signal);
  }

  private async execute(body: StartBody, signal: AbortSignal): Promise<void> {
    try {
      const { streamChatTurn } = await import("../ai/agent/chat");
      await runWithEnv(this.env, null, async () => {
        for await (const event of streamChatTurn(body.turn, body.prepared, signal, {
          interjections: () => this.inbox.splice(0),
        }))
          this.emit(event);
      });
    } catch (error) {
      console.error("agent run failed", error);
      this.emit({ t: "error", code: "internal", message: "Something went wrong. Try again." });
    } finally {
      this.running = false;
      this.abort = null;
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = null;
      for (const watcher of this.watchers) {
        try {
          watcher.close();
        } catch {
          // Already closed by the reader.
        }
      }
      this.watchers.clear();
      // The answer is saved; a later visit reads it from the thread, not from here.
      this.log = [];
    }
  }
}
