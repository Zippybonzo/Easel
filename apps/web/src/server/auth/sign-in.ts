import { clientIp } from "../api/handler";
import { WORKSPACE_COOKIE } from "../tenancy/context";
import { SESSION_COOKIE, SESSION_TTL_MS } from "./constants";
import { createSession } from "./session";

type CookieStore = {
  get: (name: string) => { value: string } | undefined;
  set: (name: string, value: string, options: Record<string, unknown>) => void;
};

export async function startSession(input: {
  userId: string;
  request: Request;
  store: CookieStore;
  activeWorkspaceIds: string[];
}): Promise<void> {
  const session = await createSession(input.userId, {
    ip: await clientIp(),
    ua: input.request.headers.get("user-agent"),
  });
  const secure = new URL(input.request.url).protocol === "https:";
  input.store.set(SESSION_COOKIE, session.id, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
  const last = input.store.get(WORKSPACE_COOKIE)?.value;
  const first = input.activeWorkspaceIds[0];
  if (first && !input.activeWorkspaceIds.includes(last ?? ""))
    input.store.set(WORKSPACE_COOKIE, first, {
      httpOnly: false,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: 365 * 86_400,
    });
}

export function safeRedirect(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\"))
    return "/";
  return value;
}
