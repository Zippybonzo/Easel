import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import {
  publicPagePath,
  publishPage,
  publishedInfo,
  unpublishPage,
} from "@/server/db/queries/shares";
import { requirePermission } from "@/server/permissions";
import { requirePublishAllowed } from "@/server/workspace-policy-guards";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const info = await publishedInfo(pageId);
  return json({
    published: !!info,
    slug: info?.slug ?? "",
    path: info?.workspaceId ? await publicPagePath(info.workspaceId, info.slug) : null,
    allowSearchEngines: !!info?.allowSearchEngines,
    allowDuplicate: !!info?.allowDuplicate,
  });
});

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  await requirePublishAllowed(user, pageId);
  const input = await parseBody(
    request,
    z.object({
      slug: z.string().max(120).optional(),
      allowSearchEngines: z.boolean().optional(),
      allowDuplicate: z.boolean().optional(),
    }),
  );
  return json(await publishPage(pageId, user.id, input));
});

export const DELETE = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  await unpublishPage(pageId, user.id);
  return json({ ok: true });
});
