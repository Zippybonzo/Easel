import {
  type HttpSyncRequest,
  REQ_DO,
  REQ_HEARTBEAT,
  REQ_INIT,
  REQ_LEAVE,
  RES_LOCKED,
  RES_READONLY,
  decodeSyncRequest,
  encodeSyncResponse,
} from "../../lib/collab-http";
import { localGet, localSet } from "../cache/local";
import { type EaselEnv, env, runWithEnv } from "../cf";
import { pageDocStub } from "../durable-objects/client";
import { type SocketAdmission, admitPageSocket, requestUser } from "../ws";
import { HTTP_PRESENCE_TTL_MS, type PageState, soloSync } from "./http-save";

/**
 * The server half of the HTTP fallback for page collaboration (client:
 * src/editor/collab/http-sync.ts), served by the Worker entry outside Next.js because it is
 * called often and should cost as little CPU as possible.
 *
 * `POST /collab/page/<pageId>` decides from one D1 read (occupancy, presence, revision) where
 * a request goes:
 *
 * * Nobody else is on the page: the Worker answers itself. A save is appended to
 *   `page_http_updates` and the page's D1 snapshot is rewritten from it, so search, previews and
 *   other readers see it, and the page's Durable Object is never woken. The object folds those
 *   rows into its own document the next time it loads (`PageDocument.mergeHttpSaves`) and
 *   deletes them with its next snapshot. Appending rather than rewriting `yjs_state` means a
 *   save can never overwrite what the object writes, or the other way round.
 * * Someone else is here (a socket, or another HTTP client), or the client asks to
 *   collaborate: forwarded to the object, which treats it like a socket's sync.
 * * A poll with nothing to send and no change: answered from that one read.
 *
 * `GET /collab/probe` (a WebSocket upgrade) is answered by the Worker with "ok" and closed: it
 * tells a client whether sockets get through at all, without touching any Durable Object.
 */

const MAX_BODY_BYTES = 16 * 1024 * 1024;
const ADMISSION_TTL_MS = 30_000;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export const isCollabRoute = (url: URL): boolean => url.pathname.startsWith("/collab/");

export function handleCollab(
  request: Request,
  workerEnv: EaselEnv,
  executionCtx: ExecutionContext | null = null,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/collab/probe") return Promise.resolve(probe(request));
  return runWithEnv(workerEnv, executionCtx, () => route(request, url));
}

function probe(request: Request): Response {
  if (request.headers.get("upgrade") !== "websocket")
    return new Response("Expected a WebSocket upgrade", { status: 426 });
  const pair = new WebSocketPair();
  const [client, server] = [pair[0], pair[1]];
  server.accept();
  server.send("ok");
  server.close(1000, "ok");
  return new Response(null, { status: 101, webSocket: client });
}

/**
 * Session cookies are SameSite=Lax, so a cross-site POST arrives without one anyway; this also
 * turns away other origins and the "simple" content types a page elsewhere could send without
 * a preflight.
 */
function sameOrigin(request: Request, url: URL, contentType: string): boolean {
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) {
    try {
      if (new URL(origin).host !== url.host) return false;
    } catch {
      return false;
    }
  }
  return (request.headers.get("content-type") ?? "").startsWith(contentType);
}

