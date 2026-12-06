import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

type Attachment = { channel: string };

/**
 * One object per member (`workspaceId:userId`) that relays "something happened in your mail" to
 * their open Mail tabs. Built to be asleep almost all the time (docs/mail.md, "Live updates"):
 *
 * - Tabs connect with hibernatable WebSockets and keep them open with a bare "ping" that the
 *   runtime answers itself, so an open tab never wakes the object and costs no duration. There
 *   are no timers, alarms or streams here: once a handler returns, the object can hibernate.
 * - While it holds sockets it records itself in `room_occupancy` (`mail:<ws>:<user>`, written on
 *   the first join and cleared on the last leave). Publishers read that row before calling, so
 *   mail that arrives while no tab is open never wakes the object.
 *
 * It keeps nothing: a tab that (re)connects refetches, and events are just "go and look".
 */
export class MailStream extends DurableObject<EaselEnv> {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    super(ctx, env);
    // Keepalives are answered by the runtime, so open tabs never wake a hibernating object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const channel = url.searchParams.get("channel") ?? "";

    if (url.pathname === "/publish" && request.method === "POST") {
      const event = await request.text();
      const sockets = this.ctx.getWebSockets();
      for (const socket of sockets) {
        try {
          socket.send(event);
        } catch {}
      }
      // A row left behind by sockets that went away without a close (a deploy, a crash):
      // nobody is here, so clear it and stop publishers from calling.
      if (!sockets.length && channel) await this.recordOccupancy(channel);
      return Response.json({ delivered: sockets.length });
    }

    if (request.headers.get("upgrade") !== "websocket")
      return new Response("Expected WebSocket", { status: 426 });
    // Only the Worker gets here, after checking who is asking (src/server/ws.ts).
    if (!channel) return new Response("Bad request", { status: 400 });

    const first = this.ctx.getWebSockets().length === 0;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ channel } satisfies Attachment);
    if (first) await this.recordOccupancy(channel);
    return new Response(null, { status: 101, webSocket: client });
  }

  // Tabs only ever send "ping", which the auto-response answers without calling this.
  override async webSocketMessage(): Promise<void> {}

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.left(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.left(ws);
  }

  private async left(ws: WebSocket): Promise<void> {
    const a = ws.deserializeAttachment() as Attachment | null;
    if (a?.channel && !this.others(ws)) await this.recordOccupancy(a.channel, ws);
  }

  private others(exclude?: WebSocket): number {
    return this.ctx.getWebSockets().filter((s) => s !== exclude).length;
  }

  /**
   * Makes the occupancy row say whether any socket is here. A tab that joins while the last
   * one's row is being cleared would otherwise be left without one (and miss every event), so
   * the answer is checked again after each write.
   */
  private async recordOccupancy(channel: string, leaving?: WebSocket): Promise<void> {
    try {
      for (let i = 0; i < 3; i++) {
        const occupied = this.others(leaving) > 0;
        if (occupied)
          await this.env.DB.prepare(
            "INSERT OR REPLACE INTO room_occupancy (room_id, since) VALUES (?, ?)",
          )
            .bind(channel, new Date().toISOString())
            .run();
        else
          await this.env.DB.prepare("DELETE FROM room_occupancy WHERE room_id = ?")
            .bind(channel)
            .run();
        if (this.others(leaving) > 0 === occupied) return;
      }
    } catch (e) {
      console.error("mail stream occupancy could not be recorded", e);
    }
  }
}
