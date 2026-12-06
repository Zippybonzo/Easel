import { forbidden } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { requirePage } from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePageContext } from "@/server/wiki/context";
import {
  assertCanConvertToWiki,
  canConvertToWiki,
  convertToWiki,
  isWiki,
} from "@/server/wiki/wiki";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { level, role, workspaceId } = await requirePageContext(pageId, "view");
  return json({
    wiki: await isWiki(pageId, workspaceId),
    canConvert: canConvertToWiki(level, role),
  });
});

export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user, level, role, workspaceId } = await requirePageContext(pageId, "full");
  assertCanConvertToWiki(level, role);
  if ((await requirePage(pageId)).locked) throw forbidden("This page is locked. Unlock it first");
  const result = await convertToWiki({ pageId, workspaceId, actorId: user.id });
  await invalidateSidebar();
  return json(result);
});
