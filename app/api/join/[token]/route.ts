import { AppError, badRequest } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { WORKSPACE_COOKIE } from "@/server/tenancy/context";
import { claimJoinLink, findJoinTarget } from "@/server/tenancy/join-links";
import { cookies } from "next/headers";

export const POST = route(async (request, { params }) => {
  const { token } = await params;
  const { user } = await requireAuthContext();
  if (user.inspect) throw badRequest("Inspect mode cannot join workspaces");
  const found = await findJoinTarget(token);
  if (!found.ok)
    throw new AppError("not_found", "This invite link is no longer valid", {
      reason: found.reason,
    });
  const result = await claimJoinLink(user.id, found.target);
  if (!result.ok)
    throw new AppError("conflict", "Could not join this workspace", { reason: result.reason });
  (await cookies()).set(WORKSPACE_COOKIE, found.target.workspace.id, {
    httpOnly: false,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 86_400,
  });
  return json({ ok: true, slug: found.target.workspace.slug });
});
