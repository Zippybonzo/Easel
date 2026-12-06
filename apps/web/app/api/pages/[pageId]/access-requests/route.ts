import { notFound, rateLimited } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { boundWorkspaceId } from "@/server/auth/session";
import { workspaceOfPage } from "@/server/db/queries/lookup";
import {
  ACCESS_REQUEST_MESSAGE_MAX,
  pendingAccessRequests,
  requestAccess,
} from "@/server/db/queries/shares";
import { requirePermission } from "@/server/permissions";
import { rateLimit } from "@/server/rate-limit";
import { z } from "zod";

/** Pending requests, for the people who can approve them (`full`). */
export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  const pending = await pendingAccessRequests(pageId);
  return json({
    requests: pending.map((r) => ({
      id: r.id as string,
      userId: r.user_id as string,
      name: (r.global_name || r.username) as string,
      avatarUrl: (r.avatar_url ?? null) as string | null,
      message: (r.message ?? null) as string | null,
      guest: r.member_role === "guest",
      requestedAt: r.created_at as string,
    })),
  });
});

/** Someone who can't open the page asks for it. */
export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({ message: z.string().max(ACCESS_REQUEST_MESSAGE_MAX).nullish() }),
  );
  const bound = boundWorkspaceId(user);
  if (bound && bound !== (await workspaceOfPage(pageId)))
    throw notFound("This page does not exist, or you do not have access to it");
  if (!(await rateLimit(`access-request:${user.id}`, 30, 3600)).ok)
    throw rateLimited("You have asked for a lot of pages. Try again later");
  return json(await requestAccess(pageId, user.id, body.message));
});