async function route(request: Request, url: URL): Promise<Response> {
  const room = /^\/collab\/room\/([^/]+)$/.exec(url.pathname);
  if (room) {
    if (!sameOrigin(request, url, "application/json"))
      return new Response("Bad request", { status: 400 });
    return roomPoll(request, decodeURIComponent(room[1]!));
  }
  const match = /^\/collab\/page\/([^/]+)$/.exec(url.pathname);
  if (!match) return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!sameOrigin(request, url, "application/octet-stream"))
    return new Response("Bad request", { status: 400 });
  const pageId = match[1]!;
  if (!ULID.test(pageId)) return new Response("Not found", { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return new Response("Too large", { status: 413 });

  const user = await requestUser(request);
  if (!user) return new Response("Unauthorized", { status: 401 });
  const admission = await admit(user.id, pageId);
  if (!admission.ok) return new Response("Not found", { status: 404 });

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return new Response("Too large", { status: 413 });
  const req = decodeSyncRequest(bytes);
  if (!req) return new Response("Bad request", { status: 400 });

  const state = await readState(pageId, user.id, req);
  if (state.status !== "active") return new Response("Gone", { status: 410 });
  const locked = !!state.locked;
  const readOnly = admission.readOnly || locked;
  const rev = `${state.doc_at ?? ""}:${state.pend ?? 0}`;
  const othersHttp = state.http ?? 0;
  const others = (state.ws ? 1 : 0) + othersHttp;
  const hasUpdate = req.update.byteLength > 2;
  const leaving = (req.flags & REQ_LEAVE) !== 0;

  const forward = (seed = false) =>
    toObject(pageId, user, admission, bytes, {
      seed,
      ws: !!state.ws,
      othersHttp,
    });

  if (req.flags & REQ_DO) return forward();
  if (others > 0) {
    // Someone is here: anything that changes the document goes through the object.
    if (hasUpdate || req.flags & REQ_INIT) return forward();
    return reply({ peers: others, rev, flags: locked ? RES_LOCKED : 0 });
  }
  if (!hasUpdate && !(req.flags & REQ_INIT) && req.rev === rev)
    return reply({ peers: 0, rev, flags: locked ? RES_LOCKED : 0 });
  if (leaving && !hasUpdate) return reply({ peers: 0, rev });

  const solo = await soloSync(pageId, user.id, req, readOnly, state, env().DB);
  if (solo === "seed") return forward(true);
  const dropped = hasUpdate && readOnly;
  return reply({
    ...solo,
    peers: 0,
    flags: (dropped ? RES_READONLY : 0) | (locked ? RES_LOCKED : 0),
    reason: dropped
      ? admission.trashed
        ? "This page is in Trash. Restore it to edit."
        : locked
          ? "This page is locked"
          : "You have view-only access"
      : "",
  });
}

type Admitted = Extract<SocketAdmission, { ok: true }>;

/**
 * A shared room (database or base) seen over HTTP: records this client's presence about once
 * a minute and answers who else is here and the room's revision, which published writes bump
 * while HTTP clients are present (src/server/collab/publish.ts). The client refetches when the
 * revision moves. One D1 round trip, no Durable Object.
 */
async function roomPoll(request: Request, roomId: string): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const user = await requestUser(request);
  if (!user) return new Response("Unauthorized", { status: 401 });
  const key = `http-room-admit:${user.id}:${roomId}`;
  let admitted = localGet<boolean>(key);
  if (admitted === undefined) {
    const { admitRoom } = await import("./rooms");
    admitted = (await admitRoom(user, roomId)).ok;
    localSet(key, admitted, ADMISSION_TTL_MS);
  }
  if (!admitted) return new Response("Not found", { status: 404 });
  let body: { c?: unknown; h?: unknown; l?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const clientId = typeof body.c === "number" && Number.isSafeInteger(body.c) ? body.c : -1;
  if (clientId < 0) return new Response("Bad request", { status: 400 });
  const DB = env().DB;
  const now = Date.now();
  const statements: D1PreparedStatement[] = [];
  if (body.l)
    statements.push(
      DB.prepare("DELETE FROM http_presence WHERE scope = ? AND client_id = ?").bind(
        roomId,
        clientId,
      ),
    );
  else if (body.h)
    statements.push(
      DB.prepare(
        "INSERT INTO http_presence (scope, client_id, user_id, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT (scope, client_id) DO UPDATE SET user_id = excluded.user_id, seen_at = excluded.seen_at",
      ).bind(roomId, clientId, user.id, now),
    );
  statements.push(
    DB.prepare(
      `SELECT (SELECT 1 FROM room_occupancy WHERE room_id = ?) AS ws,
        (SELECT COUNT(*) FROM http_presence WHERE scope = ? AND client_id != ? AND seen_at > ?) AS http,
        (SELECT rev FROM room_revs WHERE room_id = ?) AS rev`,
    ).bind(roomId, roomId, clientId, now - HTTP_PRESENCE_TTL_MS, roomId),
  );
  const results = await DB.batch(statements);
  const row = (results.at(-1)?.results?.[0] ?? {}) as {
    ws?: number | null;
    http?: number | null;
    rev?: number | null;
  };
  return Response.json(
    { peers: (row.ws ? 1 : 0) + (row.http ?? 0), rev: row.rev ?? 0 },
    { headers: { "cache-control": "no-store" } },
  );
}

/** The socket admission, cached briefly: a collaborating client asks every few seconds. */
async function admit(userId: string, pageId: string): Promise<SocketAdmission> {
  const key = `http-collab-admit:${userId}:${pageId}`;
  const cached = localGet<SocketAdmission>(key);
  if (cached) return cached;
  const admission = await admitPageSocket({ id: userId }, pageId);
  localSet(key, admission, ADMISSION_TTL_MS);
  return admission;
}

type State = PageState & {
  status: string | null;
  locked: number | null;
  ws: number | null;
  http: number | null;
};

/** Everything routing needs, in one D1 round trip (with the presence write when one is due). */
async function readState(pageId: string, userId: string, req: HttpSyncRequest): Promise<State> {
  const DB = env().DB;
  const now = Date.now();
  const statements: D1PreparedStatement[] = [];
  if (req.flags & REQ_LEAVE)
    statements.push(
      DB.prepare("DELETE FROM http_presence WHERE scope = ? AND client_id = ?").bind(
        pageId,
        req.clientId,
      ),
    );
  else if (req.flags & REQ_HEARTBEAT)
    statements.push(
      DB.prepare(
        "INSERT INTO http_presence (scope, client_id, user_id, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT (scope, client_id) DO UPDATE SET user_id = excluded.user_id, seen_at = excluded.seen_at",
      ).bind(pageId, req.clientId, userId, now),
      // Rows of tabs that died without saying goodbye, for this page only.
      DB.prepare("DELETE FROM http_presence WHERE scope = ? AND seen_at < ?").bind(
        pageId,
        now - HTTP_PRESENCE_TTL_MS * 4,
      ),
    );
  statements.push(
    DB.prepare(
      `SELECT
        (SELECT w.status FROM pages p JOIN workspace w ON w.id = p.workspace_id WHERE p.id = ?) AS status,
        (SELECT locked FROM pages WHERE id = ?) AS locked,
        (SELECT 1 FROM room_occupancy WHERE room_id = ?) AS ws,
        (SELECT COUNT(*) FROM http_presence WHERE scope = ? AND client_id != ? AND seen_at > ?) AS http,
        (SELECT updated_at FROM page_documents WHERE page_id = ?) AS doc_at,
        (SELECT MAX(seq) FROM page_http_updates WHERE page_id = ?) AS pend`,
    ).bind(
      pageId,
      pageId,
      `page:${pageId}`,
      pageId,
      req.clientId,
      now - HTTP_PRESENCE_TTL_MS,
      pageId,
      pageId,
    ),
  );
  const results = await DB.batch(statements);
  return ((results.at(-1)?.results?.[0] as State | undefined) ?? {
    status: null,
    locked: null,
    ws: null,
    http: null,
    doc_at: null,
    pend: null,
  }) as State;
}

function reply(body: Parameters<typeof encodeSyncResponse>[0]): Response {
  return new Response(encodeSyncResponse(body) as Uint8Array<ArrayBuffer>, {
    headers: { "content-type": "application/octet-stream", "cache-control": "no-store" },
  });
}

async function toObject(
  pageId: string,
  user: { id: string; globalName?: string | null; username: string; color: string },
  admission: Admitted,
  body: Uint8Array,
  options: { seed: boolean; ws: boolean; othersHttp: number },
): Promise<Response> {
  const headers = new Headers({
    "content-type": "application/octet-stream",
    "x-easel-user": user.id,
    "x-easel-role": admission.level,
    "x-easel-name": encodeURIComponent(user.globalName || user.username),
    "x-easel-color": user.color,
    "x-easel-others-http": String(options.othersHttp),
  });
  if (options.ws) headers.set("x-easel-ws", "1");
  const res = await pageDocStub(pageId).fetch(
    `https://do/http-sync?pageId=${pageId}${options.seed ? "&seed=1" : ""}`,
    { method: "POST", body: body as Uint8Array<ArrayBuffer>, headers },
  );
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": "application/octet-stream", "cache-control": "no-store" },
  });
}
