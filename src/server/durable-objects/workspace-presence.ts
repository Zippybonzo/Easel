import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

type Attachment = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  pageId: string | null;
};

export type PresenceUser = Omit<Attachment, never>;

/**
 * Workspace-wide presence.
 *
 * State is derived from the live hibernatable sockets rather than kept in an
 * instance Map. That removes the only reason this object had to stay resident — the
 * Map was lost on eviction anyway, so presence silently emptied — and it means the
 * object holds no per-user memory of its own between events.
 */
export class WorkspacePresence extends DurableObject<EaselEnv> {
  constructor(ctx: DurableObjectState, env: EaselEnv) {
    super(ctx, env);
    if (env.EASEL_PERF_LOG === "1") console.log(`[perf-do] {"do":"presence","event":"wake"}`);
    // Keepalives are answered by the runtime, so an idle workspace full of open tabs
    // never wakes this object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private users(): Attachment[] {
    const byUser = new Map<string, Attachment>();
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (!attachment?.userId) continue;
      // Multiple tabs collapse to one entry; the one with a page wins.
      const existing = byUser.get(attachment.userId);
      if (!existing || (!existing.pageId && attachment.pageId))
        byUser.set(attachment.userId, attachment);
    }
    return [...byUser.values()];
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith("/state")) {
      const pageId = url.searchParams.get("pageId");
      const all = this.users();
      return Response.json({
        online: all,
        onPage: pageId ? all.filter((s) => s.pageId === pageId) : [],
      });
    }

    if (url.pathname.endsWith("/changed")) {
      // Content-free: ids only. Each client refetches through the permission-checked API,
      // so nobody learns a title or a parent they could not already read. Nothing is kept.
      const body = (await request.json()) as { ids?: string[]; parents?: string[]; all?: boolean };
      const payload = JSON.stringify({
        type: "pages",
        ids: (body.ids ?? []).slice(0, 200),
        parents: (body.parents ?? []).slice(0, 200),
        all: !!body.all,
      });
      const sockets = this.ctx.getWebSockets();
      for (const socket of sockets) {
        try {
          socket.send(payload);
        } catch {}
      }
      return Response.json({ ok: true, delivered: sockets.length });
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
    server.serializeAttachment({
      userId,
      name,
      avatarUrl: avatarUrl ?? null,
      color,
      pageId: null,
    } satisfies Attachment);
    this.broadcastState();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    if (this.env.EASEL_PERF_LOG === "1")
      console.log(`[perf-do] {"do":"presence","event":"message","t":${Date.now()}}`);
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (!attachment) return;
    try {
      const parsed = JSON.parse(message) as { type: string; pageId?: string | null };
      if (parsed.type !== "navigate") return;
      const pageId = parsed.pageId ?? null;
      if (pageId === attachment.pageId) return;
      ws.serializeAttachment({ ...attachment, pageId } satisfies Attachment);
      this.broadcastState();
    } catch {}
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    this.broadcastState(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.broadcastState(ws);
  }

  private broadcastState(exclude?: WebSocket): void {
    const sockets = this.ctx.getWebSockets().filter((s) => s !== exclude);
    if (!sockets.length) return;
    const byUser = new Map<string, Attachment>();
    for (const socket of sockets) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (!attachment?.userId) continue;
      const existing = byUser.get(attachment.userId);
      if (!existing || (!existing.pageId && attachment.pageId))
        byUser.set(attachment.userId, attachment);
    }
    const payload = JSON.stringify({ type: "presence", users: [...byUser.values()] });
    for (const socket of sockets) {
      try {
        socket.send(payload);
      } catch {}
    }
  }
}
