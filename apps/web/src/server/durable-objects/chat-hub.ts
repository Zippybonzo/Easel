import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

/**
 * One object per workspace (`ws:<workspaceId>`) that holds members' unread streams. A browser
 * opens one only while presence shows somebody else online in the workspace, so a workspace
 * with one person in it never wakes this. Each member with a socket is listed in `chat_live`,
 * and a writer reads that list (cached) to decide whether there is anyone to tell at all.
 *
 * Built to be asleep almost all the time, like `MailStream`: tabs connect with hibernatable
 * WebSockets and keep them open with a bare "ping" the runtime answers itself, so an idle stream
 * costs no duration. There are no timers, alarms or open response streams here, so once a handler
 * returns the object can hibernate; who is connected lives in each socket's attachment, which
 * survives it. A tab that reconnects refetches its room list.
 */
type Attachment = { userId: string; workspaceId: string };
type Delivery = { users: string[]; event: unknown };

export class ChatHub extends DurableObject<EaselEnv> {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    super(ctx, env);
    // Keepalives are answered by the runtime, so open tabs never wake a hibernating object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/publish" && request.method === "POST") {
      const { deliveries } = (await request.json()) as { deliveries?: Delivery[] };
      const workspaceId = url.searchParams.get("ws");
      const sockets = this.members();
      let delivered = 0;
      const missing = new Set<string>();
      for (const d of deliveries ?? []) {
        const frame = JSON.stringify(d.event);
        const users = new Set(d.users);
        for (const [socket, a] of sockets)
          if (users.has(a.userId))
            try {
              socket.send(frame);
              delivered++;
            } catch {}
        for (const id of users)
          if (![...sockets.values()].some((a) => a.userId === id)) missing.add(id);
      }
      // Rows for members this object holds no socket for (it was restarted, or a socket went
      // away without a close): clear them.
      if (missing.size && workspaceId) await this.clearLive(workspaceId, [...missing]);
      return Response.json({ delivered });
    }

    if (request.headers.get("upgrade") !== "websocket")
      return new Response("Expected WebSocket", { status: 426 });
    // Only the Worker gets here, after checking membership (src/server/ws.ts).
    const userId = request.headers.get("x-easel-user") ?? "";
    const workspaceId = url.searchParams.get("ws") ?? "";
    if (!userId || !workspaceId) return new Response("Bad request", { status: 400 });

    const firstForUser = ![...this.members().values()].some((a) => a.userId === userId);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, workspaceId } satisfies Attachment);
    if (firstForUser) await this.markLive(workspaceId, userId);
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

  private members(exclude?: WebSocket): Map<WebSocket, Attachment> {
    const out = new Map<WebSocket, Attachment>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      const a = socket.deserializeAttachment() as Attachment | null;
      if (a?.userId) out.set(socket, a);
    }
    return out;
  }

  /** The member's last socket closed: they are no longer live. */
  private async left(ws: WebSocket): Promise<void> {
    const a = ws.deserializeAttachment() as Attachment | null;
    if (!a?.userId) return;
    const stillHere = [...this.members(ws).values()].some((m) => m.userId === a.userId);
    if (!stillHere) await this.clearLive(a.workspaceId, [a.userId]);
  }

  private async markLive(workspaceId: string, userId: string): Promise<void> {
    await this.env.DB.prepare(
      "INSERT OR REPLACE INTO chat_live (workspace_id, user_id, since) VALUES (?, ?, ?)",
    )
      .bind(workspaceId, userId, new Date().toISOString())
      .run()
      .catch((e: unknown) => console.error("chat_live could not be recorded", e));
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
