import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

type PresenceState = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  pageId: string | null;
  lastSeen: number;
};

const STALE_MS = 90_000;

export class WorkspacePresence extends DurableObject<EaselEnv> {
  private states = new Map<string, PresenceState>();

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith("/state")) {
      this.prune();
      const pageId = url.searchParams.get("pageId");
      const all = [...this.states.values()];
      return Response.json({
        online: all.map(({ lastSeen, ...rest }) => rest),
        onPage: pageId ? all.filter((s) => s.pageId === pageId).map(({ lastSeen, ...r }) => r) : [],
      });
    }

    if (request.headers.get("upgrade") !== "websocket")
      return new Response("Expected WebSocket", { status: 426 });

    const userId = request.headers.get("x-easel-user") ?? "";
    const name = decodeURIComponent(request.headers.get("x-easel-name") ?? "Anonymous");
    const avatarUrl = request.headers.get("x-easel-avatar");
    const color = request.headers.get("x-easel-color") ?? "#2383e2";

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, name, avatarUrl, color });
    this.states.set(userId, {
      userId,
      name,
      avatarUrl: avatarUrl ?? null,
      color,
      pageId: null,
      lastSeen: Date.now(),
    });
    this.broadcastState();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    const attachment = ws.deserializeAttachment() as {
      userId: string;
      name: string;
      avatarUrl: string | null;
      color: string;
    } | null;
    if (!attachment) return;
    try {
      const parsed = JSON.parse(message) as { type: string; pageId?: string | null };
      if (parsed.type === "heartbeat" || parsed.type === "navigate") {
        this.states.set(attachment.userId, {
          userId: attachment.userId,
          name: attachment.name,
          avatarUrl: attachment.avatarUrl,
          color: attachment.color,
          pageId: parsed.pageId ?? null,
          lastSeen: Date.now(),
        });
        if (parsed.type === "navigate") this.broadcastState();
      }
    } catch {}
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as { userId: string } | null;
    if (attachment) this.states.delete(attachment.userId);
    this.broadcastState();
  }

  private prune(): void {
    const cutoff = Date.now() - STALE_MS;
    for (const [id, state] of this.states) if (state.lastSeen < cutoff) this.states.delete(id);
  }

  private broadcastState(): void {
    this.prune();
    const payload = JSON.stringify({
      type: "presence",
      users: [...this.states.values()].map(({ lastSeen, ...rest }) => rest),
    });
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
      } catch {}
    }
  }
}
