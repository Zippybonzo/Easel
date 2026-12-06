import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

type Attachment = {
  userId: string;
  roomId: string;
  /** When this socket last said it was typing, so a chatty client can't flood the room. */
  typedAt?: number;
};

const TYPING_EVERY_MS = 2_500;

/**
 * One object per chat room (`chat:<roomId>`), and only ever woken when at least two people are
 * reading the room at once: a browser connects only once workspace presence shows someone else
 * there. It relays what the Worker publishes (messages, edits, reactions, agents thinking) and
 * typing between the people connected, and keeps nothing: the messages live in D1.
 *
 * While it holds sockets it records itself in `room_occupancy` (`chat:<roomId>`), which is how a
 * writer learns, without waking it, whether anyone is here to tell.
 */
export class ChatRoom extends DurableObject<EaselEnv> {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    super(ctx, env);
    // Keepalives are answered by the runtime, so open tabs never wake a hibernating room.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private attachments(exclude?: WebSocket): { socket: WebSocket; a: Attachment }[] {
    const out: { socket: WebSocket; a: Attachment }[] = [];
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      const a = socket.deserializeAttachment() as Attachment | null;
      if (a?.userId) out.push({ socket, a });
    }
    return out;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/publish" && request.method === "POST") {
      const payload = await request.text();
      const sockets = this.attachments();
      for (const { socket } of sockets) {
        try {
          socket.send(payload);
        } catch {}
      }
      // A row left behind by an object that went away: nobody is here, so clear it.
      if (!sockets.length) {
        const roomId = url.searchParams.get("room");
        if (roomId) await this.setOccupied(roomId, false);
      }
      return Response.json({ delivered: sockets.length });
    }

    if (url.pathname === "/kick" && request.method === "POST") {
      // Someone lost access (removed, left): close their sockets here. "*" closes everyone's
      // (the room's gates changed), and those who still may read it reconnect through the
      // Worker's permission check.
      const { userId } = (await request.json()) as { userId?: string };
      let closed = 0;
      for (const { socket, a } of this.attachments())
        if (userId === "*" || a.userId === userId) {
          try {
            socket.close(userId === "*" ? 4000 : 4003, userId === "*" ? "recheck" : "removed");
          } catch {}
          closed++;
        }
      if (closed) this.broadcastPeers();
      return Response.json({ closed });
    }

    if (request.headers.get("upgrade") !== "websocket")
      return new Response("Expected WebSocket", { status: 426 });

    // Only the Worker gets here, after checking this person can read the room (src/server/ws.ts).
    const userId = request.headers.get("x-easel-user") ?? "";
    const roomId = url.searchParams.get("room") ?? "";
    if (!userId || !roomId) return new Response("Bad request", { status: 400 });

    const first = this.attachments().length === 0;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, roomId } satisfies Attachment);
    if (first) await this.setOccupied(roomId, true);
    this.broadcastPeers();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string" || message.length > 200) return;
    let parsed: { t?: string } | null = null;
    try {
      parsed = JSON.parse(message) as { t?: string };
    } catch {
      return;
    }
    // Typing is the one thing a client says, and who is typing comes from the socket, never the
    // message. Everything else reaches a room through the Worker's permission-checked API.
    if (parsed?.t !== "typing") return;
    const a = ws.deserializeAttachment() as Attachment | null;
    if (!a) return;
    const now = Date.now();
    if (a.typedAt && now - a.typedAt < TYPING_EVERY_MS) return;
    ws.serializeAttachment({ ...a, typedAt: now } satisfies Attachment);
    const frame = JSON.stringify({ t: "typing", userId: a.userId });
    for (const { socket, a: other } of this.attachments(ws)) {
      if (other.userId === a.userId) continue;
      try {
        socket.send(frame);
      } catch {}
    }
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.left(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.left(ws);
  }

  private async left(ws: WebSocket): Promise<void> {
    const a = ws.deserializeAttachment() as Attachment | null;
    const rest = this.attachments(ws);
    if (!rest.length && a?.roomId) await this.setOccupied(a.roomId, false);
    else this.broadcastPeers(ws);
  }

  /** Everyone connected learns who else is reading, so a lone reader can drop its socket. */
  private broadcastPeers(exclude?: WebSocket): void {
    const sockets = this.attachments(exclude);
    const frame = JSON.stringify({
      t: "peers",
      users: [...new Set(sockets.map((s) => s.a.userId))],
    });
    for (const { socket } of sockets) {
      try {
        socket.send(frame);
      } catch {}
    }
  }

  private async setOccupied(roomId: string, occupied: boolean): Promise<void> {
    const key = `chat:${roomId}`;
    try {
      if (occupied)
        await this.env.DB.prepare(
          "INSERT OR REPLACE INTO room_occupancy (room_id, since) VALUES (?, ?)",
        )
          .bind(key, new Date().toISOString())
          .run();
      else
        await this.env.DB.prepare("DELETE FROM room_occupancy WHERE room_id = ?").bind(key).run();
    } catch (e) {
      console.error("chat room occupancy could not be recorded", e);
    }
  }
}
