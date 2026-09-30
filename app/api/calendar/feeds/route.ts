import { forbidden } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { createFeed, listFeeds } from "@/server/calendar/feeds";
import { isWorkspaceAdmin, requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const viewId = new URL(request.url).searchParams.get("viewId");
  const feeds = await listFeeds({
    workspaceId: ctx.workspace.id,
    userId: ctx.user.id,
    admin: isWorkspaceAdmin(ctx),
    viewId,
  });
  return json({ feeds, canPublish: isWorkspaceAdmin(ctx) });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const body = await parseBody(
    request,
    z.object({ viewId: z.string().min(1).max(64), kind: z.enum(["private", "public"]) }),
  );
  if (body.kind === "public" && !isWorkspaceAdmin(ctx))
    throw forbidden("Only workspace admins can publish a calendar");
  const created = await createFeed({
    workspaceId: ctx.workspace.id,
    user: ctx.user,
    viewId: body.viewId,
    kind: body.kind,
  });
  return json({ id: created.id, url: created.url }, { status: 201 });
});
