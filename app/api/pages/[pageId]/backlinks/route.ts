import { json, parseBody, route } from "@/server/api/handler";
import {
  backlinksMode,
  backlinksModes,
  listBacklinks,
  setBacklinksMode,
} from "@/server/wiki/backlinks";
import { requirePageContext } from "@/server/wiki/context";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user, workspaceId } = await requirePageContext(pageId, "view");
  const [backlinks, mode] = await Promise.all([
    listBacklinks(user, pageId, workspaceId),
    backlinksMode(pageId, workspaceId),
  ]);
  return json({ backlinks, mode });
});

export const PATCH = route(async (request, { params }) => {
  const { pageId } = await params;
  const { workspaceId } = await requirePageContext(pageId, "edit");
  const body = await parseBody(
    request,
    z.object({ mode: z.enum(backlinksModes as [string, ...string[]]) }),
  );
  await setBacklinksMode(pageId, workspaceId, body.mode as never);
  return json({ mode: body.mode });
});
