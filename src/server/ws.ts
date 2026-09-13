import { SESSION_COOKIE } from "./auth/constants";
import { readSession } from "./auth/session";
import { type EaselEnv, env, setEnvOverride } from "./cf";
import { pageDocStub, presenceStub } from "./durable-objects/client";
import { resolvePagePermission } from "./permissions";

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

export async function handleWebSocket(request: Request, workerEnv: EaselEnv): Promise<Response> {
  if (request.headers.get("upgrade") !== "websocket")
    return new Response("Expected a WebSocket upgrade", { status: 426 });

  setEnvOverride(workerEnv);
  try {
    const url = new URL(request.url);
    const sessionId = readCookie(request, SESSION_COOKIE);
    const testUser = env().E2E_TEST_MODE === "1" ? request.headers.get("x-easel-test-user") : null;

    let user = sessionId ? ((await readSession(sessionId))?.user ?? null) : null;
    if (!user && testUser) {
      const row = await workerEnv.DB.prepare(
        "SELECT id, discord_id, username, global_name, avatar_url, email, role, color FROM users WHERE id = ?",
      )
        .bind(testUser)
        .first<any>();
      if (row)
        user = {
          id: row.id,
          discordId: row.discord_id,
          username: row.username,
          globalName: row.global_name,
          avatarUrl: row.avatar_url,
          email: row.email,
          role: row.role,
          color: row.color,
          discordRoles: [],
          disabled: false,
        };
    }

    const headers = new Headers();
    headers.set("upgrade", "websocket");

    if (url.pathname === "/ws/presence") {
      if (!user) return new Response("Unauthorized", { status: 401 });
      headers.set("x-easel-user", user.id);
      headers.set("x-easel-name", encodeURIComponent(user.globalName || user.username));
      headers.set("x-easel-color", user.color);
      if (user.avatarUrl) headers.set("x-easel-avatar", user.avatarUrl);
      return presenceStub().fetch("https://do/ws", { headers });
    }

    const pageId = url.pathname.slice("/ws/".length);
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(pageId)) return new Response("Not found", { status: 404 });

    const level = await resolvePagePermission(user, pageId);
    if (level === "none") return new Response("Not found", { status: 404 });

    headers.set("x-easel-user", user?.id ?? "anonymous");
    headers.set("x-easel-role", level);
    headers.set(
      "x-easel-name",
      encodeURIComponent(user?.globalName || user?.username || "Anonymous"),
    );
    headers.set("x-easel-color", user?.color ?? "#2383e2");

    return pageDocStub(pageId).fetch(`https://do/ws?pageId=${pageId}`, { headers });
  } finally {
    setEnvOverride(null);
  }
}
