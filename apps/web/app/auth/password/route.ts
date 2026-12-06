import { workspacePath } from "@/lib/paths";
import { requestIpHash } from "@/server/admin/ip";
import { isTrustedOrigin } from "@/server/auth/origin";
import { authenticatePassword } from "@/server/auth/password";
import { safeRedirect, startSession } from "@/server/auth/sign-in";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { tenancyEnabled } from "@/server/tenancy/flags";
import { platformAdminKind } from "@/server/tenancy/platform";
import { invalidateUserWorkspaces, listUserWorkspaces } from "@/server/tenancy/workspaces";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";

export async function POST(request: Request) {
  const see = (location: string) => new Response(null, { status: 303, headers: { location } });
  // The username goes back so a mistyped password does not cost retyping both fields.
  const fail = (code: string, redirect?: string, login?: string) =>
    see(
      `/login?error=${code}&method=password${login ? `&login=${encodeURIComponent(login.slice(0, 32))}` : ""}${redirect && redirect !== "/" ? `&redirect=${encodeURIComponent(redirect)}` : ""}`,
    );

  const origin = request.headers.get("origin");
  if (origin && !isTrustedOrigin(origin, request.headers.get("host")))
    return new Response("Forbidden", { status: 403 });

  const form = await request.formData().catch(() => null);
  const login = String(form?.get("login") ?? "");
  const password = String(form?.get("password") ?? "");
  const redirect = safeRedirect(String(form?.get("redirect") ?? "/"));

  const result = await authenticatePassword(login, password, await requestIpHash());
  if (!result.ok)
    return fail(result.reason === "invalid" ? "password" : result.reason, redirect, login);

  const user = await db().query.users.findFirst({ where: eq(users.id, result.userId) });
  if (!user) return fail("password", redirect, login);

  invalidateUserWorkspaces(user.id);
  const memberships = await listUserWorkspaces(user.id);
  const active = memberships.filter(
    (m) => m.membership.status === "active" && m.workspace.status === "active",
  );
  const admin = await platformAdminKind(user);
  const joining = redirect.startsWith("/join/");
  if (!active.length && !tenancyEnabled() && !admin && !joining)
    return fail("guild", redirect, login);

  await startSession({
    userId: user.id,
    request,
    store: await cookies(),
    activeWorkspaceIds: active.map((m) => m.workspace.id),
  });
  // One workspace and nowhere particular to go: straight in, without the hop through "/".
  if (redirect === "/" && active.length === 1) return see(workspacePath(active[0].workspace.slug));
  return see(redirect);
}
