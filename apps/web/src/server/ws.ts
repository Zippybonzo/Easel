import { eq } from "drizzle-orm";
import { SESSION_COOKIE } from "./auth/constants";
import { type SessionUser, readSession, toSessionUser } from "./auth/session";
import { type EaselEnv, env, runWithEnv } from "./cf";
import { admitChatRoom } from "./chat/access";
import { chatHubStub, chatRoomStub } from "./chat/realtime";
import { admitRoom } from "./collab/rooms";
import { db, first } from "./db/client";
import { workspaceOfPage } from "./db/queries/lookup";
import { users } from "./db/schema";
import { pageDocStub, presenceStub, roomStub } from "./durable-objects/client";
import { mailHome } from "./mail/home";
import { openMailSocket } from "./mail/stream";
import { resolvePagePermission } from "./permissions";
import { activeRoleIn } from "./permissions/targets";
import { type PermissionLevel, atLeast, lowest } from "./permissions/types";

const readCookie = (request: Request, name: string): string | null => {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
};

export const isWebSocketRoute = (url: URL): boolean => url.pathname.startsWith("/ws/");

export type SocketAdmission =
  | {
      ok: true;
      level: PermissionLevel;
      workspaceId: string;
      readOnly: boolean;
      trashed?: boolean;
    }
  | { ok: false; status: 404 };

const REFUSED: SocketAdmission = { ok: false, status: 404 };

export async function admitPageSocket(
  user: Pick<SessionUser, "id"> | null,
  pageId: string,
): Promise<SocketAdmission> {
  if (!user) return REFUSED;
  const workspaceId = await workspaceOfPage(pageId);
  if (!workspaceId) return REFUSED;
  if (!(await activeRoleIn(user, workspaceId))) return REFUSED;
  const level = await resolvePagePermission(user as SessionUser, pageId);
  if (level === "none") return REFUSED;
  // A page in Trash opens read-only: the connection stays, but its edits are dropped.
  const trashed = !!(await first("SELECT 1 AS ok FROM pages WHERE id = ? AND archived = 1", [
    pageId,
  ]));
  const effective: PermissionLevel = trashed ? lowest(level, "view") : level;
  return {
    ok: true,
    level: effective,
    workspaceId,
    readOnly: !atLeast(effective, "edit"),
    trashed,
  };
}

export function handleWebSocket(
  request: Request,
  workerEnv: EaselEnv,
  executionCtx: ExecutionContext | null = null,
): Promise<Response> {
  if (request.headers.get("upgrade") !== "websocket")
    return Promise.resolve(new Response("Expected a WebSocket upgrade", { status: 426 }));
  return runWithEnv(workerEnv, executionCtx, () => upgrade(request));
}

/** Who is asking, from the session cookie (or the e2e test header in test mode). */
export async function requestUser(request: Request): Promise<SessionUser | null> {
  const sessionId = readCookie(request, SESSION_COOKIE);
  const testUser = env().E2E_TEST_MODE === "1" ? request.headers.get("x-easel-test-user") : null;
  let user = sessionId ? ((await readSession(sessionId))?.user ?? null) : null;
  if (!user && testUser) {
    const row = await db().query.users.findFirst({ where: eq(users.id, testUser) });
    if (row && !row.bannedAt) user = toSessionUser(row);
  }
  return user;
}

async function upgrade(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const user = await requestUser(request);

  const headers = new Headers();
  headers.set("upgrade", "websocket");

  if (url.pathname === "/ws/presence") {
    if (!user) return new Response("Unauthorized", { status: 401 });
    const workspaceId = url.searchParams.get("ws") ?? "";
    const access = await activeRoleIn(user, workspaceId);
    if (!access || access.role === "guest") return new Response("Not found", { status: 404 });
    headers.set("x-easel-user", user.id);
    headers.set("x-easel-name", encodeURIComponent(user.globalName || user.username));
    headers.set("x-easel-color", user.color);
    if (user.avatarUrl) headers.set("x-easel-avatar", user.avatarUrl);
    return presenceStub(workspaceId).fetch("https://do/ws", { headers });
  }

  if (url.pathname === "/ws/mail") {
    // Live Mail updates for the member's own mailbox (docs/mail.md). Mail follows the person, so
    // the object is keyed by their mail's home workspace, whichever workspace they are in.
    if (!user) return new Response("Unauthorized", { status: 401 });
    const access = await activeRoleIn(user, url.searchParams.get("ws") ?? "");
    if (!access || access.role === "guest") return new Response("Not found", { status: 404 });
    const home = await mailHome(user.id);
    const socket = home ? openMailSocket(home.workspaceId, user.id, headers) : null;
    return socket ?? new Response("Not found", { status: 404 });
  }

  if (url.pathname === "/ws/chat-unread") {
    // Easel Chat's unread stream for a member: "something new in a room" (chat-hub.ts).
    if (!user) return new Response("Unauthorized", { status: 401 });
    const workspaceId = url.searchParams.get("ws") ?? "";
    const access = await activeRoleIn(user, workspaceId);
    if (!access || access.role === "guest") return new Response("Not found", { status: 404 });
    headers.set("x-easel-user", user.id);
    const stub = chatHubStub(workspaceId);
    return stub
      ? stub.fetch(`https://chat-hub/ws?ws=${encodeURIComponent(workspaceId)}`, { headers })
      : new Response("Not found", { status: 404 });
  }

  if (url.pathname.startsWith("/ws/chat/")) {
    // An Easel Chat room, for live delivery while more than one person is reading it.
    const roomId = decodeURIComponent(url.pathname.slice("/ws/chat/".length));
    const admitted = await admitChatRoom(user, roomId);
    const stub = admitted ? chatRoomStub(roomId) : null;
    if (!admitted || !user || !stub) return new Response("Not found", { status: 404 });
    headers.set("x-easel-user", user.id);
    return stub.fetch(`https://chat-room/ws?room=${roomId}`, { headers });
  }

  if (url.pathname.startsWith("/ws/room/")) {
    const roomId = decodeURIComponent(url.pathname.slice("/ws/room/".length));
    const admission = await admitRoom(user, roomId);
    if (!admission.ok || !user) return new Response("Not found", { status: 404 });
    headers.set("x-easel-user", user.id);
    headers.set("x-easel-role", admission.readOnly ? "view" : "edit");
    headers.set("x-easel-name", encodeURIComponent(user.globalName || user.username));
    headers.set("x-easel-color", user.color);
    return roomStub(roomId).fetch(
      `https://do/room?kind=${admission.room.kind}&id=${admission.room.id}`,
      { headers },
    );
  }

  const pageId = url.pathname.slice("/ws/".length);
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(pageId)) return new Response("Not found", { status: 404 });

  const admission = await admitPageSocket(user, pageId);
  if (!admission.ok || !user) return new Response("Not found", { status: 404 });

  headers.set("x-easel-user", user.id);
  headers.set("x-easel-role", admission.level);
  headers.set("x-easel-name", encodeURIComponent(user.globalName || user.username));
  headers.set("x-easel-color", user.color);

  return pageDocStub(pageId).fetch(`https://do/ws?pageId=${pageId}`, { headers });
}
