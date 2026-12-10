import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

/**
 * One object per workspace (`ws:<workspaceId>`) that holds members' unread streams as
 * server-sent events. A browser opens one only while presence shows somebody else online in
 * the workspace, so a workspace with one person in it never wakes this. Each member with a
 * stream is listed in `chat_live`, and a writer reads that list (cached) to decide whether
 * there is anyone to tell at all. Memory only: a tab that reconnects refetches its room list.
 */
// Under the ~100s idle limit proxies enforce, and half as many wakeups as 25s was.
const HEARTBEAT_MS = 45_000;

type Delivery = { users: string[]; event: unknown };

export class ChatHub extends DurableObject<EaselEnv> {
  private streams = new Map<WritableStreamDefaultWriter<Uint8Array>, string>();
  private beat: ReturnType<typeof setInterval> | null = null;
  private encoder = new TextEncoder();
  private workspaceId: string | null = null;

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/publish" && request.method === "POST") {
      const { deliveries } = (await request.json()) as { deliveries?: Delivery[] };
      const workspaceId = url.searchParams.get("ws");
      let delivered = 0;
      const missing = new Set<string>();
      for (const d of deliveries ?? []) {
        const frame = this.encoder.encode(`data: ${JSON.stringify(d.event)}\n\n`);
        const users = new Set(d.users);
        for (const [writer, userId] of this.streams)
          if (users.has(userId)) {
            writer.write(frame).catch(() => this.drop(writer));
            delivered++;
          }
        for (const id of users) if (!this.online(id)) missing.add(id);
      }
      // Rows for streams this object no longer holds (it was restarted): clear them.
      if (missing.size && workspaceId) await this.clearLive(workspaceId, [...missing]);
      return Response.json({ delivered });
    }

    if (url.pathname !== "/stream") return new Response("Not found", { status: 404 });
    // Only the Worker gets here, after checking membership (app/api/chat/stream).
    const userId = request.headers.get("x-easel-user") ?? "";
    const workspaceId = url.searchParams.get("ws") ?? "";
    if (!userId || !workspaceId) return new Response("Bad request", { status: 400 });
    this.workspaceId = workspaceId;

    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    const firstForUser = !this.online(userId);
    this.streams.set(writer, userId);
    request.signal.addEventListener("abort", () => this.drop(writer));
    writer
      .write(this.encoder.encode("retry: 5000\n: connected\n\n"))
      .catch(() => this.drop(writer));
    this.beat ??= setInterval(() => this.heartbeat(), HEARTBEAT_MS);
    if (firstForUser)
      await this.env.DB.prepare(
        "INSERT OR REPLACE INTO chat_live (workspace_id, user_id, since) VALUES (?, ?, ?)",
      )
        .bind(workspaceId, userId, new Date().toISOString())
        .run()
        .catch((e: unknown) => console.error("chat_live could not be recorded", e));

    return new Response(readable, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }

  private online(userId: string): boolean {
    for (const id of this.streams.values()) if (id === userId) return true;
    return false;
  }

  private drop(writer: WritableStreamDefaultWriter<Uint8Array>): void {
    const userId = this.streams.get(writer);
    if (userId === undefined) return;
    this.streams.delete(writer);
    writer.close().catch(() => {});
    if (!this.streams.size && this.beat) {
      clearInterval(this.beat);
      this.beat = null;
    }
    if (!this.online(userId) && this.workspaceId)
      this.ctx.waitUntil(this.clearLive(this.workspaceId, [userId]));
  }

  private heartbeat(): void {
    const bytes = this.encoder.encode(": ♥\n\n");
    for (const writer of [...this.streams.keys()])
      writer.write(bytes).catch(() => this.drop(writer));
  }

  private async clearLive(workspaceId: string, userIds: string[]): Promise<void> {
    try {
      for (let i = 0; i < userIds.length; i += 50) {
        const part = userIds.slice(i, i + 50);
        await this.env.DB.prepare(
          `DELETE FROM chat_live WHERE workspace_id = ? AND user_id IN (${part.map(() => "?").join(",")})`,
        )
          .bind(workspaceId, ...part)
          .run();
      }
    } catch (e) {
      console.error("chat_live could not be cleared", e);
    }
  }
}
