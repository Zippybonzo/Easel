import { DurableObject } from "cloudflare:workers";
import type { EaselEnv } from "../cf";

type Attachment = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  pageId: string | null;
  /** Random per socket; the client quotes it when the Worker verifies and records its page. */
  connId?: string;
};

export type PresenceUser = Omit<Attachment, "connId">;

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
        online: all.map(({ connId: _c, ...u }) => u),
        onPage: pageId
          ? all.filter((s) => s.pageId === pageId).map(({ connId: _c, ...u }) => u)
          : [],
      });
    }

    if (url.pathname.endsWith("/navigate")) {
      // Only the Worker calls this, after checking the user can open the page. A page id a
      // client announces over its own socket is never trusted (see webSocketMessage).
      const body = (await request.json()) as {
        connId?: string;
        userId?: string;
        pageId?: string | null;
      };
      const pageId = typeof body.pageId === "string" ? body.pageId.slice(0, 40) : null;
      let changed = false;
      for (const socket of this.ctx.getWebSockets()) {
        const attachment = socket.deserializeAttachment() as Attachment | null;
        if (!attachment || attachment.connId !== body.connId || attachment.userId !== body.userId)
          continue;
        if (attachment.pageId === pageId) continue;
        socket.serializeAttachment({ ...attachment, pageId } satisfies Attachment);
        changed = true;
      }
      if (changed) this.broadcastState();
      return Response.json({ ok: true });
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

    const connId = crypto.randomUUID();
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      userId,
      name,
      avatarUrl: avatarUrl ?? null,
      color,
      pageId: null,
      connId,
    } satisfies Attachment);
    try {
      server.send(JSON.stringify({ type: "hello", connId }));
    } catch {}
    this.broadcastState();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(): Promise<void> {
    // Nothing a client sends is acted on: where someone is comes from the Worker's
    // permission-checked /navigate, so a socket cannot claim a page it cannot open.
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    this.broadcastState(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.broadcastState(ws);
  }

  /**
   * Each socket is told who is online, and who is on the one page it is itself verified on.
   * A page id is never sent to anyone who is not on that same page, so nobody learns which
   * (private) pages others are viewing.
   */
  private broadcastState(exclude?: WebSocket): void {
    const sockets = this.ctx.getWebSockets().filter((s) => s !== exclude);
    if (!sockets.length) return;
    const attachments = new Map<WebSocket, Attachment>();
    const byUser = new Map<string, Attachment>();
    for (const socket of sockets) {
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (!attachment?.userId) continue;
      attachments.set(socket, attachment);
      if (!byUser.has(attachment.userId)) byUser.set(attachment.userId, attachment);
    }
    const payloads = new Map<string | null, string>();
    for (const [socket, mine] of attachments) {
      const page = mine.pageId;
      let payload = payloads.get(page);
      if (payload === undefined) {
        const onPage = new Set<string>();
        if (page) for (const a of attachments.values()) if (a.pageId === page) onPage.add(a.userId);
        const users: PresenceUser[] = [...byUser.values()].map((a) => ({
          userId: a.userId,
          name: a.name,
          avatarUrl: a.avatarUrl,
          color: a.color,
          pageId: onPage.has(a.userId) ? page : null,
        }));
        payload = JSON.stringify({ type: "presence", users });
        payloads.set(page, payload);
      }
      try {
        socket.send(payload);
      } catch {}
    }
  }
}
