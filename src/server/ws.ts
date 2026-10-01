import { eq } from "drizzle-orm";
import { SESSION_COOKIE } from "./auth/constants";
import { type SessionUser, readSession, toSessionUser } from "./auth/session";
import { type EaselEnv, env, runWithEnv } from "./cf";
import { db, first } from "./db/client";
import { users } from "./db/schema";
import { pageDocStub, presenceStub } from "./durable-objects/client";
import { resolvePagePermission } from "./permissions";
import { activeRoleIn } from "./permissions/targets";
import { type PermissionLevel, atLeast } from "./permissions/types";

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
  | { ok: true; level: PermissionLevel; workspaceId: string; readOnly: boolean }
  | { ok: false; status: 404 };

const REFUSED: SocketAdmission = { ok: false, status: 404 };

export async function admitPageSocket(
  user: Pick<SessionUser, "id"> | null,
  pageId: string,
): Promise<SocketAdmission> {
  if (!user) return REFUSED;
  const page = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  if (!page?.workspace_id) return REFUSED;
  if (!(await activeRoleIn(user, page.workspace_id))) return REFUSED;
  const level = await resolvePagePermission(user as SessionUser, pageId);
  if (level === "none") return REFUSED;
  return {
    ok: true,
    level,
    workspaceId: page.workspace_id,
    readOnly: !atLeast(level, "edit"),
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

async function upgrade(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const sessionId = readCookie(request, SESSION_COOKIE);
  const testUser = env().E2E_TEST_MODE === "1" ? request.headers.get("x-easel-test-user") : null;

  let user = sessionId ? ((await readSession(sessionId))?.user ?? null) : null;
  if (!user && testUser) {
    const row = await db().query.users.findFirst({ where: eq(users.id, testUser) });
    if (row && !row.bannedAt) user = toSessionUser(row);
  }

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
