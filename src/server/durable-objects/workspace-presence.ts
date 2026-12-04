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
 * Someone who can't hold a WebSocket, in a chat room by polling (`/api/chat/rooms/:id/poll`).
 * Without this they'd be invisible: people with sockets would never connect to the room for
 * them, and their messages would arrive late both ways. Kept in storage (not memory) so it
 * survives hibernation, and dropped by an alarm when the polls stop.
 */
type Visitor = Omit<Attachment, "connId"> & { until: number };

/** Longest a visitor lasts without another announcement (the poll client renews each minute). */
export const VISITOR_TTL_MS = 150_000;
const VISITORS_KEY = "visitors";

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

  private async visitors(): Promise<Record<string, Visitor>> {
    const all = (await this.ctx.storage.get<Record<string, Visitor>>(VISITORS_KEY)) ?? {};
    const now = Date.now();
    const live: Record<string, Visitor> = {};
    for (const [key, v] of Object.entries(all)) if (v.until > now) live[key] = v;
    return live;
  }

  private async saveVisitors(visitors: Record<string, Visitor>): Promise<void> {
    const list = Object.values(visitors);
    if (!list.length) {
      await this.ctx.storage.delete(VISITORS_KEY);
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.put(VISITORS_KEY, visitors);
    await this.ctx.storage.setAlarm(Math.min(...list.map((v) => v.until)) + 1000);
  }

  /** Sockets plus polling visitors. A visitor only shows if nothing with a socket covers them. */
  private async everyone(exclude?: WebSocket): Promise<{
    sockets: Map<WebSocket, Attachment>;
    all: Attachment[];
  }> {
    const sockets = new Map<WebSocket, Attachment>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      const attachment = socket.deserializeAttachment() as Attachment | null;
      if (attachment?.userId) sockets.set(socket, attachment);
    }
    const all: Attachment[] = [...sockets.values()];
    for (const v of Object.values(await this.visitors())) {
      const { until: _u, ...rest } = v;
      all.push(rest);
    }
    return { sockets, all };
  }

  private async users(): Promise<Attachment[]> {
    const byUser = new Map<string, Attachment>();
    for (const attachment of (await this.everyone()).all) {
      // Multiple tabs collapse to one entry; the one with a page wins.
      const existing = byUser.get(attachment.userId);
      if (!existing || (!existing.pageId && attachment.pageId))
        byUser.set(attachment.userId, attachment);
    }
    return [...byUser.values()];
  }

  override async alarm(): Promise<void> {
    const before = (await this.ctx.storage.get<Record<string, Visitor>>(VISITORS_KEY)) ?? {};
    const live = await this.visitors();
    await this.saveVisitors(live);
    if (Object.keys(live).length !== Object.keys(before).length) await this.broadcastState();
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith("/state")) {
      const pageId = url.searchParams.get("pageId");
      const all = await this.users();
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
      if (changed) await this.broadcastState();
      return Response.json({ ok: true });
    }

    if (url.pathname.endsWith("/visit")) {
      // Only the Worker calls this, from a chat poll it has already admitted to the room.
      const body = (await request.json()) as {
        key?: string;
        leave?: boolean;
        user?: Omit<Attachment, "connId" | "pageId">;
        pageId?: string;
      };
      const key = String(body.key ?? "").slice(0, 80);
      if (!key) return Response.json({ ok: false });
      const visitors = await this.visitors();
      const had = visitors[key];
      if (body.leave) delete visitors[key];
      else if (body.user?.userId && body.pageId?.startsWith("chat:"))
        visitors[key] = {
          userId: body.user.userId,
          name: String(body.user.name ?? "Someone").slice(0, 100),
          avatarUrl: body.user.avatarUrl ?? null,
          color: String(body.user.color ?? "#2383e2").slice(0, 20),
          pageId: body.pageId.slice(0, 40),
          until: Date.now() + VISITOR_TTL_MS,
        };
      await this.saveVisitors(visitors);
      // Renewals change nothing anyone sees; arriving, moving or leaving does.
      const now = visitors[key];
      if (!had !== !now || had?.pageId !== now?.pageId) await this.broadcastState();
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
    await this.broadcastState();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(): Promise<void> {
    // Nothing a client sends is acted on: where someone is comes from the Worker's
    // permission-checked /navigate, so a socket cannot claim a page it cannot open.
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.broadcastState(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.broadcastState(ws);
  }

  /**
   * Each socket is told who is online, and who is on the one page it is itself verified on.
   * A page id is never sent to anyone who is not on that same page, so nobody learns which
   * (private) pages others are viewing.
   */
  private async broadcastState(exclude?: WebSocket): Promise<void> {
    if (!this.ctx.getWebSockets().some((s) => s !== exclude)) return;
    const { sockets: attachments, all } = await this.everyone(exclude);
    const byUser = new Map<string, Attachment>();
    for (const attachment of all)
      if (!byUser.has(attachment.userId)) byUser.set(attachment.userId, attachment);
    const payloads = new Map<string | null, string>();
    for (const [socket, mine] of attachments) {
      const page = mine.pageId;
      let payload = payloads.get(page);
      if (payload === undefined) {
        const onPage = new Set<string>();
        // Visitors count too: they're only ever in chat rooms the Worker admitted them to.
        if (page) for (const a of all) if (a.pageId === page) onPage.add(a.userId);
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
