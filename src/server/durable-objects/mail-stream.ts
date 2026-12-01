import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

/**
 * One object per member (`workspaceId:userId`) that holds their open Mail tabs as
 * server-sent-event streams. Whatever receives mail (the Worker's `email()` handler, a Gmail
 * sync, another tab's action) POSTs an event to `/publish`; every open stream gets it at once.
 * Memory only: a stream that is gone is gone, and a tab that reconnects just refetches.
 */
const HEARTBEAT_MS = 25_000;

export class MailStream extends DurableObject<EaselEnv> {
  private streams = new Set<WritableStreamDefaultWriter<Uint8Array>>();
  private beat: ReturnType<typeof setInterval> | null = null;
  private encoder = new TextEncoder();

  override async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/publish" && request.method === "POST") {
      const event = await request.text();
      this.send(`data: ${event.replace(/\n/g, " ")}\n\n`);
      return new Response(null, { status: 204 });
    }
    if (path !== "/stream") return new Response("Not found", { status: 404 });

    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    this.streams.add(writer);
    const drop = () => {
      this.streams.delete(writer);
      writer.close().catch(() => {});
      if (!this.streams.size && this.beat) {
        clearInterval(this.beat);
        this.beat = null;
      }
    };
    request.signal.addEventListener("abort", drop);
    // `retry` is how long the browser waits before reconnecting after a drop.
    writer.write(this.encoder.encode("retry: 3000\n: connected\n\n")).catch(drop);
    this.beat ??= setInterval(() => this.send(": ♥\n\n"), HEARTBEAT_MS);

    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }

  private send(frame: string): void {
    const bytes = this.encoder.encode(frame);
    for (const writer of this.streams)
      writer.write(bytes).catch(() => {
        this.streams.delete(writer);
      });
  }
}
