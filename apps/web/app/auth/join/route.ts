import { workspacePath } from "@/lib/paths";
import { requestIpHash } from "@/server/admin/ip";
import { isTrustedOrigin } from "@/server/auth/origin";
import { startSession } from "@/server/auth/sign-in";
import { signUpWithJoinLink } from "@/server/tenancy/join-links";
import { cookies } from "next/headers";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,80}$/;

export async function POST(request: Request) {
  const see = (location: string) => new Response(null, { status: 303, headers: { location } });

  const origin = request.headers.get("origin");
  if (origin && !isTrustedOrigin(origin, request.headers.get("host")))
    return new Response("Forbidden", { status: 403 });

  const form = await request.formData().catch(() => null);
  const token = String(form?.get("token") ?? "");
  if (!TOKEN_PATTERN.test(token)) return see("/login");
  const name = String(form?.get("name") ?? "");
  const login = String(form?.get("login") ?? "");
  const password = String(form?.get("password") ?? "");

  const result = await signUpWithJoinLink({
    token,
    name,
    login,
    password,
    ipKey: await requestIpHash(),
  });
  if (!result.ok) {
    const params = new URLSearchParams({ error: result.reason });
    if (name) params.set("name", name.slice(0, 64));
    if (login) params.set("login", login.slice(0, 32));
    return see(`/join/${token}?${params}#signup`);
  }

  await startSession({
    userId: result.userId,
    request,
    store: await cookies(),
    activeWorkspaceIds: [result.workspace.id],
  });
  return see(workspacePath(result.workspace.slug));
}
